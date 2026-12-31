mod docio;
mod error;
mod github;
mod library;
mod store;
mod sync;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use docio::{Doc, Format, DOC_EXT, IMG_EXT};
use error::{fail, AppError, Result};
use github::GitHub;
use library::{Hit, Library, Snapshot};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, RwLock};
use std::time::Duration;
use tauri::{ipc::Response, AppHandle, DragDropEvent, Emitter, Manager, State, WebviewWindow, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

const RECENT: usize = 40;

/// 界面能访问的路径只有笔记库内部，以及用户通过系统对话框、双击或拖放打开过的文件。
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Grants {
    library: Option<PathBuf>,
    files: Vec<PathBuf>,
}

struct Core {
    data: PathBuf,
    grants: Mutex<Grants>,
    library: RwLock<Option<Library>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched: Mutex<BTreeSet<PathBuf>>,
    changes: Sender<PathBuf>,
    /// 界面准备好之前收到的打开请求
    queue: Mutex<Option<Vec<PathBuf>>>,
    syncing: Mutex<()>,
}

#[derive(Serialize)]
struct Boot {
    state: Value,
    library: Option<Snapshot>,
    /// 上次的笔记库打不开时说明原因
    missing: Option<String>,
    open: Vec<PathBuf>,
    recents: Vec<PathBuf>,
    drafts: Vec<Draft>,
    version: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Draft {
    id: String,
    path: Option<PathBuf>,
    text: String,
    format: Format,
    hash: Option<String>,
    time: u64,
}

#[derive(Serialize, Clone)]
struct DiskChange {
    path: PathBuf,
    hash: Option<String>,
}

impl Core {
    fn history(&self) -> PathBuf {
        self.data.join("history")
    }

    fn root(&self) -> Result<PathBuf> {
        match self.library.read().unwrap().as_ref() {
            Some(l) => Ok(l.root.clone()),
            None => fail("no_library", "请先选择一个笔记库文件夹"),
        }
    }

    fn check(&self, path: &Path) -> Result<()> {
        let plain = path.is_absolute() && !path.components().any(|c| c == Component::ParentDir);
        let inside = self.root().is_ok_and(|r| path.starts_with(r));
        if plain && (inside || self.grants.lock().unwrap().files.iter().any(|f| f == path)) {
            return Ok(());
        }
        fail("denied", "没有访问这个文件的授权，请通过「打开文件」选择它")
    }

    fn grant(&self, path: &Path) {
        let mut g = self.grants.lock().unwrap();
        g.files.retain(|f| f != path);
        g.files.insert(0, path.to_owned());
        g.files.truncate(RECENT);
        let _ = store::store(&self.data.join("grants.json"), &*g);
    }

    fn watch(&self, dir: &Path, mode: RecursiveMode) {
        if self.root().is_ok_and(|r| dir.starts_with(&r)) && mode == RecursiveMode::NonRecursive {
            return;
        }
        if self.watched.lock().unwrap().insert(dir.to_owned()) {
            if let Some(w) = self.watcher.lock().unwrap().as_mut() {
                let _ = w.watch(dir, mode);
            }
        }
    }

    fn unwatch(&self, dir: &Path) {
        if self.watched.lock().unwrap().remove(dir) {
            if let Some(w) = self.watcher.lock().unwrap().as_mut() {
                let _ = w.unwatch(dir);
            }
        }
    }

    fn use_library(&self, root: &Path) -> Result<Snapshot> {
        let lib = Library::open(root)?;
        let snap = lib.snapshot();
        if let Some(old) = self.library.write().unwrap().replace(lib) {
            self.unwatch(&old.root);
        }
        self.watch(root, RecursiveMode::Recursive);
        let mut g = self.grants.lock().unwrap();
        g.library = Some(root.to_owned());
        store::store(&self.data.join("grants.json"), &*g)?;
        Ok(snap)
    }

    /// 自己写入后立即更新索引，不等文件监听。
    fn touch(&self, app: &AppHandle, paths: &[PathBuf]) {
        let delta = self.library.write().unwrap().as_mut().and_then(|l| l.refresh(paths));
        if let Some(d) = delta {
            let _ = app.emit("library", d);
        }
    }

    fn sync_file(&self) -> Result<PathBuf> {
        Ok(self.data.join("sync").join(format!("{}.json", store::key(&self.root()?))))
    }

    fn sync_state(&self) -> Result<sync::State> {
        Ok(store::load(&self.sync_file()?))
    }
}

/// 收下外部传来的路径，只保留能打开的文稿。
fn accept(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    let core = app.state::<Core>();
    let docs: Vec<PathBuf> = paths.into_iter().filter(|p| has_doc(p)).collect();
    for p in docs.iter().rev() {
        core.grant(p);
    }
    if docs.is_empty() {
        return;
    }
    let mut queue = core.queue.lock().unwrap();
    match queue.as_mut() {
        Some(q) => q.extend(docs),
        None => {
            let _ = app.emit("open-files", docs);
        }
    }
}

fn has_doc(p: &Path) -> bool {
    docio::has_ext(p, &DOC_EXT) && p.is_file()
}

fn from_args(args: impl IntoIterator<Item = String>, cwd: &Path) -> Vec<PathBuf> {
    args.into_iter().skip(1).filter(|a| !a.starts_with("--")).map(|a| cwd.join(a)).collect()
}

type C<'a> = State<'a, Core>;

#[tauri::command(async)]
fn boot(app: AppHandle, core: C) -> Boot {
    let (library, recents) = {
        let g = core.grants.lock().unwrap();
        (g.library.clone(), g.files.iter().filter(|p| p.is_file()).cloned().collect())
    };
    let (library, missing) = match library.map(|p| core.use_library(&p)) {
        Some(Ok(s)) => (Some(s), None),
        Some(Err(e)) => (None, Some(e.message)),
        None => (None, None),
    };
    let drafts = fs::read_dir(core.data.join("drafts"))
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| store::load::<Draft>(&e.path()))
        .filter(|d| !d.id.is_empty())
        .collect();
    Boot {
        state: store::load(&core.data.join("state.json")),
        library,
        missing,
        open: core.queue.lock().unwrap().take().unwrap_or_default(),
        recents,
        drafts,
        version: app.package_info().version.to_string(),
    }
}

#[tauri::command(async)]
fn save_state(core: C, state: Value) -> Result<()> {
    store::store(&core.data.join("state.json"), &state)
}

#[tauri::command(async)]
fn choose_library(window: WebviewWindow, core: C) -> Result<Option<Snapshot>> {
    let picked = window.dialog().file().set_parent(&window).set_title("选择笔记库文件夹").blocking_pick_folder();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    core.use_library(&path).map(Some)
}

#[tauri::command(async)]
fn default_library(app: AppHandle, core: C) -> Result<Snapshot> {
    let docs = app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(|_| AppError::new("io", "找不到系统的「文档」文件夹"))?;
    let root = docs.join("MarkdownXF");
    fs::create_dir_all(&root)?;
    core.use_library(&root)
}

#[tauri::command(async)]
fn choose_files(window: WebviewWindow, core: C) -> Vec<PathBuf> {
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("打开 Markdown 文稿")
        .add_filter("Markdown 与文本", &DOC_EXT)
        .blocking_pick_files();
    let paths: Vec<PathBuf> = picked.into_iter().flatten().filter_map(|p| p.into_path().ok()).collect();
    paths.iter().rev().for_each(|p| core.grant(p));
    paths
}

#[tauri::command(async)]
fn open_doc(core: C, path: PathBuf) -> Result<Doc> {
    core.check(&path)?;
    let doc = docio::read(&path)?;
    if let Some(dir) = path.parent() {
        core.watch(dir, RecursiveMode::NonRecursive);
    }
    Ok(doc)
}

/// 打开正文里指向的另一篇文稿，路径相对当前文稿。
#[tauri::command(async)]
fn resolve_link(core: C, doc: PathBuf, href: String) -> Result<PathBuf> {
    core.check(&doc)?;
    let path = normalize(&doc.parent().unwrap_or(Path::new("")).join(href));
    if !has_doc(&path) {
        return fail("not_found", "找不到链接指向的文稿");
    }
    if core.check(&path).is_err() {
        core.grant(&path);
    }
    Ok(path)
}

fn normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            c => out.push(c),
        }
    }
    out
}

#[tauri::command(async)]
fn save_doc(
    app: AppHandle,
    core: C,
    path: PathBuf,
    text: String,
    format: Format,
    expected: Option<String>,
) -> Result<Doc> {
    core.check(&path)?;
    store::snapshot_spaced(&core.history(), &path);
    let doc = docio::save(&path, &text, &format, expected.as_deref())?;
    core.touch(&app, &[path]);
    Ok(doc)
}

#[tauri::command(async)]
fn save_as(
    app: AppHandle,
    window: WebviewWindow,
    core: C,
    name: String,
    text: String,
    format: Format,
) -> Result<Option<Doc>> {
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(format!("{}.md", docio::clean_name(&name)))
        .add_filter("Markdown", &DOC_EXT)
        .blocking_save_file();
    let Some(mut path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    if !docio::has_ext(&path, &DOC_EXT) {
        path.as_mut_os_string().push(".md");
    }
    store::snapshot(&core.history(), &path);
    let doc = docio::save(&path, &text, &format, None)?;
    core.grant(&path);
    core.touch(&app, &[path]);
    Ok(Some(doc))
}

#[tauri::command(async)]
fn export_file(window: WebviewWindow, name: String, ext: String, content: String) -> Result<Option<PathBuf>> {
    if ext != "html" {
        return fail("data", "不支持的导出格式");
    }
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(format!("{}.{ext}", docio::clean_name(&name)))
        .add_filter(ext.to_uppercase(), &[&ext])
        .blocking_save_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    docio::write_atomic(&path, content.as_bytes())?;
    Ok(Some(path))
}

#[tauri::command(async)]
fn create_note(app: AppHandle, core: C, folder: String, name: String, text: String) -> Result<PathBuf> {
    let dir = core.library.read().unwrap().as_ref().map(|l| l.dir(&folder));
    let Some(dir) = dir.transpose()? else { return fail("no_library", "请先选择一个笔记库文件夹") };
    let path = docio::unique(&dir, &docio::clean_name(&name), "md");
    docio::write_atomic(&path, text.as_bytes())?;
    core.touch(&app, std::slice::from_ref(&path));
    Ok(path)
}

fn relocate(app: &AppHandle, core: &Core, from: &Path, to: PathBuf) -> Result<PathBuf> {
    if from == to {
        return Ok(to);
    }
    // 只改大小写时目标在 Windows 上“已存在”，其实是同一个文件
    let same = from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase();
    if to.exists() && !same {
        return fail("exists", "这个位置已有同名项目");
    }
    fs::rename(from, &to)?;
    store::move_history(&core.history(), from, &to);
    if core.root().map_or(true, |r| !to.starts_with(r)) {
        core.grant(&to);
    }
    core.touch(app, &[from.to_owned(), to.clone()]);
    Ok(to)
}

#[tauri::command(async)]
fn rename_note(app: AppHandle, core: C, path: PathBuf, name: String, numbered: bool) -> Result<PathBuf> {
    core.check(&path)?;
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("md").to_owned();
    let dir = path.parent().unwrap_or(Path::new("")).to_owned();
    let stem = docio::clean_name(&name);
    let to = dir.join(format!("{stem}.{ext}"));
    let to = if numbered && to != path && to.exists() { docio::unique(&dir, &stem, &ext) } else { to };
    relocate(&app, &core, &path, to)
}

#[tauri::command(async)]
fn move_note(app: AppHandle, core: C, path: PathBuf, folder: String) -> Result<PathBuf> {
    core.check(&path)?;
    let dir = core.library.read().unwrap().as_ref().map(|l| l.dir(&folder));
    let Some(dir) = dir.transpose()? else { return fail("no_library", "请先选择一个笔记库文件夹") };
    let name = path.file_name().unwrap_or_default().to_owned();
    relocate(&app, &core, &path, dir.join(name))
}

#[tauri::command(async)]
fn delete_note(app: AppHandle, core: C, path: PathBuf) -> Result<()> {
    core.check(&path)?;
    store::snapshot(&core.history(), &path);
    recycle(&path)?;
    core.touch(&app, &[path]);
    Ok(())
}

fn recycle(path: &Path) -> Result<()> {
    trash::delete(path).map_err(|e| AppError::new("io", format!("无法移到回收站：{e}")))
}

#[tauri::command(async)]
fn create_folder(app: AppHandle, core: C, parent: String, name: String) -> Result<String> {
    let guard = core.library.read().unwrap();
    let Some(lib) = guard.as_ref() else { return fail("no_library", "请先选择一个笔记库文件夹") };
    let path = lib.dir(&parent)?.join(docio::clean_name(&name));
    let root = lib.root.clone();
    drop(guard);
    if path.exists() {
        return fail("exists", "这个位置已有同名文件夹");
    }
    fs::create_dir(&path)?;
    core.touch(&app, std::slice::from_ref(&path));
    Ok(library::rel_of(&root, &path).unwrap_or_default())
}

#[tauri::command(async)]
fn rename_folder(app: AppHandle, core: C, folder: String, name: String) -> Result<String> {
    let root = core.root()?;
    if folder.is_empty() {
        return fail("denied", "不能重命名笔记库根目录");
    }
    let from = core.library.read().unwrap().as_ref().unwrap().dir(&folder)?;
    let to = from.parent().unwrap_or(&root).join(docio::clean_name(&name));
    let to = relocate(&app, &core, &from, to)?;
    Ok(library::rel_of(&root, &to).unwrap_or_default())
}

#[tauri::command(async)]
fn delete_folder(app: AppHandle, core: C, folder: String) -> Result<()> {
    core.root()?;
    if folder.is_empty() {
        return fail("denied", "不能删除笔记库根目录");
    }
    let path = core.library.read().unwrap().as_ref().unwrap().dir(&folder)?;
    recycle(&path)?;
    core.touch(&app, &[path]);
    Ok(())
}

#[tauri::command(async)]
fn search(core: C, query: String) -> Vec<Hit> {
    core.library.read().unwrap().as_ref().map_or(Vec::new(), |l| l.search(&query, 60))
}

#[tauri::command(async)]
fn read_image(core: C, doc: PathBuf, src: String) -> Result<Response> {
    core.check(&doc)?;
    let path = normalize(&doc.parent().unwrap_or(Path::new("")).join(src));
    if !docio::has_ext(&path, &IMG_EXT) || fs::metadata(&path)?.len() > 50 * 1024 * 1024 {
        return fail("type", "不支持的图片");
    }
    Ok(Response::new(fs::read(path)?))
}

/// 粘贴或拖入的图片存到文稿旁的 assets，同一张图只存一份。
#[tauri::command(async)]
fn save_image(core: C, doc: PathBuf, ext: String, data: String) -> Result<String> {
    core.check(&doc)?;
    if !IMG_EXT.contains(&ext.as_str()) {
        return fail("type", "不支持的图片格式");
    }
    let bytes = B64.decode(data).map_err(|_| AppError::new("data", "图片内容不完整"))?;
    let dir = doc.parent().unwrap_or(Path::new("")).join("assets");
    fs::create_dir_all(&dir)?;
    let name = format!("{}.{ext}", &docio::blob_hash(&bytes)[..12]);
    let path = dir.join(&name);
    if !path.exists() {
        docio::write_atomic(&path, &bytes)?;
    }
    Ok(format!("./assets/{name}"))
}

#[tauri::command(async)]
fn open_external(app: AppHandle, url: String) -> Result<()> {
    let lower = url.to_ascii_lowercase();
    if !["https://", "http://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
        return fail("denied", "只能打开网页和邮件链接");
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| AppError::new("io", e.to_string()))
}

#[tauri::command(async)]
fn reveal(app: AppHandle, core: C, path: PathBuf) -> Result<()> {
    core.check(&path)?;
    app.opener().reveal_item_in_dir(path).map_err(|e| AppError::new("io", e.to_string()))
}

#[tauri::command(async)]
fn versions(core: C, path: PathBuf) -> Result<Vec<store::Version>> {
    core.check(&path)?;
    Ok(store::versions(&core.history(), &path))
}

#[tauri::command(async)]
fn read_version(core: C, path: PathBuf, id: String) -> Result<String> {
    core.check(&path)?;
    Ok(docio::decode(&store::read_version(&core.history(), &path, &id)?)?.0)
}

fn draft_path(core: &Core, id: &str) -> PathBuf {
    core.data.join("drafts").join(format!("{}.json", store::key(Path::new(id))))
}

#[tauri::command(async)]
fn save_draft(core: C, mut draft: Draft) -> Result<()> {
    draft.time = store::now_ms();
    store::store(&draft_path(&core, &draft.id), &draft)
}

#[tauri::command(async)]
fn drop_draft(core: C, id: String) {
    let _ = fs::remove_file(draft_path(&core, &id));
}

// ---- GitHub 同步 ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncInfo {
    repo: String,
    branch: String,
    private: bool,
    last_sync: u64,
    pending: usize,
    conflicts: Vec<String>,
}

fn api() -> String {
    #[cfg(debug_assertions)]
    if let Ok(v) = std::env::var("MDXF_API") {
        return v;
    }
    "https://api.github.com".into()
}

fn secret(repo: &str) -> Result<keyring::Entry> {
    keyring::Entry::new("MarkdownXF", repo).map_err(|e| AppError::new("auth", format!("系统凭据库不可用：{e}")))
}

fn device() -> String {
    std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_else(|_| "MarkdownXF".into())
}

fn info(core: &Core) -> Result<Option<SyncInfo>> {
    let s = core.sync_state()?;
    if s.repo.is_empty() {
        return Ok(None);
    }
    let pending = sync::pending(&core.root()?, &s);
    let conflicts = s.conflicts.into_keys().collect();
    Ok(Some(SyncInfo { repo: s.repo, branch: s.branch, private: s.private, last_sync: s.last_sync, pending, conflicts }))
}

fn client(s: &sync::State) -> Result<GitHub> {
    if s.repo.is_empty() {
        return fail("unbound", "还没有连接 GitHub 仓库");
    }
    let token = secret(&s.repo)?.get_password().map_err(|_| AppError::new("auth", "找不到已保存的令牌，请重新连接"))?;
    GitHub::new(&api(), &s.repo, &s.branch, &token)
}

/// 命令运行在异步运行时的线程上，阻塞式网络请求必须换到独立线程，否则会直接崩溃。
fn detached<T: Send>(run: impl FnOnce() -> Result<T> + Send) -> Result<T> {
    std::thread::scope(|s| s.spawn(run).join()).unwrap_or_else(|_| fail("internal", "同步时出现内部错误"))
}

#[tauri::command(async)]
fn sync_status(core: C) -> Result<Option<SyncInfo>> {
    info(&core)
}

#[tauri::command(async)]
fn sync_bind(core: C, repo: String, branch: String, token: String) -> Result<Option<SyncInfo>> {
    let _lock = core.syncing.lock().unwrap();
    let repo = github::parse_repo(&repo)?;
    let old = core.sync_state()?;
    let token = match token.trim() {
        "" => secret(&repo)?.get_password().map_err(|_| AppError::new("auth", "请填写访问令牌"))?,
        t => t.to_owned(),
    };
    let (default, private) = detached(|| GitHub::new(&api(), &repo, "", &token)?.info())?;
    let branch = Some(branch.trim().to_owned()).filter(|b| !b.is_empty()).unwrap_or(default);
    secret(&repo)?.set_password(&token).map_err(|e| AppError::new("auth", format!("无法写入系统凭据库：{e}")))?;
    // 换了仓库或分支就没有共同基准，从头比较
    let state = if old.repo == repo && old.branch == branch {
        sync::State { private, ..old }
    } else {
        sync::State { repo, branch, private, ..Default::default() }
    };
    store::store(&core.sync_file()?, &state)?;
    info(&core)
}

#[tauri::command(async)]
fn sync_unbind(core: C) -> Result<()> {
    let _lock = core.syncing.lock().unwrap();
    let state = core.sync_state()?;
    if let Ok(e) = secret(&state.repo) {
        let _ = e.delete_credential();
    }
    let _ = fs::remove_file(core.sync_file()?);
    Ok(())
}

/// 取出同步所需的一切并执行，结束后无论成败都保存状态。
fn with_sync<T: Send>(
    core: &Core,
    run: impl FnOnce(&sync::Ctx, &mut sync::State) -> Result<T> + Send,
) -> Result<T> {
    let Ok(_lock) = core.syncing.try_lock() else { return fail("busy", "正在同步") };
    let (root, file, mut state) = (core.root()?, core.sync_file()?, core.sync_state()?);
    let out = detached(|| {
        let remote = client(&state)?;
        let ctx = sync::Ctx { root: &root, remote: &remote, history: &core.history(), device: &device() };
        run(&ctx, &mut state)
    });
    store::store(&file, &state)?;
    out
}

#[tauri::command(async)]
fn sync_now(app: AppHandle, core: C, allow_mass_delete: bool) -> Result<sync::Report> {
    let report = with_sync(&core, |ctx, state| sync::run(ctx, state, allow_mass_delete))?;
    core.touch(&app, &report.touched);
    announce(&app, &report.touched);
    Ok(report)
}

#[tauri::command(async)]
fn sync_versions(core: C, rel: String) -> Result<sync::Versions> {
    with_sync(&core, |ctx, state| sync::versions(ctx, state, &rel))
}

#[tauri::command(async)]
fn sync_resolve(app: AppHandle, core: C, rel: String, choice: String, text: Option<String>) -> Result<()> {
    let touched = with_sync(&core, |ctx, state| sync::resolve(ctx, state, &rel, &choice, text))?;
    core.touch(&app, &touched);
    announce(&app, &touched);
    Ok(())
}

/// 告诉界面哪些文稿在磁盘上变了，由界面决定重载还是提示。
fn announce(app: &AppHandle, paths: &[PathBuf]) {
    let list: Vec<DiskChange> = paths
        .iter()
        .filter(|p| docio::has_ext(p, &DOC_EXT))
        .map(|p| DiskChange { path: p.clone(), hash: fs::read(p).ok().map(|b| docio::blob_hash(&b)) })
        .collect();
    if !list.is_empty() {
        let _ = app.emit("disk", list);
    }
}

pub fn run() {
    let flags = StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED;
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            accept(app, from_args(args, Path::new(&cwd)));
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(flags).build())
        .setup(|app| {
            let data = app.path().app_local_data_dir()?;
            fs::create_dir_all(&data)?;
            let (tx, rx) = channel::<PathBuf>();
            let sender = tx.clone();
            let watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(e) = event {
                    if !e.kind.is_access() {
                        e.paths.into_iter().for_each(|p| drop(sender.send(p)));
                    }
                }
            })
            .ok();
            app.manage(Core {
                grants: Mutex::new(store::load(&data.join("grants.json"))),
                data,
                library: RwLock::new(None),
                watcher: Mutex::new(watcher),
                watched: Mutex::default(),
                changes: tx,
                queue: Mutex::new(Some(Vec::new())),
                syncing: Mutex::new(()),
            });
            let handle = app.handle().clone();
            // 合并 250 毫秒内的连续事件，一次处理
            std::thread::spawn(move || {
                while let Ok(first) = rx.recv() {
                    let mut batch = BTreeSet::from([first]);
                    loop {
                        match rx.recv_timeout(Duration::from_millis(250)) {
                            Ok(p) => {
                                batch.insert(p);
                            }
                            Err(RecvTimeoutError::Timeout) => break,
                            Err(RecvTimeoutError::Disconnected) => return,
                        }
                    }
                    let batch: Vec<PathBuf> = batch.into_iter().collect();
                    let core = handle.state::<Core>();
                    core.touch(&handle, &batch);
                    let docs: Vec<PathBuf> = batch.into_iter().filter(|p| core.check(p).is_ok()).collect();
                    announce(&handle, &docs);
                }
            });
            // 正常情况下由界面在首屏就绪后显示窗口，这里兜底，避免界面出错时什么都看不到
            let window = app.get_webview_window("main");
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(4));
                if let Some(w) = window.filter(|w| !w.is_visible().unwrap_or(false)) {
                    let _ = w.show();
                }
            });
            let cwd = std::env::current_dir().unwrap_or_default();
            accept(app.handle(), from_args(std::env::args(), &cwd));
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                let app = window.app_handle();
                accept(app, paths.clone());
                let images: Vec<Value> = paths
                    .iter()
                    .filter(|p| docio::has_ext(p, &IMG_EXT))
                    .filter_map(|p| {
                        let ext = p.extension()?.to_str()?.to_ascii_lowercase();
                        let bytes = fs::read(p).ok()?;
                        let name = p.file_stem()?.to_str()?;
                        Some(serde_json::json!({ "name": name, "ext": ext, "data": B64.encode(bytes) }))
                    })
                    .collect();
                if !images.is_empty() {
                    let _ = window.emit("drop-images", images);
                }
            }
            // 从别的程序切回来时补查一次，网络盘等场景可能收不到监听事件
            WindowEvent::Focused(true) => {
                let core = window.state::<Core>();
                let files = core.grants.lock().unwrap().files.iter().take(8).cloned().collect::<Vec<_>>();
                files.into_iter().for_each(|p| drop(core.changes.send(p)));
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            boot, save_state, choose_library, default_library, choose_files, open_doc, resolve_link, save_doc,
            save_as, export_file, create_note, rename_note, move_note, delete_note, create_folder, rename_folder,
            delete_folder, search, read_image, save_image, open_external, reveal, versions, read_version, save_draft,
            drop_draft, sync_status, sync_bind, sync_unbind, sync_now, sync_versions, sync_resolve
        ])
        .run(tauri::generate_context!())
        .expect("MarkdownXF 启动失败");
}

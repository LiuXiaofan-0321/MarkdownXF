mod docio;
mod error;
mod github;
#[cfg(target_os = "ios")]
mod ios;
mod library;
#[cfg(not(target_os = "ios"))]
mod pdf;
mod store;
mod sync;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use docio::{Doc, Format, DOC_EXT, IMG_EXT};
use error::{fail, AppError, Result};
use github::GitHub;
use library::{Hit, Library, Note, Snapshot};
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
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const RECENT: usize = 40;

/// 界面能访问的路径只有用户选定的文件夹内部，以及通过系统对话框、双击或拖放打开过的文件。
#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Grants {
    /// 默认笔记库，GitHub 同步只针对它
    library: Option<PathBuf>,
    /// 另外打开的项目文件夹
    folders: Vec<PathBuf>,
    files: Vec<PathBuf>,
}

impl Grants {
    fn roots(&self) -> impl Iterator<Item = &PathBuf> {
        self.library.iter().chain(&self.folders)
    }
}

struct Core {
    data: PathBuf,
    grants: Mutex<Grants>,
    /// 默认笔记库排在最前
    libs: RwLock<Vec<Library>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
    watched: Mutex<BTreeSet<PathBuf>>,
    changes: Sender<PathBuf>,
    /// 界面准备好之前收到的打开请求
    queue: Mutex<Option<Vec<PathBuf>>>,
    syncing: Mutex<()>,
    /// 最近一次导出的文件，只有它可以被「打开」
    exported: Mutex<Option<PathBuf>>,
}

fn same(a: &Path, b: &Path) -> bool {
    a == b || store::key(a) == store::key(b)
}

#[derive(Serialize)]
struct Boot {
    state: Value,
    library: Option<Snapshot>,
    /// 上次的笔记库打不开时说明原因
    missing: Option<String>,
    /// 项目文件夹先给出名字占位，内容随后在后台读完再送达
    folders: Vec<PathBuf>,
    /// 随启动一起打开的文件夹
    reveal: Option<PathBuf>,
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
        match self.libs.read().unwrap().iter().find(|l| l.main) {
            Some(l) => Ok(l.root.clone()),
            None => fail("no_library", "请先选择一个笔记库文件夹"),
        }
    }

    fn inside(&self, path: &Path) -> bool {
        self.grants.lock().unwrap().roots().any(|r| path.starts_with(r))
    }

    /// 某个顶层文件夹里的子目录。
    fn dir(&self, root: &Path, rel: &str) -> Result<PathBuf> {
        match self.libs.read().unwrap().iter().find(|l| same(&l.root, root)) {
            Some(l) => l.dir(rel),
            None => fail("no_library", "请先打开一个文件夹"),
        }
    }

    fn save_grants(&self, g: &Grants) -> Result<()> {
        store::store(&self.data.join("grants.json"), g)
    }

    fn check(&self, path: &Path) -> Result<()> {
        let plain = path.is_absolute() && !path.components().any(|c| c == Component::ParentDir);
        if plain && (self.inside(path) || self.grants.lock().unwrap().files.iter().any(|f| f == path)) {
            return Ok(());
        }
        fail("denied", "没有访问这个文件的授权，请通过「打开文件」选择它")
    }

    fn grant(&self, path: &Path) {
        let mut g = self.grants.lock().unwrap();
        g.files.retain(|f| f != path);
        g.files.insert(0, path.to_owned());
        g.files.truncate(RECENT);
        let _ = self.save_grants(&g);
    }

    fn watch(&self, dir: &Path, mode: RecursiveMode) {
        if mode == RecursiveMode::NonRecursive && self.inside(dir) {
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

    /// 换成新的默认笔记库。原来那个从侧栏消失，文件不动。
    fn use_library(&self, root: &Path) -> Result<Snapshot> {
        let lib = Library::open(root, true)?;
        let snap = lib.snapshot();
        let old = self.root().ok();
        {
            let mut g = self.grants.lock().unwrap();
            g.library = Some(root.to_owned());
            g.folders.retain(|f| !same(f, root));
            self.save_grants(&g)?;
            let mut libs = self.libs.write().unwrap();
            libs.retain(|l| !l.main && !same(&l.root, root));
            libs.insert(0, lib);
        }
        if let Some(old) = old.filter(|o| !same(o, root)) {
            self.release(&old);
        }
        self.watch(root, RecursiveMode::Recursive);
        Ok(snap)
    }

    /// 读取一个项目文件夹。已经打开过就直接返回现有内容。
    fn add_folder(&self, root: &Path) -> Result<Snapshot> {
        if let Some(l) = self.libs.read().unwrap().iter().find(|l| same(&l.root, root)) {
            return Ok(l.snapshot());
        }
        let lib = Library::open(root, false)?;
        let snap = lib.snapshot();
        {
            let mut g = self.grants.lock().unwrap();
            if !g.folders.iter().any(|f| same(f, root)) {
                g.folders.push(root.to_owned());
                self.save_grants(&g)?;
            }
            let mut libs = self.libs.write().unwrap();
            if !libs.iter().any(|l| same(&l.root, root)) {
                libs.push(lib);
            }
        }
        self.watch(root, RecursiveMode::Recursive);
        Ok(snap)
    }

    /// 停止监听。嵌套在里面的其他文件夹可能一并失去监听，重新登记一次。
    fn release(&self, root: &Path) {
        self.unwatch(root);
        let nested: Vec<PathBuf> =
            self.libs.read().unwrap().iter().filter(|l| l.root.starts_with(root)).map(|l| l.root.clone()).collect();
        for dir in nested {
            self.unwatch(&dir);
            self.watch(&dir, RecursiveMode::Recursive);
        }
    }

    /// 自己写入后立即更新索引，不等文件监听。
    fn touch(&self, app: &AppHandle, paths: &[PathBuf]) {
        let deltas: Vec<_> = self.libs.write().unwrap().iter_mut().filter_map(|l| l.refresh(paths)).collect();
        for d in deltas {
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

/// 收下外部传来的路径，只保留能打开的文稿和文件夹。
fn accept(app: &AppHandle, paths: impl IntoIterator<Item = PathBuf>) {
    let core = app.state::<Core>();
    let (dirs, files): (Vec<PathBuf>, Vec<PathBuf>) = paths.into_iter().partition(|p| p.is_dir());
    let docs: Vec<PathBuf> = files.into_iter().filter(|p| has_doc(p)).collect();
    for p in docs.iter().rev() {
        core.grant(p);
    }
    if docs.is_empty() && dirs.is_empty() {
        return;
    }
    if let Some(q) = core.queue.lock().unwrap().as_mut() {
        q.extend(dirs.into_iter().chain(docs));
        return;
    }
    if !docs.is_empty() {
        let _ = app.emit("open-files", docs);
    }
    let app = app.clone();
    std::thread::spawn(move || dirs.iter().for_each(|d| load_folder(&app, d, true)));
}

/// 读完一个文件夹后交给界面。`reveal` 表示用户刚刚要求打开它。
fn load_folder(app: &AppHandle, dir: &Path, reveal: bool) {
    let folder = app.state::<Core>().add_folder(dir).unwrap_or_else(|e| Snapshot {
        root: dir.to_owned(),
        name: library::name_of(dir),
        main: false,
        missing: Some(e.message),
        notes: Vec::new(),
        folders: Vec::new(),
    });
    let _ = app.emit("folder", serde_json::json!({ "folder": folder, "reveal": reveal }));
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
    let (dirs, open): (Vec<PathBuf>, Vec<PathBuf>) =
        core.queue.lock().unwrap().take().unwrap_or_default().into_iter().partition(|p| p.is_dir());
    let (library, folders, recents) = {
        let mut g = core.grants.lock().unwrap();
        let before = g.folders.len();
        for d in &dirs {
            if !g.roots().any(|r| same(r, d)) {
                g.folders.push(d.clone());
            }
        }
        if g.folders.len() > before {
            let _ = core.save_grants(&g);
        }
        (g.library.clone(), g.folders.clone(), g.files.iter().filter(|p| p.is_file()).cloned().collect())
    };
    let library = library.or_else(|| home(&app));
    let (library, missing) = match library.map(|p| core.use_library(&p)) {
        Some(Ok(s)) => (Some(s), None),
        Some(Err(e)) => (None, Some(e.message)),
        None => (None, None),
    };
    // 大文件夹要读一会儿，不耽误先看到界面
    let later = folders.clone();
    let handle = app.clone();
    std::thread::spawn(move || later.iter().for_each(|d| load_folder(&handle, d, false)));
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
        folders,
        reveal: dirs.into_iter().next_back(),
        open,
        recents,
        drafts,
        version: app.package_info().version.to_string(),
    }
}

/// 手机上没有「选择笔记库」这一步，直接用应用自己的文稿目录，在「文件」里也能看到。
fn home(app: &AppHandle) -> Option<PathBuf> {
    if cfg!(mobile) { app.path().document_dir().ok() } else { None }
}

#[tauri::command(async)]
fn save_state(core: C, state: Value) -> Result<()> {
    store::store(&core.data.join("state.json"), &state)
}

#[cfg(desktop)]
fn pick_folder(window: &WebviewWindow, title: &str) -> Result<Option<PathBuf>> {
    let picked = window.dialog().file().set_parent(window).set_title(title).blocking_pick_folder();
    Ok(picked.and_then(|p| p.into_path().ok()))
}

#[cfg(target_os = "ios")]
fn pick_folder(window: &WebviewWindow, _title: &str) -> Result<Option<PathBuf>> {
    let core = window.state::<Core>();
    ios::pick_folder(window, &core.data)
}

#[tauri::command(async)]
fn choose_library(window: WebviewWindow, core: C) -> Result<Option<Snapshot>> {
    let Some(path) = pick_folder(&window, "选择默认笔记库文件夹")? else { return Ok(None) };
    core.use_library(&path).map(Some)
}

/// 把本地文件夹加到侧栏，和磁盘上的内容一一对应。
#[tauri::command(async)]
fn open_folder(window: WebviewWindow, core: C) -> Result<Option<Snapshot>> {
    let Some(path) = pick_folder(&window, "打开文件夹")? else { return Ok(None) };
    core.add_folder(&path).map(Some)
}

/// 从侧栏移除，不动磁盘上的文件。
#[tauri::command(async)]
fn close_folder(core: C, root: PathBuf) -> Result<()> {
    {
        let mut g = core.grants.lock().unwrap();
        g.folders.retain(|f| !same(f, &root));
        core.save_grants(&g)?;
        core.libs.write().unwrap().retain(|l| l.main || !same(&l.root, &root));
    }
    core.release(&root);
    Ok(())
}

/// 「最近打开」里那些不在任何文件夹内的文稿。
#[tauri::command(async)]
fn peek(core: C, paths: Vec<PathBuf>) -> Vec<Note> {
    paths.iter().filter(|p| core.check(p).is_ok()).filter_map(|p| library::peek(p)).collect()
}

#[tauri::command(async)]
fn default_library(app: AppHandle, core: C) -> Result<Snapshot> {
    let docs = app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(|_| AppError::new("io", "找不到系统的「文档」文件夹"))?;
    let root = if cfg!(mobile) { docs } else { docs.join("MarkdownXF") };
    fs::create_dir_all(&root)?;
    core.use_library(&root)
}

#[cfg(desktop)]
fn pick_files(window: &WebviewWindow) -> Result<Vec<PathBuf>> {
    let picked = window
        .dialog()
        .file()
        .set_parent(window)
        .set_title("打开 Markdown 文稿")
        .add_filter("Markdown 与文本", &DOC_EXT)
        .blocking_pick_files();
    Ok(picked.into_iter().flatten().filter_map(|p| p.into_path().ok()).collect())
}

#[cfg(target_os = "ios")]
fn pick_files(window: &WebviewWindow) -> Result<Vec<PathBuf>> {
    ios::pick_files(window, &window.state::<Core>().data)
}

#[tauri::command(async)]
fn choose_files(window: WebviewWindow, core: C) -> Result<Vec<PathBuf>> {
    let paths = pick_files(&window)?;
    paths.iter().rev().for_each(|p| core.grant(p));
    Ok(paths)
}

/// 重新核对所有文件夹。手机上没有持续的文件监听，每次回到应用时查一遍。
#[tauri::command(async)]
fn rescan(app: AppHandle, core: C) {
    let paths: Vec<PathBuf> = core.libs.read().unwrap().iter().flat_map(Library::stale).collect();
    core.touch(&app, &paths);
    let files = core.grants.lock().unwrap().files.iter().take(8).cloned().collect::<Vec<_>>();
    announce(&app, &paths.into_iter().filter(|p| p.is_file()).chain(files).collect::<Vec<_>>());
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

#[cfg(desktop)]
fn pick_target(window: &WebviewWindow, _core: &Core, name: &str) -> Result<Option<PathBuf>> {
    let picked = window
        .dialog()
        .file()
        .set_parent(window)
        .set_file_name(format!("{name}.md"))
        .add_filter("Markdown", &DOC_EXT)
        .blocking_save_file();
    Ok(picked.and_then(|p| p.into_path().ok()))
}

/// 手机上不必让人挑位置，直接存进默认笔记库。
#[cfg(mobile)]
fn pick_target(_window: &WebviewWindow, core: &Core, name: &str) -> Result<Option<PathBuf>> {
    Ok(Some(docio::unique(&core.root()?, name, "md")))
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
    let Some(mut path) = pick_target(&window, &core, &docio::clean_name(&name))? else { return Ok(None) };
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
fn export_doc(window: WebviewWindow, core: C, name: String, html: String, paper: Option<Paper>) -> Result<Option<PathBuf>> {
    let ext = if paper.is_some() { "pdf" } else { "html" };
    let file = format!("{}.{ext}", docio::clean_name(&name));
    let Some(path) = export_target(&window, &file, ext)? else { return Ok(None) };
    let bytes = match &paper {
        Some(p) => render_pdf(&window, html, p)?,
        None => html.into_bytes(),
    };
    docio::write_atomic(&path, &bytes)?;
    *core.exported.lock().unwrap() = Some(path.clone());
    #[cfg(target_os = "ios")]
    ios::share(&window, &path)?;
    Ok(Some(path))
}

#[cfg(not(target_os = "ios"))]
use pdf::Paper;
#[cfg(target_os = "ios")]
use ios::Paper;

#[cfg(not(target_os = "ios"))]
fn render_pdf(window: &WebviewWindow, html: String, paper: &Paper) -> Result<Vec<u8>> {
    pdf::render(window.app_handle(), html, paper)
}

#[cfg(target_os = "ios")]
fn render_pdf(window: &WebviewWindow, html: String, paper: &Paper) -> Result<Vec<u8>> {
    ios::render(window, html, paper)
}

#[cfg(desktop)]
fn export_target(window: &WebviewWindow, file: &str, ext: &str) -> Result<Option<PathBuf>> {
    // 自动测试没法操作系统的保存对话框，只在调试版里允许直接指定目录
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("MDXF_EXPORT_DIR") {
        return Ok(Some(PathBuf::from(dir).join(file)));
    }
    let picked = window
        .dialog()
        .file()
        .set_parent(window)
        .set_file_name(file)
        .add_filter(ext.to_uppercase(), &[ext])
        .blocking_save_file();
    let path = picked.and_then(|p| p.into_path().ok());
    Ok(path.map(|p| if docio::has_ext(&p, &[ext]) { p } else { PathBuf::from(format!("{}.{ext}", p.display())) }))
}

/// 手机上先写进缓存，再交给系统分享面板，由用户决定存到哪里。
#[cfg(mobile)]
fn export_target(window: &WebviewWindow, file: &str, _ext: &str) -> Result<Option<PathBuf>> {
    let dir = window.app_handle().path().app_cache_dir().map_err(|e| AppError::new("io", e.to_string()))?.join("export");
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir)?;
    Ok(Some(dir.join(file)))
}

/// 打开刚导出的文件，或在文件夹中定位它。
#[tauri::command(async)]
fn show_export(app: AppHandle, core: C, open: bool) -> Result<()> {
    let Some(path) = core.exported.lock().unwrap().clone().filter(|p| p.is_file()) else {
        return fail("not_found", "找不到刚才导出的文件");
    };
    let done = if open {
        app.opener().open_path(path.to_string_lossy(), None::<&str>)
    } else {
        app.opener().reveal_item_in_dir(path)
    };
    done.map_err(|e| AppError::new("io", e.to_string()))
}

#[tauri::command(async)]
fn create_note(app: AppHandle, core: C, root: PathBuf, folder: String, name: String, text: String) -> Result<PathBuf> {
    let dir = core.dir(&root, &folder)?;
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
    if !core.inside(&to) {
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
fn move_note(app: AppHandle, core: C, path: PathBuf, root: PathBuf, folder: String) -> Result<PathBuf> {
    core.check(&path)?;
    let dir = core.dir(&root, &folder)?;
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

#[cfg(target_os = "ios")]
use ios::recycle;

#[cfg(desktop)]
fn recycle(path: &Path) -> Result<()> {
    trash::delete(path).map_err(|e| AppError::new("io", format!("无法移到回收站：{e}")))
}

#[tauri::command(async)]
fn create_folder(app: AppHandle, core: C, root: PathBuf, parent: String, name: String) -> Result<String> {
    let path = core.dir(&root, &parent)?.join(docio::clean_name(&name));
    if path.exists() {
        return fail("exists", "这个位置已有同名文件夹");
    }
    fs::create_dir(&path)?;
    core.touch(&app, std::slice::from_ref(&path));
    Ok(library::rel_of(&root, &path).unwrap_or_default())
}

#[tauri::command(async)]
fn rename_folder(app: AppHandle, core: C, root: PathBuf, folder: String, name: String) -> Result<String> {
    if folder.is_empty() {
        return fail("denied", "请在资源管理器里重命名顶层文件夹");
    }
    let from = core.dir(&root, &folder)?;
    let to = from.parent().unwrap_or(&root).join(docio::clean_name(&name));
    let to = relocate(&app, &core, &from, to)?;
    Ok(library::rel_of(&root, &to).unwrap_or_default())
}

#[tauri::command(async)]
fn delete_folder(app: AppHandle, core: C, root: PathBuf, folder: String) -> Result<()> {
    if folder.is_empty() {
        return fail("denied", "不能删除顶层文件夹");
    }
    let path = core.dir(&root, &folder)?;
    recycle(&path)?;
    core.touch(&app, &[path]);
    Ok(())
}

#[tauri::command(async)]
fn search(core: C, query: String) -> Vec<Hit> {
    library::search(&core.libs.read().unwrap(), &query, 60)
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
    let folder = core.grants.lock().unwrap().roots().any(|r| r == &path);
    if !folder {
        core.check(&path)?;
    }
    #[cfg(target_os = "ios")]
    return app.opener().open_url(format!("shareddocuments://{}", path.display()), None::<&str>).map_err(|e| AppError::new("io", e.to_string()));
    #[cfg(not(target_os = "ios"))]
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

/// 只有桌面端才有的能力：单实例、记住窗口位置、导出 PDF 用的隐藏页面。
#[cfg(desktop)]
fn desktop(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    use tauri_plugin_window_state::StateFlags;
    let flags = StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED;
    builder
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            accept(app, from_args(args, Path::new(&cwd)));
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().with_state_flags(flags).with_denylist(&["export"]).build())
        .register_uri_scheme_protocol(pdf::SCHEME, |_, _| pdf::serve())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = desktop(builder);
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data = app.path().app_local_data_dir()?;
            fs::create_dir_all(&data)?;
            #[cfg(target_os = "ios")]
            ios::prepare(app.handle(), &data);
            let (tx, rx) = channel::<PathBuf>();
            let sender = tx.clone();
            // iOS 的监听要为每个文件占一个句柄，大文件夹会把额度用光，改为回到应用时核对
            let watcher = if cfg!(mobile) { None } else { Some(()) }.and_then(|()| notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
                if let Ok(e) = event {
                    if !e.kind.is_access() {
                        e.paths.into_iter().for_each(|p| drop(sender.send(p)));
                    }
                }
            })
            .ok());
            app.manage(Core {
                grants: Mutex::new(store::load(&data.join("grants.json"))),
                data,
                libs: RwLock::default(),
                watcher: Mutex::new(watcher),
                watched: Mutex::default(),
                changes: tx,
                queue: Mutex::new(Some(Vec::new())),
                syncing: Mutex::new(()),
                exported: Mutex::new(None),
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
            #[cfg(desktop)]
            let window = app.get_webview_window("main");
            #[cfg(desktop)]
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(4));
                if let Some(w) = window.filter(|w| !w.is_visible().unwrap_or(false)) {
                    let _ = w.show();
                }
            });
            let cwd = std::env::current_dir().unwrap_or_default();
            accept(app.handle(), from_args(std::env::args(), &cwd));
            #[cfg(all(target_os = "ios", debug_assertions))]
            ios::drive(app.handle(), &app.path().app_local_data_dir()?);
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
            boot, save_state, choose_library, default_library, open_folder, close_folder, rescan, peek, choose_files, open_doc, resolve_link, save_doc,
            save_as, export_doc, show_export, create_note, rename_note, move_note, delete_note, create_folder, rename_folder,
            delete_folder, search, read_image, save_image, open_external, reveal, versions, read_version, save_draft,
            drop_draft, sync_status, sync_bind, sync_unbind, sync_now, sync_versions, sync_resolve
        ])
        .build(tauri::generate_context!())
        .expect("MarkdownXF 启动失败");
    app.run(|_app, _event| {
        // 从「文件」或访达里打开文稿
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        if let tauri::RunEvent::Opened { urls } = _event {
            accept(_app, urls.into_iter().filter_map(|u| u.to_file_path().ok()));
        }
    });
}

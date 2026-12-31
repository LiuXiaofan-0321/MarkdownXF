//! 笔记库：内存索引、搜索和文件整理。索引从磁盘重建，不在笔记目录里留下任何额外文件。
use crate::docio::{self, has_ext, DOC_EXT, MD_EXT};
use crate::error::{fail, Result};
use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;
use walkdir::WalkDir;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    /// 所在的顶层文件夹。单独打开的文件没有，留空
    pub root: PathBuf,
    /// 相对路径，统一用 `/` 分隔
    pub rel: String,
    pub path: PathBuf,
    pub title: String,
    pub excerpt: String,
    pub image: Option<String>,
    pub tags: Vec<String>,
    pub modified: u64,
}

struct Entry {
    note: Note,
    size: u64,
    text: String,
}

#[derive(Default)]
pub struct Library {
    pub root: PathBuf,
    /// 默认笔记库。其余是用户打开的项目文件夹
    pub main: bool,
    entries: BTreeMap<String, Entry>,
    folders: BTreeSet<String>,
}

#[derive(Debug, Serialize)]
pub struct Snapshot {
    pub root: PathBuf,
    pub name: String,
    pub main: bool,
    /// 打不开时说明原因，侧栏里仍保留它的位置
    pub missing: Option<String>,
    pub notes: Vec<Note>,
    pub folders: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Delta {
    pub root: PathBuf,
    pub upsert: Vec<Note>,
    pub remove: Vec<String>,
    pub folders: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Hit {
    pub root: PathBuf,
    pub path: PathBuf,
    pub rel: String,
    pub title: String,
    pub snippet: String,
    pub line: usize,
    pub count: usize,
}

static TAG: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_][\p{L}\p{N}_/-]*)").unwrap());
static IMAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"!\[([^\]]*)\]\(<?([^)>\s]+)>?[^)]*\)").unwrap());
static LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\[([^\]]*)\]\([^)]*\)").unwrap());
/// 只起排版作用、放进摘要里没有意义的标记
static MARK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^\[toc\]$|^\\(?:newpage|pagebreak)$|^:::.*$|^\[![a-z]+\][+-]?|\[\^[^\]]+\]:?|</?[a-z][^>]*>").unwrap()
});
static PAIR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"==(\S(?:[^=]*\S)?)==|\+\+(\S(?:[^+]*\S)?)\+\+").unwrap());
static LEAD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*(?:#{1,6}\s+|>\s?|[-+*]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)+").unwrap());

pub fn is_hidden(name: &str) -> bool {
    name.starts_with('.') || name.starts_with('~') || name == "node_modules" || name == "$RECYCLE.BIN"
}

pub fn rel_of(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Option<Vec<&str>> = rel
        .components()
        .map(|c| if let Component::Normal(s) = c { s.to_str() } else { None })
        .collect();
    let parts = parts?;
    (!parts.iter().any(|p| is_hidden(p))).then(|| parts.join("/"))
}

/// 用系统自己的分隔符拼接，保证同一个文件只有一种写法。
pub fn join_rel(root: &Path, rel: &str) -> PathBuf {
    rel.split('/').filter(|s| !s.is_empty()).fold(root.to_owned(), |p, s| p.join(s))
}

/// 文件夹显示名。盘符根目录没有名字，直接用路径。
pub fn name_of(root: &Path) -> String {
    // iOS 上应用自己的目录叫 Documents，在「文件」里显示的是应用名
    if cfg!(target_os = "ios") && root.ends_with("Documents") && root.to_string_lossy().contains("/Containers/Data/Application/") {
        return "MarkdownXF".into();
    }
    root.file_name().map_or_else(|| root.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned())
}

fn note_of(root: &Path, rel: String, path: &Path) -> Option<Entry> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > docio::MAX_DOC {
        return None;
    }
    // 编码异常的文件仍列出，打开时再说明原因
    let text = fs::read(path).ok().and_then(|b| docio::decode(&b).ok()).map_or(String::new(), |d| d.0);
    let (title, excerpt, image, tags) = describe(&text, path.file_stem()?.to_str()?);
    let modified = docio::modified_ms(&meta);
    let note = Note { root: root.to_owned(), rel, path: path.to_owned(), title, excerpt, image, tags, modified };
    Some(Entry { note, size: meta.len(), text })
}

/// 读取文件夹之外单篇文稿的标题和摘要，用于「最近打开」。
pub fn peek(path: &Path) -> Option<Note> {
    note_of(Path::new(""), path.file_name()?.to_str()?.to_owned(), path).map(|e| e.note)
}

fn describe(text: &str, stem: &str) -> (String, String, Option<String>, Vec<String>) {
    let mut title = None;
    let mut tags = Vec::new();
    let mut image = None;
    let mut excerpt = String::new();
    let mut body = text;
    if let Some(rest) = text.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---") {
            let mut in_tags = false;
            for line in rest[..end].lines() {
                if let Some(v) = line.strip_prefix("title:") {
                    title = Some(v.trim().trim_matches(['"', '\'']).to_string()).filter(|s| !s.is_empty());
                }
                if let Some(v) = line.strip_prefix("tags:") {
                    in_tags = true;
                    let v = v.trim().trim_matches(['[', ']']);
                    tags.extend(v.split([',', '，']).map(|t| t.trim().trim_matches(['"', '\'', '#']).to_string()));
                } else if in_tags && line.trim_start().starts_with("- ") {
                    tags.push(line.trim_start()[2..].trim().trim_matches(['"', '\'', '#']).to_string());
                } else {
                    in_tags = false;
                }
            }
            body = rest[end + 4..].split_once('\n').map_or("", |x| x.1);
        }
    }
    let mut fence = false;
    let mut first = true;
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            fence = !fence;
            continue;
        }
        if fence || trimmed.is_empty() {
            continue;
        }
        if first && title.is_none() {
            if let Some(h) = trimmed.strip_prefix("# ") {
                title = Some(h.trim().trim_end_matches('#').trim().to_string()).filter(|s| !s.is_empty());
                first = false;
                continue;
            }
        }
        first = false;
        for c in TAG.captures_iter(line) {
            tags.push(c[1].trim_matches('/').to_string());
        }
        if image.is_none() {
            image = IMAGE.captures(line).map(|c| c[2].to_string()).filter(|s| !s.contains("://"));
        }
        if excerpt.chars().count() < 120 {
            let s = IMAGE.replace_all(trimmed, "");
            let s = LINK.replace_all(&s, "$1");
            let s = LEAD.replace(&s, "");
            let s = MARK.replace_all(&s, "");
            let s = PAIR.replace_all(&s, "$1$2");
            let s = s.replace(['*', '`', '~', '|'], "");
            let s = s.trim();
            if !s.is_empty() && !s.chars().all(|c| "-:= $".contains(c)) {
                if !excerpt.is_empty() {
                    excerpt.push(' ');
                }
                excerpt.push_str(s);
            }
        }
    }
    let mut seen = BTreeSet::new();
    tags.retain(|t| !t.is_empty() && seen.insert(t.to_lowercase()));
    (title.unwrap_or_else(|| stem.to_string()), excerpt.chars().take(120).collect(), image, tags)
}

impl Library {
    pub fn open(root: &Path, main: bool) -> Result<Self> {
        if !root.is_dir() {
            return fail("not_found", format!("找不到「{}」，它可能已被移动或所在磁盘未连接", name_of(root)));
        }
        let mut lib = Library { root: root.to_owned(), main, ..Default::default() };
        let mut files = Vec::new();
        for e in WalkDir::new(root)
            .into_iter()
            .filter_entry(|e| e.depth() == 0 || !e.file_name().to_str().is_none_or(is_hidden))
            .flatten()
        {
            if e.depth() == 0 {
                continue;
            }
            if e.file_type().is_dir() {
                lib.folders.extend(rel_of(root, e.path()));
            } else if has_ext(e.path(), lib.exts()) {
                files.push(e.into_path());
            }
        }
        lib.entries = files.par_iter().filter_map(|p| lib.load(p)).map(|e| (e.note.rel.clone(), e)).collect();
        Ok(lib)
    }

    fn load(&self, path: &Path) -> Option<Entry> {
        note_of(&self.root, rel_of(&self.root, path)?, path)
    }

    fn exts(&self) -> &'static [&'static str] {
        if self.main { &DOC_EXT } else { MD_EXT }
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            root: self.root.clone(),
            name: name_of(&self.root),
            main: self.main,
            missing: None,
            notes: self.entries.values().map(|e| e.note.clone()).collect(),
            folders: self.folders.iter().cloned().collect(),
        }
    }

    /// 按磁盘现状刷新若干路径。没有实际变化时返回 None，自己的保存不会触发多余刷新。
    pub fn refresh(&mut self, paths: &[PathBuf]) -> Option<Delta> {
        let mut delta = Delta { root: self.root.clone(), ..Default::default() };
        let before = self.folders.len();
        let mut changed = false;
        for path in paths {
            let Some(rel) = rel_of(&self.root, path).filter(|r| !r.is_empty()) else { continue };
            if path.is_dir() {
                for e in WalkDir::new(path)
                    .into_iter()
                    .filter_entry(|e| e.depth() == 0 || !e.file_name().to_str().is_none_or(is_hidden))
                    .flatten()
                {
                    if e.file_type().is_dir() {
                        changed |= rel_of(&self.root, e.path()).is_some_and(|r| self.folders.insert(r));
                    } else if has_ext(e.path(), self.exts()) && !self.unchanged(e.path()) {
                        self.update(e.path(), &mut delta);
                    }
                }
            } else if path.exists() {
                if has_ext(path, self.exts()) {
                    self.update(path, &mut delta);
                }
            } else {
                let inside = format!("{rel}/");
                let gone: Vec<String> =
                    self.entries.keys().filter(|k| **k == rel || k.starts_with(&inside)).cloned().collect();
                for k in gone {
                    self.entries.remove(&k);
                    delta.remove.push(k);
                }
                self.folders.retain(|f| *f != rel && !f.starts_with(&inside));
            }
        }
        changed |= before != self.folders.len() || !delta.upsert.is_empty() || !delta.remove.is_empty();
        delta.folders = self.folders.iter().cloned().collect();
        changed.then_some(delta)
    }

    /// 和磁盘对不上的位置，交给 `refresh` 处理。用于没有文件监听的场合。
    pub fn stale(&self) -> Vec<PathBuf> {
        let gone = self.entries.keys().chain(&self.folders).map(|rel| self.root.join(rel)).filter(|p| !p.exists());
        let now = fs::read_dir(&self.root).into_iter().flatten().flatten();
        let now = now.filter(|e| !e.file_name().to_str().is_none_or(is_hidden)).map(|e| e.path());
        gone.chain(now.filter(|p| p.is_dir() || (has_ext(p, self.exts()) && !self.unchanged(p)))).collect()
    }

    /// Windows 每次保存都会连带报告上级目录，先比时间和大小，避免把整个文件夹重读一遍。
    fn unchanged(&self, path: &Path) -> bool {
        let known = rel_of(&self.root, path).and_then(|r| self.entries.get(&r));
        known.zip(fs::metadata(path).ok()).is_some_and(|(e, m)| e.note.modified == docio::modified_ms(&m) && e.size == m.len())
    }

    fn update(&mut self, path: &Path, delta: &mut Delta) {
        let Some(entry) = self.load(path) else { return };
        let old = self.entries.get(&entry.note.rel);
        if old.is_none_or(|o| o.note != entry.note || o.text != entry.text) {
            delta.upsert.push(entry.note.clone());
            self.entries.insert(entry.note.rel.clone(), entry);
        }
    }

    /// 分数和时间一并返回，便于合并多个文件夹的结果。
    fn matches(&self, query: &str) -> Vec<(u32, u64, Hit)> {
        let terms: Vec<Regex> = query
            .split_whitespace()
            .filter_map(|t| RegexBuilder::new(&regex::escape(t)).case_insensitive(true).build().ok())
            .collect();
        if terms.is_empty() {
            return Vec::new();
        }
        self.entries
            .par_iter()
            .filter_map(|(_, e)| {
                let n = &e.note;
                let mut score = 0;
                for t in &terms {
                    let title = t.is_match(&n.title) || t.is_match(&n.rel);
                    if title {
                        score += 10;
                    } else if t.is_match(&e.text) || n.tags.iter().any(|g| t.is_match(g)) {
                        score += 1;
                    } else {
                        return None;
                    }
                }
                let found = terms.iter().find_map(|t| t.find(&e.text));
                let (line, snippet) = found.map_or((1, n.excerpt.clone()), |m| {
                    let start = e.text[..m.start()].rfind('\n').map_or(0, |i| i + 1);
                    let end = e.text[m.end()..].find('\n').map_or(e.text.len(), |i| m.end() + i);
                    let lead = e.text[start..m.start()].chars().rev().take(24).collect::<Vec<_>>();
                    let cut = lead.len() < e.text[start..m.start()].chars().count();
                    let tail: String = e.text[m.start()..end].chars().take(96).collect();
                    let s = format!("{}{}{tail}", if cut { "…" } else { "" }, lead.iter().rev().collect::<String>());
                    (e.text[..start].matches('\n').count() + 1, s)
                });
                let count = terms[0].find_iter(&e.text).take(999).count();
                let hit = Hit { root: n.root.clone(), path: n.path.clone(), rel: n.rel.clone(), title: n.title.clone(), snippet, line, count };
                Some((score, n.modified, hit))
            })
            .collect()
    }

    /// 把相对目录解析到库内，拒绝越界。
    pub fn dir(&self, rel: &str) -> Result<PathBuf> {
        let p = Path::new(rel);
        if p.components().any(|c| !matches!(c, Component::Normal(_))) {
            return fail("denied", "路径不在笔记库内");
        }
        let dir = join_rel(&self.root, rel);
        if !dir.is_dir() {
            return fail("not_found", "找不到这个文件夹");
        }
        Ok(dir)
    }
}

/// 在所有文件夹里搜索。文件夹互相嵌套时同一篇只出现一次。
pub fn search(libs: &[Library], query: &str, limit: usize) -> Vec<Hit> {
    let mut hits: Vec<_> = libs.iter().flat_map(|l| l.matches(query)).collect();
    hits.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    let mut seen = BTreeSet::new();
    hits.retain(|h| seen.insert(h.2.path.clone()));
    hits.into_iter().take(limit).map(|h| h.2).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn describes_notes() {
        let (title, excerpt, image, tags) = describe(
            "---\ntags: [旅行, \"摄影\"]\n---\n# 湖畔的清晨\n\n![封面](./assets/a.jpg)\n\n**五点半**，被 [鸟鸣](x) 叫醒。 #湖\n```\n#include\n```\n- [ ] 备份\n",
            "x",
        );
        assert_eq!(title, "湖畔的清晨");
        assert_eq!(excerpt, "五点半，被 鸟鸣 叫醒。 #湖 备份");
        assert_eq!(image.as_deref(), Some("./assets/a.jpg"));
        assert_eq!(tags, ["旅行", "摄影", "湖"]);
        let noisy = "[TOC]\n\n==高亮==和++下划线++[^1]\n\n> [!TIP] 标题\n\n::: warning\n小心<br>\n:::\n\n\\newpage\n\n1 < 2，C++";
        assert_eq!(describe(noisy, "x").1, "高亮和下划线 标题 小心 1 < 2，C++");
        assert_eq!(describe("正文", "文件名").0, "文件名");
        assert!(describe("修复 issue #123", "x").3.is_empty());
    }

    #[test]
    fn indexes_searches_and_refreshes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir_all(root.join("旅行/空")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".git/x.md"), "秘密").unwrap();
        fs::write(root.join("旅行/湖.md"), "# 湖\n第一行\nHello 木屋 world").unwrap();
        fs::write(root.join("b.md"), "提到了湖").unwrap();
        let mut lib = Library::open(root, true).unwrap();
        assert_eq!(lib.snapshot().notes.len(), 2);
        assert_eq!(lib.snapshot().folders, ["旅行", "旅行/空"]);
        let find = |l: &Library, q: &str| search(std::slice::from_ref(l), q, 10);
        let hits = find(&lib, "湖");
        assert_eq!((hits.len(), hits[0].title.as_str()), (2, "湖"));
        let hits = find(&lib, "hello 木屋");
        assert_eq!((hits[0].line, hits[0].snippet.as_str()), (3, "Hello 木屋 world"));
        assert!(find(&lib, "秘密").is_empty());

        assert!(lib.refresh(&[root.join("b.md")]).is_none());
        fs::write(root.join("b.md"), "新内容").unwrap();
        assert_eq!(lib.refresh(&[root.join("b.md")]).unwrap().upsert.len(), 1);
        fs::remove_dir_all(root.join("旅行")).unwrap();
        let d = lib.refresh(&[root.join("旅行")]).unwrap();
        assert_eq!((d.remove, d.folders), (vec!["旅行/湖.md".to_string()], vec![]));
        assert!(lib.dir("../x").is_err());
    }

    #[test]
    fn stale_finds_what_changed_without_a_watcher() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("甲/乙")).unwrap();
        fs::write(root.join("一.md"), "# 一\n").unwrap();
        fs::write(root.join("甲/乙/二.md"), "# 二\n").unwrap();
        let mut lib = Library::open(root, true).unwrap();
        assert!(lib.refresh(&lib.stale()).is_none(), "没有变化时不应通知界面");
        fs::remove_file(root.join("一.md")).unwrap();
        fs::write(root.join("甲/乙/二.md"), "# 改过的二\n").unwrap();
        fs::write(root.join("甲/三.md"), "# 三\n").unwrap();
        let d = lib.refresh(&lib.stale()).unwrap();
        assert_eq!(d.remove, ["一.md"]);
        let mut titles: Vec<_> = d.upsert.iter().map(|n| n.title.as_str()).collect();
        titles.sort_unstable();
        assert_eq!(titles, ["三", "改过的二"]);
    }

    #[test]
    fn project_folders_list_markdown_only_and_never_duplicate() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("项目");
        fs::create_dir_all(root.join("docs/node_modules")).unwrap();
        for (p, t) in [("README.md", "# 说明"), ("docs/a.mdx", "说明"), ("requirements.txt", "说明"), ("docs/node_modules/x.md", "说明")] {
            fs::write(root.join(p), t).unwrap();
        }
        let outer = Library::open(&root, false).unwrap();
        let rels: Vec<String> = outer.snapshot().notes.into_iter().map(|n| n.rel).collect();
        assert_eq!(rels, ["README.md", "docs/a.mdx"]);
        let inner = Library::open(&root.join("docs"), false).unwrap();
        assert_eq!(inner.snapshot().name, "docs");
        assert_eq!(search(&[outer, inner], "说明", 10).len(), 2);
        let n = peek(&root.join("README.md")).unwrap();
        assert_eq!((n.title.as_str(), n.root.as_os_str().is_empty()), ("说明", true));
        assert!(peek(&root.join("没有.md")).is_none());
        assert!(Library::open(&root.join("没有"), false).is_err());
    }

    /// 性能基线：`cargo test --release bench -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn bench_ten_thousand_notes() {
        let tmp = tempfile::tempdir().unwrap();
        let para = "推开木屋的门，湖面还浮着一层薄雾，远处的雪山刚刚接住了第一缕阳光。The quick brown fox.\n\n".repeat(16);
        for i in 0..10_000 {
            let dir = tmp.path().join(format!("f{}", i % 50));
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join(format!("{i}.md")), format!("# 笔记 {i}\n\n{para}编号 k{i}z")).unwrap();
        }
        let t = std::time::Instant::now();
        let lib = [Library::open(tmp.path(), true).unwrap()];
        println!("索引 10000 篇：{:?}", t.elapsed());
        for q in ["k9999z", "雪山", "不存在的词"] {
            let t = std::time::Instant::now();
            let n = search(&lib, q, 60).len();
            println!("搜索 {q}：{n} 条，{:?}", t.elapsed());
        }
    }
}

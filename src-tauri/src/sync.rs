//! 笔记库与 GitHub 仓库的双向同步。
//!
//! 每个文件比较三个版本：上次同步的基准 B、本机 L、远端 R。只有一侧变化时直接采用，
//! 两侧都变化时按行合并，合不上就两份都留着等用户决定。
use crate::docio::{self, blob_hash, has_ext, DOC_EXT, IMG_EXT};
use crate::error::{fail, Result};
use crate::github::{GitHub, Remote};
use crate::library::{join_rel, rel_of};
use crate::store;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

const MAX_FILE: u64 = 20 * 1024 * 1024;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct State {
    pub repo: String,
    pub branch: String,
    pub private: bool,
    /// 相对路径 → 上次两端一致时的摘要
    pub base: BTreeMap<String, String>,
    pub conflicts: BTreeMap<String, Conflict>,
    pub last_sync: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Conflict {
    pub local: String,
    pub remote: String,
}

#[derive(Debug, Default, Serialize, PartialEq)]
pub struct Report {
    pub pulled: usize,
    pub pushed: usize,
    pub merged: usize,
    pub conflicts: usize,
    #[serde(skip)]
    pub touched: Vec<PathBuf>,
}

pub struct Ctx<'a> {
    pub root: &'a Path,
    pub remote: &'a GitHub,
    /// 覆盖本地文件前的备份目录
    pub history: &'a Path,
    pub device: &'a str,
}

fn syncable(rel: &str) -> bool {
    let p = Path::new(rel);
    (has_ext(p, &DOC_EXT) || has_ext(p, &IMG_EXT))
        && rel.split('/').all(|s| !crate::library::is_hidden(s) && docio::is_portable(s))
}

fn scan(root: &Path) -> Result<BTreeMap<String, String>> {
    if !root.is_dir() {
        return fail("not_found", "找不到笔记库文件夹，已停止同步");
    }
    let mut out = BTreeMap::new();
    for e in WalkDir::new(root)
        .into_iter()
        .filter_entry(|e| e.depth() == 0 || !e.file_name().to_str().is_none_or(crate::library::is_hidden))
    {
        // 有目录读不到时停止，避免误判为删除
        let e = e.map_err(|_| crate::error::AppError::new("denied", "部分文件夹无法读取，已停止同步"))?;
        if !e.file_type().is_file() || e.metadata().map_or(true, |m| m.len() > MAX_FILE) {
            continue;
        }
        if let Some(rel) = rel_of(root, e.path()).filter(|r| syncable(r)) {
            out.insert(rel, blob_hash(&fs::read(e.path())?));
        }
    }
    Ok(out)
}

fn local_hash(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|b| blob_hash(&b))
}

/// 三方合并文本。二进制或同段冲突返回 None。
fn merge(base: &[u8], local: &[u8], remote: &[u8]) -> Option<Vec<u8>> {
    let (b, _) = docio::decode(base).ok()?;
    let (l, format) = docio::decode(local).ok()?;
    let (r, _) = docio::decode(remote).ok()?;
    diffy::merge(&b, &l, &r).ok().map(|s| docio::encode(&s, &format))
}

/// 大批量删除多半是误操作或磁盘异常，先停下来让用户确认。
fn guard(deleted: usize, total: usize, side: &str) -> Result<()> {
    if deleted > 10 && deleted * 2 > total {
        return fail("mass_delete", format!("{side}一次少了 {deleted} 个文件（共 {total} 个）。确认无误后再继续同步。"));
    }
    Ok(())
}

pub fn pending(root: &Path, state: &State) -> usize {
    let Ok(local) = scan(root) else { return 0 };
    let keys: BTreeSet<&String> = local.keys().chain(state.base.keys()).collect();
    keys.into_iter().filter(|k| local.get(*k) != state.base.get(*k)).count()
}

pub fn run(ctx: &Ctx, state: &mut State, allow_mass_delete: bool) -> Result<Report> {
    let mut last = None;
    for _ in 0..3 {
        match once(ctx, state, allow_mass_delete) {
            // 另一台设备抢先提交，重新读取再合并
            Err(e) if e.kind == "race" => last = Some(e),
            other => return other,
        }
    }
    fail("network", format!("远端持续有新提交，稍后会再试。{}", last.map_or(String::new(), |e| e.message)))
}

fn once(ctx: &Ctx, state: &mut State, allow_mass_delete: bool) -> Result<Report> {
    let remote: Remote = ctx.remote.fetch()?;
    let theirs: BTreeMap<&String, &String> = remote.files.iter().filter(|(k, _)| syncable(k)).collect();
    let local = scan(ctx.root)?;
    let mut report = Report::default();

    // 只差大小写的两个路径在 Windows 上是同一个文件
    let mut folded: BTreeMap<String, &String> = BTreeMap::new();
    for k in local.keys().chain(theirs.keys().copied()) {
        if let Some(other) = folded.insert(k.to_lowercase(), k).filter(|o| *o != k) {
            return fail("case", format!("「{other}」和「{k}」只有大小写不同，请先重命名其中一个"));
        }
    }
    if !allow_mass_delete {
        let total = state.base.len();
        guard(state.base.keys().filter(|k| !local.contains_key(*k)).count(), total, "本机")?;
        guard(state.base.keys().filter(|k| !theirs.contains_key(k)).count(), total, "云端")?;
    }

    let mut push: BTreeMap<String, Option<Vec<u8>>> = BTreeMap::new();
    // 推送成功后才能推进的基准
    let mut after_push: BTreeMap<String, Option<String>> = BTreeMap::new();
    let mut conflicts = BTreeMap::new();
    let keys: BTreeSet<String> =
        local.keys().chain(theirs.keys().copied()).chain(state.base.keys()).cloned().collect();

    for rel in keys {
        let path = join_rel(ctx.root, &rel);
        let (l, r, b) = (local.get(&rel), theirs.get(&rel).copied(), state.base.get(&rel));
        if l == r {
            match l {
                Some(h) => state.base.insert(rel, h.clone()),
                None => state.base.remove(&rel),
            };
            continue;
        }
        let pull = r != b && (l == b || l.is_none());
        let upload = !pull && l != b && (r == b || r.is_none());
        if pull {
            // 下载期间用户又保存了新内容，留到下一轮
            let bytes = r.map(|h| ctx.remote.blob(h)).transpose()?;
            if local_hash(&path).as_ref() != l {
                continue;
            }
            match (r, bytes) {
                (Some(h), Some(bytes)) => {
                    replace(ctx, &rel, &path, &bytes)?;
                    state.base.insert(rel, h.clone());
                }
                _ => {
                    store::snapshot(ctx.history, &path);
                    if crate::recycle(&path).is_err() {
                        fs::remove_file(&path)?;
                    }
                    state.base.remove(&rel);
                }
            }
            report.pulled += 1;
            report.touched.push(path);
        } else if upload {
            match l {
                Some(_) => {
                    let bytes = fs::read(&path)?;
                    after_push.insert(rel.clone(), Some(blob_hash(&bytes)));
                    push.insert(rel, Some(bytes));
                }
                None => {
                    after_push.insert(rel.clone(), None);
                    push.insert(rel, None);
                }
            }
            report.pushed += 1;
        } else if let (Some(lh), Some(rh)) = (l, r) {
            let mine = fs::read(&path)?;
            let other = ctx.remote.blob(rh)?;
            // 首次绑定没有共同基准，不猜测，直接交给用户
            let merged = match b {
                Some(b) => ctx.remote.blob(b).ok().and_then(|base| merge(&base, &mine, &other)),
                None => None,
            };
            match merged {
                Some(bytes) if blob_hash(&mine) == *lh && local_hash(&path).as_ref() == Some(lh) => {
                    replace(ctx, &rel, &path, &bytes)?;
                    let hash = blob_hash(&bytes);
                    // 合并结果已包含远端改动，即使随后推送失败也不会丢
                    state.base.insert(rel.clone(), rh.clone());
                    report.touched.push(path);
                    report.merged += 1;
                    if hash != *rh {
                        after_push.insert(rel.clone(), Some(hash));
                        push.insert(rel, Some(bytes));
                    }
                }
                Some(_) => {}
                None => {
                    conflicts.insert(rel, Conflict { local: lh.clone(), remote: rh.clone() });
                }
            }
        }
    }
    report.conflicts = conflicts.len();
    state.conflicts = conflicts;

    if !push.is_empty() {
        let names: Vec<&str> = push.keys().map(|k| k.rsplit('/').next().unwrap_or(k)).collect();
        let message = match names[..] {
            [one] => format!("{}：{one}", ctx.device),
            _ => format!("{}：更新 {} 个文件", ctx.device, names.len()),
        };
        ctx.remote.push(&remote, &push, &message)?;
        for (rel, hash) in after_push {
            match hash {
                Some(h) => state.base.insert(rel, h),
                None => state.base.remove(&rel),
            };
        }
    }
    state.last_sync = store::now_ms();
    Ok(report)
}

fn replace(ctx: &Ctx, rel: &str, path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
        // 目录若是指向库外的链接，不跟随
        if !fs::canonicalize(dir)?.starts_with(fs::canonicalize(ctx.root)?) {
            return fail("denied", format!("「{rel}」所在文件夹指向笔记库之外，已停止同步"));
        }
    }
    store::snapshot(ctx.history, path);
    docio::write_atomic(path, bytes)
}

#[derive(Debug, Serialize)]
pub struct Versions {
    pub local: String,
    pub remote: String,
}

pub fn versions(ctx: &Ctx, state: &State, rel: &str) -> Result<Versions> {
    let Some(c) = state.conflicts.get(rel) else { return fail("not_found", "这个冲突已经处理") };
    let show = |b: Vec<u8>| docio::decode(&b).map_or("（图片或其他非文本内容）".to_string(), |d| d.0);
    Ok(Versions { local: show(fs::read(join_rel(ctx.root, rel))?), remote: show(ctx.remote.blob(&c.remote)?) })
}

/// 把远端版本记为基准，下一轮同步自然会上传用户选定的内容。
pub fn resolve(ctx: &Ctx, state: &mut State, rel: &str, choice: &str, text: Option<String>) -> Result<Vec<PathBuf>> {
    let Some(c) = state.conflicts.get(rel).cloned() else { return fail("not_found", "这个冲突已经处理") };
    let path = join_rel(ctx.root, rel);
    let mut touched = vec![path.clone()];
    match choice {
        "local" => {}
        "remote" => replace(ctx, rel, &path, &ctx.remote.blob(&c.remote)?)?,
        "both" => {
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("笔记");
            let ext = path.extension().and_then(|s| s.to_str()).unwrap_or("md");
            let copy = docio::unique(path.parent().unwrap_or(ctx.root), &format!("{stem} (云端副本)"), ext);
            docio::write_atomic(&copy, &ctx.remote.blob(&c.remote)?)?;
            touched.push(copy);
        }
        "merged" => {
            let format = docio::read(&path).map(|d| d.format).unwrap_or_default();
            replace(ctx, rel, &path, &docio::encode(&text.unwrap_or_default(), &format))?;
        }
        _ => return fail("data", "未知的处理方式"),
    }
    state.base.insert(rel.to_owned(), c.remote);
    state.conflicts.remove(rel);
    Ok(touched)
}

#[cfg(test)]
#[path = "sync_tests.rs"]
mod tests;

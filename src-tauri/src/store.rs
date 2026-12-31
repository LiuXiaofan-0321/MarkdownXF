//! 应用数据：界面状态、授权记录、恢复草稿与版本历史。全部放在系统的应用数据目录。
use crate::docio::{blob_hash, write_atomic};
use crate::error::Result;
use serde::{de::DeserializeOwned, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const KEEP: usize = 60;
const GAP_MS: u64 = 5 * 60 * 1000;

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub fn load<T: DeserializeOwned + Default>(path: &Path) -> T {
    fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn store<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    write_atomic(path, &serde_json::to_vec(value)?)
}

pub fn key(path: &Path) -> String {
    // iOS 更新应用后会换掉容器目录，编号只取容器内的部分，版本历史和同步记录才接得上
    #[cfg(target_os = "ios")]
    let path = std::env::var_os("HOME").and_then(|h| path.strip_prefix(h).ok()).unwrap_or(path);
    let s = path.to_string_lossy();
    blob_hash(if cfg!(windows) { s.to_lowercase() } else { s.into_owned() }.as_bytes())[..20].to_string()
}

#[derive(Debug, Serialize)]
pub struct Version {
    pub id: String,
    pub time: u64,
    pub size: u64,
}

fn dir_of(history: &Path, path: &Path) -> PathBuf {
    history.join(key(path))
}

pub fn versions(history: &Path, path: &Path) -> Vec<Version> {
    let mut list: Vec<Version> = fs::read_dir(dir_of(history, path))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let id = e.file_name().to_str()?.to_owned();
            Some(Version { time: id.split('-').next()?.parse().ok()?, size: e.metadata().ok()?.len(), id })
        })
        .collect();
    list.sort_by_key(|v| std::cmp::Reverse(v.time));
    list
}

/// 覆盖前保留旧内容。连续自动保存时每五分钟留一份，内容相同不重复保存。
pub fn snapshot(history: &Path, path: &Path) {
    save_snapshot(history, path, 0);
}

pub fn snapshot_spaced(history: &Path, path: &Path) {
    save_snapshot(history, path, GAP_MS);
}

fn save_snapshot(history: &Path, path: &Path, gap: u64) {
    let Ok(bytes) = fs::read(path) else { return };
    if bytes.is_empty() {
        return;
    }
    let hash = &blob_hash(&bytes)[..12];
    let list = versions(history, path);
    let now = now_ms();
    if list.first().is_some_and(|v| v.id.ends_with(hash) || now.saturating_sub(v.time) < gap) {
        return;
    }
    let dir = dir_of(history, path);
    if fs::create_dir_all(&dir).is_ok() && fs::write(dir.join(format!("{now}-{hash}")), bytes).is_ok() {
        for old in list.iter().skip(KEEP - 1) {
            let _ = fs::remove_file(dir.join(&old.id));
        }
    }
}

pub fn read_version(history: &Path, path: &Path, id: &str) -> Result<Vec<u8>> {
    let safe = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !safe {
        return crate::error::fail("not_found", "找不到这个版本");
    }
    Ok(fs::read(dir_of(history, path).join(id))?)
}

/// 重命名后历史跟着走。
pub fn move_history(history: &Path, from: &Path, to: &Path) {
    let _ = fs::rename(dir_of(history, from), dir_of(history, to));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_spaced_versions() {
        let tmp = tempfile::tempdir().unwrap();
        let (history, file) = (tmp.path().join("h"), tmp.path().join("a.md"));
        fs::write(&file, "one").unwrap();
        snapshot(&history, &file);
        snapshot(&history, &file);
        assert_eq!(versions(&history, &file).len(), 1);
        fs::write(&file, "two").unwrap();
        snapshot_spaced(&history, &file);
        assert_eq!(versions(&history, &file).len(), 1, "五分钟内只留一份");
        std::thread::sleep(std::time::Duration::from_millis(3));
        snapshot(&history, &file);
        let list = versions(&history, &file);
        assert_eq!(list.len(), 2);
        assert_eq!(read_version(&history, &file, &list[0].id).unwrap(), b"two");
        assert!(read_version(&history, &file, "../x").is_err());
    }
}

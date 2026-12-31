//! 文稿读写：编码识别、换行保留、原子替换。
use crate::error::{fail, Result};
use encoding_rs::{Encoding, GB18030, UTF_16BE, UTF_16LE, UTF_8};
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const MAX_DOC: u64 = 20 * 1024 * 1024;
pub const DOC_EXT: [&str; 10] = ["md", "markdown", "mdown", "mkd", "mkdn", "mdwn", "mdx", "qmd", "rmd", "txt"];
/// 打开项目文件夹时只列 Markdown，避免把 requirements.txt 之类也当成笔记。
pub const MD_EXT: &[&str] = DOC_EXT.split_at(9).0;
pub const IMG_EXT: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"];

/// 写回时需要还原的文件格式。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Format {
    pub encoding: String,
    pub bom: bool,
    pub eol: String,
}

impl Default for Format {
    fn default() -> Self {
        Self { encoding: "UTF-8".into(), bom: false, eol: "\n".into() }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Doc {
    pub path: PathBuf,
    pub text: String,
    pub format: Format,
    pub hash: String,
    pub modified: u64,
    pub readonly: bool,
}

pub fn has_ext(path: &Path, list: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| list.contains(&e.to_ascii_lowercase().as_str()))
}

/// 与 Git blob 相同的摘要，本地校验和 GitHub 同步共用一套标识。
pub fn blob_hash(bytes: &[u8]) -> String {
    let mut h = Sha1::new();
    h.update(format!("blob {}\0", bytes.len()));
    h.update(bytes);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

pub fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

pub fn decode(bytes: &[u8]) -> Result<(String, Format)> {
    let (encoding, skip): (&'static Encoding, usize) = match Encoding::for_bom(bytes) {
        Some((enc, n)) => (enc, n),
        None if std::str::from_utf8(bytes).is_ok() => (UTF_8, 0),
        None => (GB18030, 0),
    };
    let body = &bytes[skip..];
    let (text, bad) = encoding.decode_without_bom_handling(body);
    if bad || text.contains('\0') {
        return fail("encoding", "无法识别这个文件的文字编码，它可能不是文本文件");
    }
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    let eol = if crlf > lf { "\r\n" } else { "\n" };
    let text = if crlf > 0 || text.contains('\r') {
        text.replace("\r\n", "\n").replace('\r', "\n")
    } else {
        text.into_owned()
    };
    Ok((text, Format { encoding: encoding.name().into(), bom: skip > 0, eol: eol.into() }))
}

pub fn encode(text: &str, format: &Format) -> Vec<u8> {
    let body = if format.eol == "\r\n" { text.replace('\n', "\r\n") } else { text.to_owned() };
    let mut out = Vec::with_capacity(body.len() + 3);
    match Encoding::for_label(format.encoding.as_bytes()).unwrap_or(UTF_8) {
        e if e == UTF_16LE || e == UTF_16BE => {
            let little = e == UTF_16LE;
            let units = format.bom.then_some(0xFEFF).into_iter().chain(body.encode_utf16());
            for u in units {
                out.extend(if little { u.to_le_bytes() } else { u.to_be_bytes() });
            }
        }
        e => {
            if format.bom && e == UTF_8 {
                out.extend([0xEF, 0xBB, 0xBF]);
            }
            out.extend_from_slice(&e.encode(&body).0);
        }
    }
    out
}

pub fn read(path: &Path) -> Result<Doc> {
    let meta = fs::metadata(path)?;
    if !meta.is_file() {
        return fail("type", "这不是一个可以打开的文件");
    }
    if meta.len() > MAX_DOC {
        return fail("large", "文件超过 20 MB，暂不支持打开");
    }
    let bytes = fs::read(path)?;
    let (text, format) = decode(&bytes)?;
    Ok(Doc {
        path: path.to_owned(),
        text,
        format,
        hash: blob_hash(&bytes),
        modified: modified_ms(&meta),
        readonly: meta.permissions().readonly(),
    })
}

/// 同目录临时文件 → 落盘 → 替换，任何一步失败都保留原文件。
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    // 指向链接时改写真实文件，保留链接本身
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_owned());
    let dir = target.parent().unwrap_or(Path::new("."));
    let old = fs::metadata(&target).ok();
    if old.as_ref().is_some_and(|m| m.permissions().readonly()) {
        return fail("denied", "文件是只读的，可以用「另存为」保存一份副本");
    }
    let mut tmp = match tempfile::Builder::new().prefix(".mdxf-").suffix(".tmp").tempfile_in(dir) {
        Ok(tmp) => tmp,
        // 目录不允许新建文件但文件本身可写
        Err(_) if old.is_some() => {
            let mut f = fs::OpenOptions::new().write(true).truncate(true).open(&target)?;
            f.write_all(bytes)?;
            f.sync_all()?;
            return Ok(());
        }
        Err(e) => return Err(e.into()),
    };
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = old.map_or(0o644, |m| m.permissions().mode());
        let _ = fs::set_permissions(tmp.path(), fs::Permissions::from_mode(mode));
    }
    tmp.persist(&target).map_err(|e| e.error)?;
    Ok(())
}

/// `expected` 是上次读到的摘要。磁盘内容已变化时返回 `conflict`，不写入。
pub fn save(path: &Path, text: &str, format: &Format, expected: Option<&str>) -> Result<Doc> {
    if let Some(expected) = expected {
        match fs::read(path) {
            Ok(now) if blob_hash(&now) != expected => {
                return fail("conflict", "文件已被其他程序修改");
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.into()),
            _ => {}
        }
    }
    let bytes = encode(text, format);
    let hash = blob_hash(&bytes);
    if expected != Some(hash.as_str()) || !path.exists() {
        write_atomic(path, &bytes)?;
    }
    let meta = fs::metadata(path)?;
    Ok(Doc {
        path: path.to_owned(),
        text: String::new(),
        format: format.clone(),
        hash,
        modified: modified_ms(&meta),
        readonly: false,
    })
}

/// 清理成 Windows 也能接受的文件名。
pub fn clean_name(name: &str) -> String {
    let s: String = name
        .chars()
        .map(|c| if c.is_control() || r#"\/:*?"<>|"#.contains(c) { ' ' } else { c })
        .collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let s: String = s.trim_matches(|c: char| c == '.' || c == ' ').chars().take(80).collect();
    let s = s.trim_end_matches(['.', ' ']).to_string();
    match () {
        _ if s.is_empty() => "未命名笔记".into(),
        _ if is_device(&s) => format!("{s}_"),
        _ => s,
    }
}

/// CON、COM1 等在 Windows 上是设备名，带扩展名也一样。
fn is_device(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
}

/// 每个平台都能原样存下的文件名。
pub fn is_portable(name: &str) -> bool {
    !name.is_empty()
        && !name.ends_with(['.', ' '])
        && !name.chars().any(|c| c.is_control() || r#"\/:*?"<>|"#.contains(c))
        && !is_device(name)
}

/// 同名时追加序号。
pub fn unique(dir: &Path, stem: &str, ext: &str) -> PathBuf {
    let first = dir.join(format!("{stem}.{ext}"));
    if !first.exists() {
        return first;
    }
    (2..).map(|i| dir.join(format!("{stem} {i}.{ext}"))).find(|p| !p.exists()).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_bytes() {
        let gbk = GB18030.encode("# 标题\r\n中文内容\r\n").0.into_owned();
        let mut utf16 = vec![0xFF, 0xFE];
        utf16.extend("# 你好\n🌊".encode_utf16().flat_map(u16::to_le_bytes));
        let samples: Vec<Vec<u8>> = vec![
            b"".to_vec(),
            "# 你好\n\n- [ ] 🌊 e\u{301}\n".into(),
            "\u{feff}# BOM\r\n\r\n结尾无换行".into(),
            gbk,
            utf16,
        ];
        for bytes in samples {
            let (text, format) = decode(&bytes).unwrap();
            assert!(!text.contains('\r'));
            assert_eq!(encode(&text, &format), bytes, "{format:?}");
        }
    }

    #[test]
    fn rejects_binary() {
        assert_eq!(decode(b"\x89PNG\0\0\0").unwrap_err().kind, "encoding");
    }

    #[test]
    fn detects_external_edits() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        fs::write(&path, "one").unwrap();
        let doc = read(&path).unwrap();
        fs::write(&path, "changed elsewhere").unwrap();
        let err = save(&path, "mine", &doc.format, Some(&doc.hash)).unwrap_err();
        assert_eq!(err.kind, "conflict");
        assert_eq!(fs::read_to_string(&path).unwrap(), "changed elsewhere");
        save(&path, "mine", &doc.format, None).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "mine");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1, "临时文件应已清理");
    }

    #[test]
    fn hash_matches_git() {
        assert_eq!(blob_hash(b"hello\n"), "ce013625030ba8dba906f756967f9e9ca394464a");
    }

    #[test]
    fn names_are_safe() {
        assert_eq!(clean_name("  a/b:c?  "), "a b c");
        assert_eq!(clean_name("con"), "con_");
        assert_eq!(clean_name("COM1.notes"), "COM1.notes_");
        assert_eq!(clean_name("..."), "未命名笔记");
    }
}

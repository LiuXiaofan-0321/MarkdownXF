use serde::Serialize;

/// 传给界面的错误。`kind` 供程序判断，`message` 直接显示给用户。
#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    pub kind: &'static str,
    pub message: String,
}

pub type Result<T> = std::result::Result<T, AppError>;

impl AppError {
    pub fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self { kind, message: message.into() }
    }
}

pub fn fail<T>(kind: &'static str, message: impl Into<String>) -> Result<T> {
    Err(AppError::new(kind, message))
}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        use std::io::ErrorKind::*;
        match e.kind() {
            NotFound => Self::new("not_found", "找不到这个文件，它可能已被移动或删除"),
            PermissionDenied => Self::new("denied", "没有权限访问，文件可能是只读的或正被其他程序占用"),
            AlreadyExists => Self::new("exists", "同名文件已存在"),
            StorageFull => Self::new("full", "磁盘空间不足"),
            _ => Self::new("io", format!("文件操作失败：{e}")),
        }
    }
}

impl From<serde_json::Error> for AppError {
    fn from(e: serde_json::Error) -> Self {
        Self::new("data", format!("数据格式有误：{e}"))
    }
}

impl From<reqwest::Error> for AppError {
    fn from(e: reqwest::Error) -> Self {
        // without_url：错误信息里不带请求地址
        let e = e.without_url();
        if e.is_timeout() {
            Self::new("offline", "连接 GitHub 超时")
        } else if e.is_connect() || e.is_request() {
            Self::new("offline", "无法连接 GitHub，请检查网络")
        } else {
            Self::new("network", format!("网络请求失败：{e}"))
        }
    }
}

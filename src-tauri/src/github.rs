//! GitHub Git Database API 的最小客户端。令牌只存在于这一层。
use crate::error::{fail, AppError, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use reqwest::blocking::{Client, RequestBuilder, Response};
use reqwest::{Method, StatusCode};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::time::Duration;

pub struct GitHub {
    http: Client,
    api: String,
    repo: String,
    branch: String,
    token: String,
}

pub struct Remote {
    pub head: String,
    pub tree: String,
    /// 路径 → blob 摘要
    pub files: BTreeMap<String, String>,
}

fn text(v: &Value, key: &str) -> Result<String> {
    v[key].as_str().map(str::to_owned).ok_or_else(|| AppError::new("network", "GitHub 返回的数据不完整"))
}

fn segment(s: &str) -> String {
    s.split('/')
        .map(|p| {
            p.bytes()
                .map(|b| match b {
                    b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                    _ => format!("%{b:02X}"),
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// 接受 `owner/name` 或仓库网址。
pub fn parse_repo(input: &str) -> Result<String> {
    let s = input.trim().trim_end_matches('/').trim_end_matches(".git");
    let s = s.strip_prefix("https://github.com/").or_else(|| s.strip_prefix("git@github.com:")).unwrap_or(s);
    let ok = |p: &str| {
        !p.is_empty() && p != "." && p != ".." && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
    };
    match s.split('/').collect::<Vec<_>>()[..] {
        [owner, name] if ok(owner) && ok(name) => Ok(format!("{owner}/{name}")),
        _ => fail("repo", "仓库格式应为 用户名/仓库名"),
    }
}

impl GitHub {
    pub fn new(api: &str, repo: &str, branch: &str, token: &str) -> Result<Self> {
        let http = Client::builder()
            .user_agent("MarkdownXF")
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(60))
            .build()?;
        Ok(Self { http, api: api.into(), repo: repo.into(), branch: branch.into(), token: token.into() })
    }

    fn req(&self, method: Method, path: &str) -> RequestBuilder {
        self.http
            .request(method, format!("{}/repos/{}{path}", self.api, self.repo))
            .bearer_auth(&self.token)
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
    }

    fn check(res: Response) -> Result<Value> {
        let status = res.status();
        if status.is_success() {
            return Ok(res.json()?);
        }
        let limited = res.headers().get("x-ratelimit-remaining").is_some_and(|v| v == "0")
            || res.headers().contains_key("retry-after");
        let detail = res.json::<Value>().ok().and_then(|v| v["message"].as_str().map(str::to_owned)).unwrap_or_default();
        match status {
            StatusCode::UNAUTHORIZED => fail("auth", "访问令牌无效或已过期，请重新填写"),
            StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS if limited => {
                fail("limited", "请求过于频繁，GitHub 要求稍后再试")
            }
            StatusCode::FORBIDDEN => fail("auth", "令牌没有这个仓库的 Contents 读写权限"),
            StatusCode::NOT_FOUND => fail("missing", "找不到仓库或分支，请检查名称和令牌的仓库范围"),
            StatusCode::CONFLICT => fail("empty", detail),
            StatusCode::UNPROCESSABLE_ENTITY => fail("race", detail),
            s => fail("network", format!("GitHub 返回 {}：{detail}", s.as_u16())),
        }
    }

    /// 返回默认分支与是否私有，用于绑定前核对。
    pub fn info(&self) -> Result<(String, bool)> {
        let v = Self::check(self.req(Method::GET, "").send()?)?;
        if v["permissions"]["push"].as_bool() == Some(false) {
            return fail("auth", "令牌对这个仓库只有读取权限");
        }
        Ok((text(&v, "default_branch")?, v["private"].as_bool().unwrap_or(false)))
    }

    pub fn fetch(&self) -> Result<Remote> {
        let path = format!("/git/ref/heads/{}", segment(&self.branch));
        let head = match Self::check(self.req(Method::GET, &path).send()?) {
            Ok(v) => text(&v["object"], "sha")?,
            Err(e) if e.kind == "empty" => {
                // 全新空仓库没有任何提交，先放一个占位文件建立分支
                let body = json!({ "message": "初始化笔记库", "content": "", "branch": self.branch });
                let v = Self::check(self.req(Method::PUT, "/contents/.gitkeep").json(&body).send()?)?;
                text(&v["commit"], "sha")?
            }
            Err(e) => return Err(e),
        };
        let commit = Self::check(self.req(Method::GET, &format!("/git/commits/{head}")).send()?)?;
        let tree = text(&commit["tree"], "sha")?;
        let mut files = BTreeMap::new();
        self.walk(&tree, "", true, &mut files)?;
        Ok(Remote { head, tree, files })
    }

    fn walk(&self, sha: &str, prefix: &str, recursive: bool, out: &mut BTreeMap<String, String>) -> Result<()> {
        let query = if recursive { "?recursive=1" } else { "" };
        let v = Self::check(self.req(Method::GET, &format!("/git/trees/{sha}{query}")).send()?)?;
        if v["truncated"].as_bool() == Some(true) {
            if recursive {
                // 目录树过大时逐层读取，绝不把缺失的条目当成删除
                return self.walk(sha, prefix, false, out);
            }
            return fail("large", "仓库目录过大，无法完整读取，已停止同步");
        }
        for item in v["tree"].as_array().into_iter().flatten() {
            let path = format!("{prefix}{}", text(item, "path")?);
            match (item["type"].as_str(), item["mode"].as_str()) {
                (Some("blob"), Some("100644" | "100755")) => {
                    out.insert(path, text(item, "sha")?);
                }
                (Some("tree"), _) if !recursive => self.walk(&text(item, "sha")?, &format!("{path}/"), true, out)?,
                _ => {} // 符号链接与子模块不参与同步
            }
        }
        Ok(())
    }

    pub fn blob(&self, sha: &str) -> Result<Vec<u8>> {
        let v = Self::check(self.req(Method::GET, &format!("/git/blobs/{sha}")).send()?)?;
        let raw: String = text(&v, "content")?.split_whitespace().collect();
        B64.decode(raw).map_err(|_| AppError::new("network", "GitHub 返回的文件内容不完整"))
    }

    /// 一次提交一批改动。`None` 表示删除。远端分支已前进时返回 `race`，从不强推。
    pub fn push(&self, base: &Remote, changes: &BTreeMap<String, Option<Vec<u8>>>, message: &str) -> Result<String> {
        let mut tree = Vec::new();
        for (path, content) in changes {
            let sha = match content {
                Some(bytes) => {
                    let body = json!({ "content": B64.encode(bytes), "encoding": "base64" });
                    let v = Self::check(self.req(Method::POST, "/git/blobs").json(&body).send()?)?;
                    Value::String(text(&v, "sha")?)
                }
                None => Value::Null,
            };
            tree.push(json!({ "path": path, "mode": "100644", "type": "blob", "sha": sha }));
        }
        let body = json!({ "base_tree": base.tree, "tree": tree });
        let tree = text(&Self::check(self.req(Method::POST, "/git/trees").json(&body).send()?)?, "sha")?;
        let body = json!({ "message": message, "tree": tree, "parents": [base.head] });
        let commit = text(&Self::check(self.req(Method::POST, "/git/commits").json(&body).send()?)?, "sha")?;
        let path = format!("/git/refs/heads/{}", segment(&self.branch));
        let body = json!({ "sha": commit, "force": false });
        Self::check(self.req(Method::PATCH, &path).json(&body).send()?)?;
        Ok(commit)
    }
}

use super::*;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

/// 内存中的 GitHub：真实的 blob 摘要、目录树、提交和非快进检查。
#[derive(Default)]
struct Hub {
    blobs: BTreeMap<String, Vec<u8>>,
    trees: BTreeMap<String, BTreeMap<String, String>>,
    commits: BTreeMap<String, (String, Option<String>)>,
    head: Option<String>,
    race: Option<(String, String)>,
}

impl Hub {
    fn tree(&mut self, files: BTreeMap<String, String>) -> String {
        let sha = blob_hash(format!("{files:?}").as_bytes());
        self.trees.insert(sha.clone(), files);
        sha
    }
    fn commit(&mut self, tree: String, parent: Option<String>) -> String {
        let sha = blob_hash(format!("{tree}{parent:?}{}", self.commits.len()).as_bytes());
        self.commits.insert(sha.clone(), (tree, parent));
        sha
    }
    fn files(&self) -> BTreeMap<String, String> {
        self.head.as_ref().map_or(Default::default(), |h| self.trees[&self.commits[h].0].clone())
    }
    /// 模拟另一台设备直接提交
    fn put(&mut self, path: &str, text: Option<&str>) {
        let mut files = self.files();
        match text {
            Some(t) => {
                let sha = blob_hash(t.as_bytes());
                self.blobs.insert(sha.clone(), t.into());
                files.insert(path.into(), sha);
            }
            None => {
                files.remove(path);
            }
        }
        let tree = self.tree(files);
        self.head = Some(self.commit(tree, self.head.clone()));
    }
    fn read(&self, path: &str) -> Option<String> {
        self.files().get(path).map(|s| String::from_utf8(self.blobs[s].clone()).unwrap())
    }
    fn handle(&mut self, method: &str, url: &str, body: Value) -> (u16, Value) {
        let path = url.strip_prefix("/repos/me/notes").unwrap().split('?').next().unwrap();
        let last = path.rsplit('/').next().unwrap();
        match (method, path) {
            ("GET", "/git/ref/heads/main") => match &self.head {
                Some(h) => (200, json!({"object": {"sha": h}})),
                None => (409, json!({"message": "Git Repository is empty."})),
            },
            ("PUT", "/contents/.gitkeep") => {
                self.put(".gitkeep", Some(""));
                (201, json!({"commit": {"sha": self.head}}))
            }
            ("GET", p) if p.starts_with("/git/commits/") => (200, json!({"tree": {"sha": self.commits[last].0}})),
            ("GET", p) if p.starts_with("/git/trees/") => {
                let items: Vec<Value> = self.trees[last]
                    .iter()
                    .map(|(p, s)| json!({"path": p, "mode": "100644", "type": "blob", "sha": s}))
                    .collect();
                (200, json!({"tree": items, "truncated": false}))
            }
            ("GET", p) if p.starts_with("/git/blobs/") => {
                (200, json!({"content": B64.encode(&self.blobs[last]), "encoding": "base64"}))
            }
            ("POST", "/git/blobs") => {
                let bytes = B64.decode(body["content"].as_str().unwrap()).unwrap();
                let sha = blob_hash(&bytes);
                self.blobs.insert(sha.clone(), bytes);
                (201, json!({"sha": sha}))
            }
            ("POST", "/git/trees") => {
                let mut files = self.trees[body["base_tree"].as_str().unwrap()].clone();
                for item in body["tree"].as_array().unwrap() {
                    let path = item["path"].as_str().unwrap().to_string();
                    match item["sha"].as_str() {
                        Some(sha) => files.insert(path, sha.into()),
                        None => files.remove(&path),
                    };
                }
                (201, json!({"sha": self.tree(files)}))
            }
            ("POST", "/git/commits") => {
                let parent = body["parents"][0].as_str().unwrap().to_string();
                (201, json!({"sha": self.commit(body["tree"].as_str().unwrap().into(), Some(parent))}))
            }
            ("PATCH", "/git/refs/heads/main") => {
                assert_eq!(body["force"], false);
                if let Some((p, t)) = self.race.take() {
                    self.put(&p, Some(&t));
                }
                let sha = body["sha"].as_str().unwrap();
                if self.commits[sha].1 != self.head {
                    return (422, json!({"message": "Update is not a fast forward"}));
                }
                self.head = Some(sha.into());
                (200, json!({}))
            }
            other => panic!("未实现的接口 {other:?}"),
        }
    }
}

struct Lab {
    hub: Arc<Mutex<Hub>>,
    gh: GitHub,
    tmp: tempfile::TempDir,
}

impl Lab {
    fn new() -> Self {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let api = format!("http://{}", server.server_addr());
        let hub = Arc::new(Mutex::new(Hub::default()));
        let shared = hub.clone();
        std::thread::spawn(move || {
            for mut req in server.incoming_requests() {
                let mut raw = String::new();
                req.as_reader().read_to_string(&mut raw).unwrap();
                let body = serde_json::from_str(&raw).unwrap_or(Value::Null);
                let (code, out) = shared.lock().unwrap().handle(req.method().as_str(), req.url(), body);
                let _ = req.respond(tiny_http::Response::from_string(out.to_string()).with_status_code(code));
            }
        });
        let gh = GitHub::new(&api, "me/notes", "main", "t").unwrap();
        Self { hub, gh, tmp: tempfile::tempdir().unwrap() }
    }
    fn device(&self, name: &str) -> Device<'_> {
        let root = self.tmp.path().join(name);
        fs::create_dir_all(&root).unwrap();
        Device { lab: self, root, history: self.tmp.path().join(format!("{name}-history")), state: State::default() }
    }
}

struct Device<'a> {
    lab: &'a Lab,
    root: PathBuf,
    history: PathBuf,
    state: State,
}

impl Device<'_> {
    fn write(&self, rel: &str, text: &str) {
        let p = self.root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }
    fn read(&self, rel: &str) -> String {
        fs::read_to_string(self.root.join(rel)).unwrap()
    }
    fn sync(&mut self) -> Result<Report> {
        let ctx = Ctx { root: &self.root, remote: &self.lab.gh, history: &self.history, device: "测试机" };
        run(&ctx, &mut self.state, false)
    }
    fn resolve(&mut self, rel: &str, choice: &str, text: Option<&str>) {
        let ctx = Ctx { root: &self.root, remote: &self.lab.gh, history: &self.history, device: "测试机" };
        resolve(&ctx, &mut self.state, rel, choice, text.map(Into::into)).unwrap();
    }
}

const NOTE: &str = "# 露营\n\n周六集合。\n\n带帐篷。\n\n带咖啡。\n";

#[test]
fn two_devices_converge() {
    let lab = Lab::new();
    let (mut pc, mut phone) = (lab.device("pc"), lab.device("phone"));
    pc.write("旅行/露营.md", NOTE);
    pc.write(".secret/a.md", "不应上传");
    pc.write("脚本.exe", "不应上传");
    let r = pc.sync().unwrap();
    assert_eq!((r.pushed, r.pulled), (1, 0));
    assert_eq!(phone.sync().unwrap().pulled, 1);
    assert_eq!(phone.read("旅行/露营.md"), NOTE);
    assert_eq!(lab.hub.lock().unwrap().files().keys().cloned().collect::<Vec<_>>(), [".gitkeep", "旅行/露营.md"]);

    // 不同段落自动合并
    pc.write("旅行/露营.md", &NOTE.replace("周六集合", "周六 6 点集合"));
    phone.write("旅行/露营.md", &NOTE.replace("带咖啡", "带手冲咖啡"));
    phone.sync().unwrap();
    assert_eq!(pc.sync().unwrap().merged, 1);
    phone.sync().unwrap();
    assert_eq!(pc.read("旅行/露营.md"), "# 露营\n\n周六 6 点集合。\n\n带帐篷。\n\n带手冲咖啡。\n");
    assert_eq!(pc.read("旅行/露营.md"), phone.read("旅行/露营.md"));

    // 删除可以传播，没有变化时不产生空提交
    fs::remove_file(phone.root.join("旅行/露营.md")).unwrap();
    phone.sync().unwrap();
    pc.sync().unwrap();
    assert!(!pc.root.join("旅行/露营.md").exists());
    let commits = lab.hub.lock().unwrap().commits.len();
    assert_eq!(pc.sync().unwrap(), Report::default());
    assert_eq!(lab.hub.lock().unwrap().commits.len(), commits);
}

#[test]
fn same_paragraph_keeps_both_until_resolved() {
    for (choice, text, expect) in [
        ("local", None, "周六 6 点集合"),
        ("remote", None, "周六 8 点集合"),
        ("both", None, "周六 6 点集合"),
        ("merged", Some("周六 7 点集合"), "周六 7 点集合"),
    ] {
        let lab = Lab::new();
        let mut pc = lab.device("pc");
        pc.write("a.md", NOTE);
        pc.sync().unwrap();
        lab.hub.lock().unwrap().put("a.md", Some(&NOTE.replace("周六集合", "周六 8 点集合")));
        pc.write("a.md", &NOTE.replace("周六集合", "周六 6 点集合"));
        pc.write("b.md", "其他文件照常同步");
        let r = pc.sync().unwrap();
        assert_eq!((r.conflicts, r.pushed), (1, 1));
        assert!(pc.read("a.md").contains("6 点"), "解决前不动本机内容");
        assert!(lab.hub.lock().unwrap().read("a.md").unwrap().contains("8 点"));
        pc.resolve("a.md", choice, text);
        assert_eq!(pc.sync().unwrap().conflicts, 0);
        assert!(pc.read("a.md").contains(expect));
        assert!(lab.hub.lock().unwrap().read("a.md").unwrap().contains(expect));
        if choice == "both" {
            assert!(lab.hub.lock().unwrap().read("a (云端副本).md").unwrap().contains("8 点"));
        }
    }
}

#[test]
fn edit_beats_delete() {
    let lab = Lab::new();
    let mut pc = lab.device("pc");
    pc.write("a.md", "一");
    pc.write("b.md", "一");
    pc.sync().unwrap();
    lab.hub.lock().unwrap().put("a.md", None);
    pc.write("a.md", "本机修改");
    lab.hub.lock().unwrap().put("b.md", Some("云端修改"));
    fs::remove_file(pc.root.join("b.md")).unwrap();
    pc.sync().unwrap();
    assert_eq!(lab.hub.lock().unwrap().read("a.md").unwrap(), "本机修改");
    assert_eq!(pc.read("b.md"), "云端修改");
}

#[test]
fn first_binding_never_overwrites() {
    let lab = Lab::new();
    lab.hub.lock().unwrap().put("a.md", Some("云端已有"));
    let mut pc = lab.device("pc");
    pc.write("a.md", "本机已有");
    assert_eq!(pc.sync().unwrap().conflicts, 1);
    assert_eq!(pc.read("a.md"), "本机已有");
}

#[test]
fn retries_when_another_device_wins_the_race() {
    let lab = Lab::new();
    let mut pc = lab.device("pc");
    pc.write("a.md", "一");
    pc.sync().unwrap();
    lab.hub.lock().unwrap().race = Some(("other.md".into(), "抢先提交".into()));
    pc.write("a.md", "二");
    pc.sync().unwrap();
    let hub = lab.hub.lock().unwrap();
    assert_eq!(hub.read("a.md").unwrap(), "二");
    assert_eq!(hub.read("other.md").unwrap(), "抢先提交");
}

#[test]
fn refuses_mass_deletion_and_unsafe_paths() {
    let lab = Lab::new();
    let mut pc = lab.device("pc");
    for i in 0..12 {
        pc.write(&format!("{i}.md"), "x");
    }
    pc.sync().unwrap();
    for i in 0..12 {
        fs::remove_file(pc.root.join(format!("{i}.md"))).unwrap();
    }
    assert_eq!(pc.sync().unwrap_err().kind, "mass_delete");
    assert_eq!(lab.hub.lock().unwrap().files().len(), 13);

    for bad in ["../a.md", "a/../../b.md", "con.md", ".github/x.md", "a\\b.md", "C:x.md", "a.exe", "a//b.md"] {
        assert!(!syncable(bad), "{bad}");
    }
    assert!(syncable("旅行/湖 1.md"));
}

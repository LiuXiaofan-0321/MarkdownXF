//! iPhone 和 iPad 专用的系统能力：选取文件、长期访问外部文件夹、生成 PDF、分享和废纸篓。
use crate::docio::MD_EXT;
use crate::error::{fail, AppError, Result};
use crate::store;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use objc2::rc::{Allocated, Retained};
use objc2::runtime::{AnyObject, Bool, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, extern_class, extern_methods, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly, Message};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_foundation::*;
use objc2_ui_kit::*;
use objc2_uniform_type_identifiers::{UTType, UTTypeFolder};
use objc2_web_kit::WKWebViewConfiguration;
use serde::Deserialize;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, WebviewWindow};

/// 毫米到 PDF 点。
const PT: f64 = 72.0 / 25.4;

/// 纸张与页边距，单位毫米。系统的打印排版不认网页里的页眉页脚，由这里直接画上去。
#[derive(Debug, Clone, Deserialize)]
pub struct Paper {
    pub width: f64,
    pub height: f64,
    pub margin: [f64; 4],
    #[serde(default)]
    ink: Ink,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Ink {
    background: String,
    color: String,
    title: String,
    numbers: bool,
}

static BUSY: Mutex<()> = Mutex::new(());

extern_class!(
    /// 现成的绑定只给 macOS 提供了这个类，这里声明用到的几个方法。
    #[unsafe(super(UIView, UIResponder, NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "WKWebView"]
    struct WebPage;
);

impl WebPage {
    extern_methods!(
        #[unsafe(method(initWithFrame:configuration:))]
        #[unsafe(method_family = init)]
        unsafe fn init(this: Allocated<Self>, frame: CGRect, config: &WKWebViewConfiguration) -> Retained<Self>;

        #[unsafe(method(loadHTMLString:baseURL:))]
        unsafe fn load(&self, html: &NSString, base: Option<&NSURL>) -> Option<Retained<AnyObject>>;

        #[unsafe(method(isLoading))]
        fn is_loading(&self) -> bool;
    );
}

thread_local! {
    /// 系统只弱引用代理对象，面板关闭前要自己留着。只在主线程上使用。
    static PICKER: RefCell<Option<Retained<Picker>>> = const { RefCell::new(None) };
    static PAGE: RefCell<Option<Retained<WebPage>>> = const { RefCell::new(None) };
}

fn wrong(e: impl std::fmt::Display) -> AppError {
    AppError::new("io", e.to_string())
}

/// 到主线程上执行并等待结果。命令都在后台线程，不会互相卡住。
fn on_main<T: Send + 'static>(window: &WebviewWindow, run: impl FnOnce(MainThreadMarker, &UIViewController) -> T + Send + 'static) -> Result<T> {
    let (tx, rx) = channel();
    window
        .with_webview(move |view| {
            let Some(mtm) = MainThreadMarker::new() else { return };
            // 界面存在期间这个控制器一直有效
            if let Some(host) = unsafe { Retained::retain(view.view_controller().cast::<UIViewController>()) } {
                let _ = tx.send(run(mtm, &host));
            }
        })
        .map_err(wrong)?;
    rx.recv_timeout(Duration::from_secs(60)).map_err(|_| AppError::new("io", "系统界面没有响应，请再试一次"))
}

// ---- 选取文件和文件夹 ----

struct Chosen {
    data: PathBuf,
    done: Sender<Vec<PathBuf>>,
}

define_class!(
    // SAFETY: NSObject 没有额外的子类化要求，这个类也没有实现 Drop
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[ivars = Chosen]
    struct Picker;

    unsafe impl NSObjectProtocol for Picker {}

    unsafe impl UIDocumentPickerDelegate for Picker {
        #[unsafe(method(documentPicker:didPickDocumentsAtURLs:))]
        fn picked(&self, _: &UIDocumentPickerViewController, urls: &NSArray<NSURL>) {
            let paths = urls.iter().filter_map(|u| adopt(&u, &self.ivars().data)).collect();
            let _ = self.ivars().done.send(paths);
        }

        #[unsafe(method(documentPickerWasCancelled:))]
        fn cancelled(&self, _: &UIDocumentPickerViewController) {
            let _ = self.ivars().done.send(Vec::new());
        }
    }
);

fn pick(window: &WebviewWindow, data: &Path, folder: bool) -> Result<Vec<PathBuf>> {
    let (tx, rx) = channel();
    let data = data.to_owned();
    on_main(window, move |mtm, host| {
        let types: Vec<Retained<UTType>> = if folder {
            vec![unsafe { UTTypeFolder }.retain()]
        } else {
            MD_EXT.iter().chain(&["txt"]).filter_map(|e| UTType::typeWithFilenameExtension(&NSString::from_str(e))).collect()
        };
        let delegate = Picker::alloc(mtm).set_ivars(Chosen { data, done: tx });
        let delegate: Retained<Picker> = unsafe { msg_send![super(delegate), init] };
        // 不复制文件，直接读写原处的那一份
        let picker = UIDocumentPickerViewController::initForOpeningContentTypes(
            UIDocumentPickerViewController::alloc(mtm),
            &NSArray::from_retained_slice(&types),
        );
        picker.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
        picker.setAllowsMultipleSelection(!folder);
        PICKER.with(|p| *p.borrow_mut() = Some(delegate));
        host.presentViewController_animated_completion(&picker, true, None);
    })?;
    // 用户可能翻很久，不设时限。面板被收回时发送端随之释放，这里也会返回
    let paths = rx.recv().unwrap_or_default();
    let _ = on_main(window, |_, _| PICKER.with(|p| drop(p.borrow_mut().take())));
    Ok(paths)
}

pub fn pick_folder(window: &WebviewWindow, data: &Path) -> Result<Option<PathBuf>> {
    Ok(pick(window, data, true)?.into_iter().next())
}

pub fn pick_files(window: &WebviewWindow, data: &Path) -> Result<Vec<PathBuf>> {
    pick(window, data, false)
}

/// 开始访问外部位置，并存下书签，下次启动不用再选一遍。
fn adopt(url: &NSURL, data: &Path) -> Option<PathBuf> {
    unsafe { url.startAccessingSecurityScopedResource() };
    let path = PathBuf::from(url.path()?.to_string());
    let mark = url.bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(NSURLBookmarkCreationOptions::empty(), None, None);
    if let Ok(mark) = mark {
        let file = data.join("bookmarks.json");
        let mut all: BTreeMap<PathBuf, String> = store::load(&file);
        all.insert(path.clone(), B64.encode(mark.to_vec()));
        let _ = store::store(&file, &all);
    }
    Some(path)
}

/// 启动时恢复对外部文件夹的访问。应用更新后系统会换掉容器目录，
/// 外部文件夹也可能被改名，旧路径要一并替换，否则最近打开和星标都会失效。
pub fn prepare(_app: &AppHandle, data: &Path) {
    let mut moved: Vec<(String, String)> = Vec::new();
    let home = NSHomeDirectory().to_string();
    let last = data.join("container.txt");
    let old = fs::read_to_string(&last).unwrap_or_default();
    if old != home {
        if !old.is_empty() {
            moved.push((old, home.clone()));
        }
        let _ = fs::write(&last, &home);
    }
    let file = data.join("bookmarks.json");
    let marks: BTreeMap<PathBuf, String> = store::load(&file);
    let mut kept = BTreeMap::new();
    for (path, mark) in marks {
        let Ok(bytes) = B64.decode(&mark) else { continue };
        let mut stale = Bool::NO;
        let url = unsafe {
            NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
                &NSData::with_bytes(&bytes),
                NSURLBookmarkResolutionOptions::empty(),
                None,
                &mut stale,
            )
        };
        // 网盘暂时连不上时先留着，下次再试
        let Ok(url) = url else {
            kept.insert(path, mark);
            continue;
        };
        unsafe { url.startAccessingSecurityScopedResource() };
        let Some(now) = url.path().map(|p| PathBuf::from(p.to_string())) else { continue };
        if now != path {
            moved.push((path.to_string_lossy().into_owned(), now.to_string_lossy().into_owned()));
        }
        kept.insert(now, mark);
    }
    let _ = store::store(&file, &kept);
    if moved.is_empty() {
        return;
    }
    let drafts = fs::read_dir(data.join("drafts")).into_iter().flatten().flatten().map(|e| e.path());
    for file in ["grants.json", "state.json"].map(|f| data.join(f)).into_iter().chain(drafts) {
        let Ok(mut text) = fs::read_to_string(&file) else { continue };
        for (from, to) in &moved {
            text = text.replace(&quoted(from), &quoted(to));
        }
        let _ = fs::write(&file, text);
    }
}

/// 路径在 JSON 里的写法，去掉外层引号后才能匹配开头部分。
fn quoted(s: &str) -> String {
    let q = serde_json::to_string(s).unwrap_or_default();
    q.trim_matches('"').to_owned()
}

// ---- 导出与分享 ----

pub fn render(window: &WebviewWindow, html: String, paper: &Paper) -> Result<Vec<u8>> {
    let Ok(_busy) = BUSY.try_lock() else { return fail("busy", "正在导出另一份文稿") };
    let width = paper.width / 25.4 * 96.0;
    on_main(window, move |mtm, host| unsafe {
        let config = WKWebViewConfiguration::new(mtm);
        // 导出页是纯静态内容，一律不允许脚本
        config.defaultWebpagePreferences().setAllowsContentJavaScript(false);
        let frame = CGRect::new(CGPoint::new(-20_000.0, 0.0), CGSize::new(width, 1000.0));
        let page = WebPage::init(WebPage::alloc(mtm), frame, &config);
        // 不在界面层级里的网页视图可能不排版
        if let Some(root) = host.view() {
            root.addSubview(&page);
        }
        page.load(&NSString::from_str(&html), None);
        PAGE.with(|p| *p.borrow_mut() = Some(page));
    })?;
    let mut loading = true;
    for _ in 0..300 {
        std::thread::sleep(Duration::from_millis(100));
        loading = on_main(window, |_, _| PAGE.with(|p| p.borrow().as_ref().is_some_and(|v| v.is_loading())))?;
        if !loading {
            break;
        }
    }
    // 字体解码和首次排版需要一点时间
    std::thread::sleep(Duration::from_millis(400));
    let paper = paper.clone();
    let out = on_main(window, move |_, _| {
        PAGE.with(|p| p.borrow_mut().take()).map(|page| {
            let bytes = if loading { Vec::new() } else { draw(&page, &paper) };
            page.removeFromSuperview();
            bytes
        })
    })?;
    match out {
        Some(b) if b.starts_with(b"%PDF") => Ok(b),
        _ if loading => fail("io", "导出用时过长，已停止。文稿里可能有打不开的网络图片"),
        _ => fail("io", "生成的 PDF 不完整，请再试一次"),
    }
}

fn draw(page: &WebPage, paper: &Paper) -> Vec<u8> {
    let [top, _, bottom, left] = paper.margin.map(|m| m * PT);
    let (width, height) = (paper.width * PT, paper.height * PT);
    let sheet = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(width, height));
    // 左右边距已经画在网页里，见 export.ts
    let body = CGRect::new(CGPoint::new(0.0, top), CGSize::new(width, height - top - bottom));
    let renderer = UIPrintPageRenderer::new();
    renderer.addPrintFormatter_startingAtPageAtIndex(&page.viewPrintFormatter(), 0);
    let data = NSMutableData::new();
    unsafe {
        // 这两个属性只读，系统没有提供别的设置方式
        for (key, rect) in [("paperRect", sheet), ("printableRect", body)] {
            let value = NSValue::valueWithCGRect(rect);
            let _: () = msg_send![&renderer, setValue: &*value, forKey: &*NSString::from_str(key)];
        }
        let info = NSDictionary::from_retained_objects(&[&*NSString::from_str("Title")], &[NSString::from_str(&paper.ink.title)]);
        UIGraphicsBeginPDFContextToData(&data, sheet, Some(info.cast_unchecked()));
        let pages = renderer.numberOfPages();
        renderer.prepareForDrawingPages(NSRange::new(0, pages as usize));
        for i in 0..pages {
            UIGraphicsBeginPDFPage();
            if let Some(c) = color(&paper.ink.background) {
                c.set();
                UIRectFill(sheet);
            }
            renderer.drawPageAtIndex_inRect(i, sheet);
            if paper.ink.numbers {
                label(&format!("{} / {pages}", i + 1), &paper.ink.color, width / 2.0 - 12.0, height - bottom / 2.0 - 5.0);
                if i > 0 {
                    label(&paper.ink.title, &paper.ink.color, left, top / 2.0 - 5.0);
                }
            }
        }
        UIGraphicsEndPDFContext();
    }
    data.to_vec()
}

unsafe fn label(text: &str, ink: &str, x: f64, y: f64) {
    let font: Retained<AnyObject> = Retained::cast_unchecked(UIFont::systemFontOfSize(8.5));
    let tint: Retained<AnyObject> = Retained::cast_unchecked(color(ink).unwrap_or_else(|| UIColor::grayColor()));
    let style = NSDictionary::from_retained_objects(&[NSFontAttributeName, NSForegroundColorAttributeName], &[font, tint]);
    NSString::from_str(text).drawAtPoint_withAttributes(CGPoint::new(x, y), Some(&style));
}

/// `#rrggbb`
fn color(hex: &str) -> Option<Retained<UIColor>> {
    let n = u32::from_str_radix(hex.strip_prefix('#').filter(|h| h.len() == 6)?, 16).ok()?;
    let part = |shift: u32| f64::from((n >> shift) & 255) / 255.0;
    Some(UIColor::colorWithRed_green_blue_alpha(part(16), part(8), part(0), 1.0))
}

pub fn share(window: &WebviewWindow, path: &Path) -> Result<()> {
    let path = path.to_string_lossy().into_owned();
    on_main(window, move |mtm, host| unsafe {
        let url: Retained<AnyObject> = Retained::cast_unchecked(NSURL::fileURLWithPath(&NSString::from_str(&path)));
        let sheet = UIActivityViewController::initWithActivityItems_applicationActivities(
            UIActivityViewController::alloc(mtm),
            &NSArray::from_retained_slice(&[url]),
            None,
        );
        // iPad 上分享面板是气泡，必须指明从哪里弹出
        if let (Some(bubble), Some(view)) = (sheet.popoverPresentationController(), host.view()) {
            let size = view.bounds().size;
            bubble.setSourceView(Some(&view));
            bubble.setSourceRect(CGRect::new(CGPoint::new(size.width / 2.0, size.height - 60.0), CGSize::new(1.0, 1.0)));
        }
        host.presentViewController_animated_completion(&sheet, true, None);
    })
}

/// 只在调试构建里存在的测试入口：运行环境变量带来的脚本，把它写进 `window.probe` 的内容转存到日志。
#[cfg(debug_assertions)]
pub fn drive(app: &AppHandle, data: &Path) {
    use tauri::Manager;
    let Ok(script) = std::env::var("MDXF_SCRIPT") else { return };
    let Some(window) = app.get_webview_window("main") else { return };
    let log = data.join("probe.log");
    let _ = fs::write(&log, "");
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(3));
        let _ = window.eval(script);
        // 外面拍好照片后放一个文件，脚本看到 probeAck 再继续
        let ack = log.with_extension("ack");
        let mut last = std::time::Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(200));
            // 页面那边也记停顿，方便对照。紧跟在截图后面的页面停顿是 simctl 截图造成的，不是应用卡住
            let gap = last.elapsed().as_millis();
            last = std::time::Instant::now();
            if gap > 2000 {
                if let Ok(mut f) = fs::OpenOptions::new().append(true).open(&log) {
                    let _ = std::io::Write::write_all(&mut f, format!("停顿 线程 {gap} ms，止于 {}\n", store::now_ms() % 10_000_000).as_bytes());
                }
            }
            if fs::remove_file(&ack).is_ok() {
                let _ = window.eval("window.probeAck=true");
            }
            let log = log.clone();
            let _ = window.eval_with_callback("(window.probe||[]).splice(0).map(l=>l+'\\n').join('')", move |out: String| {
                let text: String = serde_json::from_str(&out).unwrap_or_default();
                if let Ok(mut f) = fs::OpenOptions::new().append(true).open(&log) {
                    let _ = std::io::Write::write_all(&mut f, text.as_bytes());
                }
            });
        }
    });
}

/// 优先移到系统的「最近删除」。所在位置不支持时，挪进应用自己的废纸篓，不直接抹掉。
pub fn recycle(path: &Path) -> Result<()> {
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    if NSFileManager::defaultManager().trashItemAtURL_resultingItemURL_error(&url, None).is_ok() {
        return Ok(());
    }
    let bin = PathBuf::from(NSHomeDirectory().to_string()).join("Library/Application Support/Trash");
    fs::create_dir_all(&bin)?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    fs::rename(path, bin.join(format!("{}-{name}", store::now_ms()))).map_err(|e| AppError::new("io", format!("无法删除：{e}")))
}

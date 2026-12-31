//! 把排好版的独立网页转成 PDF。直接调用系统网页引擎的 PDF 接口，不经过打印对话框。
use crate::error::{fail, AppError, Result};
use serde::Deserialize;
use std::sync::mpsc::{channel, Receiver};
use std::sync::Mutex;
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const SCHEME: &str = "mdxf-export";
/// 导出页是纯静态内容，一律不允许脚本。
const CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: https: http:";

static PAGE: Mutex<String> = Mutex::new(String::new());
static BUSY: Mutex<()> = Mutex::new(());

/// 纸张与页边距，单位毫米，边距顺序为上右下左。
#[derive(Debug, Clone, Deserialize)]
pub struct Paper {
    pub width: f64,
    pub height: f64,
    pub margin: [f64; 4],
}

pub fn serve() -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Security-Policy", CSP)
        .body(PAGE.lock().unwrap().clone().into_bytes())
        .unwrap_or_default()
}

/// 在看不见的窗口里载入网页，等图片和字体就绪后生成 PDF。
pub fn render(app: &AppHandle, html: String, paper: &Paper) -> Result<Vec<u8>> {
    let Ok(_busy) = BUSY.try_lock() else { return fail("busy", "正在导出另一份文稿") };
    *PAGE.lock().unwrap() = html;
    let (tx, rx) = channel();
    let url = format!("{SCHEME}://localhost/").parse().map_err(|_| AppError::new("internal", "导出地址无效"))?;
    let window = WebviewWindowBuilder::new(app, "export", WebviewUrl::CustomProtocol(url))
        .title("MarkdownXF")
        .inner_size(900.0, 1200.0)
        .visible(false)
        .focused(false)
        .decorations(false)
        .skip_taskbar(true)
        .on_page_load(move |_, p| {
            if p.event() == PageLoadEvent::Finished {
                let _ = tx.send(());
            }
        })
        .build()
        .map_err(|e| AppError::new("io", format!("无法准备导出页面：{e}")))?;
    let out = wait(&rx, 60).and_then(|()| print(&window, paper));
    let _ = window.destroy();
    PAGE.lock().unwrap().clear();
    match out {
        Ok(b) if b.starts_with(b"%PDF") => Ok(b),
        Ok(_) => fail("io", "生成的 PDF 不完整，请再试一次"),
        Err(e) => Err(e),
    }
}

fn wait<T>(rx: &Receiver<T>, seconds: u64) -> Result<T> {
    rx.recv_timeout(Duration::from_secs(seconds))
        .map_err(|_| AppError::new("io", "导出用时过长，已停止。文稿里可能有打不开的网络图片"))
}

fn reach(window: &WebviewWindow, run: impl FnOnce(tauri::webview::PlatformWebview) + Send + 'static) -> Result<()> {
    window.with_webview(run).map_err(|e| AppError::new("io", e.to_string()))
}

#[cfg(windows)]
fn print(window: &WebviewWindow, paper: &Paper) -> Result<Vec<u8>> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine};
    use serde_json::json;
    // 字体和图片都解码完再排版，超时就按现状继续
    let ready = "Promise.all([...document.fonts].map(f=>f.load().catch(()=>0)).concat([...document.images].map(i=>i.decode().catch(()=>0)))).then(()=>1)";
    let _ = devtools(window, "Runtime.evaluate", json!({ "expression": ready, "awaitPromise": true }), 20);
    let inch = |mm: f64| mm / 25.4;
    let [top, right, bottom, left] = paper.margin.map(inch);
    let params = json!({
        "printBackground": true, "preferCSSPageSize": true, "generateDocumentOutline": true, "generateTaggedPDF": true,
        "paperWidth": inch(paper.width), "paperHeight": inch(paper.height),
        "marginTop": top, "marginRight": right, "marginBottom": bottom, "marginLeft": left,
    });
    let direct = devtools(window, "Page.printToPDF", params, 180).ok().and_then(|v| B64.decode(v["data"].as_str()?).ok());
    match direct {
        Some(bytes) => Ok(bytes),
        None => print_to_file(window, paper),
    }
}

#[cfg(windows)]
fn devtools(window: &WebviewWindow, method: &str, params: serde_json::Value, seconds: u64) -> Result<serde_json::Value> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler as Handler;
    use windows::core::HSTRING;
    let (tx, rx) = channel::<std::result::Result<String, String>>();
    let (method, params) = (HSTRING::from(method), HSTRING::from(params.to_string()));
    reach(window, move |view| {
        let done = tx.clone();
        let handler = Handler::create(Box::new(move |status, json| {
            let _ = done.send(status.map(|()| json).map_err(|e| e.to_string()));
            Ok(())
        }));
        let sent = unsafe {
            view.controller().CoreWebView2().and_then(|c| c.CallDevToolsProtocolMethod(&method, &params, &handler))
        };
        if let Err(e) = sent {
            let _ = tx.send(Err(e.to_string()));
        }
    })?;
    let text = wait(&rx, seconds)?.map_err(|e| AppError::new("io", format!("无法生成 PDF：{e}")))?;
    serde_json::from_str(&text).map_err(|e| AppError::new("io", format!("无法生成 PDF：{e}")))
}

/// 旧一些的 WebView2 可能不支持上面的方式，改用它自带的 PrintToPdf。
#[cfg(windows)]
fn print_to_file(window: &WebviewWindow, paper: &Paper) -> Result<Vec<u8>> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_2, ICoreWebView2_7};
    use webview2_com::PrintToPdfCompletedHandler as Handler;
    use windows::core::{Interface, HSTRING};
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("export.pdf");
    let target = HSTRING::from(file.as_os_str());
    let paper = paper.clone();
    let (tx, rx) = channel::<std::result::Result<bool, String>>();
    reach(window, move |view| {
        let done = tx.clone();
        let handler = Handler::create(Box::new(move |status, ok| {
            let _ = done.send(status.map(|()| ok).map_err(|e| e.to_string()));
            Ok(())
        }));
        let start = || unsafe {
            let core = view.controller().CoreWebView2()?;
            let env: ICoreWebView2Environment6 = core.cast::<ICoreWebView2_2>()?.Environment()?.cast()?;
            let s = env.CreatePrintSettings()?;
            let inch = |mm: f64| mm / 25.4;
            s.SetPageWidth(inch(paper.width))?;
            s.SetPageHeight(inch(paper.height))?;
            s.SetMarginTop(inch(paper.margin[0]))?;
            s.SetMarginRight(inch(paper.margin[1]))?;
            s.SetMarginBottom(inch(paper.margin[2]))?;
            s.SetMarginLeft(inch(paper.margin[3]))?;
            s.SetShouldPrintBackgrounds(true)?;
            s.SetShouldPrintHeaderAndFooter(false)?;
            core.cast::<ICoreWebView2_7>()?.PrintToPdf(&target, &s, &handler)
        };
        if let Err(e) = start() {
            let _ = tx.send(Err(e.to_string()));
        }
    })?;
    match wait(&rx, 180)? {
        Ok(true) => Ok(std::fs::read(&file)?),
        Ok(false) => fail("io", "系统没能生成 PDF，请再试一次"),
        Err(e) => fail("io", format!("无法生成 PDF：{e}")),
    }
}

#[cfg(target_os = "linux")]
fn print(window: &WebviewWindow, paper: &Paper) -> Result<Vec<u8>> {
    use webkit2gtk::{PrintOperation, PrintOperationExt};
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("export.pdf");
    let uri = format!("file://{}", file.display());
    let paper = paper.clone();
    let (tx, rx) = channel::<std::result::Result<(), String>>();
    // 给字体一点时间完成首次排版
    std::thread::sleep(Duration::from_millis(300));
    reach(window, move |view| {
        let op = PrintOperation::new(&view.inner());
        let settings = gtk::PrintSettings::new();
        settings.set_printer("Print to File");
        settings.set("output-file-format", Some("pdf"));
        settings.set("output-uri", Some(&uri));
        let setup = gtk::PageSetup::new();
        setup.set_paper_size(&gtk::PaperSize::new_custom("export", "export", paper.width, paper.height, gtk::Unit::Mm));
        setup.set_top_margin(paper.margin[0], gtk::Unit::Mm);
        setup.set_right_margin(paper.margin[1], gtk::Unit::Mm);
        setup.set_bottom_margin(paper.margin[2], gtk::Unit::Mm);
        setup.set_left_margin(paper.margin[3], gtk::Unit::Mm);
        op.set_print_settings(&settings);
        op.set_page_setup(&setup);
        let failed = tx.clone();
        op.connect_failed(move |_, e| drop(failed.send(Err(e.to_string()))));
        op.connect_finished(move |_| drop(tx.send(Ok(()))));
        op.print();
    })?;
    match wait(&rx, 120)? {
        Ok(()) => Ok(std::fs::read(&file)?),
        Err(e) => fail("io", format!("无法生成 PDF：{e}")),
    }
}

#[cfg(target_os = "macos")]
fn print(_: &WebviewWindow, _: &Paper) -> Result<Vec<u8>> {
    fail("type", "macOS 版还不支持直接导出 PDF")
}

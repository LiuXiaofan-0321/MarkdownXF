# MarkdownXF

Windows 与 iPhone 的 Markdown 编辑器设计稿。采用本地文件优先的架构，第一阶段先验证文档打开、编辑与同步冲突处理。

[阅读架构与交付计划](docs/architecture.md) · [查看桌面界面](docs/desktop.png) · [查看手机布局](docs/phone.png)

## 体验原型

双击 [MarkdownXF.html](MarkdownXF.html)，用近期版本的 Chrome 或 Edge 打开。文件内已包含编辑器、图标、样式和示例插画，无需安装依赖或连接网络。默认打开示例《湖畔的清晨》。

- 点左下角「打开文件」选择本地 Markdown，或按 Ctrl+O。支持多选，也支持拖放。
- 右上角依次切换编辑、分栏和阅读。试着修改标题、勾选清单，再用右侧大纲跳转。
- 左下角的手机图标切换到 iPhone 布局，左上角返回笔记列表。「仅本地」打开同步方案，可以演示两个设备修改同一段的处理过程。
- 使用分享图标或 Ctrl+S 下载 Markdown 副本。浏览器可能保留部分快捷键，此时用界面按钮。

**原型只在内存中编辑，离开或刷新前请逐篇导出。** 不覆盖原文件，不注册文件关联，不连接 GitHub。仅接收 2 MiB 以内的 UTF-8 文本。外部图片显示为占位符，示例封面由本地代码绘制，导出只包含 Markdown 源文。手机布局是浏览器模拟。原生安装包、持久化、手机同步和性能指标见[设计方案](docs/architecture.md)。

## 开发和验证

本次使用 Node.js 24 与本机 Chrome。仓库包含生成后的单文件原型，源码变更后请重新构建。

```sh
npm ci
npm run build
npm test
```

测试自动查找常见 Chrome、Edge 或 Chromium 路径。也可用环境变量 `CHROME_PATH` 指向浏览器。界面截图输出到 `test-results/`。

| 文件 | 内容 |
| --- | --- |
| `src/index.html`、`src/style.css` | 页面布局、昼夜主题、紧凑宽度适配 |
| `src/app.js` | 编辑、预览、文件读取与导出、同步交互演示 |
| `src/notes.js`、`src/landscape.js` | 示例笔记与原创封面 |
| `build.mjs` | 将项目打包为一个可离线运行的 HTML |
| `tests/ui.test.mjs` | 浏览器交互、文件往返与预览隔离测试 |
| `docs/architecture.md` | 正式产品的模块、接口、同步协议、里程碑和验收条件 |

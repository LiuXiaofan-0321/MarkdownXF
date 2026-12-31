<p align="center"><img src="src-tauri/icons/128x128@2x.png" width="112" alt=""></p>

<h1 align="center">MarkdownXF</h1>

<p align="center">轻快、好看的本地 Markdown 编辑器，用于 Windows 和 iPhone</p>

<p align="center"><a href="https://github.com/LiuXiaofan-0321/MarkdownXF/releases"><b>下载安装包</b></a> · <a href="docs/architecture.md">架构说明</a></p>

![编辑界面](docs/light.png)

![深色模式](docs/dark.png)

![导出 PDF](docs/export.png)

## 能做什么

- **边写边排版。** 标题、清单、表格、公式和图表直接显示成品，Markdown 标记只在光标靠近时出现。随时可以切到源码、分栏或阅读视图。
- **项目就是文件夹。** 把任意本地文件夹加到侧栏，里面的 Markdown 按目录列出来，磁盘上的增删改随时反映。可以同时打开多个，也有一个默认笔记库。文件夹里不会多出索引或配置，从侧栏移除也不会删文件。
- **双击就能打开。** 安装后关联 `.md`、`.markdown`、`.mdown`、`.mkd`，打开过的文件都在「最近打开」里。保存时保持原来的编码、BOM 和换行。
- **不丢稿。** 笔记库自动保存。单独打开的文件会留草稿，关掉窗口再打开仍在。覆盖前保留旧版本，可以比较和恢复。别的程序改了同一个文件时，由你决定用哪份。
- **找得快。** `Ctrl K` 搜索标题、正文、标签和命令。
- **自己的同步。** 可选连接 GitHub 私有仓库。改了不同段落会自动合并，改到同一处时两份都留着等你选。
- **导出像样的 PDF。** 九种风格：GitHub、GitHub 深色、清简、学术论文、杂志、报刊、商务报告、橙心、夜航。直接生成文件，不经过打印对话框，先预览再导出，带书签、目录、页眉和页码。也能导出单文件 HTML，或拷贝富文本粘贴到 Word。
- **专注。** `F11` 只留正文，`Esc`、`F11` 或右上角按钮都能退出。

## 安装

### Windows

从 [Releases](https://github.com/LiuXiaofan-0321/MarkdownXF/releases) 下载 `MarkdownXF_x.y.z_x64-setup.exe` 并运行，不需要管理员权限。支持 64 位的 Windows 10 和 11。

安装包没有代码签名，SmartScreen 可能提示「已保护你的电脑」，点「更多信息」再点「仍要运行」。

### iPhone

需要 iOS 16.4 以上。目前只在模拟器里测过，还没有在真实 iPhone 上试过。[Releases](https://github.com/LiuXiaofan-0321/MarkdownXF/releases) 里的 `MarkdownXF_x.y.z_ios_unsigned.ipa` 没有签名，苹果不允许直接安装，有两种办法：

- **自己的 Apple ID：** 在电脑上用 [AltStore](https://altstore.io) 或 [Sideloadly](https://sideloadly.io) 签名并安装。免费账号每 7 天要重签一次。
- **付费开发者账号：** 在 Xcode 里签名，可以发到 TestFlight 或 App Store。

笔记存在「文件」App 的 MarkdownXF 文件夹里，也可以在应用里打开 iCloud 云盘等位置的文件夹。

## 支持的 Markdown 写法

标题、列表、任务清单、表格、引用、脚注、代码高亮、KaTeX 公式（`$…$`、`$$…$$`、`\(…\)`、`\[…\]`）、Mermaid 图表、GitHub 与 Obsidian 提示框、`:::` 容器、折叠内容、`==高亮==`、`++下划线++`、上下标、定义列表、缩写、表情短代码、`[TOC]`、双链、行内 HTML，以及用 `\newpage` 手动分页。导出 PDF 和 HTML 时全部保留。

## 常用快捷键

| 操作 | 按键 | 操作 | 按键 |
| --- | --- | --- | --- |
| 搜索笔记与命令 | `Ctrl K` | 编辑与阅读 | `Ctrl E` |
| 新建笔记 | `Ctrl N` | 分栏 | `Ctrl Shift E` |
| 打开文件 | `Ctrl O` | 显示源码 | `Ctrl /` |
| 保存 | `Ctrl S` | 专注模式 | `F11` |
| 打开文件夹 | `Ctrl Shift K` | 显示或隐藏侧栏 | `Ctrl \` |
| 文内查找与替换 | `Ctrl F` | 导出 PDF | `Ctrl P` |
| 关闭文稿 | `Ctrl W` | 插入菜单 | 行首输入 `/` |

完整列表在「设置 › 快捷键」。

## 设置 GitHub 同步

1. 新建一个**私有**仓库，专门放笔记。
2. 创建 [fine-grained token](https://github.com/settings/personal-access-tokens/new)，选「Only select repositories」并只勾这个仓库，权限给 Contents: Read and write。
3. 在「设置 › 同步」填入仓库和令牌。

令牌存在 Windows 凭据管理器，不会写进文件或日志。

## 开发

需要 Node.js 22、Rust 稳定版和 [Tauri 的系统依赖](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run dev            # 浏览器预览界面，使用内存中的演示数据
npm run tauri dev      # 完整桌面程序
npm run tauri build    # 生成安装包

npm run check          # 类型检查
npm test               # 单元测试
npm run test:ui        # 界面测试，需要 Chrome、Edge 或 Chromium
cd src-tauri && cargo test --lib
```

iPhone 版需要 macOS 和 Xcode，工程由 Tauri 生成，不进仓库：

```sh
npx tauri ios init
npx tauri icon src-tauri/icons/ios.svg -o src-tauri/icons-ios
npx tauri ios dev              # 在模拟器里运行
npx tauri ios build --no-sign  # 生成未签名的 ipa
```

每次推送都会由 [GitHub Actions](.github/workflows/build.yml) 在真实的 Windows 和 iOS 模拟器上安装、操作一遍，并留下截图和导出的 PDF。推送 `v*` 标签时，全部通过后自动发布。

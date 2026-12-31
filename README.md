<p align="center"><img src="src-tauri/icons/128x128@2x.png" width="112" alt=""></p>

<h1 align="center">MarkdownXF</h1>

<p align="center">轻快、好看的本地 Markdown 编辑器，用于 Windows</p>

<p align="center"><a href="https://github.com/LiuXiaofan-0321/MarkdownXF/releases"><b>下载安装包</b></a> · <a href="docs/architecture.md">架构说明</a></p>

![编辑界面](docs/light.png)

![深色模式](docs/dark.png)

## 能做什么

- **边写边排版。** 标题、清单、表格、公式和图表直接显示成品，Markdown 标记只在光标靠近时出现。随时可以切到源码、分栏或阅读视图。
- **就是普通文件。** 笔记库是你选的一个文件夹，每篇笔记是一个 `.md` 文件，里面不会多出索引或配置。
- **双击就能打开。** 安装后关联 `.md`、`.markdown`、`.mdown`、`.mkd`。保存时保持原来的编码、BOM 和换行。
- **不丢稿。** 笔记库自动保存。单独打开的文件会留草稿，关掉窗口再打开仍在。覆盖前保留旧版本，可以比较和恢复。别的程序改了同一个文件时，由你决定用哪份。
- **找得快。** `Ctrl K` 搜索标题、正文、标签和命令。
- **自己的同步。** 可选连接 GitHub 私有仓库。改了不同段落会自动合并，改到同一处时两份都留着等你选。
- **导出。** 单文件 HTML、PDF（通过系统打印）、可粘贴到 Word 的富文本。

## 安装

从 [Releases](https://github.com/LiuXiaofan-0321/MarkdownXF/releases) 下载 `MarkdownXF_x.y.z_x64-setup.exe` 并运行，不需要管理员权限。支持 64 位的 Windows 10 和 11。

> [!NOTE]
> 1.0.1 的安装包是在 Linux 上交叉编译的，还没有在真实的 Windows 电脑上运行过，所以标为预发布。

安装包没有代码签名，SmartScreen 可能提示「已保护你的电脑」，点「更多信息」再点「仍要运行」。

## 常用快捷键

| 操作 | 按键 | 操作 | 按键 |
| --- | --- | --- | --- |
| 搜索笔记与命令 | `Ctrl K` | 编辑与阅读 | `Ctrl E` |
| 新建笔记 | `Ctrl N` | 分栏 | `Ctrl Shift E` |
| 打开文件 | `Ctrl O` | 显示源码 | `Ctrl /` |
| 保存 | `Ctrl S` | 专注模式 | `F11` |
| 文内查找与替换 | `Ctrl F` | 插入菜单 | 行首输入 `/` |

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

在 Linux 或 macOS 上可以交叉编译 Windows 安装包，先装好 NSIS、LLVM 和 `cargo-xwin`：

```sh
npm run tauri build -- --runner cargo-xwin --target x86_64-pc-windows-msvc
```

[docs/ci/build.yml](docs/ci/build.yml) 是写好的 GitHub Actions 流程，用来在 Windows 上测试、打包，并实际安装启动一次。复制到 `.github/workflows/` 即可启用，目前还没有运行过。

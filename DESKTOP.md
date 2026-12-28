# 云合文档桌面版

桌面版把现有「云合文档」网页应用及其本地 Cloudflare Worker 运行时一起打包成一个独立软件。安装后不需要浏览器、不需要运行 `npm run dev`，也不依赖 Cloudflare 账号或线上网络：账号、文档、表格、附件和版本历史都保存在本机。

![云合文档 Windows 桌面版](docs/desktop-preview.png)

## 0.3.0 功能更新

- **手机访问（局域网）**：Windows/Linux/macOS 菜单栏新增「文件 → 开启手机访问（局域网）」。开启后会重启本地 Worker 并监听局域网地址，弹窗显示手机端应填写的 `http://电脑IP:端口`；手机和电脑在同一 Wi-Fi 下即可访问桌面版本机数据，用完可再次点击关闭。应用窗口仍只加载 `127.0.0.1`，局域网访问的鉴权、权限与实时协作规则保持不变；不信任的局域网请不要开启。
- **手机端工程**：新增 Capacitor 9 iOS / Android 工程与连接首页，详见 [MOBILE.md](MOBILE.md)。
- **PWA 支持**：增加 Web App Manifest、Apple Touch Icon、Android Chrome 自适应/蒙版图标与移动端 viewport/theme-color，手机浏览器可添加到主屏幕。
- Windows 桌面版菜单栏现在默认可见，便于直接找到「开启手机访问（局域网）」入口。

## 0.2.0 功能更新

- **文档格式更完整**：新增常用中文字体选择（微软雅黑、宋体、黑体、楷体、仿宋、苹方、宋体-简及 Arial / Georgia / Consolas），并加入行内代码与分割线工具；字体在编辑、HTML、Word 导出中保留。
- **任务清单**：可在工具栏插入待办列表并直接勾选，支持嵌套和协作同步；HTML、Markdown、Word 导出均保留勾选状态。
- **文档导入更全面**：原来的 Word 导入扩展为统一「导入文档」，新增 Markdown（`.md` / `.markdown`）与纯文本（`.txt`）导入。Markdown 支持标题、段落、强调、删除线、行内代码、安全链接、任务清单、嵌套列表、引用、代码块、表格和分割线；原始 HTML 与远程图片会被安全跳过并给出提示。
- **本机直接导出 PDF**：桌面版通过 Electron 的 `printToPDF` 在本机生成 PDF（文档与在线表格均适用），不依赖 Cloudflare Browser Rendering 或联网；网页版仍保留服务端 PDF 路径。

## 支持平台

| 平台 | 产物 | 架构 |
| --- | --- | --- |
| Windows 10/11 | NSIS 安装程序 | x64 |
| macOS | DMG / ZIP | Apple Silicon（arm64）、Intel（x64） |
| Linux | AppImage | x64 |

桌面外壳使用 Electron，网页前端和本地后端仍复用仓库中的 Vinext + Cloudflare Worker 代码，没有另写一套业务实现。

## 直接使用 Windows 成品

Windows 安装程序位于发布目录：

```text
release/YunheDocs-Setup-0.3.0-x64.exe
```

1. 双击安装程序，按向导完成安装（默认按当前用户安装到 `C:\Users\Public\YunheDocs`，无需管理员授权；安装时也可自行选择其他纯英文目录）。
2. 从桌面快捷方式或开始菜单打开「云合文档」。
3. 首次使用点击「注册」，创建一个只保存在本机的账号即可开始写文档、建表格。

默认安装目录是纯 ASCII 路径，这对用户名含中文的 Windows 账户也友好：当前 Electron/Chromium 在该类 Windows 环境上可能无法从含中文的可执行文件路径启动。直接使用 `release/win-unpacked` 调试时，如果仓库所在路径包含中文，请先把整个 `win-unpacked` 文件夹复制到英文路径（例如 `C:\YunheDocs\`）再运行其中的 `YunheDocs.exe`，或直接使用安装版。

## 本地数据

桌面版使用独立的数据目录，不会改动网页版的 `.wrangler/state`，也不会同步线上的网页账号或文档。

| 系统 | 默认数据目录 |
| --- | --- |
| Windows | `%APPDATA%\YunheDocs` |
| macOS | `~/Library/Application Support/YunheDocs` |
| Linux | `~/.config/YunheDocs` |

目录内容：

- `data/state/`：本地 D1 数据库、Durable Object 状态和 R2 附件对象（文档、表格、图片、上传文件都在这里）。
- `logs/main.log`、`logs/backend.log`：桌面外壳和本地 Worker 的日志；可在应用菜单「文件 → 打开日志目录」中直接打开。
- `runtime/`、`tmp/`：运行时注册表、缓存与临时文件。

应用升级不会删除用户数据；卸载时默认保留数据目录。需要重新开始或迁移时，退出应用后备份整个数据目录即可。也可以通过环境变量 `YUNHE_DESKTOP_DATA_DIR` 指定其他数据目录（便携部署、自动化测试均适用）。

## 开发运行

环境要求：Node.js `>= 22.18.0`（推荐使用 `.nvmrc` 中的版本），npm。

```bash
npm ci
npm run desktop
```

`npm run desktop` 会先执行 `npm run build` 生成 Worker 生产构建，再启动 Electron：

1. 主进程在随机空闲的 `127.0.0.1` 端口启动内置 Worker，窗口只加载该本地地址；
2. 首次启动或升级后通过 Miniflare + D1 幂等执行 `drizzle/` 中的全部迁移，再启动 Wrangler 本地服务；
3. 退出应用时自动终止 Wrangler 及 Workerd 子进程，不留下后台服务。

可用脚本：

```bash
npm run desktop        # 构建并运行桌面版（开发）
npm run desktop:pack   # 构建当前平台的未安装目录（release/*-unpacked）
npm run desktop:build  # 构建当前平台安装包
```

说明：

- `postinstall` 会通过 `patch-package` 自动应用 `patches/miniflare+4.20260515.0.patch`，关闭本地未使用的 Workerd Cache API 服务，绕开 Windows 上缓存服务启动崩溃；桌面版迁移脚本也显式传入 `cache: false`。
- 渲染进程启用 `contextIsolation`、`sandbox`，禁用 `nodeIntegration`；只允许访问本次启动的本地回环地址，其他 HTTP(S) 链接用系统浏览器打开。
- 桌面版默认使用本机数据，不依赖云端；可在「软件设置 → 桌面工作区与更新」中主动切换为云端工作区并填写官方或自建 Cloudflare Worker 的 HTTPS 地址。配置保存在数据目录的 `desktop-settings.json`，切换后应用自动重启；云端页面加载失败时会提供一键切回本地工作区。桌面端还提供 GitHub Release 版本检查、数据/日志目录快捷入口，仍可通过环境变量 `YUNHE_DESKTOP_LOCAL`、`YUNHE_CLOUD_URL` 覆盖连接方式。预加载脚本通过 `contextBridge` 只暴露白名单能力，主进程校验调用方是本机云合文档窗口后，用 Electron 的 `printToPDF` 生成文档/表格 PDF 并返回给页面下载。

## Windows / macOS / Linux 打包

### GitHub Actions（推荐）

仓库提供 [`.github/workflows/desktop-build.yml`](.github/workflows/desktop-build.yml)，在 GitHub 网页的 **Actions → Desktop builds → Run workflow** 手动触发，或推送 `v*` 标签触发。矩阵会在各自原生系统上构建：

- `windows-latest` → Windows x64 安装程序；
- `macos-latest`（Apple Silicon）→ macOS arm64 DMG / ZIP；
- `macos-15-intel` → macOS x64 DMG / ZIP；
- `ubuntu-latest` → Linux x64 AppImage。

每个任务上传独立 artifact，名称为 `yunhe-docs-windows-x64`、`yunhe-docs-macos-arm64`、`yunhe-docs-macos-x64`、`yunhe-docs-linux-x64`。本地数据与业务逻辑不依赖操作系统；Workerd 与 Electron 的平台二进制由 `npm ci` 在对应系统上自动安装，因此不要用一个平台的 `node_modules` 直接拼装另一个平台的安装包。

### 手工命令

在目标系统上执行：

```bash
npm ci
npm run build

# 仅构建当前系统
npx electron-builder --publish never

# 或明确指定平台/架构
npx electron-builder --win nsis --x64 --publish never
npx electron-builder --mac --arm64 --publish never
npx electron-builder --mac --x64 --publish never
npx electron-builder --linux --x64 --publish never
```

在 Windows 上，如果仓库所在路径含中文字符，`npm run desktop:build` 会自动改在 `C:\Users\Public\YunheDocsBuild` 暂存打包，再把成品复制回仓库的 `release/`；这样可绕开 electron-builder 的 NSIS 卸载器存根无法从 Unicode 路径执行的问题。脚本还会把最终安装程序复制一份到 `C:\Users\Public\YunheDocs-Setup-<版本>-x64.exe`，在中文路径下直接双击该副本安装最稳妥。直接调用 `npx electron-builder` 时若遇到 `process failed 2`，请同样加上 `--config.directories.output=C:/Users/Public/YunheDocsBuild`。

Linux AppImage 可能需要 FUSE；没有 FUSE 时可先 `chmod +x` 后使用 `./YunheDocs-*.AppImage --appimage-extract-and-run`。macOS 未签名产物首次打开需在 Finder 中右键「打开」，或由维护者配置 Apple Developer 签名和公证。Windows 公开分发也建议配置代码签名证书；当前本地产物为未签名安装包，Windows SmartScreen 可能提示未知发布者。

CI 配置默认不签名。要发布正式版本，请按 electron-builder 文档在仓库 Secrets 中配置 Windows 签名证书以及 macOS 的 `CSC_LINK` / `CSC_KEY_PASSWORD`、公证所需的 Apple 凭据，并移除 workflow 中对应的 `CSC_IDENTITY_AUTO_DISCOVERY: "false"`。

## 排障

- **启动时提示本地服务启动失败**：打开应用数据目录下 `logs/backend.log`，查看 Wrangler/Workerd 的最后错误；确认已执行 `npm ci`（不要删除 `patches/` 或 `postinstall`，否则 Windows 上 Workerd 缓存服务问题会复现）。
- **应用无法启动且完全没有生成 `logs/main.log`**：Windows 上多为可执行文件完整路径含中文导致 Electron 原生启动崩溃，请使用安装版或把运行目录移到纯英文路径。
- **想清空本地演示数据**：退出应用，备份并删除数据目录下的 `data/state/`，下次启动会重新建库并执行迁移；不要只删除其中某个 SQLite 文件。
- **重新安装依赖后功能异常**：`npm ci` 会重新安装依赖并自动打补丁；若从旧版本升级，请确保 `package-lock.json`、`patches/` 与 `package.json` 一起更新。

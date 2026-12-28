# 云合文档 · 团队协作空间

一个中文文件管理、在线协作文档与在线表格应用。前端基于 React 19 / Vinext (Vite + Cloudflare Workers)，在线文档基于 Tiptap / Yjs，在线表格支持公式求值、多工作表、条件格式、数据验证、图表与数据透视；元数据、协作更新与限流计数存于 Cloudflare D1，附件与图片存于 Cloudflare R2（支持 KV 回退），实时变更广播与 PDF 任务互斥锁由 Durable Objects（`RealtimeHub` / `PdfQueue`）承担。

线上地址：https://docs.yunhe.workers.dev （同时支持本地开发与局域网部署）。

## 桌面版（Windows / macOS / Linux）

可以用 Electron 把云合文档作为独立桌面软件运行，数据保存在本机，无需浏览器或常驻开发服务器。Windows 安装包输出到 `release/YunheDocs-Setup-0.3.0-x64.exe`；macOS（Apple Silicon / Intel）与 Linux 的打包配置和 GitHub Actions 工作流见 [DESKTOP.md](DESKTOP.md)。

```sh
npm ci
npm run desktop          # 构建并启动桌面版
npm run desktop:build    # 构建当前系统的安装包
```

桌面版的架构、本机数据位置、逐平台构建命令与签名/排障说明见 [DESKTOP.md](DESKTOP.md)。

## 手机端（iOS / Android）

手机端使用 Capacitor 9 原生工程封装同一套云合文档 Web 应用，自带离线可用的服务器选择首页，可连接官方在线版、自部署 Cloudflare Worker，或通过桌面版「文件 → 开启手机访问（局域网）」连接同一 Wi-Fi 下的电脑。网页端同时提供 PWA manifest 与手机主屏幕图标，可在手机浏览器中「添加到主屏幕」。PWA 应用壳 Service Worker（`public/sw.js`，生产环境由 `PwaRegister` 以根作用域注册）会在安装时预缓存首页壳及其 `_next/static` 资源与关键图标，导航请求采用网络优先并在离线时回退到同 URL 缓存或首页壳，带哈希的静态资源缓存优先、离线可直接复用，`/api/`、`/sw.js` 与 `/share/` 分享页不做离线缓存；完全无缓存时显示内置离线提示页，断网期间页面顶部显示离线状态条。

```sh
npm ci
npm run mobile:sync:android   # 同步到 Android 工程
npm run mobile:sync:ios       # 在 macOS 上同步 iOS Swift Package 依赖
```

原生工程位于 `android/` 与 `ios/`，Android 调试 APK、Xcode 工程及 CI 构建说明见 [MOBILE.md](MOBILE.md)。

## 核心功能

- **云合账号与安全体系**：邮箱 + 密码注册/登录（PBKDF2-SHA256 10 万次迭代加盐哈希，兼容本地旧 15 万哈希），会话仅在 D1 存 SHA-256 摘要，浏览器使用 `HttpOnly` + `SameSite=Lax`（HTTPS 自动带 `Secure`）Cookie；登录/注册/改密/分享密码接口内置 D1 速率限制，修改密码立即轮换会话并吊销其他设备登录态；全站响应统一附带 CSP、`X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`（公开分享页为 `no-referrer`）与 HTTPS HSTS。支持**两步验证（TOTP）**：账号页生成 Base32 密钥与 otpauth 链接，输入验证器 6 位动态验证码后启用并一次性发放 8 个恢复码（数据库只存恢复码 SHA-256 哈希）；启用后登录需两步提交（密码通过后返回 `twoFactorRequired` 且不下发会话，再提交 `totpCode` 或一次性 `recoveryCode`），关闭需当前密码 + 验证码/恢复码。支持**企业 SSO（OIDC 授权码流程）**：空间管理员在 `/settings/sso` 配置 Issuer（自动读取 `.well-known/openid-configuration` 或手动端点）、Client ID/Secret（AES-GCM 加密存储）、企业邮箱域名与默认角色；登录页填写企业邮箱点击“使用企业 SSO 登录”即跳转身份提供方，回调校验一次性 `state` + 浏览器 Cookie 绑定 + `id_token` 的 iss/aud/exp/nonce，按邮箱匹配已有账号或自动创建账号并以默认角色加入工作空间。
- **文件空间与预览**：支持拖拽整批上传、进度提示、下载（附件模式 + 200 MB 空间配额）、文件夹管理、星标、回收站恢复与永久删除；支持站内鉴权预览图片 / PDF / Markdown / 文本 / CSV / JSON / 日志 / 代码文件。
- **账号、隐私、团队协作与权限控制**：每个云合账号拥有全局唯一账号名，同一邮箱可以创建多个账号；登录支持唯一账号名或邮箱（同邮箱多账号同密码时要求改用账号名），邮箱验证码按具体账号验证，账号名可在个人资料中修改。账号设置新增「查找与隐私」，可分别控制通过完整账号、完整邮箱（列出同邮箱下开启此项的多个账号）、昵称模糊查找，以及是否允许陌生人发送好友申请；通过账号查找不会泄露邮箱。个人空间是默认的大文件夹，`/spaces` 的团队空间定位为其中的共享子文件夹：默认个人空间不作为团队卡片显示，页面提供「全部空间 / 我管理的空间 / 我加入的空间」分组、创建新空间、粘贴邀请链接或邀请码加入空间，并用卡片标签和配色区分队长管理与成员加入；进入空间后侧栏显示“我的空间 / 共享文件夹名”，返回我的空间会切回个人空间。空间级 `owner`（队长）/ `editor` / `viewer` 角色隔离，支持按唯一账号名或邮箱直接添加成员、从好友列表一键加入和邀请链接。首页搜索改为原地结果面板：输入时同时匹配文件名与全文内容，不再跳转页面；直接访问 `/search?q=` 也修复了 SSR/CSR hydration 不一致。好友消息更名为「联系人」：打开后默认铺满左侧功能栏右边的区域，右箭头缩到最右侧并留出中间空白，同一按钮在缩右状态变为左箭头可重新铺满，全屏按钮覆盖整个页面，关闭恢复原页面；所有页面均可使用。新增内置「云合小助手」联系人，新注册账号会收到带「打开使用指南」按钮的欢迎消息，已配置 AI 时直接聊天回答，未配置时返回内置操作指引与指南按钮。`/guide` 提供分类搜索、图文并茂的功能使用指南。支持评论回复、已解决状态、@ 提及通知中心、远程协作光标与 Yjs RelativePosition 内联批注。
- **软件设置、找回密码与群聊**：`/settings/app` 提供当前设备的外观设置（浅色 / 深色 / 跟随系统、五种强调色、液态玻璃与数字 / 红点未读角标）以及桌面工作区、局域网访问、数据与日志目录、GitHub Release 更新检查；偏好保存在本机 `localStorage` 并在页面渲染前应用。登录页支持“忘记密码”，通过真实邮箱验证码重置密码并吊销该账号全部旧会话（需要在服务端配置 Resend 的 `RESEND_API_KEY` 与 `EMAIL_FROM`）。私信新增当前会话搜索、发送失败重试、仅自己可见的清空聊天记录、按会话免打扰；群聊支持邀请好友、未读统计、成员退出、群主解散，并向相关成员发送系统通知。空间队长可在空间设置中导出整个空间为 ZIP（文档 HTML、表格 CSV、原始附件与导出清单）。
- **空间设置、解散与系统通知（最新）**：每个空间都有独立的名称、说明和六种主题色，可从顶栏账号头像左侧的空间入口、团队空间卡片或团队成员弹窗进入 `/settings/space` 修改。回到个人空间时侧栏不显示团队成员入口。空间队长可以解散共享空间，普通成员可以退出空间；解散会清理空间内的文件、版本、评论、权限、邀请与成员关系，退出会立即收回该成员的空间访问权并断开实时协作连接。直接添加成员、通过邀请加入、权限调整、移出成员、空间资料更新、成员退出和空间解散都会向相关成员发送系统消息，统一显示在联系人的只读「云合通知」会话中。首页网格视图为图片和视频文件显示真实封面，媒体通过 `?inline=1` 内联读取且不记入下载动态。
- **共享文件夹路由模型（最新）**：个人空间固定为 `/`，团队共享文件夹使用 `/spaces/{workspaceId}`；打开团队空间不再修改用户的默认工作空间。文件列表、新建、上传、成员管理、邀请和 AI 通过显式 `spaceId` 访问对应容器，无权访问时返回 403。团队页面标题显示共享文件夹名，顶部显示“我的空间 / 共享文件夹名 / 共享空间”。全局搜索使用 `scope=all` 覆盖个人空间和所有可访问共享文件夹，并返回所属位置。联系人有独立状态：从关闭状态唤出时铺满侧栏右侧；在联系人页缩右后中间留白；已侧挂时再次点击联系人保持侧挂；关闭后再次唤出才重新铺满。侧栏不再显示容易被误认为通知的文件数量角标。AI 小助手仅作为联系人里的特殊聊天对象，不出现在团队邀请或成员选择列表；AI 回复与用户消息已读在同一次操作完成。
- **在线协作文档**：内置 10 套模板（空白文档、会议纪要、项目计划、周报、OKR、项目复盘、产品需求文档、项目方案、活动策划、读书笔记）；支持中文字体/字号/行距/文字颜色/高亮、加粗斜体等富文本样式、任务清单、行内代码、代码块（lowlight/common 语法高亮）、分割线、提示框、当前日期与文档内表格、魔数校验正文插图（PNG / JPEG / WebP / GIF / AVIF，单张 ≤ 8 MB、单文档 ≤ 200 张）、查找替换（`Ctrl/⌘+F`）、链接编辑（`Ctrl/⌘+K`）、历史版本快照（手动保存 + 编辑静默 30 秒自动留档 + 命名与并排差异对比 + 可拖动时间轴选择任意版本并一键恢复，空间队长可永久删除单条历史版本）；离线编辑与恢复——完整 Yjs 状态快照写入 IndexedDB（按账号绑定，断网重开仍能显示正文并继续编辑），未同步增量同时保留 localStorage 草稿队列，恢复联网后拉取云端增量并按 Yjs 合并重放本地草稿；支持 Word（`.docx`）、Markdown（`.md` / `.markdown`）与纯文本（`.txt`）导入，以及 HTML / Word / Markdown / TXT / PDF 导出（含任务清单、字体和安全链接；桌面版由 Electron 本机引擎直接生成 PDF）。
- **统一新建中心与在线画布**：首页的新建入口整合为 WPS / 腾讯文档风格的选择中心，支持分类、搜索、模板预览、文件夹、上传与导入文档。可创建在线文档、在线表格（空白、任务清单、预算与支出、项目排期、考勤记录）、在线收集表、思维导图、流程图和智能白板：收集表支持设计题型、必填/选项、预览填写、回复汇总与 CSV 导出；思维导图支持多级分支、添加/删除/改名/换色；流程图支持开始/处理/判断/结束节点、编辑说明和调整顺序；白板支持彩色便签自由拖动与编辑。四种新类型以真实文件保存到当前团队空间，支持自动保存、只读权限、首页列表与回收站，不依赖第三方服务。文档与表格的历史版本面板也支持由空间队长永久删除单条历史版本，且不会改动当前内容。
- **在线表格**：支持多人实时协同——写入后经 `RealtimeHub` 即时广播单元格增量（`cells` 消息，含表格级单调版本号 `rev` 与来源标签页），其他端按版本号增量合并、发现版本不连续时自动完整同步；写入可携带 `baseRev` 做乐观并发检测，同一单元格并发修改按后写入者生效并在回包中返回被覆盖的原值；成员当前工作表和选区写入 `sheet_presence` 并实时广播（`presence` 消息），表格中显示远程协作者的光标框、姓名标签与头像；断网时单元格编辑与批量写入进入本机离线队列（localStorage，按单元格合并并保留最早 `baseRev`），保留乐观显示并提示“离线待同步 N”，联网或轮询恢复后自动按原 `baseRev` 重放、处理冲突并刷新离线计数；表格规模扩展至 52 列 × 1000 行（超过 120 行自动启用行虚拟滚动）；支持在任意位置插入/删除行列——单元格、合并区域与同表公式引用自动平移，指向被删行列的引用变为 `#REF!`（字符串与跨表引用保持不动）；支持拖拽列头右缘调整列宽并按工作表持久化；复制粘贴公式时相对引用按偏移自动调整、`$` 绝对引用保持不变；单元格批注（对单元格/区域评论，单元格右上角显示红色角标，批注面板支持回复、解决与点击定位并选中区域）；表格版本历史（整张表快照：所有工作表、单元格、公式原文、合并区域与规则配置；手动保存 + 编辑静默 30 秒自动留档 + 同内容自动去重 + 命名 + 时间轴选择 + 一键恢复并在恢复前自动备份当前内容，最多保留 40 个版本）；另支持多工作表 Tabs、完整的公式引擎（词法/语法树求值：单元格与区域引用、`$` 绝对引用、跨工作表引用 `Sheet2!A1` / `'My Sheet'!A1:A3`、算术/比较/连接/百分比运算；SUM / AVERAGE / MAX / MIN / COUNT / COUNTA / COUNTBLANK / PRODUCT / MEDIAN、ROUND / ROUNDUP / ROUNDDOWN / ABS / INT / MOD / SQRT / POWER / SIGN、IF / IFERROR / IFNA / AND / OR / NOT / IS\*、SUMIF / COUNTIF / AVERAGEIF / SUMIFS / COUNTIFS / AVERAGEIFS、VLOOKUP / INDEX / MATCH、LEFT / RIGHT / MID / LEN / TRIM / UPPER / LOWER / FIND / VALUE / CONCAT、DATE / YEAR / MONTH / DAY / TODAY / NOW，以及 `#DIV/0!` / `#VALUE!` / `#REF!` / `#NAME?` / `#N/A` / `#NUM!` 错误值；带图级别求值缓存、5,000 单元格预算与循环引用保护，跨表数据按公式引用按需加载并随实时增量同步）、单元格样式/边框/数字格式、合并单元格、冻结首行、筛选与排序、条件格式、数据验证、柱状/折线/饼图、数据透视汇总、区域 TSV 复制粘贴、`.xlsx` / `.csv` 按需导入导出（无漏洞 `read-excel-file` / `write-excel-file` + 纯 JS CSV 导出），以及服务端 PDF 导出与浏览器打印回退。
- **AI 助手**：空间管理员在 `/settings/ai` 配置 OpenAI 兼容接口的 Base URL、模型与 API Key（Key 在服务端以 AES-GCM 加密后存入 `ai_settings` 表，优先使用 `AI_KEY_SECRET` 环境变量作为口令，未配置时在 `app_settings` 表自动生成每安装唯一的随机口令；读取/保存接口永不回传明文）。文档工具栏“AI 助手”支持选中文字润色、翻译（中/英）与全文要点摘要，文档任务支持**流式输出**（逐字显示），结果可替换选区、插入光标处或复制；表格工具栏“AI 公式”把选区表头与示例数据作为上下文，生成公式并一键填入选区左上角单元格。AI 设置页为空间管理员提供**用量统计**（最近 1/7/30/90 天的调用次数、成功失败、字符数、耗时、按任务/成员/日期分布与最近 20 条记录，数据来自 `ai_usage` 表）；文档/表格 AI 面板内可**按文档开关** AI 助手（`GET/PUT /api/files/[id]/ai`，关闭后该文档所有成员调用返回 403，不影响其他文档）。所有请求经服务端 `/api/ai/assist` 代理并按成员限流（5 分钟 30 次），仅可编辑成员可调用，上游异常映射为 502/504 且不透传内部细节。
- **分享与权限细化**：仅空间管理员/编辑者可创建 7 天 / 30 天 / 自定义 1–90 天 / 永久链接，可选 ≥ 6 位访问密码、水印文字与“禁止复制与导出”（分享页拦截复制/剪切/右键/拖拽与打印快捷键并叠加水印层）；支持按人分享——链接可限定指定登录邮箱（`invite_email`），非该邮箱账号无法查看；支持可编辑链接（`role=editor`，需登录并用邮箱核验），兑换后仅对该篇文档生效（空间成员通过 `file_grants` 提升，站外用户写入 `shared_file_access`，访问上下文、实时 WebSocket 鉴权、在线状态与文档增量写入均按单文件权限放行，不能访问空间内其他文档）；成功访问与链接兑换写入协作动态（`activities`，60 秒内同访客去重）；指定邮箱已注册云合账号时，创建链接自动给对方发一条带分享链接的站内通知（非空间成员也可在通知中心看到，点击直接打开并兑换访问权）；分享面板新增“外部成员访问”列表（姓名/邮箱/角色/到期时间），可单点撤销某个站外成员的访问并立即以 4003 踢断其在线 WebSocket；删除分享链接时自动回收通过该链接兑换的全部外部访问；正文图片通过分享 token 直接渲染，撤销或删除文档后立即失效。
- **审计后台与附件全文检索**：空间管理员可在 `/settings/audit` 查看审计日志——合并协作动态（`activities`：文件、成员权限、分享链接、AI 设置、上传下载等）与账号安全事件（`security_events`：密码登录/失败、退出登录、修改密码、退出其他设备、启用/关闭两步验证、SSO 登录与失败、SSO 配置变更等），支持按关键词、分类（文件/成员与权限/登录与账号安全/AI 助手/分享）、最近 1/7/30/90/365 天筛选与分页，展示总数/今日事件/安全事件/涉及成员等统计，并可导出带 UTF-8 BOM 的 CSV；仅空间管理员可读和导出，审计按工作空间隔离。附件上传时自动提取正文建立全文索引（`files.extracted_text`）：支持 txt/md/csv/json/代码等文本类文件、HTML（剥离脚本样式与标签）、DOCX（内置 ZIP 解析 `word/document.xml`）与 PDF（未压缩与 FlateDecode 文本流基本提取），`/api/search` 同时检索文档、表格与附件正文并返回摘要片段与预览链接（`/?file=<id>`）。
- **实时通知与服务端 PDF**：`RealtimeHub` Durable Object 校验会话和文件权限并广播变更（文档广播“有变更”通知触发 Yjs 拉取，表格广播 `cells` 增量与 `presence` 选区；按连接限速、只读成员禁发、权限变更立即踢线），断线与后台标签页自动降频/暂停并回退轮询；服务端 PDF 采用异步任务表 + `PdfQueue` 并发互斥锁 + Cloudflare Browser Rendering（禁用 JS 与外网子资源请求防 SSRF）+ R2 暂存，24 小时过期自动清理。

## 本地开发与部署

环境要求：Node.js `>= 22.18.0`（仓库内置 `.nvmrc` 推荐 `24`）。可选环境变量见 `.env.example`，Cloudflare 部署配置结构见 `wrangler.example.jsonc`（真实环境 `.cloudflare-deploy.jsonc` 由部署脚本在本地生成，已加入 `.gitignore` 不会提交入库）。

### 首次初始化与本地启动

```sh
npm ci
npm run build
npm run db:migrate:local
npm run dev
```

- `npm run db:migrate:local`（`scripts/migrate-local.mjs`）基于 `schema_migrations` 表**幂等执行** `drizzle/0000_*.sql` 至最新迁移（含 `0024_sheet_realtime_collab.sql` 表格实时协同、`0025_comment_inline_anchor.sql` 内联批注锚点列、`0026_share_link_permissions.sql` 分享权限扩展、`0027_ai_settings.sql` 空间 AI 配置、`0028_sheet_comments_and_versions.sql` 表格单元格批注锚点与版本历史、`0029_share_notifications_link.sql` 分享通知链接、`0030_ai_enhancements.sql` AI 用量与文档开关、`0031_audit_search_2fa_sso.sql` 安全审计、两步验证与 SSO、`0032_user_profile.sql` 用户头像样式和个人简介、`0033_email_verification.sql` 邮箱验证状态和验证码表、`0034_user_avatar.sql` 自定义头像对象键与类型、`0035_sheet_editing_lease.sql` 表格正在编辑租约标记、`0036_friends_and_messages.sql` 好友关系与私信表、`0037_usernames_and_privacy.sql` 唯一账号名、可重复邮箱与搜索隐私设置，以及 `0038_assistant_and_welcome.sql` AI 小助手、欢迎消息及消息操作按钮列）：对旧库会自动基线登记已存在的历史迁移，重复执行零副作用。
- 最新迁移 `0039_space_profiles_and_notice.sql` 为 `workspaces` 增加 `description` 与 `color_style`，并创建只读系统账号「云合通知」（`system_yunhe_notice` / `@yunhe_notice`）。
- 迁移 `0040_message_attachments_and_space_icons.sql` 新增 `message_attachments` 聊天附件表，并为 `workspaces` 增加自定义图标对象键与类型列。消息现支持图片、视频、文件和从个人/团队空间文件中选择发送；空间支持自定义图标和成员角色管理，个人账号支持修改登录邮箱。
- 迁移 `0041_remove_welcome_seed_doc.sql` 移除早期自动创建的「欢迎使用云合.md」示例文档；新账号不再生成这份欢迎文件。
- 本地开发服务默认运行在 `http://127.0.0.1:5173`，登录页为 `/login`。本机便捷入口：双击 `启动云合.cmd`（仅本机）、`启动云合-局域网.cmd`（同局域网演示）或 `启动云合-公网.cmd`（基于生产构建 + Cloudflare Quick Tunnel 临时演示，演示结束关闭窗口即断开）。
- 若本机 Miniflare 元数据异常，关闭服务后运行 `修复本地数据库.cmd` 即可重建元数据而不影响业务 SQLite。

### 部署到 Cloudflare Workers

```sh
npx wrangler login
npm run build
node scripts/deploy-cloudflare.mjs
```

部署脚本会自动识别/创建 D1 与 R2（无 R2 时自动回退 KV），生成本地 `.cloudflare-deploy.jsonc`，通过 `schema_migrations` 幂等应用未执行的远程 D1 迁移，并执行 `wrangler deploy`。

### GitHub Actions 自动部署

仓库已提供 `.github/workflows/deploy-cloudflare.yml`：每次推送到 `main` 分支（或手动触发 `workflow_dispatch`）时，会自动执行类型检查、离线单元测试、生产构建、远端 D1 幂等迁移与 Cloudflare Workers 部署（支持并发排队，不会中断正在执行的迁移）。

在 GitHub 仓库的 **Settings → Secrets and variables → Actions → Repository secrets** 中配置以下密钥后即可生效：

- `CLOUDFLARE_API_TOKEN`（必填）：在 Cloudflare 控制台创建的 API Token，需授予账号级权限：`Workers Scripts: Edit`、`D1: Edit`、`Workers R2 Storage: Edit`、`Account Settings: Read`。
- `CLOUDFLARE_ACCOUNT_ID`（可选）：多账号场景下用于指定目标 Cloudflare Account ID。

如需自定义 Worker 名称、D1/R2 名称或存储模式，可在同页的 **Variables** 中设置 `YUNHE_WORKER_NAME`、`YUNHE_D1_NAME`、`YUNHE_R2_NAME`、`YUNHE_STORAGE`（默认 `docs` / `yunhe-docs-db` / `yunhe-docs-files` / `r2`）。

### 真实邮箱验证码与 Turnstile

- 在 Resend 注册并创建 API Key，将密钥写入本地 `.dev.vars` 的 `RESEND_API_KEY`（该文件已被 `.gitignore` 忽略，不会提交）。测试阶段收件人可先填写注册 Resend 的同一邮箱，`EMAIL_FROM` 可使用 `云合文档 <onboarding@resend.dev>`。
- 正式发信需要把自己的域名添加到 Resend，并按提示配置 SPF、DKIM；随后把 `EMAIL_FROM` 改为该域名下的发件地址。建议配置随机的 `EMAIL_CODE_SECRET`。
- 邮箱验证码当前默认关闭：`EMAIL_VERIFICATION_REQUIRED=0` 时，注册后直接创建登录会话，登录也不要求邮箱验证码，便于本地开发和测试。以后需要恢复时，将 `EMAIL_VERIFICATION_REQUIRED` 设为 `1` 并确保 `RESEND_API_KEY` 与 `EMAIL_FROM` 已配置；此时注册会发送 6 位验证码，验证成功前不会创建登录会话，已有未验证账号登录时也会自动补发验证码。
- Cloudflare Turnstile 在控制台创建站点后得到公开的 Site Key 与服务端 Secret Key，分别写入 `TURNSTILE_SITE_KEY` 和 `TURNSTILE_SECRET_KEY`。两个值齐全后，注册、登录和重发验证码会自动启用人机验证。
- 线上部署使用 `wrangler secret put RESEND_API_KEY`、`EMAIL_FROM`、`EMAIL_CODE_SECRET`、`TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` 配置，不要把密钥写进 `wrangler.json` 或代码仓库；恢复邮箱验证时同时设置普通环境变量 `EMAIL_VERIFICATION_REQUIRED=1`。

## 质量保障与测试

```sh
# 静态类型检查与代码规范
node ./node_modules/typescript/bin/tsc --noEmit --incremental false
npm run lint

# 生产依赖漏洞扫描
npm audit --omit=dev

# 全部离线单元测试（无需启动服务）
npm test

# 生产构建
npm run build
```

本地生产 Worker 集成测试（需先构建并启动本地 Worker，所有测试均通过真实 `/api/auth/register` 会话 Cookie 鉴权，不再依赖伪造身份头）：

```sh
node tests/api-smoke.mjs http://127.0.0.1:8787
node tests/auth-api.mjs http://127.0.0.1:8787
node tests/document-collaboration.mjs http://127.0.0.1:8787
node tests/document-versions-api.mjs http://127.0.0.1:8787
node tests/document-import-api.mjs http://127.0.0.1:8787
node tests/document-images-api.mjs http://127.0.0.1:8787
node tests/file-permissions-api.mjs http://127.0.0.1:8787
node tests/comments-api.mjs http://127.0.0.1:8787
node tests/notifications-api.mjs http://127.0.0.1:8787
node tests/anchors-presence-api.mjs http://127.0.0.1:8787
node tests/share-links-api.mjs http://127.0.0.1:8787
node tests/share-password-api.mjs http://127.0.0.1:8787
node tests/search-templates-api.mjs http://127.0.0.1:8787
node tests/sheets-api.mjs http://127.0.0.1:8787
node tests/sheet-formats-api.mjs http://127.0.0.1:8787
node tests/sheet-import-api.mjs http://127.0.0.1:8787
node tests/sheet-advanced-api.mjs http://127.0.0.1:8787
node tests/sheet-collab-api.mjs http://127.0.0.1:8787
node tests/sheet-structure-api.mjs http://127.0.0.1:8787
node tests/sheet-comments-versions-api.mjs http://127.0.0.1:8787
node tests/comment-anchors-api.mjs http://127.0.0.1:8787
node tests/share-permissions-api.mjs http://127.0.0.1:8787
node tests/share-notify-access-api.mjs http://127.0.0.1:8787
node tests/ai-api.mjs http://127.0.0.1:8787
node tests/ai-enhanced-api.mjs http://127.0.0.1:8787
node tests/pwa-shell-api.mjs http://127.0.0.1:8787
node tests/security-audit-api.mjs http://127.0.0.1:8787
```

CI 流水线（`.github/workflows/ci.yml`）会在每次推送与 PR 时自动执行 `tsc`、`eslint`、`npm audit --omit=dev --audit-level=high`、`npm test`、生产构建以及本地 D1 迁移 + 本地 Worker 核心 API 集成测试。

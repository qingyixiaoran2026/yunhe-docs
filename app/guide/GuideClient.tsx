"use client";
import { useMemo, useState } from "react";
import {
  ArrowLeft,
  AtSign,
  BookOpen,
  Check,
  ClipboardList,
  Cloud,
  FileText,
  FolderOpen,
  History,
  Lock,
  MessageSquare,
  Network,
  Plus,
  Search,
  SearchCheck,
  Share2,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Table,
  Users,
  Workflow,
  X,
} from "lucide-react";
import "./guide.css";

type VisualKind =
  | "create"
  | "doc"
  | "sheet"
  | "canvas"
  | "space"
  | "message"
  | "account"
  | "privacy"
  | "history"
  | "share";
type Article = {
  id: string;
  category: "start" | "create" | "collab" | "account";
  title: string;
  summary: string;
  steps: string[];
  tip: string;
  visual: VisualKind;
  keywords: string;
};

const CATEGORIES = [
  { id: "all", label: "全部功能", icon: BookOpen },
  { id: "start", label: "快速开始", icon: Sparkles },
  { id: "create", label: "创作与内容", icon: FileText },
  { id: "collab", label: "团队与协作", icon: Users },
  { id: "account", label: "账号与隐私", icon: SearchCheck },
] as const;

const ARTICLES: Article[] = [
  {
    id: "workspace-home",
    category: "start",
    title: "工作台：新建、打开与整理",
    summary:
      "首页把“新建”和“打开”并排放在右上角，宽度与右侧团队空间卡片对齐。新建进入创作中心，打开会读取本地文件并保存到当前空间。",
    steps: [
      "点击「新建」选择一个类型或模板，例如周报、预算表、收集表或思维导图。",
      "点击「打开」选择本地文件；支持预览的文件会立即打开，同时成为空间里的文件。",
      "文件可以加星标、重命名、移动到文件夹或移入回收站，回收站中的内容可以恢复。",
    ],
    tip: "把文件拖到页面上也可以批量上传，单个文件最大 20 MB。",
    visual: "create",
    keywords: "首页 新建 打开 上传 星标 文件夹 回收站 排版",
  },
  {
    id: "new-center",
    category: "start",
    title: "新建中心：六种真实可用的在线内容",
    summary:
      "统一的新建面板参考 WPS 与腾讯文档，左侧选类型，右侧搜索和预览模板。所有入口都会创建真实文件，不是静态展示。",
    steps: [
      "在线文档：10 个模板，包括会议纪要、项目计划、PRD、项目方案和读书笔记。",
      "在线表格：空白、任务清单、预算与支出、项目排期、考勤记录，预算模板带现成公式。",
      "在线收集表、思维导图、流程图、智能白板：支持自动保存、只读权限和回收站。",
    ],
    tip: "在顶部搜索框输入“预算”“周报”“流程图”可以直接筛选对应模板。",
    visual: "canvas",
    keywords:
      "新建中心 模板 文档 表格 收集表 思维导图 流程图 白板 WPS 腾讯文档",
  },
  {
    id: "document-editor",
    category: "create",
    title: "在线文档：功能区、目录与状态栏",
    summary:
      "文档页整组页头固定，包含开始、插入、页面、审阅与 AI。标题统一在顶部页头直接编辑，保持正文纸面清爽专注。",
    steps: [
      "开始：字体、字号、行距、加粗、颜色、高亮、对齐、格式刷和列表。",
      "插入：图片、表格、分割线、引用、提示框、当前日期、代码块与行内代码。",
      "页面：缩放、行距和全屏；审阅与 AI：查找替换、批注、历史版本、字数和 AI 助手。",
    ],
    tip: "左上角三横线菜单里可以重命名、导出、打印、打开目录或展开评论。",
    visual: "doc",
    keywords: "文档 编辑器 格式刷 提示框 日期 目录 字数 页数 AI 导出 历史",
  },
  {
    id: "sheet-editor",
    category: "create",
    title: "在线表格：公式、多表与协作软锁",
    summary:
      "表格支持多工作表、公式、条件格式、图表、数据透视和版本历史。别人正在编辑单元格时会显示彩色边框和姓名。",
    steps: [
      "新建时可选择任务、预算、排期或考勤模板，空表也可以直接输入内容。",
      "同一格正在被其他成员编辑时，会显示“姓名 正在编辑”的彩色框，短时软锁避免同时覆盖。",
      "版本历史由队长决定是否回档；过去版本可以单条永久删除，不会影响当前表格。",
    ],
    tip: "表格支持离线队列，断网后的修改会在恢复连接后按顺序重放。",
    visual: "sheet",
    keywords: "表格 公式 工作表 条件格式 图表 数据透视 版本 软锁",
  },
  {
    id: "creative-tools",
    category: "create",
    title: "收集表、思维导图、流程图与白板",
    summary:
      "四种轻量创作工具使用同一套文件、权限和自动保存机制，适合活动报名、意见收集和讨论整理。",
    steps: [
      "收集表：添加单行、多行、单选、多选、下拉题，预览填写后查看回复并导出 CSV。",
      "思维导图：点击节点右上角加号添加分支，支持改名、换色与整支删除。",
      "流程图：添加开始、处理、判断、结束节点；白板：拖动彩色便签自由整理想法。",
    ],
    tip: "它们都会出现在首页文件列表里，也能被移动、星标和永久删除。",
    visual: "canvas",
    keywords: "收集表 表单 回复 CSV 思维导图 流程图 白板 便签",
  },
  {
    id: "team-spaces",
    category: "collab",
    title: "团队空间：我的空间里的共享文件夹",
    summary:
      "默认的个人空间不会刻意显示成团队卡片。团队空间是共享文件夹，可以自己创建并管理，也可以通过邀请加入别人的空间。",
    steps: [
      "在团队空间页点击「创建新空间」，创建一个由自己管理的共享文件夹。",
      "点击「加入空间」粘贴邀请链接或 64 位邀请码，加入后显示在“我加入的空间”。",
      "页面提供全部、我管理的、我加入的三种查看方式，卡片标签和配色会区分管理身份与成员身份。",
    ],
    tip: "进入团队空间只是在当前页面打开共享文件夹，个人空间里的文件仍保留在原处。",
    visual: "space",
    keywords: "团队空间 工作空间 切换 创建 成员 头像 队长 目录",
  },
  {
    id: "invite-members",
    category: "collab",
    title: "邀请成员与团队权限",
    summary:
      "队长可以按唯一账号名直接添加已注册用户，也可以从好友列表一键加入，或生成 7 天邀请链接。",
    steps: [
      "按账号添加：输入 @账号名 最准确；同一邮箱下有多个账号时不会随意选中某个账号。",
      "从好友添加：在团队弹窗里切换「好友」，选择身份后一键加入。",
      "角色分为队长、成员·可编辑、成员·只读；修改权限或移除成员会立即断开其协作连接。",
    ],
    tip: "邮箱可以对应多个账号，因此团队添加也优先使用唯一账号名。",
    visual: "space",
    keywords: "邀请 成员 账号 邮箱 好友 队长 可编辑 只读 链接",
  },
  {
    id: "messenger",
    category: "collab",
    title: "联系人：侧栏右侧的大工作区和 AI 小助手",
    summary:
      "从关闭状态点击联系人，默认铺满功能栏右侧区域；在联系人页点右箭头后缩到最右侧、中间留白。切换到其他栏目时原页面正常显示，联系人只挂在右侧。",
    steps: [
      "联系人列表包含好友和「云合小助手」，新账号还会收到带使用指南按钮的欢迎消息。",
      "输入 @账号 可添加好友；好友消息显示已读或未读。",
      "AI 小助手在空间已配置模型时直接回答，未配置时提供内置操作指引，并附上使用指南按钮。",
    ],
    tip: "已经侧挂时再次点击联系人会保持侧挂；关闭后再次唤出才重新铺满。右箭头和左箭头是同一个位置的两个状态按钮。",
    visual: "message",
    keywords: "联系人 好友 消息 私信 AI 小助手 布满 缩右 展开 全屏 已读 未读",
  },
  {
    id: "friend-privacy",
    category: "account",
    title: "唯一账号、重复邮箱与查找隐私",
    summary:
      "每个账号都有全局唯一的账号名。邮箱用于登录验证，同一邮箱可以注册多个账号；别人主要通过账号名区分和找到你。",
    steps: [
      "注册时填写唯一账号名（3–20 位，字母开头）和邮箱；昵称只用于显示。",
      "加好友时输入 @账号名可以直接查找；输入完整邮箱会列出该邮箱下所有允许被邮箱查找的账号。",
      "在「账号设置 → 查找与隐私」分别控制账号查找、邮箱查找、昵称查找和是否接收陌生申请。",
    ],
    tip: "邮箱查找和昵称模糊查找默认关闭；已有好友和同空间成员不受影响。",
    visual: "privacy",
    keywords: "账号 用户名 邮箱 多个账号 重复 隐私 搜索 查找 好友申请 设置",
  },
  {
    id: "account-security",
    category: "account",
    title: "账号设置：资料、密码、两步验证与设备",
    summary:
      "账号设置采用左侧导航：公共资料、查找与隐私、密码与认证、登录设备。头像点击即可上传，昵称和账号名也能修改。",
    steps: [
      "公共资料：更换头像、昵称、账号名、简介和头像主题色。",
      "密码与认证：改密后其他设备自动退出，可开启 TOTP 两步验证并保存恢复码。",
      "登录设备：查看当前设备，或一键退出其他浏览器。",
    ],
    tip: "账号名修改后立即影响好友搜索与登录，旧账号名会被释放。",
    visual: "account",
    keywords: "头像 昵称 账号名 密码 两步验证 2FA 恢复码 设备",
  },
  {
    id: "history-rollback",
    category: "collab",
    title: "历史版本与回档",
    summary:
      "文档和表格会手动保存版本，也会在编辑静默 30 秒后自动留档。版本面板支持时间轴、命名和并排差异对比。",
    steps: [
      "从文档或表格左上角菜单打开「历史版本」。",
      "队长可以把整篇内容恢复到任意版本，恢复前会自动备份当前内容。",
      "队长也可以删除某一条过去版本；删除只影响快照，不会改变当前正文或表格。",
    ],
    tip: "普通成员可以保存和查看版本，整篇回档与删除历史版本只允许空间队长操作。",
    visual: "history",
    keywords: "历史版本 回档 恢复 删除版本 时间轴 对比 快照 管理员 队长",
  },
  {
    id: "share-security",
    category: "collab",
    title: "分享、权限与安全",
    summary:
      "文档可以生成带有效期、密码、水印和禁止复制导出的分享链接；移动端可调用系统分享，桌面端可复制链接和二维码。",
    steps: [
      "分享面板支持微信、QQ、二维码与复制链接四个入口。",
      "可以限定指定登录邮箱，或创建仅对该篇文档生效的可编辑链接。",
      "所有操作会记录协作动态；外部访问可随时撤销并立即断开。",
    ],
    tip: "对外分享正文图片使用分享 token，撤销链接后立即失效。",
    visual: "share",
    keywords: "分享 微信 QQ 二维码 链接 密码 水印 禁止复制 权限 安全",
  },
];

function Visual({ kind }: { kind: VisualKind }) {
  if (kind === "create") {
    return (
      <div className="gd-visual gd-v-create">
        <div className="gd-v-pair">
          <span>
            <Plus size={15} />
            新建
          </span>
          <span>
            <FolderOpen size={15} />
            打开
          </span>
        </div>
        <div className="gd-v-files">
          <i />
          <i />
          <i />
        </div>
      </div>
    );
  }
  if (kind === "doc") {
    return (
      <div className="gd-visual gd-v-doc">
        <div className="gd-v-ribbon">
          <b />
          <b />
          <b />
          <b />
          <b />
        </div>
        <div className="gd-v-paper">
          <strong />
          <i />
          <i />
          <i className="short" />
          <em>约 2 页 · 328 字</em>
        </div>
      </div>
    );
  }
  if (kind === "sheet") {
    return (
      <div className="gd-visual gd-v-sheet">
        <div className="gd-v-sheet-bar">
          <span />
          <span />
          <span />
        </div>
        <div className="gd-v-grid">
          {Array.from({ length: 20 }).map((_, index) => (
            <i
              key={index}
              className={
                index === 0 || index === 1 || index === 4 || index === 5
                  ? "head"
                  : index === 12 || index === 13
                  ? "formula"
                  : ""
              }
            />
          ))}
        </div>
      </div>
    );
  }
  if (kind === "canvas") {
    return (
      <div className="gd-visual gd-v-canvas">
        <span className="note one">
          <StickyNote size={14} />
          活动报名
        </span>
        <span className="note two">
          <Network size={14} />
          项目分支
        </span>
        <span className="note three">
          <Workflow size={14} />
          审批流程
        </span>
        <span className="note four">
          <ClipboardList size={14} />
          收集回复
        </span>
      </div>
    );
  }
  if (kind === "space") {
    return (
      <div className="gd-visual gd-v-space">
        <div className="gd-v-space-card">
          <span className="a">产</span>
          <div>
            <strong>产品设计组</strong>
            <small>3 位成员 · 12 个项目</small>
          </div>
          <b>队长</b>
        </div>
        <div className="gd-v-space-card current">
          <span className="b">项</span>
          <div>
            <strong>项目协作</strong>
            <small>2 位成员 · 8 个项目</small>
          </div>
          <b>进入</b>
        </div>
      </div>
    );
  }
  if (kind === "message") {
    return (
      <div className="gd-visual gd-v-message">
        <div className="gd-v-page-lines">
          <i />
          <i />
          <i />
          <i />
        </div>
        <div className="gd-v-dock">
          <header>
            <MessageSquare size={13} />
            <span>联系人</span>
            <i />
            <i />
          </header>
          <p className="right">
            明天一起看进度吗？<small>已读</small>
          </p>
          <p className="left">可以，我整理好方案。</p>
          <footer>
            输入消息…<b>发送</b>
          </footer>
        </div>
      </div>
    );
  }
  if (kind === "account") {
    return (
      <div className="gd-visual gd-v-account">
        <div className="gd-v-avatar">莫</div>
        <div>
          <strong>莫凡</strong>
          <small>@yunhe_mofan</small>
          <em>
            <ShieldCheck size={11} />
            邮箱已验证 · 两步验证已开启
          </em>
        </div>
      </div>
    );
  }
  if (kind === "privacy") {
    return (
      <div className="gd-visual gd-v-privacy">
        <div className="gd-v-privacy-head">
          <AtSign size={15} />
          <div>
            <strong>查找与隐私</strong>
            <small>@yunhe_mofan</small>
          </div>
          <SearchCheck size={17} />
        </div>
        <div className="gd-v-toggle">
          <span>通过完整账号查找</span>
          <i className="on" />
        </div>
        <div className="gd-v-toggle">
          <span>通过邮箱查找同邮箱账号</span>
          <i />
        </div>
        <div className="gd-v-toggle">
          <span>允许陌生人申请</span>
          <i className="on" />
        </div>
      </div>
    );
  }
  if (kind === "history") {
    return (
      <div className="gd-visual gd-v-history">
        <div className="gd-v-timeline">
          <i />
          <i />
          <i />
          <b />
        </div>
        <div className="gd-v-version-list">
          <div>
            <History size={14} />
            <span>当前版本 · 刚刚</span>
          </div>
          <div>
            <span>手动命名 · 昨天</span>
            <em>恢复</em>
          </div>
          <div>
            <span>自动留档 · 周一</span>
            <em>删除</em>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="gd-visual gd-v-share">
      <div className="gd-v-link">
        <Share2 size={15} />
        <span>docs.yunhe.workers.dev/share/…</span>
        <b>复制</b>
      </div>
      <div className="gd-v-share-chips">
        <span>微信</span>
        <span>QQ</span>
        <span>二维码</span>
        <span>
          <Lock size={12} />
          密码
        </span>
      </div>
    </div>
  );
}

export default function GuideClient() {
  const [category, setCategory] =
    useState<(typeof CATEGORIES)[number]["id"]>("all");
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return ARTICLES.filter(
      (article) =>
        (category === "all" || article.category === category) &&
        (!normalized ||
          (
            article.title +
            " " +
            article.summary +
            " " +
            article.keywords +
            " " +
            article.steps.join(" ")
          )
            .toLowerCase()
            .includes(normalized))
    );
  }, [category, query]);

  return (
    <div className="guide-page">
      <header className="guide-topbar">
        <a className="guide-brand" href="/">
          <span>
            <Cloud size={21} />
          </span>
          <div>
            <strong>云合文档</strong>
            <small>使用指南</small>
          </div>
        </a>
        <a className="guide-back" href="/">
          <ArrowLeft size={15} />
          返回工作台
        </a>
        <label className="guide-search">
          <Search size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索功能，例如：历史版本、查找隐私、团队空间、AI 小助手…"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
            >
              <X size={14} />
            </button>
          )}
        </label>
      </header>
      <div className="guide-layout">
        <aside className="guide-nav">
          <span>功能介绍</span>
          {CATEGORIES.map((item) => (
            <button
              type="button"
              key={item.id}
              className={category === item.id ? "active" : ""}
              onClick={() => setCategory(item.id)}
            >
              <item.icon size={17} />
              <span>{item.label}</span>
              <em>
                {item.id === "all"
                  ? ARTICLES.length
                  : ARTICLES.filter((article) => article.category === item.id)
                      .length}
              </em>
            </button>
          ))}
          <div className="guide-nav-note">
            <Sparkles size={16} />
            <p>
              所有在线内容都会自动保存。遇到问题时，也可以打开联系人询问队友或
              AI 小助手。
            </p>
          </div>
        </aside>
        <main className="guide-content">
          <section className="guide-intro">
            <div>
              <span>云合文档 · 帮助中心</span>
              <h1>使用指南</h1>
              <p>
                按功能了解如何新建内容、使用共享文件夹式的团队空间、保护账号隐私，以及使用可铺满、可缩右的联系人与
                AI 小助手。每一项都对应产品里的真实功能。
              </p>
            </div>
            <div className="guide-intro-visual">
              <div>
                <FileText size={17} />
                <strong>写文档</strong>
                <small>10 套模板 · 多人协作</small>
              </div>
              <div>
                <Table size={17} />
                <strong>做表格</strong>
                <small>公式 · 图表 · 回档</small>
              </div>
              <div>
                <MessageSquare size={17} />
                <strong>联系人与 AI</strong>
                <small>右侧停靠 · 已读回执</small>
              </div>
            </div>
          </section>
          <div className="guide-result-head">
            <h2>
              {query.trim()
                ? "搜索结果"
                : CATEGORIES.find((item) => item.id === category)?.label}
            </h2>
            <span>{visible.length} 项功能</span>
          </div>
          {visible.length ? (
            <div className="guide-article-list">
              {visible.map((article, index) => (
                <article className="guide-article" key={article.id}>
                  <div className={"guide-article-visual tone-" + (index % 4)}>
                    <Visual kind={article.visual} />
                  </div>
                  <div className="guide-article-body">
                    <div className="guide-article-title">
                      <span>{String(index + 1).padStart(2, "0")}</span>
                      <h2>{article.title}</h2>
                    </div>
                    <p className="guide-article-summary">{article.summary}</p>
                    <ol>
                      {article.steps.map((step) => (
                        <li key={step}>
                          <Check size={14} />
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                    <div className="guide-article-tip">
                      <Sparkles size={15} />
                      <p>{article.tip}</p>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="guide-empty">
              <Search size={30} />
              <h2>没有找到相关功能</h2>
              <p>试试搜索“账号”“文档”“团队空间”或清空关键词。</p>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setCategory("all");
                }}
              >
                查看全部功能
              </button>
            </div>
          )}
          <footer className="guide-footer">
            <ShieldCheck size={15} />
            <span>云合文档 · 有序、安全、协作</span>
            <a href="/spaces">
              <Users size={15} />
              进入团队空间
            </a>
            <button
              type="button"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent("yunhe:messenger", {
                    detail: { open: true, view: "list", contactsPage: true },
                  })
                )
              }
            >
              <MessageSquare size={15} />
              打开联系人
            </button>
          </footer>
        </main>
      </div>
    </div>
  );
}

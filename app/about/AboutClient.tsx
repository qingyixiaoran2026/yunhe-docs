"use client";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  FileText,
  GitBranch,
  Heart,
  MessageSquare,
  MonitorSmartphone,
  Star,
  Table2,
  Users,
} from "lucide-react";
import "./about.css";

const REPO_URL = "https://github.com/qingyixiaoran2026/yunhe-docs";

const STORY = [
  {
    step: "01",
    title: "先有一个想法",
    text: "我们希望有一个像腾讯文档那样，能一起写文档、做表格、管文件的地方，不用在好几个软件之间来回切换。",
  },
  {
    step: "02",
    title: "把基础功能做出来",
    text: "从账号、权限、在线文档、在线表格和文件管理开始，先把每天真正会用到的功能做扎实。",
  },
  {
    step: "03",
    title: "把协作补齐",
    text: "后来陆续加上了团队空间、联系人、消息、系统通知、AI 小助手，以及电脑桌面版和手机端。",
  },
  {
    step: "04",
    title: "还在继续打磨",
    text: "云合文档还不是一个完成品。我们会继续修问题、补细节，也希望它能越来越好用。",
  },
];

const FEATURES = [
  { icon: FileText, label: "在线文档", note: "一起写，自动保存" },
  { icon: Table2, label: "在线表格", note: "公式、图表和协作" },
  { icon: Users, label: "团队空间", note: "成员与权限清楚" },
  { icon: MessageSquare, label: "联系人消息", note: "聊天、文件和通知" },
  { icon: MonitorSmartphone, label: "多端使用", note: "网页、桌面和手机" },
];

export default function AboutClient() {
  return (
    <div className="about-page">
      <header className="about-topbar">
        <a className="about-brand" href="/">
          <img src="/about/app-icon.png" alt="云合文档" />
          <span>
            <strong>云合文档</strong>
            <small>YUNHE DOCS</small>
          </span>
        </a>
        <a className="about-back" href="/">
          <ArrowLeft size={16} />
          返回我的空间
        </a>
      </header>

      <main className="about-main">
        <section className="about-hero">
          <div className="about-hero-copy">
            <span className="about-eyebrow">
              <Heart size={14} />
              五灵王小组制作
            </span>
            <h1>把一起做事的地方，做得简单一点。</h1>
            <p>
              云合文档是五灵王小组做的一套在线协作工具。你可以在里面写文档、做表格、整理文件，
              也可以创建团队空间，和伙伴一起完成同一件事。
            </p>
            <div className="about-hero-actions">
              <a
                className="about-github-button"
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
              >
                <GitBranch size={18} />
                去 GitHub 看看
                <ArrowUpRight size={15} />
              </a>
              <span>
                <Star size={14} />
                如果喜欢，欢迎点个 Star
              </span>
            </div>
          </div>
          <div className="about-hero-visual">
            <div className="about-window-bar">
              <span />
              <span />
              <span />
              <small>云合文档 · 在线文档协作</small>
            </div>
            <img
              src="/about/desktop-preview.png"
              alt="云合文档在线文档编辑界面"
            />
          </div>
        </section>

        <section className="about-features" aria-label="云合文档主要功能">
          {FEATURES.map((item) => {
            const Icon = item.icon;
            return (
              <div className="about-feature" key={item.label}>
                <span>
                  <Icon size={19} strokeWidth={1.8} />
                </span>
                <div>
                  <strong>{item.label}</strong>
                  <small>{item.note}</small>
                </div>
              </div>
            );
          })}
        </section>

        <section className="about-story">
          <div className="about-section-heading">
            <span>创作过程</span>
            <h2>它是怎么一点点做出来的</h2>
            <p>没有一步到位，都是从一个能用的版本开始，再慢慢补齐。</p>
          </div>
          <div className="about-story-grid">
            {STORY.map((item) => (
              <article className="about-story-card" key={item.step}>
                <span>{item.step}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </section>

        <section className="about-principles">
          <div>
            <span className="about-section-label">我们的小原则</span>
            <h2>不追求花哨，先把东西做好用。</h2>
          </div>
          <ul>
            <li>
              <Check size={16} />
              打开就能用，重要功能放在顺手的位置。
            </li>
            <li>
              <Check size={16} />
              文档、表格和文件都归你自己管理。
            </li>
            <li>
              <Check size={16} />
              有问题就改，有建议就听。
            </li>
          </ul>
        </section>

        <section className="about-repo">
          <div className="about-repo-mark">
            <GitBranch size={28} />
          </div>
          <div>
            <span>开源在 GitHub</span>
            <h2>项目代码、更新记录和问题反馈都在这里。</h2>
            <p>
              如果你觉得云合文档还不错，欢迎点一个
              Star，也欢迎来看看我们是怎么把它做出来的。
            </p>
          </div>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            <Star size={16} />
            打开仓库并 Star
            <ArrowUpRight size={15} />
          </a>
        </section>
      </main>

      <footer className="about-footer">
        <span>云合文档 · 五灵王小组制作</span>
        <a href={REPO_URL} target="_blank" rel="noreferrer">
          github.com/qingyixiaoran2026/yunhe-docs
        </a>
      </footer>
    </div>
  );
}

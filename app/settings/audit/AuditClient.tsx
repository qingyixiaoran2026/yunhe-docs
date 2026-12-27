"use client";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Download,
  LoaderCircle,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { apiRequest } from "../../docs/document-sync";
import "./audit.css";

type AuditItem = {
  id: string;
  source: "activity" | "security";
  category: string;
  actor: string;
  email: string;
  action: string;
  target: string;
  ip: string;
  createdAt: string;
};
type AuditResponse = {
  items: AuditItem[];
  total: number;
  page: number;
  pageSize: number;
  days: number;
  stats: {
    total: number;
    today: number;
    securityCount: number;
    activityCount: number;
    actors: number;
    byCategory: Record<string, number>;
  };
  workspaceName: string;
};

const CATEGORY_LABELS: Record<string, string> = {
  "": "全部分类",
  file: "文件",
  member: "成员与权限",
  auth: "登录与账号安全",
  ai: "AI 助手",
  share: "分享",
};

export default function AuditClient() {
  const [spaceId, setSpaceId] = useState("");
  const [data, setData] = useState<AuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [queryInput, setQueryInput] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [days, setDays] = useState(30);
  const [page, setPage] = useState(1);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const id =
        new URLSearchParams(window.location.search).get("spaceId") || "";
      if (id !== spaceId) {
        setSpaceId(id);
        return;
      }
      setLoading(true);
      setError("");
      const params = new URLSearchParams({
        days: String(days),
        page: String(page),
        pageSize: "50",
      });
      if (query) params.set("q", query);
      if (category) params.set("category", category);
      if (id) params.set("spaceId", id);
      apiRequest<AuditResponse>("/api/audit?" + params.toString())
        .then((result) => {
          if (active) setData(result);
        })
        .catch((cause) => {
          if (active) {
            setData(null);
            setError(
              cause instanceof Error ? cause.message : "审计日志加载失败"
            );
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [query, category, days, page, refreshTick, spaceId]);

  function submitSearch(event: React.FormEvent) {
    event.preventDefault();
    setPage(1);
    setQuery(queryInput.trim());
  }

  const exportParams = new URLSearchParams({ days: String(days) });
  if (query) exportParams.set("q", query);
  if (category) exportParams.set("category", category);
  if (spaceId) exportParams.set("spaceId", spaceId);
  const spaceQuery = spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : "";
  const totalPages = data
    ? Math.max(1, Math.ceil(data.total / data.pageSize))
    : 1;

  return (
    <div className="audit-page">
      <header className="audit-head">
        <a
          href={spaceId ? "/spaces/" + encodeURIComponent(spaceId) : "/"}
          className="audit-back"
          aria-label="返回空间"
        >
          <ArrowLeft size={18} />
        </a>
        <ShieldCheck size={20} />
        <h1>审计日志</h1>
        <nav className="audit-nav">
          <a href={"/settings/sso" + spaceQuery}>SSO 设置</a>
          <a href={"/settings/ai" + spaceQuery}>AI 设置</a>
        </nav>
      </header>
      {error ? (
        <div className="audit-card audit-error" role="alert">
          <ShieldCheck size={20} />
          <strong>{error}</strong>
          <p>
            审计日志仅对空间管理员开放；如果你不是管理员，请联系空间管理员查看。
          </p>
          <a href={spaceId ? "/spaces/" + encodeURIComponent(spaceId) : "/"}>
            返回工作空间
          </a>
        </div>
      ) : (
        <>
          <section className="audit-stats" aria-label="审计概览">
            <div>
              <strong>{data?.stats.total ?? "—"}</strong>
              <span>筛选结果总数</span>
            </div>
            <div>
              <strong>{data?.stats.today ?? "—"}</strong>
              <span>今日事件</span>
            </div>
            <div>
              <strong>{data?.stats.securityCount ?? "—"}</strong>
              <span>安全事件</span>
            </div>
            <div>
              <strong>{data?.stats.activityCount ?? "—"}</strong>
              <span>协作动态</span>
            </div>
            <div>
              <strong>{data?.stats.actors ?? "—"}</strong>
              <span>涉及成员</span>
            </div>
          </section>
          <section className="audit-card">
            <form className="audit-filters" onSubmit={submitSearch}>
              <label className="audit-search">
                <Search size={15} />
                <input
                  aria-label="搜索审计日志"
                  placeholder="搜索成员、动作、对象、IP…"
                  value={queryInput}
                  onChange={(event) => setQueryInput(event.target.value)}
                  maxLength={80}
                />
              </label>
              <button type="submit" className="audit-search-btn">
                搜索
              </button>
              <select
                aria-label="事件分类"
                value={category}
                onChange={(event) => {
                  setCategory(event.target.value);
                  setPage(1);
                }}
              >
                {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="时间范围"
                value={days}
                onChange={(event) => {
                  setDays(Number(event.target.value));
                  setPage(1);
                }}
              >
                <option value={1}>最近 1 天</option>
                <option value={7}>最近 7 天</option>
                <option value={30}>最近 30 天</option>
                <option value={90}>最近 90 天</option>
                <option value={365}>最近 365 天</option>
              </select>
              <button
                type="button"
                className="audit-icon-btn"
                onClick={() => setRefreshTick((value) => value + 1)}
                disabled={loading}
                title="刷新"
              >
                {loading ? (
                  <LoaderCircle className="spin" size={15} />
                ) : (
                  <RefreshCw size={15} />
                )}
              </button>
              <a
                className="audit-export"
                href={"/api/audit/export?" + exportParams.toString()}
              >
                <Download size={14} />
                导出 CSV
              </a>
            </form>
            <div className="audit-table-wrap">
              <table className="audit-table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>成员</th>
                    <th>分类</th>
                    <th>动作</th>
                    <th>对象</th>
                    <th>来源</th>
                    <th>IP</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.items.map((item) => (
                    <tr key={item.id}>
                      <td className="audit-time">
                        {new Date(item.createdAt).toLocaleString("zh-CN")}
                      </td>
                      <td>
                        <strong>{item.actor}</strong>
                        {item.email && <small>{item.email}</small>}
                      </td>
                      <td>
                        <span className={"audit-tag " + item.category}>
                          {CATEGORY_LABELS[item.category] || item.category}
                        </span>
                      </td>
                      <td>{item.action}</td>
                      <td className="audit-target">{item.target || "—"}</td>
                      <td>
                        {item.source === "security" ? "安全事件" : "协作动态"}
                      </td>
                      <td className="audit-ip">{item.ip || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!loading && data && data.items.length === 0 && (
              <p className="audit-empty">当前筛选条件下没有审计记录。</p>
            )}
            {loading && !data && (
              <div className="audit-loading">
                <LoaderCircle className="spin" size={18} />
                <span>正在加载审计日志…</span>
              </div>
            )}
            {data && data.total > 0 && (
              <div className="audit-pager">
                <span>
                  共 {data.total} 条 · 第 {data.page} / {totalPages} 页
                </span>
                <div>
                  <button
                    type="button"
                    disabled={page <= 1 || loading}
                    onClick={() => setPage((value) => Math.max(1, value - 1))}
                  >
                    上一页
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages || loading}
                    onClick={() =>
                      setPage((value) => Math.min(totalPages, value + 1))
                    }
                  >
                    下一页
                  </button>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

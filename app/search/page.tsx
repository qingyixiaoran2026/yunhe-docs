"use client";
import { useEffect, useState } from "react";
import { ArrowLeft, FileText, LoaderCircle, Search, Table } from "lucide-react";
import "./search.css";

type Result = {
  id: string;
  name: string;
  mime: string;
  snippet: string;
  updatedAt: string;
  location?: string;
  href?: string;
};

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const [input, setInput] = useState("");
  const [results, setResults] = useState<Result[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [unauth, setUnauth] = useState(false);
  const [retrySeed, setRetrySeed] = useState(0);

  // 首屏先渲染与服务器一致的空白状态，挂载后再读取地址栏，避免 SSR/CSR hydration 不一致。
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const initial =
        new URLSearchParams(window.location.search).get("q") || "";
      setInput(initial);
      setQuery(initial);
      setLoading(Boolean(initial.trim()));
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) return;
    let active = true;
    const controller = new AbortController();
    fetch("/api/search?q=" + encodeURIComponent(trimmed) + "&scope=all", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (response.status === 401) {
          if (active) setUnauth(true);
          throw new Error("请先登录后再使用全文搜索。");
        }
        const data = (await response.json().catch(() => ({}))) as {
          results?: Result[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "搜索失败");
        if (active) {
          setResults(data.results || []);
          setError("");
          setUnauth(false);
        }
      })
      .catch((cause) => {
        if (
          !active ||
          (cause instanceof DOMException && cause.name === "AbortError")
        )
          return;
        setError(cause instanceof Error ? cause.message : "搜索失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [query, retrySeed]);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const value = input.trim();
    setError("");
    setUnauth(false);
    if (!value) {
      setResults([]);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setQuery(value);
    if (typeof window !== "undefined") {
      const nextUrl = value
        ? "/search?q=" + encodeURIComponent(value)
        : "/search";
      window.history.replaceState(null, "", nextUrl);
    }
  }

  return (
    <main className="search-page">
      <header className="search-head">
        <a href="/" className="search-back" aria-label="返回首页">
          <ArrowLeft size={18} />
          返回首页
        </a>
        <form className="search-box" onSubmit={submit} role="search">
          <Search size={18} />
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="搜索文档正文、表格内容…"
            aria-label="全文搜索"
            autoFocus
          />
          <button type="submit">搜索</button>
        </form>
      </header>
      <section className="search-body">
        <h1>
          {query ? "“" + query + "”的搜索结果" : "全文搜索"}
          <span>{loading ? "" : results.length + " 条"}</span>
        </h1>
        {loading ? (
          <div className="search-empty">
            <LoaderCircle className="spin" size={22} />
            正在搜索…
          </div>
        ) : error ? (
          <div className="search-empty error" role="alert">
            <span>{error}</span>
            {unauth ? (
              <a
                href={
                  "/login?return_to=" +
                  encodeURIComponent(
                    "/search" + (query ? "?q=" + encodeURIComponent(query) : "")
                  )
                }
                style={{
                  marginLeft: 10,
                  textDecoration: "underline",
                  fontWeight: 600,
                }}
              >
                前往登录
              </a>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setLoading(true);
                  setRetrySeed((v) => v + 1);
                }}
                style={{ marginLeft: 10, textDecoration: "underline" }}
              >
                重试
              </button>
            )}
          </div>
        ) : !query ? (
          <div className="search-empty">
            输入关键词，搜索文档正文和表格单元格。
          </div>
        ) : results.length === 0 ? (
          <div className="search-empty">没有找到包含“{query}”的内容。</div>
        ) : (
          <ul className="search-results">
            {results.map((item) => (
              <li key={item.id + (item.location || "")}>
                <a
                  href={
                    item.href ||
                    (item.mime === "application/vnd.yunhe.sheet"
                      ? "/sheets/"
                      : "/docs/") + item.id
                  }
                >
                  <span className="search-icon">
                    {item.mime === "application/vnd.yunhe.sheet" ? (
                      <Table size={20} />
                    ) : (
                      <FileText size={20} />
                    )}
                  </span>
                  <span className="search-text">
                    <strong>{item.name}</strong>
                    <small>{item.snippet}</small>
                  </span>
                  {item.location ? <em>{item.location}</em> : null}
                </a>
              </li>
            ))}
          </ul>
        )}
        <p className="search-note">
          全文搜索会检索你有权访问的全部空间；覆盖在线文档正文、标题、表格单元格与常见附件文本。
        </p>
      </section>
    </main>
  );
}

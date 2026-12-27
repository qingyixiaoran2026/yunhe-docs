"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import {
  ArrowLeftRight,
  Check,
  Clock,
  GitCompareArrows,
  History,
  LoaderCircle,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { apiRequest } from "./document-sync";
import { useDialogTrap } from "../useDialogTrap";
import {
  formatVersionTime,
  parseVersionContent,
  VERSION_KEEP,
  versionLabel,
  versionText,
  type VersionDetail,
  type VersionSummary,
} from "./version-utils";
import "./history.css";

type HistoryVersion = VersionSummary & { label: string | null };
type HistoryDetail = VersionDetail & { label: string | null };
type Mark = "equal" | "insert" | "delete";
type WordSegment = { text: string; mark: Mark };
type DiffCell = { text: string; mark: Mark; words: WordSegment[] | null };
type DiffRow = { left: DiffCell | null; right: DiffCell | null };
type CompareResult = { rows: DiffRow[]; added: number; removed: number };

const MAX_LCS_CELLS = 6_000_000;
const TOKEN = /[A-Za-z0-9_]+|\s+|[\s\S]/gu;

/** 经典 LCS 编辑脚本：equal / delete（左有右无）/ insert（右有左无）。 */
function lcsOps<T>(
  left: T[],
  right: T[]
): { type: Mark; a?: number; b?: number }[] {
  const n = left.length,
    m = right.length,
    width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] =
        left[i] === right[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  const ops: { type: Mark; a?: number; b?: number }[] = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (left[i] === right[j]) {
      ops.push({ type: "equal", a: i++, b: j++ });
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ type: "delete", a: i++ });
    } else {
      ops.push({ type: "insert", b: j++ });
    }
  }
  while (i < n) ops.push({ type: "delete", a: i++ });
  while (j < m) ops.push({ type: "insert", b: j++ });
  return ops;
}

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "");
  if (!normalized.trim()) return [];
  const lines = normalized.split("\n");
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function tokens(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

function mergeSegments(segments: WordSegment[]): WordSegment[] {
  const merged: WordSegment[] = [];
  for (const segment of segments) {
    const last = merged[merged.length - 1];
    if (last && last.mark === segment.mark) last.text += segment.text;
    else merged.push({ ...segment });
  }
  return merged;
}

/** 行内按词/字符做 LCS，得到左右两侧的高亮片段。 */
function wordDiff(
  leftText: string,
  rightText: string
): { left: WordSegment[]; right: WordSegment[] } {
  const leftTokens = tokens(leftText),
    rightTokens = tokens(rightText);
  const left: WordSegment[] = [],
    right: WordSegment[] = [];
  for (const op of lcsOps(leftTokens, rightTokens)) {
    if (op.type === "equal") {
      left.push({ text: leftTokens[op.a!], mark: "equal" });
      right.push({ text: rightTokens[op.b!], mark: "equal" });
    } else if (op.type === "delete")
      left.push({ text: leftTokens[op.a!], mark: "delete" });
    else right.push({ text: rightTokens[op.b!], mark: "insert" });
  }
  return { left: mergeSegments(left), right: mergeSegments(right) };
}

function nonSpaceLength(value: string): number {
  return value.replace(/\s/g, "").length;
}

function countMarked(segments: WordSegment[], mark: Mark): number {
  let total = 0;
  for (const segment of segments)
    if (segment.mark === mark) total += nonSpaceLength(segment.text);
  return total;
}

/** 先按行做 LCS，相邻的删除/新增行再配对做词级 diff；统计新增、删除的字数。 */
function diffTexts(leftText: string, rightText: string): CompareResult {
  const leftLines = splitLines(leftText),
    rightLines = splitLines(rightText);
  const rows: DiffRow[] = [];
  let added = 0,
    removed = 0;
  const equal = (left: string, right: string) =>
    rows.push({
      left: { text: left, mark: "equal", words: null },
      right: { text: right, mark: "equal", words: null },
    });
  let start = 0;
  while (
    start < leftLines.length &&
    start < rightLines.length &&
    leftLines[start] === rightLines[start]
  )
    equal(leftLines[start++], rightLines[start - 1]);
  let endLeft = leftLines.length,
    endRight = rightLines.length;
  while (
    endLeft > start &&
    endRight > start &&
    leftLines[endLeft - 1] === rightLines[endRight - 1]
  ) {
    endLeft--;
    endRight--;
  }
  const middleLeft = leftLines.slice(start, endLeft),
    middleRight = rightLines.slice(start, endRight);
  if (middleLeft.length * middleRight.length > MAX_LCS_CELLS) {
    // 超大文本降级为整段替换，避免浏览器在 LCS 表上卡顿。
    for (const line of middleLeft) {
      rows.push({
        left: { text: line, mark: "delete", words: null },
        right: null,
      });
      removed += nonSpaceLength(line);
    }
    for (const line of middleRight) {
      rows.push({
        left: null,
        right: { text: line, mark: "insert", words: null },
      });
      added += nonSpaceLength(line);
    }
  } else {
    const ops = lcsOps(middleLeft, middleRight);
    let index = 0;
    while (index < ops.length) {
      const op = ops[index];
      if (op.type === "equal") {
        equal(middleLeft[op.a!], middleRight[op.b!]);
        index++;
        continue;
      }
      const deleted: number[] = [],
        inserted: number[] = [];
      while (index < ops.length && ops[index].type !== "equal") {
        if (ops[index].type === "delete") deleted.push(ops[index].a!);
        else inserted.push(ops[index].b!);
        index++;
      }
      const paired = Math.min(deleted.length, inserted.length);
      for (let k = 0; k < paired; k++) {
        const words = wordDiff(
          middleLeft[deleted[k]],
          middleRight[inserted[k]]
        );
        rows.push({
          left: {
            text: middleLeft[deleted[k]],
            mark: "delete",
            words: words.left,
          },
          right: {
            text: middleRight[inserted[k]],
            mark: "insert",
            words: words.right,
          },
        });
        removed += countMarked(words.left, "delete");
        added += countMarked(words.right, "insert");
      }
      for (let k = paired; k < deleted.length; k++) {
        rows.push({
          left: { text: middleLeft[deleted[k]], mark: "delete", words: null },
          right: null,
        });
        removed += nonSpaceLength(middleLeft[deleted[k]]);
      }
      for (let k = paired; k < inserted.length; k++) {
        rows.push({
          left: null,
          right: {
            text: middleRight[inserted[k]],
            mark: "insert",
            words: null,
          },
        });
        added += nonSpaceLength(middleRight[inserted[k]]);
      }
    }
  }
  const suffix = leftLines.length - endLeft;
  for (let k = 0; k < suffix; k++)
    equal(leftLines[endLeft + k], rightLines[endRight + k]);
  return { rows, added, removed };
}

function DiffCellView({ cell }: { cell: DiffCell | null }) {
  if (!cell)
    return (
      <div
        className="history-diff-cell empty"
        role="cell"
        aria-label="（此侧无内容）"
      />
    );
  const tone =
    cell.mark === "insert" ? "add" : cell.mark === "delete" ? "del" : "same";
  return (
    <div className={"history-diff-cell " + tone} role="cell">
      {cell.words
        ? cell.words.map((segment, index) =>
            segment.mark === "equal" ? (
              <span key={index}>{segment.text}</span>
            ) : segment.mark === "insert" ? (
              <ins key={index} className="history-diff-add">
                {segment.text}
              </ins>
            ) : (
              <del key={index} className="history-diff-del">
                {segment.text}
              </del>
            )
          )
        : cell.text || "\u00a0"}
    </div>
  );
}

export default function HistoryPanel({
  id,
  editor,
  canEdit,
  canRestore,
  onClose,
  onNotice,
}: {
  id: string;
  editor: Editor | null;
  canEdit: boolean;
  canRestore: boolean;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const panel = useRef<HTMLElement>(null);
  const detailCache = useRef(new Map<string, string>());
  const [versions, setVersions] = useState<HistoryVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<HistoryDetail | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [leftKey, setLeftKey] = useState("current");
  const [rightKey, setRightKey] = useState("current");
  const [compare, setCompare] = useState<CompareResult | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState("");
  const [timelineIndex, setTimelineIndex] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fetchVersions = useCallback(async () => {
    const data = await apiRequest<{ versions: HistoryVersion[] }>(
      "/api/documents/" + id + "/versions?limit=30"
    );
    return data.versions;
  }, [id]);

  const fetchDetail = useCallback(
    async (versionId: string) => {
      const data = await apiRequest<{ version: HistoryDetail }>(
        "/api/documents/" + id + "/versions/" + versionId
      );
      return data.version;
    },
    [id]
  );

  const loadList = useCallback(async () => {
    try {
      setError("");
      const list = await fetchVersions();
      setVersions(list);
      if (list.length) {
        setReading(true);
        try {
          setSelected(await fetchDetail(list[0].id));
        } finally {
          setReading(false);
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "历史版本加载失败");
    } finally {
      setLoading(false);
    }
  }, [fetchVersions, fetchDetail]);

  const open = useCallback(
    async (summary: HistoryVersion) => {
      setReading(true);
      setConfirming(false);
      try {
        setSelected(await fetchDetail(summary.id));
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "版本内容读取失败");
      } finally {
        setReading(false);
      }
    },
    [fetchDetail]
  );

  // 时间轴按时间正序排列（左最早、右最新），拖动结束后稍作防抖再读取所选版本详情
  const chronological = useMemo(() => [...versions].reverse(), [versions]);
  const timelineValue = Math.max(
    0,
    chronological.findIndex((item) => item.id === selected?.id)
  );
  useEffect(() => {
    if (timelineIndex === null) return;
    const version = chronological[timelineIndex];
    if (!version || version.id === selected?.id) return;
    const timer = setTimeout(() => {
      void open(version);
    }, 180);
    return () => clearTimeout(timer);
  }, [timelineIndex, chronological, selected?.id, open]);

  const currentText = useCallback(() => {
    if (!editor) return "";
    try {
      return versionText(editor.getJSON());
    } catch {
      return "";
    }
  }, [editor]);

  const loadText = useCallback(
    async (key: string) => {
      if (key === "current") return currentText();
      const cached = detailCache.current.get(key);
      if (cached !== undefined) return cached;
      const data = await apiRequest<{ version: HistoryDetail }>(
        "/api/documents/" + id + "/versions/" + key
      );
      const text = versionText(parseVersionContent(data.version.content));
      detailCache.current.set(key, text);
      return text;
    },
    [id, currentText]
  );

  useEffect(() => {
    let active = true;
    fetchVersions()
      .then(async (list) => {
        if (!active) return;
        setVersions(list);
        if (list.length) {
          const first = await fetchDetail(list[0].id);
          if (active) setSelected(first);
        }
      })
      .catch((cause) => {
        if (active)
          setError(cause instanceof Error ? cause.message : "历史版本加载失败");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchVersions, fetchDetail]);

  useEffect(() => {
    if (!compareOpen) return;
    let cancelled = false;
    void (async () => {
      setComparing(true);
      setCompareError("");
      try {
        const [left, right] = await Promise.all([
          loadText(leftKey),
          loadText(rightKey),
        ]);
        if (cancelled) return;
        setCompare({ ...diffTexts(left, right) });
      } catch (cause) {
        if (!cancelled)
          setCompareError(
            cause instanceof Error ? cause.message : "版本内容读取失败"
          );
      } finally {
        if (!cancelled) setComparing(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [compareOpen, leftKey, rightKey, loadText]);

  useDialogTrap(panel, onClose);

  function optionText(version: HistoryVersion) {
    return (
      version.label || "没有名称 · " + formatVersionTime(version.createdAt)
    );
  }

  const compareMeta = useCallback(
    (key: string) => {
      if (key === "current")
        return { name: "当前版本", detail: "正在编辑的正文" };
      const version = versions.find((item) => item.id === key);
      if (!version) return { name: "已清理的版本", detail: "" };
      return {
        name: version.label || formatVersionTime(version.createdAt),
        detail:
          (version.label ? formatVersionTime(version.createdAt) + " · " : "") +
          version.authorName +
          " · " +
          version.chars +
          " 字 · " +
          versionLabel(version.kind),
      };
    },
    [versions]
  );

  const leftMeta = useMemo(() => compareMeta(leftKey), [compareMeta, leftKey]);
  const rightMeta = useMemo(
    () => compareMeta(rightKey),
    [compareMeta, rightKey]
  );

  async function saveCurrent() {
    if (!editor || saving) return;
    setSaving(true);
    setError("");
    try {
      const content = JSON.stringify(editor.getJSON());
      await apiRequest("/api/documents/" + id + "/versions", {
        method: "POST",
        body: JSON.stringify({ content, kind: "manual" }),
      });
      await loadList();
      setSelected(null);
      onNotice("已把当前正文保存为历史版本。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存版本失败");
    } finally {
      setSaving(false);
    }
  }

  async function restore() {
    if (!editor || !selected || restoring || !canRestore) return;
    const content = parseVersionContent(selected.content);
    if (!content) {
      setError("这个版本的内容已损坏，无法恢复。");
      return;
    }
    setRestoring(true);
    setError("");
    try {
      // 恢复会覆盖当前正文，先把当前内容留一份备份，误操作时可以再恢复回来。
      try {
        await apiRequest("/api/documents/" + id + "/versions", {
          method: "POST",
          body: JSON.stringify({
            content: JSON.stringify(editor.getJSON()),
            kind: "auto",
          }),
        });
      } catch {
        /* 备份失败不阻塞恢复，版本列表里仍有原版本 */
      }
      editor
        .chain()
        .focus()
        .setContent(content as never, { emitUpdate: true })
        .run();
      onNotice(
        "已恢复到 " +
          formatVersionTime(selected.createdAt) +
          " 的版本，正在同步给协作者。"
      );
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "恢复版本失败");
    } finally {
      setRestoring(false);
    }
  }

  function startRename(version: HistoryVersion) {
    setRenamingId(version.id);
    setRenameText(version.label ?? "");
  }

  async function saveLabel(versionId: string) {
    if (renameSaving) return;
    const label = renameText.trim();
    if (label.length > 80) {
      setError("版本名称最多 80 个字符。");
      return;
    }
    setRenameSaving(true);
    setError("");
    try {
      const data = await apiRequest<{
        version: { id: string; label: string | null };
      }>("/api/documents/" + id + "/versions/" + versionId, {
        method: "PATCH",
        body: JSON.stringify({ label }),
      });
      setVersions((items) =>
        items.map((item) =>
          item.id === versionId ? { ...item, label: data.version.label } : item
        )
      );
      setSelected((item) =>
        item && item.id === versionId
          ? { ...item, label: data.version.label }
          : item
      );
      setRenamingId(null);
      onNotice(
        data.version.label
          ? "已重命名为「" + data.version.label + "」。"
          : "已清除版本名称，列表恢复显示时间。"
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "重命名版本失败");
    } finally {
      setRenameSaving(false);
    }
  }

  async function deleteVersion(version: HistoryVersion) {
    if (!canRestore || deletingId) return;
    setDeletingId(version.id);
    setError("");
    try {
      await apiRequest("/api/documents/" + id + "/versions/" + version.id, {
        method: "DELETE",
      });
      detailCache.current.delete(version.id);
      setConfirmDeleteId(null);
      setTimelineIndex(null);
      if (leftKey === version.id) setLeftKey("current");
      if (rightKey === version.id) setRightKey("current");
      const list = await fetchVersions();
      setVersions(list);
      if (selected?.id === version.id) {
        setSelected(null);
        if (list.length) {
          setReading(true);
          try {
            setSelected(await fetchDetail(list[0].id));
          } finally {
            setReading(false);
          }
        }
      }
      onNotice(
        "已永久删除历史版本「" +
          (version.label || formatVersionTime(version.createdAt)) +
          "」。"
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除历史版本失败");
    } finally {
      setDeletingId(null);
    }
  }

  function toggleCompare() {
    if (compareOpen) {
      setCompareOpen(false);
      setCompare(null);
      setCompareError("");
      setComparing(false);
      return;
    }
    if (!versions.length) return;
    const oldest = versions[versions.length - 1];
    setCompare(null);
    setCompareError("");
    setLeftKey(oldest.id);
    setRightKey("current");
    setCompareOpen(true);
  }

  return (
    <div
      className="doc-modal-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panel}
        className={"doc-history-modal" + (compareOpen ? " comparing" : "")}
        role="dialog"
        aria-modal="true"
        aria-label="历史版本"
      >
        <header>
          <div className="history-heading">
            <History size={19} />
            <span>
              <h2>历史版本</h2>
              <small>
                {compareOpen
                  ? "选择任意两个版本并排查看差异，绿色为新增、红色为删除。"
                  : "保存后的正文快照可以随时恢复，最多保留 " +
                    VERSION_KEEP +
                    " 个版本"}
              </small>
            </span>
          </div>
          <div className="history-actions">
            <button
              type="button"
              className={
                "history-compare-toggle" + (compareOpen ? " active" : "")
              }
              aria-label={compareOpen ? "退出对比" : "对比版本"}
              disabled={!versions.length}
              title={
                versions.length
                  ? "对比两个版本"
                  : "至少保存一个历史版本后才能对比"
              }
              onClick={toggleCompare}
            >
              {compareOpen ? <X size={15} /> : <GitCompareArrows size={15} />}
              <span>{compareOpen ? "退出对比" : "对比版本"}</span>
            </button>
            {canEdit && (
              <button
                type="button"
                className="history-save"
                aria-label={saving ? "正在保存当前版本" : "保存当前版本"}
                disabled={!editor || saving}
                onClick={() => void saveCurrent()}
              >
                {saving ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Save size={15} />
                )}
                <span>{saving ? "正在保存…" : "保存当前版本"}</span>
              </button>
            )}
            <button
              type="button"
              className="history-close"
              aria-label="关闭历史版本"
              onClick={onClose}
            >
              <X size={20} />
            </button>
          </div>
        </header>
        {error && (
          <div className="history-error" role="alert">
            {error}
            <button onClick={() => void loadList()}>重新加载</button>
          </div>
        )}
        <div className="history-body">
          <div className="history-list" role="list" aria-label="版本列表">
            {loading ? (
              <div className="history-empty">
                <LoaderCircle size={22} className="spin" />
                <p>正在读取历史版本…</p>
              </div>
            ) : versions.length ? (
              versions.map((version) => (
                <div
                  key={version.id}
                  role="listitem"
                  className={
                    "history-item-wrap" +
                    (renamingId === version.id ? " renaming" : "")
                  }
                >
                  <div className="history-item-row">
                    <button
                      type="button"
                      data-version-id={version.id}
                      className={
                        "history-item " +
                        (selected?.id === version.id ? "selected" : "")
                      }
                      onClick={() => void open(version)}
                    >
                      <span className="history-item-top">
                        <Clock size={12} />
                        <time>{formatVersionTime(version.createdAt)}</time>
                        <em className={"history-kind " + version.kind}>
                          {versionLabel(version.kind)}
                        </em>
                      </span>
                      {version.label ? (
                        <span className="history-item-name">
                          {version.label}
                        </span>
                      ) : null}
                      <span className="history-item-preview">
                        {version.preview}
                      </span>
                      <span className="history-item-meta">
                        {version.authorName} · {version.chars} 字
                      </span>
                    </button>
                    <div className="history-item-actions">
                      {canEdit && (
                        <button
                          type="button"
                          className="history-rename"
                          aria-label={
                            "重命名版本 " +
                            (version.label ||
                              formatVersionTime(version.createdAt))
                          }
                          title="重命名版本"
                          onClick={() => startRename(version)}
                        >
                          <Pencil size={12} />
                        </button>
                      )}
                      {canRestore && (
                        <button
                          type="button"
                          className="history-delete"
                          aria-label={
                            "删除历史版本 " +
                            (version.label ||
                              formatVersionTime(version.createdAt))
                          }
                          title="删除这个历史版本"
                          onClick={() =>
                            setConfirmDeleteId(
                              confirmDeleteId === version.id ? null : version.id
                            )
                          }
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>
                  {canRestore && confirmDeleteId === version.id ? (
                    <div className="history-delete-confirm">
                      <span>
                        删除后无法恢复这个历史版本，但不影响当前正文。
                      </span>
                      <div>
                        <button
                          type="button"
                          className="ghost"
                          disabled={Boolean(deletingId)}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="danger"
                          disabled={Boolean(deletingId)}
                          onClick={() => void deleteVersion(version)}
                        >
                          {deletingId === version.id ? (
                            <LoaderCircle size={12} className="spin" />
                          ) : (
                            <Trash2 size={12} />
                          )}
                          删除版本
                        </button>
                      </div>
                    </div>
                  ) : null}
                  {renamingId === version.id ? (
                    <form
                      className="history-rename-form"
                      onClick={(event) => event.stopPropagation()}
                      onSubmit={(event) => {
                        event.preventDefault();
                        void saveLabel(version.id);
                      }}
                    >
                      <input
                        className="history-rename-input"
                        aria-label="版本名称"
                        maxLength={80}
                        autoFocus
                        value={renameText}
                        placeholder="版本名称（留空显示时间）"
                        onChange={(event) => setRenameText(event.target.value)}
                        onKeyDown={(event) => {
                          event.stopPropagation();
                          if (event.key === "Escape") {
                            event.preventDefault();
                            setRenamingId(null);
                          }
                        }}
                      />
                      <div className="history-rename-actions">
                        <button
                          type="submit"
                          className="history-rename-save"
                          disabled={renameSaving}
                        >
                          {renameSaving ? (
                            <LoaderCircle size={12} className="spin" />
                          ) : (
                            <Check size={12} />
                          )}
                          保存
                        </button>
                        <button
                          type="button"
                          className="history-rename-cancel"
                          onClick={() => setRenamingId(null)}
                        >
                          取消
                        </button>
                      </div>
                    </form>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="history-empty">
                <History size={26} />
                <h3>还没有历史版本</h3>
                <p>
                  {canEdit
                    ? "点击右上角「保存当前版本」，为当前正文留下一份可恢复的快照。"
                    : "编辑者保存正文后，这里会出现可查看的历史版本。"}
                </p>
              </div>
            )}
          </div>
          {compareOpen ? (
            <div className="history-compare">
              <div className="history-compare-toolbar">
                <div className="history-compare-field">
                  <label htmlFor="history-compare-left">左侧版本</label>
                  <select
                    id="history-compare-left"
                    aria-label="左侧版本"
                    value={leftKey}
                    onChange={(event) => setLeftKey(event.target.value)}
                  >
                    <option value="current">当前版本</option>
                    {versions.map((version) => (
                      <option key={version.id} value={version.id}>
                        {optionText(version)}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  className="history-compare-swap"
                  aria-label="交换左右版本"
                  title="交换左右版本"
                  onClick={() => {
                    const previous = leftKey;
                    setLeftKey(rightKey);
                    setRightKey(previous);
                  }}
                >
                  <ArrowLeftRight size={15} />
                </button>
                <div className="history-compare-field">
                  <label htmlFor="history-compare-right">右侧版本</label>
                  <select
                    id="history-compare-right"
                    aria-label="右侧版本"
                    value={rightKey}
                    onChange={(event) => setRightKey(event.target.value)}
                  >
                    <option value="current">当前版本</option>
                    {versions.map((version) => (
                      <option key={version.id} value={version.id}>
                        {optionText(version)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {comparing ? (
                <div className="history-empty">
                  <LoaderCircle size={22} className="spin" />
                  <p>正在对比两个版本…</p>
                </div>
              ) : compareError ? (
                <div className="history-error" role="alert">
                  {compareError}
                  <button onClick={() => void loadList()}>重新加载</button>
                </div>
              ) : compare ? (
                <>
                  <div className="history-compare-stats" role="status">
                    <span className="history-stat-add">
                      新增 {compare.added} 字
                    </span>
                    <span className="history-stat-del">
                      删除 {compare.removed} 字
                    </span>
                    <span>共 {compare.rows.length} 行</span>
                  </div>
                  <div
                    className="history-diff"
                    role="table"
                    aria-label="版本对比"
                  >
                    <div className="history-diff-head" role="row">
                      <div role="columnheader">
                        <strong>{leftMeta.name}</strong>
                        <small>{leftMeta.detail}</small>
                      </div>
                      <div role="columnheader">
                        <strong>{rightMeta.name}</strong>
                        <small>{rightMeta.detail}</small>
                      </div>
                    </div>
                    {compare.rows.map((row, index) => (
                      <div className="history-diff-row" role="row" key={index}>
                        <DiffCellView cell={row.left} />
                        <DiffCellView cell={row.right} />
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <div className="history-empty">
                  <GitCompareArrows size={26} />
                  <p>在左侧和右侧各选择一个版本开始对比。</p>
                </div>
              )}
            </div>
          ) : (
            <div className="history-preview">
              {chronological.length > 0 && (
                <div
                  className="history-timeline"
                  role="group"
                  aria-label="历史版本时间轴"
                >
                  <div className="history-timeline-head">
                    <span>最早</span>
                    <strong>
                      {selected
                        ? selected.label ||
                          formatVersionTime(selected.createdAt)
                        : "拖动选择版本"}
                    </strong>
                    <span>最新</span>
                  </div>
                  <input
                    type="range"
                    aria-label="拖动时间轴选择历史版本"
                    min={0}
                    max={Math.max(0, chronological.length - 1)}
                    step={1}
                    value={Math.min(
                      timelineIndex ?? timelineValue,
                      Math.max(0, chronological.length - 1)
                    )}
                    onChange={(event) =>
                      setTimelineIndex(Number(event.target.value))
                    }
                  />
                  <div className="history-timeline-scale">
                    <time>{formatVersionTime(chronological[0].createdAt)}</time>
                    <time>
                      {formatVersionTime(
                        chronological[chronological.length - 1].createdAt
                      )}
                    </time>
                  </div>
                  <small>
                    拖动时间轴选择任意历史版本，下方会显示该版本正文，并可一键恢复到这一版。
                  </small>
                </div>
              )}
              {reading ? (
                <div className="history-empty">
                  <LoaderCircle size={22} className="spin" />
                  <p>正在读取版本内容…</p>
                </div>
              ) : selected ? (
                <>
                  <div className="history-preview-head">
                    <div>
                      <strong>{selected.title}</strong>
                      {selected.label ? (
                        <em className="history-preview-label">
                          {selected.label}
                        </em>
                      ) : null}
                      <small>
                        {formatVersionTime(selected.createdAt)} ·{" "}
                        {selected.authorName} · {selected.chars} 字 ·{" "}
                        {versionLabel(selected.kind)}
                      </small>
                    </div>
                  </div>
                  <pre className="history-preview-body">
                    {versionText(parseVersionContent(selected.content)).slice(
                      0,
                      8000
                    ) || "（空白文档）"}
                  </pre>
                  <footer>
                    {canRestore ? (
                      <>
                        <p>
                          恢复会用这一版正文覆盖当前内容，并作为一次编辑同步给所有协作者。
                        </p>
                        {confirming ? (
                          <div className="history-confirm">
                            <span>
                              确认恢复？当前内容会先自动保存为一个版本。
                            </span>
                            <button
                              className="ghost"
                              onClick={() => setConfirming(false)}
                            >
                              取消
                            </button>
                            <button
                              className="danger"
                              disabled={restoring}
                              onClick={() => void restore()}
                            >
                              {restoring ? (
                                <LoaderCircle size={14} className="spin" />
                              ) : null}
                              确认恢复
                            </button>
                          </div>
                        ) : (
                          <button
                            className="history-restore"
                            onClick={() => setConfirming(true)}
                          >
                            <RotateCcw size={15} />
                            恢复到这一版
                          </button>
                        )}
                      </>
                    ) : (
                      <p>
                        {canEdit
                          ? "只有空间管理员可以把整篇文档回档到历史版本；编辑者可以保存版本供管理员审核恢复。"
                          : "你有查看权限，可以阅读历史版本，恢复需要管理员权限。"}
                      </p>
                    )}
                  </footer>
                </>
              ) : (
                <div className="history-empty">
                  <Clock size={26} />
                  <p>选择左侧的版本查看内容。</p>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

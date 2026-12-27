"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Clock,
  History,
  LoaderCircle,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import "./sheet-versions.css";

type SheetVersion = {
  id: string;
  title: string;
  summary: string;
  cells: number;
  kind: "manual" | "auto";
  label: string | null;
  createdAt: string;
  authorName: string;
};

type Props = {
  id: string;
  canEdit: boolean;
  canRestore: boolean;
  onClose: () => void;
  onRestored: () => Promise<void> | void;
  onNotice: (message: string) => void;
};

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export default function SheetVersionsPanel({
  id,
  canEdit,
  canRestore,
  onClose,
  onRestored,
  onNotice,
}: Props) {
  const panel = useRef<HTMLElement>(null);
  const [versions, setVersions] = useState<SheetVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState("");
  const [restoring, setRestoring] = useState("");
  const [renamingId, setRenamingId] = useState("");
  const [renameText, setRenameText] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState("");
  const [deletingId, setDeletingId] = useState("");

  const load = useCallback(
    async (selectFirst = false) => {
      try {
        setError("");
        const response = await fetch(
          "/api/sheets/" + id + "/versions?limit=30",
          { cache: "no-store" }
        );
        const data = (await response.json().catch(() => ({}))) as {
          versions?: SheetVersion[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "历史版本加载失败");
        const list = Array.isArray(data.versions) ? data.versions : [];
        setVersions(list);
        if (selectFirst || !selectedId) setSelectedId(list[0]?.id || "");
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "历史版本加载失败");
      } finally {
        setLoading(false);
      }
    },
    [id, selectedId]
  );

  useEffect(() => {
    let active = true;
    fetch("/api/sheets/" + id + "/versions?limit=30", { cache: "no-store" })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as {
          versions?: SheetVersion[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "历史版本加载失败");
        return Array.isArray(data.versions) ? data.versions : [];
      })
      .then((list) => {
        if (!active) return;
        setVersions(list);
        setSelectedId(list[0]?.id || "");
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
  }, [id]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const chronological = useMemo(() => [...versions].reverse(), [versions]);
  const selectedIndex = Math.max(
    0,
    chronological.findIndex((item) => item.id === selectedId)
  );

  async function saveManual() {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/sheets/" + id + "/versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "manual" }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        version?: SheetVersion;
        duplicate?: boolean;
        error?: string;
      };
      if (!response.ok || !data.version)
        throw new Error(data.error || "保存版本失败");
      await load(true);
      setSelectedId(data.version.id);
      onNotice(
        data.duplicate
          ? "当前内容与最近版本一致，无需重复保存。"
          : "已把当前表格保存为历史版本。"
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存版本失败");
    } finally {
      setSaving(false);
    }
  }

  async function restore(versionId: string) {
    if (restoring || !canRestore) return;
    setRestoring(versionId);
    setError("");
    try {
      const response = await fetch(
        "/api/sheets/" + id + "/versions/" + versionId + "/restore",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        }
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "恢复版本失败");
      onNotice("已恢复到所选版本，恢复前的内容已自动备份为新版本。");
      onClose();
      await onRestored();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "恢复版本失败");
      setRestoring("");
    }
  }

  async function deleteVersion(versionId: string) {
    if (deletingId || !canRestore) return;
    setDeletingId(versionId);
    setError("");
    try {
      const response = await fetch(
        "/api/sheets/" + id + "/versions/" + versionId,
        { method: "DELETE" }
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "删除历史版本失败");
      const listResponse = await fetch(
        "/api/sheets/" + id + "/versions?limit=30",
        { cache: "no-store" }
      );
      const listData = (await listResponse.json().catch(() => ({}))) as {
        versions?: SheetVersion[];
        error?: string;
      };
      if (!listResponse.ok)
        throw new Error(listData.error || "刷新历史版本失败");
      const list = Array.isArray(listData.versions) ? listData.versions : [];
      setVersions(list);
      if (selectedId === versionId) setSelectedId(list[0]?.id || "");
      setConfirmDeleteId("");
      if (confirming === versionId) setConfirming("");
      onNotice("已永久删除这个历史版本，当前表格内容不受影响。");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "删除历史版本失败");
    } finally {
      setDeletingId("");
    }
  }

  function startRename(version: SheetVersion) {
    setRenamingId(version.id);
    setRenameText(version.label || "");
  }

  async function saveLabel(versionId: string) {
    if (renameSaving) return;
    setRenameSaving(true);
    setError("");
    try {
      const response = await fetch(
        "/api/sheets/" + id + "/versions/" + versionId,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label: renameText.trim() || null }),
        }
      );
      const data = (await response.json().catch(() => ({}))) as {
        version?: { label: string | null };
        error?: string;
      };
      if (!response.ok || !data.version)
        throw new Error(data.error || "重命名失败");
      setVersions((items) =>
        items.map((item) =>
          item.id === versionId ? { ...item, label: data.version!.label } : item
        )
      );
      setRenamingId("");
      onNotice(
        data.version.label
          ? "已重命名为「" + data.version.label + "」。"
          : "已清除版本名称。"
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "重命名失败");
    } finally {
      setRenameSaving(false);
    }
  }

  function pickIndex(index: number) {
    const version = chronological[index];
    if (!version) return;
    setSelectedId(version.id);
    const node = panel.current?.querySelector<HTMLElement>(
      '[data-version-row="' + version.id + '"]'
    );
    node?.scrollIntoView({ block: "nearest" });
  }

  return (
    <div
      className="sheet-versions-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={panel}
        className="sheet-versions-panel"
        role="dialog"
        aria-modal="true"
        aria-label="表格历史版本"
      >
        <header>
          <div>
            <h2>
              <History size={17} />
              历史版本
            </h2>
            <p>
              手动保存或编辑静默 30
              秒自动留档；恢复前会自动备份当前内容，最多保留 40 个版本。
            </p>
          </div>
          <div className="sheet-versions-head-actions">
            {canEdit && (
              <button
                type="button"
                className="primary"
                disabled={saving}
                onClick={() => void saveManual()}
              >
                {saving ? (
                  <LoaderCircle className="spin" size={14} />
                ) : (
                  <Save size={14} />
                )}
                保存当前版本
              </button>
            )}
            <button type="button" aria-label="关闭历史版本" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </header>
        {error && (
          <div className="sheet-versions-error" role="alert">
            {error}
            <button type="button" onClick={() => void load(true)}>
              重新加载
            </button>
          </div>
        )}
        <div className="sheet-versions-body">
          {loading ? (
            <div className="sheet-versions-empty">
              <LoaderCircle className="spin" size={20} />
              <p>正在读取历史版本…</p>
            </div>
          ) : versions.length ? (
            <>
              <div className="sheet-versions-timeline">
                <div className="sheet-versions-timeline-head">
                  <span>最早</span>
                  <strong>
                    {versions.find((item) => item.id === selectedId)?.label ||
                      (versions.find((item) => item.id === selectedId)
                        ? formatTime(
                            versions.find((item) => item.id === selectedId)!
                              .createdAt
                          )
                        : "拖动选择版本")}
                  </strong>
                  <span>最新</span>
                </div>
                <input
                  type="range"
                  aria-label="拖动时间轴选择表格历史版本"
                  min={0}
                  max={Math.max(0, chronological.length - 1)}
                  step={1}
                  value={Math.min(
                    selectedIndex,
                    Math.max(0, chronological.length - 1)
                  )}
                  onChange={(event) => pickIndex(Number(event.target.value))}
                />
                <div className="sheet-versions-timeline-scale">
                  <time>{formatTime(chronological[0].createdAt)}</time>
                  <time>
                    {formatTime(
                      chronological[chronological.length - 1].createdAt
                    )}
                  </time>
                </div>
              </div>
              <div className="sheet-versions-list" role="list">
                {versions.map((version) => (
                  <div
                    key={version.id}
                    role="listitem"
                    data-version-row={version.id}
                    className={
                      "sheet-version-item" +
                      (selectedId === version.id ? " selected" : "")
                    }
                  >
                    <button
                      type="button"
                      className="sheet-version-main"
                      onClick={() => setSelectedId(version.id)}
                    >
                      <span className="sheet-version-top">
                        <Clock size={12} />
                        <time>{formatTime(version.createdAt)}</time>
                        <em className={"sheet-version-kind " + version.kind}>
                          {version.kind === "manual" ? "手动" : "自动"}
                        </em>
                      </span>
                      {version.label && (
                        <span className="sheet-version-label">
                          {version.label}
                        </span>
                      )}
                      <span className="sheet-version-summary">
                        {version.summary}
                      </span>
                      <span className="sheet-version-meta">
                        {version.authorName} · {version.cells} 个单元格
                      </span>
                    </button>
                    <div className="sheet-version-actions">
                      {canEdit && (
                        <button
                          type="button"
                          className="ghost"
                          aria-label={
                            "重命名版本 " +
                            (version.label || formatTime(version.createdAt))
                          }
                          title="重命名版本"
                          onClick={() => startRename(version)}
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      {canRestore && confirming !== version.id && (
                        <button
                          type="button"
                          className="restore"
                          disabled={Boolean(restoring)}
                          onClick={() => {
                            setConfirming(version.id);
                            setConfirmDeleteId("");
                          }}
                        >
                          <RotateCcw size={13} />
                          恢复到这一版
                        </button>
                      )}
                      {canRestore && (
                        <button
                          type="button"
                          className="ghost delete-version"
                          aria-label={
                            "删除历史版本 " +
                            (version.label || formatTime(version.createdAt))
                          }
                          title="删除这个历史版本"
                          onClick={() => {
                            setConfirmDeleteId(
                              confirmDeleteId === version.id ? "" : version.id
                            );
                            setConfirming("");
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                    {renamingId === version.id && (
                      <form
                        className="sheet-version-rename"
                        onSubmit={(event) => {
                          event.preventDefault();
                          void saveLabel(version.id);
                        }}
                      >
                        <input
                          aria-label="版本名称"
                          maxLength={80}
                          autoFocus
                          value={renameText}
                          placeholder="版本名称（留空显示时间）"
                          onChange={(event) =>
                            setRenameText(event.target.value)
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Escape") setRenamingId("");
                          }}
                        />
                        <button type="submit" disabled={renameSaving}>
                          {renameSaving ? (
                            <LoaderCircle className="spin" size={12} />
                          ) : (
                            <Check size={12} />
                          )}
                          保存
                        </button>
                        <button type="button" onClick={() => setRenamingId("")}>
                          取消
                        </button>
                      </form>
                    )}
                    {confirming === version.id && (
                      <div className="sheet-version-confirm">
                        <span>
                          确认恢复到这一版？当前内容会先自动备份为一个新版本。
                        </span>
                        <div>
                          <button
                            type="button"
                            className="ghost"
                            onClick={() => setConfirming("")}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="danger"
                            disabled={restoring === version.id}
                            onClick={() => void restore(version.id)}
                          >
                            {restoring === version.id ? (
                              <LoaderCircle className="spin" size={13} />
                            ) : (
                              <RotateCcw size={13} />
                            )}
                            确认恢复
                          </button>
                        </div>
                      </div>
                    )}
                    {confirmDeleteId === version.id && (
                      <div className="sheet-version-delete-confirm">
                        <span>
                          确认删除这个历史版本？删除后无法找回，但不会改变当前表格内容。
                        </span>
                        <div>
                          <button
                            type="button"
                            className="ghost"
                            disabled={deletingId === version.id}
                            onClick={() => setConfirmDeleteId("")}
                          >
                            取消
                          </button>
                          <button
                            type="button"
                            className="danger"
                            disabled={deletingId === version.id}
                            onClick={() => void deleteVersion(version.id)}
                          >
                            {deletingId === version.id ? (
                              <LoaderCircle className="spin" size={13} />
                            ) : (
                              <Trash2 size={13} />
                            )}
                            删除版本
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="sheet-versions-empty">
              <History size={26} />
              <h3>还没有历史版本</h3>
              <p>
                {canEdit
                  ? "点击右上角「保存当前版本」，或编辑后静默 30 秒自动留档。"
                  : "编辑者保存后，这里会出现可恢复的表格版本。"}
              </p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

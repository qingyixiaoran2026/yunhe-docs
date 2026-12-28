"use client";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertCircle,
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bold,
  CheckCheck,
  ClipboardPaste,
  Columns3,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  History,
  Italic,
  LoaderCircle,
  MessageSquare,
  PaintBucket,
  Palette,
  Pin,
  Printer,
  Redo2,
  RefreshCw,
  Rows3,
  Search,
  Share2,
  Sparkles,
  Table,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import {
  cellName,
  columnLabel,
  displayValue,
  formatCellDisplay,
  referencedSheets,
  translateFormula,
  type CellNumberFormat,
  type FormulaCache,
  type FormulaLookup,
} from "../formula";
import {
  conditionalMatches,
  type ConditionalRule,
  type ValidationRule,
} from "../sheet-rules";
import { type SheetChart } from "../sheet-charts";
import { type PivotConfig } from "../sheet-pivot";
import {
  loadSheetQueue,
  saveSheetQueue,
  enqueueSheetWrite,
  removeSheetWrite,
  queuedValuesForPage,
  type QueuedCellWrite,
} from "../offline-queue";
import {
  connectRealtime,
  type RealtimeConnection,
  type RealtimeMessage,
  type RealtimeStatus,
} from "../../realtime";
import { downloadPdfJob } from "../../pdf-client";
import {
  createDesktopPdfBlob,
  hasDesktopPdfExport,
} from "../../desktop-bridge";
import ActionDialog, { type ActionDialogSpec } from "../../ActionDialog";
import type { SheetComment } from "../SheetCommentsPanel";
import "../sheet.css";

const SheetRulesPanel = lazy(() => import("../SheetRulesPanel"));
const SheetChartsPanel = lazy(() => import("../SheetChartsPanel"));
const SheetPivotPanel = lazy(() => import("../SheetPivotPanel"));
const SheetAiPanel = lazy(() => import("../SheetAiPanel"));
const SheetCommentsPanel = lazy(() => import("../SheetCommentsPanel"));
const SheetVersionsPanel = lazy(() => import("../SheetVersionsPanel"));
const SharePanel = lazy(() => import("../../docs/SharePanel"));

type Role = "owner" | "editor" | "viewer";
type SheetPage = { id: string; name: string; cols: number; rows: number };
type SheetMeta = {
  id: string;
  name: string;
  spaceId?: string;
  cols: number;
  rows: number;
  rev: number;
  updatedAt: string;
  role: Role;
  pageId: string;
  pageName: string;
  pages: SheetPage[];
};
type CellAlign = "left" | "center" | "right";
type SheetCell = {
  value: string;
  updatedAt: string;
  bold: boolean;
  italic: boolean;
  color: string | null;
  background: string | null;
  align: CellAlign;
  numberFormat: CellNumberFormat;
  border: boolean;
  rev: number;
};
type Merge = { start: string; end: string };
type Snapshot = {
  sheet: SheetMeta;
  cells: {
    cell: string;
    value: string;
    bold?: boolean;
    italic?: boolean;
    color?: string | null;
    background?: string | null;
    align?: string;
    numberFormat?: string;
    border?: boolean;
    rev?: number;
    updatedAt: string;
  }[];
  merges?: Merge[];
  conditional?: ConditionalRule[];
  validations?: ValidationRule[];
  charts?: SheetChart[];
  pivot?: PivotConfig | null;
  presence?: PresenceEntry[];
  selfUserId?: string;
};
type PresenceEntry = {
  userId: string;
  name: string;
  pageId: string;
  cell: string;
  endCell: string | null;
  editing: boolean | number;
  lastSeen: string;
  clientCount: number;
};
type CellDelta = {
  cell: string;
  value: string;
  updatedAt: string;
  rev: number;
};
type CellsMessage = {
  type: "cells";
  pageId: string;
  rev: number;
  cells: CellDelta[];
  by?: { userId: string; name: string };
  clientId?: string | null;
};
type PresenceMessage = {
  type: "presence";
  pageId: string;
  presence: PresenceEntry[];
};
type Selection = { col: number; row: number };
type EditState = {
  cell: string;
  col: number;
  row: number;
  draft: string;
  rev: number;
};
const PEER_COLORS = [
  "#2563eb",
  "#db2777",
  "#059669",
  "#d97706",
  "#7c3aed",
  "#0891b2",
  "#dc2626",
  "#65a30d",
];
function peerColor(userId: string) {
  let hash = 0;
  for (let index = 0; index < userId.length; index += 1)
    hash = (hash * 31 + userId.charCodeAt(index)) | 0;
  return PEER_COLORS[Math.abs(hash) % PEER_COLORS.length];
}
function blankCell(): SheetCell {
  return {
    value: "",
    updatedAt: "",
    bold: false,
    italic: false,
    color: null,
    background: null,
    align: "left",
    numberFormat: "general",
    border: false,
    rev: 0,
  };
}
class OfflineQueuedError extends Error {}
function isOfflineFailure(error: unknown) {
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    return true;
  if (error instanceof TypeError) return true;
  return (
    error instanceof Error &&
    /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(
      error.message
    )
  );
}
type FatalError = { kind: "auth" | "missing" | "network"; message: string };
type Direction = "up" | "down" | "left" | "right";

export default function SheetClient({ id }: { id: string }) {
  return <SheetEditor key={id} id={id} />;
}

function normalizeCell(item: Snapshot["cells"][number]): SheetCell {
  return {
    value: item.value,
    updatedAt: item.updatedAt,
    bold: Boolean(item.bold),
    italic: Boolean(item.italic),
    color: item.color || null,
    background: item.background || null,
    align: (item.align === "center" || item.align === "right"
      ? item.align
      : "left") as CellAlign,
    numberFormat: (["number", "percent", "currency"].includes(
      String(item.numberFormat)
    )
      ? item.numberFormat
      : "general") as CellNumberFormat,
    border: Boolean(item.border),
    rev: Number(item.rev ?? 0),
  };
}

// 版本号优先：rev 更大的写入更新；旧数据（rev 均为 0）回退到 updatedAt 比较。
function cellIsNewer(
  a: { rev?: number; updatedAt?: string },
  b: { rev?: number; updatedAt?: string }
) {
  const revA = Number(a.rev ?? 0),
    revB = Number(b.rev ?? 0);
  if (revA !== revB) return revA > revB;
  return Boolean(a.updatedAt && b.updatedAt && a.updatedAt > b.updatedAt);
}

function mergeCells(
  previous: Record<string, SheetCell>,
  incoming: Snapshot["cells"],
  inflight: Set<string>,
  editingCell: string | null,
  snapshotRev = 0
) {
  const next: Record<string, SheetCell> = {};
  const incomingCells = new Set(incoming.map((item) => item.cell));
  for (const [cell, local] of Object.entries(previous)) {
    // 保留：正在保存/编辑中的本地值，以及快照之后才通过增量消息到达的更新版本
    if (
      !incomingCells.has(cell) &&
      (inflight.has(cell) || cell === editingCell || local.rev > snapshotRev)
    )
      next[cell] = local;
  }
  for (const item of incoming) {
    if (item.cell === editingCell || inflight.has(item.cell)) continue;
    const local = previous[item.cell];
    if (local && cellIsNewer(local, item)) next[item.cell] = local;
    else next[item.cell] = normalizeCell(item);
  }
  const previousKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (
    previousKeys.length === nextKeys.length &&
    nextKeys.every((cell) => {
      const a = previous[cell],
        b = next[cell];
      return (
        a &&
        b &&
        a.value === b.value &&
        a.updatedAt === b.updatedAt &&
        a.rev === b.rev &&
        a.bold === b.bold &&
        a.italic === b.italic &&
        a.color === b.color &&
        a.background === b.background &&
        a.align === b.align &&
        a.numberFormat === b.numberFormat &&
        a.border === b.border
      );
    })
  )
    return previous;
  return next;
}

function parseCellRef(cell: string): { col: number; row: number } | null {
  const match = /^([A-Z]{1,2})([1-9][0-9]{0,3})$/.exec(
    cell.trim().toUpperCase()
  );
  if (!match) return null;
  let col = 0;
  for (const char of match[1]) col = col * 26 + char.charCodeAt(0) - 64;
  return { col, row: Number(match[2]) };
}

function safeDownloadFilename(name: string) {
  return (
    (name || "表格").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 80) ||
    "表格"
  );
}

function escapeCsvCell(value: string) {
  return /[",\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value;
}

type OtherSheetCells = Record<string, Record<string, { value: string }>>;

// 公式查询：无前缀按当前工作表查；"其它表!A1" 按工作表名（不区分大小写）命中当前页或其他页缓存。
function buildSheetLookup(
  cells: Record<string, SheetCell>,
  pageName: string,
  pages: SheetPage[],
  otherCells: OtherSheetCells
): FormulaLookup {
  return (ref: string) => {
    const bang = ref.lastIndexOf("!");
    if (bang < 0) return cells[ref]?.value;
    const sheetName = ref.slice(0, bang).trim().toLowerCase();
    const cellRef = ref.slice(bang + 1);
    const target = pages.find(
      (page) => page.name.trim().toLowerCase() === sheetName
    );
    if (!target) return "#REF!";
    if (target.name === pageName) return cells[cellRef]?.value;
    return otherCells[target.id]?.[cellRef]?.value;
  };
}

function downloadSheetCsvPure(
  name: string,
  cols: number,
  rows: number,
  cells: Record<string, SheetCell>,
  lookupOverride?: FormulaLookup
) {
  const lookup: FormulaLookup =
    lookupOverride ?? ((cell: string) => cells[cell]?.value);
  const cache: FormulaCache = new Map();
  const lines: string[] = [];
  for (let row = 0; row < rows; row += 1) {
    const line: string[] = [];
    for (let col = 0; col < cols; col += 1) {
      const cell = cellName(col, row);
      const raw = cells[cell]?.value ?? "";
      const text = raw.startsWith("=")
        ? displayValue(cell, raw, lookup, cache)
        : raw;
      line.push(escapeCsvCell(text));
    }
    lines.push(line.join(","));
  }
  const blob = new Blob(["\ufeff" + lines.join("\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = safeDownloadFilename(name) + ".csv";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type GridCellProps = {
  cell: string;
  col: number;
  row: number;
  rowSpan?: number;
  colSpan?: number;
  isMerged: boolean;
  style?: SheetCell;
  display: string;
  condBg?: string;
  condColor?: string;
  condBold?: boolean;
  isEditing: boolean;
  editDraft: string;
  isSelected: boolean;
  isActive: boolean;
  isFillAnchor: boolean;
  isFillTarget: boolean;
  readOnly: boolean;
  width?: number;
  hasComment?: boolean;
  peerActive?: { name: string; color: string; editing?: boolean };
  peerOutline?: string;
  onSelect: (
    col: number,
    row: number,
    shiftKey: boolean,
    target: HTMLDivElement
  ) => void;
  onDragStartSelect: (
    col: number,
    row: number,
    shiftKey: boolean,
    target: HTMLDivElement
  ) => void;
  onDragEnterCell: (col: number, row: number) => void;
  onStartFillDrag: (event: React.MouseEvent<HTMLSpanElement>) => void;
  onStartEdit: (cell: string, col: number, row: number) => void;
  onCellKeyDown: (
    event: React.KeyboardEvent<HTMLDivElement>,
    col: number,
    row: number,
    cell: string
  ) => void;
  onEditChange: (value: string) => void;
  onEditKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => void;
  onCommitEdit: () => void;
};

const GridCell = memo(function GridCell({
  cell,
  col,
  row,
  rowSpan,
  colSpan,
  isMerged,
  style,
  display,
  condBg,
  condColor,
  condBold,
  isEditing,
  editDraft,
  isSelected,
  isActive,
  isFillAnchor,
  isFillTarget,
  readOnly,
  width,
  hasComment,
  peerActive,
  peerOutline,
  onSelect,
  onDragStartSelect,
  onDragEnterCell,
  onStartFillDrag,
  onStartEdit,
  onCellKeyDown,
  onEditChange,
  onEditKeyDown,
  onCommitEdit,
}: GridCellProps) {
  const raw = style?.value ?? "";
  const bg = condBg || style?.background || undefined;
  const tdStyle = {
    ...(width
      ? { width: width + "px", minWidth: width + "px", maxWidth: width + "px" }
      : {}),
    ...(bg || style?.border
      ? {
          background: bg,
          border: style?.border ? "1px solid #7fa38f" : undefined,
        }
      : {}),
    ...(peerActive
      ? {
          boxShadow:
            "inset 0 0 0 " +
            (peerActive.editing ? 3 : 2) +
            "px " +
            peerActive.color,
          ...(peerActive.editing
            ? { background: peerActive.color + "14" }
            : {}),
        }
      : peerOutline
      ? { boxShadow: "inset 0 0 0 1px " + peerOutline }
      : {}),
  };
  const inline = {
    fontWeight: condBold ? 700 : style?.bold ? 700 : 400,
    fontStyle: style?.italic ? "italic" : "normal",
    color: condColor || style?.color || undefined,
    textAlign: (style?.align || "left") as CellAlign,
  };
  return (
    <td
      rowSpan={rowSpan}
      colSpan={colSpan}
      className={
        (isSelected ? "selected " : "") +
        (isActive ? "active " : "") +
        (isFillTarget ? "fill-target " : "") +
        (raw.startsWith("=") ? "has-formula " : "") +
        (isMerged ? "merged " : "") +
        (peerActive ? "peer-active" : peerOutline ? "peer-range" : "")
      }
      style={tdStyle}
      onMouseEnter={() => onDragEnterCell(col, row)}
    >
      {isEditing ? (
        <input
          className="sheet-input"
          autoFocus
          maxLength={4000}
          value={editDraft}
          aria-label={"编辑 " + cell}
          onChange={(event) => onEditChange(event.target.value)}
          onFocus={(event) => {
            const length = event.currentTarget.value.length;
            event.currentTarget.setSelectionRange(length, length);
          }}
          onKeyDown={onEditKeyDown}
          onBlur={onCommitEdit}
        />
      ) : (
        <div
          className="sheet-cell"
          data-cell={cell}
          role="gridcell"
          tabIndex={isActive ? 0 : -1}
          aria-label={cell + (raw ? "：" + raw : "：空白")}
          aria-readonly={readOnly}
          title={raw || undefined}
          style={inline}
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            onDragStartSelect(col, row, event.shiftKey, event.currentTarget);
          }}
          onClick={(event) =>
            onSelect(col, row, event.shiftKey, event.currentTarget)
          }
          onDoubleClick={() => onStartEdit(cell, col, row)}
          onKeyDown={(event) => onCellKeyDown(event, col, row, cell)}
        >
          <span>{display}</span>
          {peerActive && (
            <span
              className="sheet-peer-tag"
              style={{ background: peerActive.color }}
              aria-label={
                peerActive.name +
                (peerActive.editing ? " 正在编辑" : " 正在此处")
              }
            >
              {peerActive.name}
              {peerActive.editing ? " 正在编辑" : ""}
            </span>
          )}
        </div>
      )}
      {isFillAnchor && (
        <span
          className="sheet-fill-handle"
          role="presentation"
          title="拖动右下角自动填充序列或公式"
          onMouseDown={onStartFillDrag}
          onClick={(event) => event.stopPropagation()}
        />
      )}
      {hasComment && <span className="sheet-comment-dot" aria-hidden="true" />}
    </td>
  );
});

function SheetEditor({ id }: { id: string }) {
  const [meta, setMeta] = useState<SheetMeta | null>(null);
  const [cells, setCells] = useState<Record<string, SheetCell>>({});
  const [title, setTitle] = useState("");
  const [activePageId, setActivePageId] = useState<string | null>(() =>
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("page")
      : null
  );
  const activePageRef = useRef<string | null>(activePageId);
  const realtimeRef = useRef<RealtimeConnection | null>(null);
  const [realtimeStatus, setRealtimeStatus] =
    useState<RealtimeStatus>("closed");
  const [clientId] = useState(() =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : ""
  );
  const clientIdRef = useRef(clientId);
  const sheetRevRef = useRef(0);
  const [selfUserId, setSelfUserId] = useState("");
  const [presence, setPresence] = useState<PresenceEntry[]>([]);
  const presenceFpRef = useRef("");
  const [pageCells, setPageCells] = useState<OtherSheetCells>({});
  const pendingPagesRef = useRef<Set<string>>(new Set());
  const loadRef = useRef<
    ((silent: boolean, page?: string | null) => Promise<void>) | null
  >(null);
  const pdfAbortRef = useRef<AbortController | null>(null);
  const [dialogSpec, setDialogSpec] = useState<ActionDialogSpec | null>(null);
  const snapshotFpRef = useRef({
    meta: "",
    merges: "",
    conditional: "",
    validations: "",
    charts: "",
    pivot: "",
  });
  const [pageBusy, setPageBusy] = useState(false);
  const [conditionalRules, setConditionalRules] = useState<ConditionalRule[]>(
    []
  );
  const [validationRules, setValidationRules] = useState<ValidationRule[]>([]);
  const [rulesMode, setRulesMode] = useState<
    "conditional" | "validation" | null
  >(null);
  const [charts, setCharts] = useState<SheetChart[]>([]);
  const [chartsMode, setChartsMode] = useState(false);
  const [aiMode, setAiMode] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [sheetComments, setSheetComments] = useState<SheetComment[]>([]);
  const lastAutoVersionFpRef = useRef("");
  const [pivotMode, setPivotMode] = useState(false);
  const [pivotConfig, setPivotConfig] = useState<PivotConfig | null>(null);
  const pivotDirtyRef = useRef(false);
  const pivotTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<FatalError | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [selection, setSelection] = useState<Selection>({ col: 0, row: 0 });
  const [rangeEnd, setRangeEnd] = useState<Selection | null>(null);
  const [merges, setMerges] = useState<Merge[]>([]);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [saveState, setSaveState] = useState<
    "idle" | "saving" | "saved" | "error"
  >("idle");
  const [resizing, setResizing] = useState(false);
  const [notice, setNotice] = useState("");
  const [freezeFirst, setFreezeFirst] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return localStorage.getItem("yunhe:sheet-freeze:" + id) === "1";
    } catch {
      return false;
    }
  });

  const gridRef = useRef<HTMLDivElement>(null);
  const importInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterText, setFilterText] = useState("");
  const [formulaDraft, setFormulaDraft] = useState<string | null>(null);
  const [formulaEditing, setFormulaEditing] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const formulaInputRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const clipboardRef = useRef("");
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  type HistoryChange = { cell: string; before: string; after: string };
  type HistoryEntry = { changes: HistoryChange[] };
  const undoStack = useRef<HistoryEntry[]>([]);
  const redoStack = useRef<HistoryEntry[]>([]);
  const syncHistoryFlags = useCallback(() => {
    setCanUndo(undoStack.current.length > 0);
    setCanRedo(redoStack.current.length > 0);
  }, []);
  const pushHistory = useCallback(
    (changes: HistoryChange[]) => {
      const effective = changes.filter((item) => item.before !== item.after);
      if (!effective.length) return;
      undoStack.current.push({ changes: effective });
      if (undoStack.current.length > 80) undoStack.current.shift();
      redoStack.current = [];
      syncHistoryFlags();
    },
    [syncHistoryFlags]
  );
  const dragModeRef = useRef<"select" | "fill" | null>(null);
  const [fillTarget, setFillTarget] = useState<{
    minCol: number;
    maxCol: number;
    minRow: number;
    maxRow: number;
  } | null>(null);
  const fillTargetRef = useRef<{
    minCol: number;
    maxCol: number;
    minRow: number;
    maxRow: number;
  } | null>(null);
  const aliveRef = useRef(true);
  const editingRef = useRef<EditState | null>(null);
  const cellsRef = useRef<Record<string, SheetCell>>({});
  const formulaBaseRevRef = useRef(0);
  const inflightRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef(0);
  const committedRef = useRef(false);
  const titleFocusedRef = useRef(false);
  const pollingRef = useRef(false);
  const saveFailedRef = useRef(false);
  const offlineQueueRef = useRef<QueuedCellWrite[]>([]);
  const offlineLoadedRef = useRef(false);
  const widthsLoadedRef = useRef(false);
  const clipboardMetaRef = useRef<{
    text: string;
    col: number;
    row: number;
  } | null>(null);
  const [colWidths, setColWidths] = useState<Record<string, number>>({});
  const [vRange, setVRange] = useState<{ start: number; end: number } | null>(
    null
  );
  const flushingOfflineRef = useRef(false);
  const flushOfflineRef = useRef<(() => Promise<void>) | null>(null);
  const [offlinePending, setOfflinePending] = useState(0);

  const canEdit = meta?.role !== "viewer";
  const cols = meta?.cols ?? 12;
  const rows = meta?.rows ?? 30;
  const activeCell = cellName(selection.col, selection.row);
  const pageSuffix = activePageId
    ? "?page=" + encodeURIComponent(activePageId)
    : "";

  useEffect(() => {
    aliveRef.current = true;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (
        pendingRef.current > 0 ||
        saveFailedRef.current ||
        pivotDirtyRef.current
      ) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      aliveRef.current = false;
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (pivotTimerRef.current) {
        clearTimeout(pivotTimerRef.current);
        pivotTimerRef.current = null;
      }
      pdfAbortRef.current?.abort();
    };
  }, []);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);
  useEffect(() => {
    cellsRef.current = cells;
  }, [cells]);
  useEffect(() => {
    activePageRef.current = activePageId;
  }, [activePageId]);

  const askConfirm = useCallback(
    (
      options: Omit<
        Extract<ActionDialogSpec, { kind: "confirm" }>,
        "kind" | "resolve"
      >
    ) =>
      new Promise<boolean>((resolve) => {
        setDialogSpec({ kind: "confirm", ...options, resolve });
      }),
    []
  );

  const askPrompt = useCallback(
    (
      options: Omit<
        Extract<ActionDialogSpec, { kind: "prompt" }>,
        "kind" | "resolve"
      >
    ) =>
      new Promise<string | null>((resolve) => {
        setDialogSpec({ kind: "prompt", ...options, resolve });
      }),
    []
  );

  const load = useCallback(
    async (silent: boolean, requestedPage?: string | null) => {
      if (pollingRef.current) return;
      pollingRef.current = true;
      try {
        const pageId = requestedPage ?? activePageId;
        const pageQuery = pageId ? "?page=" + encodeURIComponent(pageId) : "";
        const response = await fetch("/api/sheets/" + id + pageQuery, {
          cache: "no-store",
        });
        if (response.status === 401) {
          if (!silent)
            setFatal({
              kind: "auth",
              message: "请先登录云合账号，再打开这份表格。",
            });
          else {
            saveFailedRef.current = true;
            setSaveState("error");
            setNotice("登录状态已失效，请重新登录以继续同步修改。");
          }
          return;
        }
        if (response.status === 404) {
          if (!silent)
            setFatal({
              kind: "missing",
              message: "表格不存在或你没有访问权限。",
            });
          else {
            saveFailedRef.current = true;
            setSaveState("error");
            setNotice("当前表格已不可访问或已被移除，无法继续保存。");
          }
          return;
        }
        const data = (await response.json().catch(() => ({}))) as Snapshot & {
          error?: string;
        };
        if (!response.ok)
          throw new Error(data.error || "表格加载失败，请稍后重试。");
        if (!aliveRef.current) return;
        if (
          activePageRef.current &&
          data.sheet.pageId !== activePageRef.current
        ) {
          const stillExists = data.sheet.pages.some(
            (p) => p.id === activePageRef.current
          );
          if (stillExists) return;
          activePageRef.current = data.sheet.pageId;
          setNotice(
            "当前工作表已被其他成员删除，已自动切换到“" +
              data.sheet.pageName +
              "”。"
          );
        }
        const fp = snapshotFpRef.current;
        const metaFp = JSON.stringify(data.sheet);
        if (metaFp !== fp.meta) {
          fp.meta = metaFp;
          setMeta(data.sheet);
        }
        setActivePageId((prev) =>
          prev === data.sheet.pageId ? prev : data.sheet.pageId
        );
        setReady(true);
        setFatal(null);
        const nextMerges = data.merges ?? [];
        const mergesFp = JSON.stringify(nextMerges);
        if (mergesFp !== fp.merges) {
          fp.merges = mergesFp;
          setMerges(nextMerges);
        }
        const nextCond = data.conditional ?? [];
        const condFp = JSON.stringify(nextCond);
        if (condFp !== fp.conditional) {
          fp.conditional = condFp;
          setConditionalRules(nextCond);
        }
        const nextVal = data.validations ?? [];
        const valFp = JSON.stringify(nextVal);
        if (valFp !== fp.validations) {
          fp.validations = valFp;
          setValidationRules(nextVal);
        }
        const nextCharts = data.charts ?? [];
        const chartsFp = JSON.stringify(nextCharts);
        if (chartsFp !== fp.charts) {
          fp.charts = chartsFp;
          setCharts(nextCharts);
        }
        if (!pivotDirtyRef.current) {
          const nextPivot = data.pivot ?? null;
          const pivotFp = JSON.stringify(nextPivot);
          if (pivotFp !== fp.pivot) {
            fp.pivot = pivotFp;
            setPivotConfig(nextPivot);
          }
        }
        if (!offlineLoadedRef.current) {
          offlineLoadedRef.current = true;
          const queued = loadSheetQueue(id);
          offlineQueueRef.current = queued;
          if (queued.length) setOfflinePending(queued.length);
        }
        if (!widthsLoadedRef.current) {
          widthsLoadedRef.current = true;
          try {
            const rawWidths = localStorage.getItem("yunhe:sheet-colw:" + id);
            if (rawWidths) {
              const parsedWidths = JSON.parse(rawWidths) as unknown;
              if (
                parsedWidths &&
                typeof parsedWidths === "object" &&
                !Array.isArray(parsedWidths)
              )
                setColWidths(parsedWidths as Record<string, number>);
            }
          } catch {
            /* 忽略损坏的列宽设置 */
          }
        }
        let incomingCells = data.cells;
        const queuedValues = queuedValuesForPage(
          offlineQueueRef.current,
          data.sheet.pageId
        );
        const queuedEntries = Object.entries(queuedValues);
        if (queuedEntries.length) {
          const byCell = new Map(data.cells.map((cell) => [cell.cell, cell]));
          for (const [cell, info] of queuedEntries) {
            const base = byCell.get(cell);
            // 临时版本 baseRev + 0.5：让离线草稿优先于同版本的服务端旧值，但不会盖过更新的服务端写入
            const overlay = base
              ? { ...base, value: info.value, rev: info.baseRev + 0.5 }
              : {
                  cell,
                  value: info.value,
                  updatedAt: "",
                  rev: info.baseRev + 0.5,
                };
            byCell.set(cell, overlay);
          }
          incomingCells = [...byCell.values()];
        }
        const snapshotRev = Number(data.sheet.rev ?? 0);
        setCells((previous) =>
          mergeCells(
            previous,
            incomingCells,
            inflightRef.current,
            editingRef.current?.cell ?? null,
            snapshotRev
          )
        );
        if (snapshotRev >= sheetRevRef.current)
          sheetRevRef.current = snapshotRev;
        if (data.selfUserId) setSelfUserId(data.selfUserId);
        if (Array.isArray(data.presence)) {
          const presenceFp = JSON.stringify(data.presence);
          if (presenceFp !== presenceFpRef.current) {
            presenceFpRef.current = presenceFp;
            setPresence(data.presence);
          }
        }
        if (!titleFocusedRef.current)
          setTitle((prev) =>
            prev === data.sheet.name ? prev : data.sheet.name
          );
        setSaveState((previous) =>
          previous === "saving" || previous === "error" ? previous : "saved"
        );
      } catch (error) {
        if (!aliveRef.current) return;
        const message =
          error instanceof Error ? error.message : "表格加载失败，请稍后重试。";
        if (!silent) setFatal({ kind: "network", message });
        else setNotice(message);
      } finally {
        pollingRef.current = false;
      }
    },
    [id, activePageId]
  );

  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  useEffect(() => {
    if (!ready) return;
    const applyRealtime = (message: RealtimeMessage | null) => {
      if (!message || !message.type || message.type === "changed") {
        // 结构/样式/导入等非单元格变更：清空跨表缓存并按需重新拉取
        setPageCells({});
        void loadRef.current?.(true);
        return;
      }
      if (message.type === "cells") {
        const delta = message as unknown as CellsMessage;
        const rev = Number(delta.rev);
        if (!Number.isFinite(rev) || rev <= sheetRevRef.current) return;
        if (rev !== sheetRevRef.current + 1) {
          // 版本不连续说明中间有增量丢失：推进版本占位并做一次完整同步
          sheetRevRef.current = rev;
          void loadRef.current?.(true);
          return;
        }
        sheetRevRef.current = rev;
        if (delta.pageId && delta.pageId !== activePageRef.current) {
          // 其他工作表被编辑：同步更新跨表公式缓存
          if (Array.isArray(delta.cells) && delta.cells.length) {
            const deltaPageId = delta.pageId;
            setPageCells((previous) => {
              const cached = previous[deltaPageId];
              if (!cached) return previous;
              const nextCells = { ...cached };
              for (const item of delta.cells)
                nextCells[item.cell] = { value: item.value };
              return { ...previous, [deltaPageId]: nextCells };
            });
          }
          return;
        }
        if (delta.clientId && delta.clientId === clientIdRef.current) return;
        if (!Array.isArray(delta.cells) || !delta.cells.length) return;
        setCells((previous) => {
          let changed = false;
          const next = { ...previous };
          for (const item of delta.cells) {
            const local = previous[item.cell];
            if (local && cellIsNewer(local, item)) continue;
            const base = local ?? blankCell();
            next[item.cell] = {
              ...base,
              value: item.value,
              updatedAt: item.updatedAt,
              rev: Number(item.rev ?? rev),
            };
            changed = true;
          }
          return changed ? next : previous;
        });
        return;
      }
      if (message.type === "presence") {
        const delta = message as unknown as PresenceMessage;
        if (Array.isArray(delta.presence)) {
          const fp = JSON.stringify(delta.presence);
          if (fp !== presenceFpRef.current) {
            presenceFpRef.current = fp;
            setPresence(delta.presence);
          }
        }
      }
    };
    const connection = connectRealtime(id, applyRealtime, (status) => {
      setRealtimeStatus(status);
    });
    realtimeRef.current = connection;
    return () => {
      connection.close();
      realtimeRef.current = null;
      setRealtimeStatus("closed");
    };
  }, [id, ready]);

  const sendPresence = useCallback(async () => {
    const pageId = activePageRef.current;
    if (!ready || !pageId || !clientIdRef.current) return;
    const currentCell = cellName(selection.col, selection.row);
    const endCell = rangeEnd ? cellName(rangeEnd.col, rangeEnd.row) : null;
    const isEditing = Boolean(editing?.cell);
    try {
      const response = await fetch("/api/sheets/" + id + "/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: clientIdRef.current,
          pageId,
          cell: currentCell,
          endCell,
          editing: isEditing,
        }),
      });
      if (!response.ok) return;
      const data = (await response.json().catch(() => ({}))) as {
        presence?: PresenceEntry[];
        selfUserId?: string;
      };
      if (!aliveRef.current) return;
      if (data.selfUserId) setSelfUserId(data.selfUserId);
      if (Array.isArray(data.presence)) {
        const fp = JSON.stringify(data.presence);
        if (fp !== presenceFpRef.current) {
          presenceFpRef.current = fp;
          setPresence(data.presence);
        }
      }
    } catch {
      // 在线状态上报失败不影响编辑
    }
  }, [id, ready, selection.col, selection.row, rangeEnd, editing?.cell]);

  useEffect(() => {
    if (!ready) return;
    // 选区变化后短暂防抖再上报，避免方向键连续移动时刷请求
    const timer = setTimeout(() => {
      void sendPresence();
    }, 350);
    return () => clearTimeout(timer);
  }, [ready, sendPresence, activePageId]);

  useEffect(() => {
    if (!ready) return;
    const timer = setInterval(() => {
      if (
        document.hidden ||
        (typeof navigator !== "undefined" && navigator.onLine === false)
      )
        return;
      void sendPresence();
    }, 12000);
    return () => clearInterval(timer);
  }, [ready, sendPresence]);

  useEffect(() => {
    if (ready) return;
    queueMicrotask(() => void load(false));
  }, [load, ready, retryToken]);

  useEffect(() => {
    if (!ready) return;
    const pollMs = realtimeStatus === "open" ? 15000 : 1500;
    const tick = () => {
      if (
        document.hidden ||
        (typeof navigator !== "undefined" && navigator.onLine === false)
      )
        return;
      void flushOfflineRef.current?.();
      void load(true);
    };
    const timer = setInterval(tick, pollMs);
    const onResume = () => {
      if (
        !document.hidden &&
        (typeof navigator === "undefined" || navigator.onLine !== false)
      ) {
        void flushOfflineRef.current?.();
        void load(true);
      }
    };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("online", onResume);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("online", onResume);
    };
  }, [load, ready, realtimeStatus]);
  const reloadSheetComments = useCallback(async () => {
    try {
      const response = await fetch("/api/files/" + id + "/comments", {
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json().catch(() => ({}))) as {
        comments?: SheetComment[];
      };
      if (aliveRef.current && Array.isArray(data.comments))
        setSheetComments(data.comments);
    } catch {
      /* 批注加载失败不影响编辑 */
    }
  }, [id]);
  useEffect(() => {
    if (!ready) return;
    queueMicrotask(() => {
      void reloadSheetComments();
    });
    const timer = setInterval(() => {
      if (!document.hidden) void reloadSheetComments();
    }, 15000);
    return () => clearInterval(timer);
  }, [ready, reloadSheetComments]);

  // 编辑静默 30 秒后自动留档一次表格版本（服务端会对相同内容去重）
  useEffect(() => {
    if (!ready || !canEdit || !meta) return;
    const entries = Object.values(cells);
    const fingerprint = entries.map((item) => item.value).join("\u0001");
    if (!fingerprint || fingerprint === lastAutoVersionFpRef.current) return;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch("/api/sheets/" + id + "/versions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "auto" }),
        });
        if (response.ok) lastAutoVersionFpRef.current = fingerprint;
      } catch {
        /* 下次编辑静默后会重试 */
      }
    }, 30000);
    return () => clearTimeout(timer);
  }, [cells, ready, canEdit, meta, id]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  const evaluated = useMemo(() => {
    const pageName = meta?.pageName ?? "";
    const pages = meta?.pages ?? [];
    const lookup = buildSheetLookup(cells, pageName, pages, pageCells);
    const cache: FormulaCache = new Map();
    const map: Record<string, string> = {};
    for (const [cell, item] of Object.entries(cells))
      map[cell] = displayValue(cell, item.value, lookup, cache, pageName);
    return map;
  }, [cells, meta, pageCells]);

  // 公式引用了其他工作表时按需加载对应工作表单元格（只加载被引用的页）
  useEffect(() => {
    if (!ready || !meta) return;
    const referenced = new Set<string>();
    for (const item of Object.values(cells)) {
      if (!item.value.startsWith("=")) continue;
      for (const name of referencedSheets(item.value))
        referenced.add(name.trim().toLowerCase());
    }
    if (!referenced.size) return;
    for (const page of meta.pages) {
      if (
        page.id === meta.pageId ||
        !referenced.has(page.name.trim().toLowerCase())
      )
        continue;
      if (pageCells[page.id] || pendingPagesRef.current.has(page.id)) continue;
      pendingPagesRef.current.add(page.id);
      fetch("/api/sheets/" + id + "?page=" + encodeURIComponent(page.id), {
        cache: "no-store",
      })
        .then(
          (
            response
          ): Promise<{ cells?: { cell: string; value: string }[] } | null> =>
            response.ok
              ? (response.json() as Promise<{
                  cells?: { cell: string; value: string }[];
                }>)
              : Promise.resolve(null)
        )
        .then((data) => {
          if (!data || !Array.isArray(data.cells) || !aliveRef.current) return;
          const values: Record<string, { value: string }> = {};
          for (const cell of data.cells)
            values[cell.cell] = { value: cell.value };
          setPageCells((previous) => ({ ...previous, [page.id]: values }));
        })
        .catch(() => undefined)
        .finally(() => pendingPagesRef.current.delete(page.id));
    }
  }, [cells, meta, pageCells, ready, id]);

  const parsedConditionalRules = useMemo(() => {
    const list: {
      rule: ConditionalRule;
      minCol: number;
      maxCol: number;
      minRow: number;
      maxRow: number;
    }[] = [];
    for (const rule of conditionalRules) {
      const [start, end = start] = rule.range.toUpperCase().split(":");
      const a = parseCellRef(start);
      const b = parseCellRef(end);
      if (!a || !b) continue;
      list.push({
        rule,
        minCol: Math.min(a.col, b.col),
        maxCol: Math.max(a.col, b.col),
        minRow: Math.min(a.row, b.row),
        maxRow: Math.max(a.row, b.row),
      });
    }
    return list;
  }, [conditionalRules]);

  const shown = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [cell, item] of Object.entries(cells))
      map[cell] = formatCellDisplay(
        evaluated[cell] ?? item.value,
        item.numberFormat
      );
    return map;
  }, [cells, evaluated]);

  useEffect(() => {
    if (!ready || editing) return;
    const target = gridRef.current?.querySelector<HTMLElement>(
      '[data-cell="' + cellName(selection.col, selection.row) + '"]'
    );
    target?.focus({ preventScroll: true });
  }, [ready, selection, editing]);

  function moveSelection(col: number, row: number, direction: Direction) {
    const next = {
      up: { col, row: row - 1 },
      down: { col, row: row + 1 },
      left: { col: col - 1, row },
      right: { col: col + 1, row },
    }[direction];
    setSelection({
      col: Math.max(0, Math.min(cols - 1, next.col)),
      row: Math.max(0, Math.min(rows - 1, next.row)),
    });
    setRangeEnd(null);
  }

  const bounds = useMemo(() => {
    const end = rangeEnd ?? selection;
    return {
      minCol: Math.min(selection.col, end.col),
      maxCol: Math.max(selection.col, end.col),
      minRow: Math.min(selection.row, end.row),
      maxRow: Math.max(selection.row, end.row),
    };
  }, [selection, rangeEnd]);
  const selectedCells = useMemo(() => {
    const names: string[] = [];
    for (let row = bounds.minRow; row <= bounds.maxRow; row += 1) {
      for (let col = bounds.minCol; col <= bounds.maxCol; col += 1)
        names.push(cellName(col, row));
    }
    return names;
  }, [bounds]);
  const inSelection = (col: number, row: number) =>
    col >= bounds.minCol &&
    col <= bounds.maxCol &&
    row >= bounds.minRow &&
    row <= bounds.maxRow;
  const otherPeers = useMemo(
    () => presence.filter((person) => person.userId !== selfUserId),
    [presence, selfUserId]
  );
  const peerMarks = useMemo(() => {
    const marks: Record<
      string,
      { name: string; color: string; active: boolean; editing: boolean }
    > = {};
    for (const person of presence) {
      if (person.userId === selfUserId || person.pageId !== activePageId)
        continue;
      const color = peerColor(person.userId);
      const start = parseCellRef(person.cell);
      const end = person.endCell ? parseCellRef(person.endCell) : start;
      if (!start) continue;
      const minCol = Math.min(start.col, end?.col ?? start.col),
        maxCol = Math.max(start.col, end?.col ?? start.col);
      const minRow = Math.min(start.row, end?.row ?? start.row),
        maxRow = Math.max(start.row, end?.row ?? start.row);
      if ((maxCol - minCol + 1) * (maxRow - minRow + 1) <= 400) {
        for (let row = minRow; row <= maxRow; row += 1) {
          for (let col = minCol; col <= maxCol; col += 1)
            marks[columnLabel(col - 1) + row] = {
              name: person.name,
              color,
              active: false,
              editing: false,
            };
        }
      }
      marks[person.cell] = {
        name: person.name,
        color,
        active: true,
        editing: Boolean(person.editing),
      };
    }
    return marks;
  }, [presence, activePageId, selfUserId]);
  const commentCells = useMemo(() => {
    const marks = new Set<string>();
    for (const item of sheetComments) {
      if (
        item.parentId ||
        item.resolvedAt ||
        item.sheetPageId !== activePageId ||
        !item.anchorCell
      )
        continue;
      const start = parseCellRef(item.anchorCell);
      const end = item.anchorEndCell ? parseCellRef(item.anchorEndCell) : start;
      if (!start) continue;
      const minCol = Math.min(start.col, end?.col ?? start.col),
        maxCol = Math.max(start.col, end?.col ?? start.col);
      const minRow = Math.min(start.row, end?.row ?? start.row),
        maxRow = Math.max(start.row, end?.row ?? start.row);
      if ((maxCol - minCol + 1) * (maxRow - minRow + 1) > 400) {
        marks.add(item.anchorCell);
        continue;
      }
      for (let row = minRow; row <= maxRow; row += 1)
        for (let col = minCol; col <= maxCol; col += 1)
          marks.add(columnLabel(col - 1) + row);
    }
    return marks;
  }, [sheetComments, activePageId]);
  const activeCommentCount = useMemo(
    () =>
      sheetComments.filter(
        (item) =>
          !item.parentId &&
          !item.resolvedAt &&
          item.sheetPageId === activePageId
      ).length,
    [sheetComments, activePageId]
  );

  const activeStyle = cells[activeCell];
  const rawActiveValue = activeStyle?.value ?? "";
  const rangeLabel = rangeEnd
    ? cellName(bounds.minCol, bounds.minRow) +
      ":" +
      cellName(bounds.maxCol, bounds.maxRow)
    : activeCell;
  const selectionStats = useMemo(() => {
    let count = 0;
    let numeric = 0;
    let sum = 0;
    for (const cell of selectedCells) {
      const raw = (cells[cell]?.value ?? "").trim();
      if (!raw) continue;
      count += 1;
      const evalText = (evaluated[cell] ?? raw).trim();
      const value = Number(evalText.replace(/,/g, ""));
      if (Number.isFinite(value)) {
        numeric += 1;
        sum += value;
      }
    }
    return { count, numeric, sum, average: numeric ? sum / numeric : null };
  }, [cells, evaluated, selectedCells]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFindOpen(true);
        setTimeout(() => findInputRef.current?.focus(), 30);
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  const mergeView = useMemo(() => {
    const starts = new Map<string, { rowSpan: number; colSpan: number }>();
    const covered = new Set<string>();
    for (const merge of merges) {
      const a = parseCellRef(merge.start),
        b = parseCellRef(merge.end);
      if (!a || !b) continue;
      const minCol = Math.min(a.col, b.col),
        maxCol = Math.max(a.col, b.col);
      const minRow = Math.min(a.row, b.row),
        maxRow = Math.max(a.row, b.row);
      const rowSpan = maxRow - minRow + 1,
        colSpan = maxCol - minCol + 1;
      if (rowSpan * colSpan < 2) continue;
      starts.set(merge.start, { rowSpan, colSpan });
      for (let row = minRow; row <= maxRow; row += 1) {
        for (let col = minCol; col <= maxCol; col += 1) {
          const name = columnLabel(col - 1) + row;
          if (name !== merge.start) covered.add(name);
        }
      }
    }
    return { starts, covered };
  }, [merges]);

  const mergedAtSelection = useMemo(() => {
    for (const merge of merges) {
      const a = parseCellRef(merge.start),
        b = parseCellRef(merge.end);
      if (!a || !b) continue;
      if (
        selection.col + 1 >= Math.min(a.col, b.col) &&
        selection.col + 1 <= Math.max(a.col, b.col) &&
        selection.row + 1 >= Math.min(a.row, b.row) &&
        selection.row + 1 <= Math.max(a.row, b.row)
      )
        return merge;
    }
    return null;
  }, [merges, selection]);

  async function applyStyle(
    patch: Partial<
      Pick<
        SheetCell,
        | "bold"
        | "italic"
        | "color"
        | "background"
        | "align"
        | "numberFormat"
        | "border"
      >
    >
  ) {
    if (!meta || !canEdit || !selectedCells.length) return;
    const targetCells = [...selectedCells];
    const previousSnapshot = new Map<string, SheetCell | undefined>();
    setSaveState("saving");
    setCells((previous) => {
      const next = { ...previous };
      for (const cell of targetCells) {
        previousSnapshot.set(cell, previous[cell]);
        const base = next[cell] ?? {
          value: "",
          updatedAt: "",
          bold: false,
          italic: false,
          color: null,
          background: null,
          align: "left" as CellAlign,
          numberFormat: "general" as CellNumberFormat,
          border: false,
        };
        next[cell] = { ...base, ...patch };
      }
      return next;
    });
    try {
      for (let index = 0; index < targetCells.length; index += 100) {
        const chunk = targetCells.slice(index, index + 100);
        const response = await fetch(
          "/api/sheets/" + id + "/styles" + pageSuffix,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              cells: chunk.map((cell) => ({ cell, ...patch })),
            }),
          }
        );
        const data = (await response.json().catch(() => ({}))) as {
          cells?: {
            cell: string;
            bold: boolean;
            italic: boolean;
            color: string | null;
            background: string | null;
            align: string;
            numberFormat: CellNumberFormat;
            border: boolean;
            updatedAt: string;
          }[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "格式保存失败。");
        if (aliveRef.current && data.cells) {
          setCells((previous) => {
            const next = { ...previous };
            for (const item of data.cells!) {
              const base = next[item.cell] ?? {
                value: "",
                updatedAt: item.updatedAt,
                bold: false,
                italic: false,
                color: null,
                background: null,
                align: "left" as CellAlign,
                numberFormat: "general" as CellNumberFormat,
                border: false,
              };
              next[item.cell] = {
                ...base,
                bold: item.bold,
                italic: item.italic,
                color: item.color,
                background: item.background,
                align: (item.align === "center" || item.align === "right"
                  ? item.align
                  : "left") as CellAlign,
                numberFormat: item.numberFormat,
                border: item.border,
                updatedAt: item.updatedAt,
              };
            }
            return next;
          });
        }
      }
      if (aliveRef.current) {
        saveFailedRef.current = false;
        setSaveState("saved");
      }
    } catch (error) {
      saveFailedRef.current = true;
      if (aliveRef.current) {
        setCells((previous) => {
          const next = { ...previous };
          for (const [cell, prev] of previousSnapshot.entries()) {
            if (prev === undefined) delete next[cell];
            else next[cell] = prev;
          }
          return next;
        });
        setSaveState("error");
        setNotice(error instanceof Error ? error.message : "格式保存失败。");
      }
    }
  }

  async function toggleMerge() {
    if (!meta || !canEdit) return;
    const start = cellName(bounds.minCol, bounds.minRow),
      end = cellName(bounds.maxCol, bounds.maxRow);
    if (start === end && !mergedAtSelection) {
      setNotice("请先选择至少两个单元格再合并。");
      return;
    }
    try {
      const response = await fetch(
        "/api/sheets/" + id + "/merges" + pageSuffix,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ start, end, merge: !mergedAtSelection }),
        }
      );
      const data = (await response.json().catch(() => ({}))) as {
        merges?: Merge[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "合并操作失败。");
      if (aliveRef.current && data.merges) setMerges(data.merges);
      setSaveState("saved");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "合并操作失败。");
    }
  }

  const noteSheetRev = useCallback((rev: number) => {
    if (!Number.isFinite(rev) || rev <= sheetRevRef.current) return;
    if (rev === sheetRevRef.current + 1) {
      sheetRevRef.current = rev;
      return;
    }
    sheetRevRef.current = rev;
    void loadRef.current?.(true);
  }, []);

  const applyBatchResult = useCallback(
    (data: {
      cells?: {
        cell: string;
        value: string;
        updatedAt: string;
        rev?: number;
      }[];
      rev?: number;
      conflicts?: { cell: string }[];
    }) => {
      const rev = Number(data.rev ?? 0);
      if (Number.isFinite(rev) && rev > 0) noteSheetRev(rev);
      if (aliveRef.current && data.cells) {
        setCells((previous) => {
          const next = { ...previous };
          let changed = false;
          for (const item of data.cells!) {
            const base = next[item.cell] ?? blankCell();
            const cellRev = Number(item.rev ?? rev ?? 0);
            if (cellIsNewer(base, { rev: cellRev, updatedAt: item.updatedAt }))
              continue;
            next[item.cell] = {
              ...base,
              value: item.value,
              updatedAt: item.updatedAt,
              rev: cellRev,
            };
            changed = true;
          }
          return changed ? next : previous;
        });
      }
      if (data.conflicts && data.conflicts.length && aliveRef.current) {
        const names = data.conflicts
          .slice(0, 3)
          .map((item) => item.cell)
          .join("、");
        setNotice(
          "检测到其他成员同时修改了 " +
            names +
            (data.conflicts.length > 3 ? " 等" : "") +
            " 单元格，已按你本次写入为准。"
        );
      }
    },
    [noteSheetRev]
  );

  const saveCell = useCallback(
    async (
      cell: string,
      value: string,
      previousValue?: string,
      baseRev?: number
    ) => {
      inflightRef.current.add(cell);
      pendingRef.current += 1;
      setSaveState("saving");
      const requestBaseRev =
        baseRev ?? Number(cellsRef.current[cell]?.rev ?? 0);
      setCells((previous) => {
        const base = previous[cell] ?? blankCell();
        return { ...previous, [cell]: { ...base, value } };
      });
      const rollback = () => {
        if (previousValue === undefined || !aliveRef.current) return;
        setCells((previous) => {
          const base = previous[cell];
          if (!base || base.value !== value) return previous;
          return { ...previous, [cell]: { ...base, value: previousValue } };
        });
        const top = undoStack.current[undoStack.current.length - 1];
        if (
          top &&
          top.changes.length === 1 &&
          top.changes[0].cell === cell &&
          top.changes[0].after === value &&
          top.changes[0].before === previousValue
        ) {
          undoStack.current.pop();
          syncHistoryFlags();
        }
      };
      try {
        const response = await fetch(
          "/api/sheets/" + id + "/cells/" + cell + pageSuffix,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              value,
              clientId: clientIdRef.current,
              baseRev: requestBaseRev,
            }),
          }
        );
        const data = (await response.json().catch(() => ({}))) as {
          cell?: string;
          value?: string;
          updatedAt?: string;
          rev?: number;
          conflict?: boolean;
          error?: string;
        };
        if (!response.ok) {
          rollback();
          throw new Error(data.error || "单元格保存失败，请重试。");
        }
        if (!aliveRef.current) return;
        saveFailedRef.current = false;
        const rev = Number(data.rev ?? 0);
        if (Number.isFinite(rev) && rev > 0) noteSheetRev(rev);
        setCells((previous) => {
          const base = previous[cell] ?? blankCell();
          const nextValue = String(data.value ?? value);
          const nextUpdatedAt = String(data.updatedAt || base.updatedAt);
          if (
            base.rev > rev ||
            (base.rev === rev && base.updatedAt > nextUpdatedAt)
          )
            return previous;
          return {
            ...previous,
            [cell]: {
              ...base,
              value: nextValue,
              updatedAt: nextUpdatedAt,
              rev: Math.max(base.rev, rev),
            },
          };
        });
        setMeta((previous) =>
          previous
            ? {
                ...previous,
                updatedAt: data.updatedAt || previous.updatedAt,
                rev: Math.max(Number(previous.rev ?? 0), rev),
              }
            : previous
        );
        if (data.conflict)
          setNotice(
            "单元格 " + cell + " 刚被其他成员修改过，已按你本次写入为准。"
          );
      } catch (error) {
        if (isOfflineFailure(error) && activePageRef.current) {
          // 断网：保留乐观值并记入本机离线队列，恢复联网后按原 baseRev 重放
          const next = enqueueSheetWrite(offlineQueueRef.current, {
            pageId: activePageRef.current,
            cell,
            value,
            baseRev: requestBaseRev,
          });
          offlineQueueRef.current = next;
          saveSheetQueue(id, next);
          saveFailedRef.current = false;
          if (aliveRef.current) {
            setOfflinePending(next.length);
            setSaveState("saved");
            setNotice("当前离线，修改已保存在本机，联网后会自动同步。");
          }
        } else {
          rollback();
          saveFailedRef.current = true;
          if (aliveRef.current) {
            setSaveState("error");
            setNotice(
              error instanceof Error
                ? error.message
                : "单元格保存失败，请重试。"
            );
          }
        }
      } finally {
        inflightRef.current.delete(cell);
        pendingRef.current = Math.max(0, pendingRef.current - 1);
        if (aliveRef.current && pendingRef.current === 0)
          setSaveState((previous) =>
            previous === "error" || saveFailedRef.current ? "error" : "saved"
          );
      }
    },
    [id, pageSuffix, syncHistoryFlags, noteSheetRev]
  );

  const flushOfflineQueue = useCallback(async () => {
    if (flushingOfflineRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (!offlineQueueRef.current.length) return;
    flushingOfflineRef.current = true;
    let flushed = 0;
    try {
      for (const item of [...offlineQueueRef.current]) {
        if (!offlineQueueRef.current.some((entry) => entry.id === item.id))
          continue;
        let response: Response;
        try {
          response = await fetch(
            "/api/sheets/" +
              id +
              "/cells/" +
              item.cell +
              "?page=" +
              encodeURIComponent(item.pageId),
            {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                value: item.value,
                clientId: clientIdRef.current,
                baseRev: item.baseRev,
              }),
            }
          );
        } catch {
          break; // 网络仍不可用，保留剩余队列等待下次重试
        }
        if (
          response.status === 400 ||
          response.status === 401 ||
          response.status === 403 ||
          response.status === 404
        ) {
          const data = (await response.json().catch(() => ({}))) as {
            error?: string;
          };
          const remaining = removeSheetWrite(offlineQueueRef.current, item.id);
          offlineQueueRef.current = remaining;
          saveSheetQueue(id, remaining);
          if (aliveRef.current) {
            setOfflinePending(remaining.length);
            setNotice(
              data.error || "离线修改同步被服务端拒绝，已放弃该条修改。"
            );
          }
          continue;
        }
        if (!response.ok) break;
        const data = (await response.json().catch(() => ({}))) as {
          value?: string;
          updatedAt?: string;
          rev?: number;
        };
        const remaining = removeSheetWrite(offlineQueueRef.current, item.id);
        offlineQueueRef.current = remaining;
        saveSheetQueue(id, remaining);
        flushed += 1;
        if (aliveRef.current) setOfflinePending(remaining.length);
        const rev = Number(data.rev ?? 0);
        if (Number.isFinite(rev) && rev > 0) noteSheetRev(rev);
        if (item.pageId === activePageRef.current) {
          setCells((previous) => {
            const base = previous[item.cell] ?? blankCell();
            if (base.rev > rev) return previous;
            return {
              ...previous,
              [item.cell]: {
                ...base,
                value: String(data.value ?? item.value),
                updatedAt: String(data.updatedAt || base.updatedAt),
                rev: rev || base.rev,
              },
            };
          });
        }
      }
      if (flushed > 0 && aliveRef.current) {
        saveFailedRef.current = false;
        setSaveState("saved");
        if (offlineQueueRef.current.length === 0)
          setNotice("离线修改已全部同步。");
      }
    } finally {
      flushingOfflineRef.current = false;
    }
  }, [id, noteSheetRev]);
  useEffect(() => {
    flushOfflineRef.current = flushOfflineQueue;
  }, [flushOfflineQueue]);

  function queueOfflineWrites(items: { cell: string; value: string }[]) {
    const pageId = activePageRef.current;
    if (!pageId || !items.length) return;
    let next = offlineQueueRef.current;
    for (const item of items)
      next = enqueueSheetWrite(next, {
        pageId,
        cell: item.cell,
        value: item.value,
        baseRev: Number(cellsRef.current[item.cell]?.rev ?? 0),
      });
    offlineQueueRef.current = next;
    saveSheetQueue(id, next);
    saveFailedRef.current = false;
    if (aliveRef.current) {
      setOfflinePending(next.length);
      setCells((previous) => {
        const updated = { ...previous };
        for (const item of items) {
          const base = updated[item.cell] ?? blankCell();
          updated[item.cell] = { ...base, value: item.value };
        }
        return updated;
      });
      setSaveState("saved");
      setNotice("当前离线，修改已保存在本机，联网后会自动同步。");
    }
  }

  function commitFormula(direction: Direction | null = null) {
    if (!canEdit) {
      setFormulaEditing(false);
      setFormulaDraft(null);
      return;
    }
    const before = cells[activeCell]?.value ?? "";
    const draft = formulaDraft ?? before;
    if (draft !== before) {
      pushHistory([{ cell: activeCell, before, after: draft }]);
      void saveCell(activeCell, draft, before, formulaBaseRevRef.current);
    }
    setFormulaEditing(false);
    setFormulaDraft(null);
    if (direction) moveSelection(selection.col, selection.row, direction);
  }

  function findNextCell() {
    const query = findText.trim().toLowerCase();
    if (!query) return;
    const total = rows * cols;
    const start = selection.row * cols + selection.col;
    for (let offset = 1; offset <= total; offset += 1) {
      const index = (start + offset) % total;
      const col = index % cols;
      const row = Math.floor(index / cols);
      const value = (cells[cellName(col, row)]?.value ?? "").toLowerCase();
      if (value.includes(query)) {
        const target = cellName(col, row);
        setSelection({ col, row });
        setRangeEnd(null);
        setFindOpen(false);
        setNotice("已定位到 " + target + "");
        requestAnimationFrame(() => {
          gridRef.current
            ?.querySelector<HTMLElement>('[data-cell="' + target + '"]')
            ?.focus({ preventScroll: true });
        });
        return;
      }
    }
    setNotice("没有找到“" + findText.trim() + "”。");
  }

  function startEdit(cell: string, col: number, row: number, draft?: string) {
    if (!canEdit) return;
    committedRef.current = false;
    setEditing({
      cell,
      col,
      row,
      draft: draft ?? cells[cell]?.value ?? "",
      rev: Number(cells[cell]?.rev ?? 0),
    });
  }

  function commitEdit(move: Direction | null) {
    if (!editing || committedRef.current) return;
    committedRef.current = true;
    const { cell, col, row, draft, rev } = editing;
    setEditing(null);
    if (draft !== (cells[cell]?.value ?? "")) {
      const before = cells[cell]?.value ?? "";
      pushHistory([{ cell, before, after: draft }]);
      void saveCell(cell, draft, before, rev);
    }
    if (move) moveSelection(col, row, move);
  }

  function cancelEdit() {
    committedRef.current = true;
    setEditing(null);
  }

  function undoCell() {
    const entry = undoStack.current.pop();
    if (!entry || !entry.changes.length) return;
    redoStack.current.push(entry);
    syncHistoryFlags();
    if (entry.changes.length === 1) {
      const single = entry.changes[0];
      void saveCell(single.cell, single.before);
    } else {
      void writeBatch(
        entry.changes.map((item) => ({ cell: item.cell, value: item.before }))
      ).catch(() => {});
    }
  }

  function redoCell() {
    const entry = redoStack.current.pop();
    if (!entry || !entry.changes.length) return;
    undoStack.current.push(entry);
    syncHistoryFlags();
    if (entry.changes.length === 1) {
      const single = entry.changes[0];
      void saveCell(single.cell, single.after);
    } else {
      void writeBatch(
        entry.changes.map((item) => ({ cell: item.cell, value: item.after }))
      ).catch(() => {});
    }
  }

  function toggleFreeze() {
    setFreezeFirst((current) => {
      const next = !current;
      try {
        localStorage.setItem("yunhe:sheet-freeze:" + id, next ? "1" : "0");
      } catch {
        /* 忽略 */
      }
      return next;
    });
  }

  async function sortSelection(direction: "asc" | "desc") {
    if (!meta || !canEdit) return;
    if (bounds.maxRow <= bounds.minRow) {
      setNotice("请先选择至少两行再排序。");
      return;
    }
    const valueOf = (cell: string) => cells[cell]?.value ?? "";
    const rowsToSort: { index: number; key: string; values: string[] }[] = [];
    for (let row = bounds.minRow; row <= bounds.maxRow; row += 1) {
      const values: string[] = [];
      for (let col = bounds.minCol; col <= bounds.maxCol; col += 1)
        values.push(valueOf(cellName(col, row)));
      rowsToSort.push({ index: row, key: values[0] ?? "", values });
    }
    rowsToSort.sort((a, b) => {
      if (!a.key && b.key) return 1;
      if (a.key && !b.key) return -1;
      const numericA = Number(a.key),
        numericB = Number(b.key);
      const result =
        Number.isFinite(numericA) &&
        Number.isFinite(numericB) &&
        a.key !== "" &&
        b.key !== ""
          ? numericA - numericB
          : a.key.localeCompare(b.key, "zh-CN");
      return direction === "asc" ? result : -result;
    });
    const updates: { cell: string; value: string }[] = [];
    rowsToSort.forEach((source, offset) => {
      const targetRow = bounds.minRow + offset;
      source.values.forEach((value, colOffset) => {
        const cell = cellName(bounds.minCol + colOffset, targetRow);
        if (valueOf(cell) !== value) updates.push({ cell, value });
      });
    });
    if (!updates.length) {
      setNotice("当前选区已经有序。");
      return;
    }
    try {
      const response = await fetch(
        "/api/sheets/" + id + "/cells" + pageSuffix,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientId: clientIdRef.current,
            cells: updates.map((item) => ({
              ...item,
              baseRev: Number(cellsRef.current[item.cell]?.rev ?? 0),
            })),
          }),
        }
      );
      const data = (await response.json().catch(() => ({}))) as {
        cells?: {
          cell: string;
          value: string;
          updatedAt: string;
          rev?: number;
        }[];
        rev?: number;
        conflicts?: { cell: string }[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "排序失败。");
      pushHistory(
        updates.map((item) => ({
          cell: item.cell,
          before: valueOf(item.cell),
          after: item.value,
        }))
      );
      applyBatchResult(data);
      setNotice(
        direction === "asc"
          ? "已按选区第一列升序排列。"
          : "已按选区第一列降序排列。"
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "排序失败。");
    }
  }

  async function writeBatch(updates: { cell: string; value: string }[]) {
    if (!updates.length) return;
    setSaveState("saving");
    try {
      for (let index = 0; index < updates.length; index += 500) {
        const chunk = updates.slice(index, index + 500);
        let response: Response;
        try {
          response = await fetch("/api/sheets/" + id + "/cells" + pageSuffix, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              clientId: clientIdRef.current,
              cells: chunk.map((item) => ({
                ...item,
                baseRev: Number(cellsRef.current[item.cell]?.rev ?? 0),
              })),
            }),
          });
        } catch (error) {
          if (!isOfflineFailure(error) || !activePageRef.current) throw error;
          queueOfflineWrites(updates.slice(index));
          throw new OfflineQueuedError();
        }
        const data = (await response.json().catch(() => ({}))) as {
          cells?: {
            cell: string;
            value: string;
            updatedAt: string;
            rev?: number;
          }[];
          rev?: number;
          conflicts?: { cell: string }[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "写入失败。");
        applyBatchResult(data);
      }
      if (aliveRef.current) setSaveState("saved");
    } catch (error) {
      if (error instanceof OfflineQueuedError) throw error;
      if (aliveRef.current) {
        setSaveState("error");
        setNotice(error instanceof Error ? error.message : "写入失败。");
      }
      throw error;
    }
  }

  function selectionTsv() {
    const lines: string[] = [];
    for (let row = bounds.minRow; row <= bounds.maxRow; row += 1) {
      const line: string[] = [];
      for (let col = bounds.minCol; col <= bounds.maxCol; col += 1)
        line.push(cells[cellName(col, row)]?.value ?? "");
      lines.push(line.join("\t"));
    }
    return lines.join("\n");
  }

  async function copySelection() {
    if (!selectedCells.length) return;
    const text = selectionTsv();
    clipboardRef.current = text;
    clipboardMetaRef.current = { text, col: bounds.minCol, row: bounds.minRow };
    try {
      await navigator.clipboard.writeText(text);
      setNotice("已复制 " + selectedCells.length + " 个单元格。");
    } catch {
      setNotice("已复制到表格剪贴板，可在本表格内粘贴。");
    }
  }

  async function pasteSelection() {
    if (!canEdit) return;
    let text = clipboardRef.current;
    let internal = true;
    try {
      const external = await navigator.clipboard.readText();
      if (external) {
        text = external;
        internal =
          Boolean(clipboardRef.current) && external === clipboardRef.current;
      }
    } catch {
      /* 浏览器不允许读取时使用表格内剪贴板 */
    }
    if (!text) {
      setNotice("剪贴板没有可粘贴的内容。");
      return;
    }
    const meta = internal ? clipboardMetaRef.current : null;
    const rowDelta = meta ? bounds.minRow - meta.row : 0;
    const colDelta = meta ? bounds.minCol - meta.col : 0;
    const matrix = text
      .replace(/\r/g, "")
      .replace(/\n$/, "")
      .split("\n")
      .map((line) => line.split("\t"));
    const updates: { cell: string; value: string }[] = [];
    matrix.forEach((line, rowOffset) => {
      if (bounds.minRow + rowOffset >= rows) return;
      line.forEach((rawValue, colOffset) => {
        if (bounds.minCol + colOffset >= cols) return;
        const value =
          meta && rawValue.startsWith("=")
            ? translateFormula(rawValue, rowDelta, colDelta)
            : rawValue;
        updates.push({
          cell: cellName(bounds.minCol + colOffset, bounds.minRow + rowOffset),
          value: value.slice(0, 4000),
        });
      });
    });
    if (!updates.length) return;
    const historyChanges = updates.map((item) => ({
      cell: item.cell,
      before: cellsRef.current[item.cell]?.value ?? "",
      after: item.value,
    }));
    try {
      await writeBatch(updates);
      pushHistory(historyChanges);
      setNotice(
        "已粘贴 " +
          updates.length +
          " 个单元格" +
          (meta && (rowDelta !== 0 || colDelta !== 0)
            ? "（公式引用已按位置自动调整）"
            : "") +
          "。"
      );
    } catch {
      /* 错误已提示 */
    }
  }

  async function clearSelection() {
    if (!canEdit) return;
    const targets = selectedCells.filter(
      (cell) => (cells[cell]?.value ?? "") !== ""
    );
    if (!targets.length) return;
    const historyChanges = targets.map((cell) => ({
      cell,
      before: cellsRef.current[cell]?.value ?? "",
      after: "",
    }));
    if (targets.length === 1) {
      pushHistory(historyChanges);
      void saveCell(targets[0], "", historyChanges[0].before);
      return;
    }
    try {
      await writeBatch(targets.map((cell) => ({ cell, value: "" })));
      pushHistory(historyChanges);
      setNotice("已清空 " + targets.length + " 个单元格。");
    } catch {
      /* 错误已提示 */
    }
  }

  function computeFilledValue(
    sourceSeries: string[],
    stepOffset: number,
    rowDelta: number,
    colDelta: number
  ): string {
    const len = sourceSeries.length;
    if (!len) return "";
    const baseIdx = ((stepOffset % len) + len) % len;
    const sample = sourceSeries[baseIdx] ?? "";
    if (sample.startsWith("=")) {
      return translateFormula(sample, rowDelta, colDelta).slice(0, 4000);
    }
    if (len >= 2) {
      const nums = sourceSeries.map((v) => (v.trim() === "" ? NaN : Number(v)));
      if (nums.every((n) => Number.isFinite(n))) {
        const diff = nums[1] - nums[0];
        const isArithmetic = nums.every(
          (n, idx) => idx === 0 || Math.abs(n - nums[idx - 1] - diff) < 1e-9
        );
        if (isArithmetic) {
          const val = nums[0] + diff * stepOffset;
          const rounded = Math.round(val * 1e9) / 1e9;
          return String(rounded);
        }
      }
    }
    if (len === 1 && /^\d{4}-\d{2}-\d{2}$/.test(sample.trim())) {
      const baseDate = new Date(sample.trim() + "T00:00:00Z");
      if (!Number.isNaN(baseDate.getTime())) {
        baseDate.setUTCDate(baseDate.getUTCDate() + stepOffset);
        return baseDate.toISOString().slice(0, 10);
      }
    }
    if (len === 1) {
      const m = /^(.*?)(\d+)([^\d]*)$/.exec(sample);
      if (m && m[1].trim() !== "") {
        const num = Number.parseInt(m[2], 10) + stepOffset;
        if (Number.isFinite(num) && num >= 0) {
          const padded =
            m[2].length > 1 && m[2].startsWith("0")
              ? String(num).padStart(m[2].length, "0")
              : String(num);
          return (m[1] + padded + m[3]).slice(0, 4000);
        }
      }
    }
    return sample;
  }

  async function commitFillRange(target: {
    minCol: number;
    maxCol: number;
    minRow: number;
    maxRow: number;
  }) {
    if (!canEdit) return;
    const srcMinC = bounds.minCol;
    const srcMaxC = bounds.maxCol;
    const srcMinR = bounds.minRow;
    const srcMaxR = bounds.maxRow;
    const srcRows = srcMaxR - srcMinR + 1;
    const srcCols = srcMaxC - srcMinC + 1;
    const updates: { cell: string; value: string }[] = [];

    if (target.maxRow > srcMaxR || target.minRow < srcMinR) {
      for (let col = srcMinC; col <= srcMaxC; col += 1) {
        const series: string[] = [];
        for (let r = srcMinR; r <= srcMaxR; r += 1) {
          series.push(cellsRef.current[cellName(col, r)]?.value ?? "");
        }
        for (let row = target.minRow; row <= target.maxRow; row += 1) {
          if (row >= srcMinR && row <= srcMaxR) continue;
          const stepOffset = row - srcMinR;
          const srcRow =
            srcMinR + (((stepOffset % srcRows) + srcRows) % srcRows);
          const value = computeFilledValue(
            series,
            stepOffset,
            row - srcRow,
            0
          );
          updates.push({ cell: cellName(col, row), value });
        }
      }
    } else if (target.maxCol > srcMaxC || target.minCol < srcMinC) {
      for (let row = srcMinR; row <= srcMaxR; row += 1) {
        const series: string[] = [];
        for (let c = srcMinC; c <= srcMaxC; c += 1) {
          series.push(cellsRef.current[cellName(c, row)]?.value ?? "");
        }
        for (let col = target.minCol; col <= target.maxCol; col += 1) {
          if (col >= srcMinC && col <= srcMaxC) continue;
          const stepOffset = col - srcMinC;
          const srcCol =
            srcMinC + (((stepOffset % srcCols) + srcCols) % srcCols);
          const value = computeFilledValue(
            series,
            stepOffset,
            0,
            col - srcCol
          );
          updates.push({ cell: cellName(col, row), value });
        }
      }
    }
    if (!updates.length) return;
    const historyChanges = updates.map((item) => ({
      cell: item.cell,
      before: cellsRef.current[item.cell]?.value ?? "",
      after: item.value,
    }));
    try {
      await writeBatch(updates);
      pushHistory(historyChanges);
      setSelection({ col: target.minCol, row: target.minRow });
      setRangeEnd({ col: target.maxCol, row: target.maxRow });
      setNotice("已自动填充 " + updates.length + " 个单元格。");
    } catch {
      /* 错误已提示 */
    }
  }

  function cellKeyDown(
    event: React.KeyboardEvent<HTMLDivElement>,
    col: number,
    row: number,
    cell: string
  ) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) redoCell();
        else undoCell();
        return;
      }
      if (key === "y") {
        event.preventDefault();
        redoCell();
        return;
      }
      if (key === "c") {
        event.preventDefault();
        void copySelection();
        return;
      }
      if (key === "v") {
        event.preventDefault();
        void pasteSelection();
        return;
      }
      if (key === "b" && canEdit) {
        event.preventDefault();
        void applyStyle({ bold: !activeStyle?.bold });
        return;
      }
      if (key === "i" && canEdit) {
        event.preventDefault();
        void applyStyle({ italic: !activeStyle?.italic });
        return;
      }
    }
    if (
      event.key === "ArrowUp" ||
      event.key === "ArrowDown" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight"
    ) {
      event.preventDefault();
      if (event.shiftKey) {
        const direction = event.key.slice(5).toLowerCase() as Direction;
        const anchor = rangeEnd ?? { col, row };
        const next = {
          up: { col: anchor.col, row: anchor.row - 1 },
          down: { col: anchor.col, row: anchor.row + 1 },
          left: { col: anchor.col - 1, row: anchor.row },
          right: { col: anchor.col + 1, row: anchor.row },
        }[direction];
        setRangeEnd({
          col: Math.max(0, Math.min(cols - 1, next.col)),
          row: Math.max(0, Math.min(rows - 1, next.row)),
        });
      } else {
        moveSelection(col, row, event.key.slice(5).toLowerCase() as Direction);
      }
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      moveSelection(col, row, event.shiftKey ? "left" : "right");
      return;
    }
    if (event.key === "Enter" || event.key === "F2") {
      event.preventDefault();
      startEdit(cell, col, row);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setSelection({ col, row });
      setRangeEnd(null);
      return;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && canEdit) {
      event.preventDefault();
      void clearSelection();
      return;
    }
    if (
      canEdit &&
      event.key.length === 1 &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      startEdit(cell, col, row, event.key);
    }
  }

  function editKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commitEdit("down");
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      commitEdit(event.shiftKey ? "left" : "right");
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      cancelEdit();
    }
  }

  async function resize(patch: { cols?: number; rows?: number }) {
    if (!meta || !canEdit || resizing) return;
    setResizing(true);
    try {
      const response = await fetch("/api/sheets/" + id + pageSuffix, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await response.json().catch(() => ({}))) as {
        sheet?: SheetMeta;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "表格尺寸更新失败。");
      if (data.sheet)
        setMeta((previous) =>
          previous ? { ...previous, ...data.sheet } : data.sheet!
        );
      setSaveState("saved");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "表格尺寸更新失败。");
    } finally {
      setResizing(false);
    }
  }

  const pageWidthKey = activePageId ?? meta?.pageId ?? "";
  const widthFor = (col: number): number =>
    colWidths[pageWidthKey + ":" + col] ?? 96;

  function startColResize(event: React.PointerEvent, col: number) {
    if (!canEdit) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = widthFor(col);
    const key = pageWidthKey + ":" + col;
    const clamp = (value: number) =>
      Math.max(48, Math.min(420, Math.round(value)));
    const onMove = (moveEvent: PointerEvent) => {
      const next = clamp(startWidth + moveEvent.clientX - startX);
      setColWidths((previous) =>
        previous[key] === next ? previous : { ...previous, [key]: next }
      );
    };
    const onUp = (upEvent: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      const finalWidth = clamp(startWidth + upEvent.clientX - startX);
      setColWidths((previous) => {
        const next = { ...previous, [key]: finalWidth };
        try {
          localStorage.setItem("yunhe:sheet-colw:" + id, JSON.stringify(next));
        } catch {
          /* 存储不可用时只保留本次会话的列宽 */
        }
        return next;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  async function changeStructure(
    action: "insertRow" | "deleteRow" | "insertCol" | "deleteCol"
  ) {
    if (!meta || !canEdit) return;
    const pageId = activePageRef.current;
    if (!pageId) return;
    const index =
      action === "insertRow" || action === "deleteRow"
        ? selection.row + 1
        : selection.col + 1;
    setSaveState("saving");
    try {
      const response = await fetch("/api/sheets/" + id + "/structure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageId, action, index }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        cols?: number;
        rows?: number;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "表格结构修改失败。");
      setPageCells({});
      pendingPagesRef.current.clear();
      undoStack.current = [];
      redoStack.current = [];
      syncHistoryFlags();
      setEditing(null);
      setSaveState("saved");
      await load(false, pageId);
      setNotice(
        action === "insertRow"
          ? "已在第 " + index + " 行插入空行。"
          : action === "deleteRow"
          ? "已删除第 " + index + " 行。"
          : action === "insertCol"
          ? "已在 " + columnLabel(index - 1) + " 列前插入空列。"
          : "已删除 " + columnLabel(index - 1) + " 列。"
      );
    } catch (error) {
      setSaveState("error");
      setNotice(error instanceof Error ? error.message : "表格结构修改失败。");
    }
  }

  async function resizeByPrompt() {
    if (!canEdit || resizing) return;
    const input = await askPrompt({
      title: "调整表格大小",
      message:
        "输入“列数,行数”（列 4–52，行 5–1000），当前为 " +
        cols +
        "," +
        rows +
        "。",
      label: "列数,行数",
      defaultValue: cols + "," + rows,
      placeholder: "例如 12,30",
      confirmLabel: "应用",
    });
    if (!input) return;
    const parts = input
      .replace(/，/g, ",")
      .split(/[,\s]+/)
      .map((item) => Number(item.trim()));
    const nextCols = parts[0],
      nextRows = parts[1];
    if (
      !Number.isInteger(nextCols) ||
      !Number.isInteger(nextRows) ||
      nextCols < 4 ||
      nextCols > 52 ||
      nextRows < 5 ||
      nextRows > 1000
    ) {
      setNotice("表格大小须为列 4–52、行 5–1000 的整数，例如 12,30。");
      return;
    }
    await resize({ cols: nextCols, rows: nextRows });
  }

  const VIRTUAL_ROW_PX = 30;
  const virtualizeRows =
    rows > 120 &&
    merges.length === 0 &&
    !freezeFirst &&
    !(filterOpen && filterText.trim());
  const visibleStart =
    virtualizeRows && vRange
      ? Math.min(Math.max(0, vRange.start), rows - 1)
      : 0;
  const visibleEnd =
    virtualizeRows && vRange
      ? Math.min(Math.max(visibleStart, vRange.end), rows - 1)
      : rows - 1;
  function handleGridScroll(event: React.UIEvent<HTMLDivElement>) {
    if (!virtualizeRows) return;
    const element = event.currentTarget;
    const start = Math.max(
      0,
      Math.floor(element.scrollTop / VIRTUAL_ROW_PX) - 3
    );
    const count = Math.ceil(element.clientHeight / VIRTUAL_ROW_PX) + 8;
    const end = Math.min(rows - 1, start + count);
    setVRange((previous) =>
      previous && previous.start === start && previous.end === end
        ? previous
        : { start, end }
    );
  }

  const savePivot = useCallback(
    (config: PivotConfig) => {
      setPivotConfig(config);
      pivotDirtyRef.current = true;
      if (pivotTimerRef.current) clearTimeout(pivotTimerRef.current);
      pivotTimerRef.current = setTimeout(async () => {
        try {
          const response = await fetch(
            "/api/sheets/" + id + "/pivot" + pageSuffix,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(config),
            }
          );
          if (!response.ok) {
            const data = (await response.json().catch(() => ({}))) as {
              error?: string;
            };
            throw new Error(data.error || "透视配置保存失败。");
          }
          pivotDirtyRef.current = false;
        } catch (error) {
          setNotice(
            error instanceof Error ? error.message : "透视配置保存失败。"
          );
        }
      }, 300);
    },
    [id, pageSuffix]
  );

  async function downloadServerPdf() {
    if (hasDesktopPdfExport()) {
      pdfAbortRef.current?.abort();
      setNotice("正在本机生成 PDF…");
      try {
        const blob = await createDesktopPdfBlob();
        if (!blob) throw new Error("desktop bridge unavailable");
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = (title || "表格") + ".pdf";
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setNotice("PDF 已在本机生成并下载。");
      } catch {
        setNotice("本地 PDF 生成失败，已打开打印窗口作为备用。");
        window.print();
      }
      return;
    }
    pdfAbortRef.current?.abort();
    const controller = new AbortController();
    pdfAbortRef.current = controller;
    try {
      const blob = await downloadPdfJob(
        "sheet",
        id,
        activePageId,
        (text) => setNotice(text),
        controller.signal
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = (title || "表格") + ".pdf";
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("PDF 已生成并下载。");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setNotice(
        (error instanceof Error ? error.message : "PDF 生成失败") +
          "，已打开浏览器打印作为备用。"
      );
      window.print();
    }
  }

  async function exportExcel() {
    if (!meta) return;
    try {
      setNotice("正在生成 Excel 文件…");
      const { downloadSheetExcel } = await import("../sheet-io");
      await downloadSheetExcel(
        meta.name,
        cols,
        rows,
        cells,
        buildSheetLookup(cells, meta.pageName, meta.pages, pageCells)
      );
      setNotice("Excel 已导出。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Excel 导出失败。");
    }
  }

  async function selectRangeByPrompt() {
    const input = await askPrompt({
      title: "跳转或框选单元格",
      message:
        "输入单个单元格（如 B2）或范围（如 A1:D10），方便触控设备快速选区。",
      label: "单元格或范围",
      defaultValue: rangeLabel,
      placeholder: "例如 A1:C8",
      confirmLabel: "定位选区",
    });
    if (!input) return;
    const parts = input.trim().toUpperCase().split(":");
    const start = parseCellRef(parts[0] || "");
    const end = parts[1] ? parseCellRef(parts[1]) : start;
    if (!start || !end) {
      setNotice("请输入有效的单元格地址，例如 A1 或 A1:C8。");
      return;
    }
    const clampCol = (c: number) => Math.max(0, Math.min(cols - 1, c - 1));
    const clampRow = (r: number) => Math.max(0, Math.min(rows - 1, r - 1));
    const s = { col: clampCol(start.col), row: clampRow(start.row) };
    const e = { col: clampCol(end.col), row: clampRow(end.row) };
    setSelection(s);
    setRangeEnd(s.col === e.col && s.row === e.row ? null : e);
  }

  async function importSpreadsheet(file: File) {
    if (!meta || !canEdit || importing) return;
    const confirmed = await askConfirm({
      title: "覆盖导入表格",
      message: "导入会覆盖当前工作表的全部内容和格式，确定继续吗？",
      confirmLabel: "继续导入",
      danger: true,
    });
    if (!confirmed) {
      if (importInput.current) importInput.current.value = "";
      return;
    }
    setImporting(true);
    try {
      const { parseSheetFile } = await import("../sheet-io");
      const parsed = await parseSheetFile(file);
      const response = await fetch(
        "/api/sheets/" + id + "/import" + pageSuffix,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(parsed),
        }
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "导入失败。");
      setNotice("已导入 " + parsed.cells.length + " 个单元格。");
      await load(true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入失败。");
    } finally {
      setImporting(false);
      if (importInput.current) importInput.current.value = "";
    }
  }

  async function rename() {
    if (!meta || !canEdit) return;
    const name = title.trim();
    if (!name) {
      setTitle(meta.name);
      return;
    }
    if (name === meta.name) {
      setTitle(name);
      return;
    }
    try {
      const response = await fetch("/api/sheets/" + id, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        sheet?: SheetMeta;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "重命名失败。");
      if (data.sheet) {
        setMeta((previous) =>
          previous ? { ...previous, ...data.sheet } : data.sheet!
        );
        setTitle(data.sheet.name);
      }
      setSaveState("saved");
    } catch (error) {
      setTitle(meta.name);
      setNotice(error instanceof Error ? error.message : "重命名失败。");
    }
  }

  function switchPage(pageId: string) {
    if (!meta || pageId === activePageId) return;
    if (pivotTimerRef.current) {
      clearTimeout(pivotTimerRef.current);
      pivotTimerRef.current = null;
    }
    pivotDirtyRef.current = false;
    snapshotFpRef.current = {
      meta: "",
      merges: "",
      conditional: "",
      validations: "",
      charts: "",
      pivot: "",
    };
    setPageBusy(true);
    setEditing(null);
    setSelection({ col: 0, row: 0 });
    setRangeEnd(null);
    setCells({});
    setMerges([]);
    setConditionalRules([]);
    setValidationRules([]);
    setCharts([]);
    setRulesMode(null);
    setChartsMode(false);
    setPivotMode(false);
    undoStack.current = [];
    redoStack.current = [];
    syncHistoryFlags();
    setPageCells({});
    pendingPagesRef.current.clear();
    activePageRef.current = pageId;
    setActivePageId(pageId);
    void load(false, pageId).finally(() => setPageBusy(false));
  }

  async function addPage() {
    if (!meta || !canEdit || pageBusy) return;
    const rawName = await askPrompt({
      title: "新建工作表",
      label: "工作表名称",
      defaultValue: "Sheet" + (meta.pages.length + 1),
      maxLength: 60,
      confirmLabel: "创建",
    });
    const name = rawName?.trim();
    if (!name) return;
    setPageBusy(true);
    try {
      const response = await fetch("/api/sheets/" + id + "/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        page?: SheetPage;
        pages?: SheetPage[];
        error?: string;
      };
      if (!response.ok || !data.page || !data.pages)
        throw new Error(data.error || "新建工作表失败。");
      setMeta((previous) =>
        previous
          ? {
              ...previous,
              pages: data.pages!,
              pageId: data.page!.id,
              pageName: data.page!.name,
              cols: data.page!.cols,
              rows: data.page!.rows,
            }
          : previous
      );
      switchPage(data.page.id);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "新建工作表失败。");
    } finally {
      setPageBusy(false);
    }
  }

  async function renamePage(page: SheetPage) {
    if (!meta || !canEdit || pageBusy) return;
    const rawName = await askPrompt({
      title: "重命名工作表",
      label: "工作表名称",
      defaultValue: page.name,
      maxLength: 60,
      confirmLabel: "保存",
    });
    const name = rawName?.trim();
    if (!name || name === page.name) return;
    setPageBusy(true);
    try {
      const response = await fetch("/api/sheets/" + id + "/pages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: page.id, name }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        pages?: SheetPage[];
        page?: SheetPage;
        error?: string;
      };
      if (!response.ok || !data.pages)
        throw new Error(data.error || "重命名工作表失败。");
      setMeta((previous) =>
        previous
          ? {
              ...previous,
              pages: data.pages!,
              pageName: activePageId === page.id ? name : previous.pageName,
            }
          : previous
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "重命名工作表失败。");
    } finally {
      setPageBusy(false);
    }
  }

  async function deletePage(page: SheetPage) {
    if (!meta || !canEdit || pageBusy) return;
    if (meta.pages.length <= 1) {
      setNotice("至少保留一个工作表。");
      return;
    }
    const confirmed = await askConfirm({
      title: "删除工作表",
      message: "删除工作表“" + page.name + "”及其全部内容？此操作不可撤销。",
      confirmLabel: "删除工作表",
      danger: true,
    });
    if (!confirmed) return;
    setPageBusy(true);
    try {
      const response = await fetch(
        "/api/sheets/" + id + "/pages?id=" + encodeURIComponent(page.id),
        { method: "DELETE" }
      );
      const data = (await response.json().catch(() => ({}))) as {
        pages?: SheetPage[];
        error?: string;
      };
      if (!response.ok || !data.pages)
        throw new Error(data.error || "删除工作表失败。");
      const pages = data.pages!;
      setMeta((previous) => (previous ? { ...previous, pages } : previous));
      if (page.id === activePageId)
        switchPage((pages.find((item) => item.id !== page.id) || pages[0]).id);
      else setNotice("工作表已删除。");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除工作表失败。");
    } finally {
      setPageBusy(false);
    }
  }

  const gridHandlersRef = useRef({
    startEdit,
    cellKeyDown,
    editKeyDown,
    commitEdit,
    commitFillRange,
    bounds,
  });
  useEffect(() => {
    gridHandlersRef.current = {
      startEdit,
      cellKeyDown,
      editKeyDown,
      commitEdit,
      commitFillRange,
      bounds,
    };
  });

  useEffect(() => {
    const onMouseUp = () => {
      const mode = dragModeRef.current;
      if (!mode) return;
      dragModeRef.current = null;
      if (mode === "fill") {
        const target = fillTargetRef.current;
        fillTargetRef.current = null;
        setFillTarget(null);
        if (target) void gridHandlersRef.current.commitFillRange(target);
      }
    };
    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, []);

  const handleDragStartSelect = useCallback(
    (col: number, row: number, shiftKey: boolean, target: HTMLDivElement) => {
      if (shiftKey) {
        setRangeEnd({ col, row });
      } else {
        setSelection({ col, row });
        setRangeEnd(null);
        dragModeRef.current = "select";
      }
      target.focus({ preventScroll: true });
    },
    []
  );

  const handleDragEnterCell = useCallback((col: number, row: number) => {
    const mode = dragModeRef.current;
    if (!mode) return;
    if (mode === "select") {
      setRangeEnd({ col, row });
      return;
    }
    if (mode === "fill") {
      const b = gridHandlersRef.current.bounds;
      const vDist =
        row > b.maxRow ? row - b.maxRow : row < b.minRow ? b.minRow - row : 0;
      const hDist =
        col > b.maxCol ? col - b.maxCol : col < b.minCol ? b.minCol - col : 0;
      if (vDist === 0 && hDist === 0) {
        fillTargetRef.current = null;
        setFillTarget(null);
        return;
      }
      const next =
        vDist >= hDist
          ? {
              minCol: b.minCol,
              maxCol: b.maxCol,
              minRow: Math.min(b.minRow, row),
              maxRow: Math.max(b.maxRow, row),
            }
          : {
              minCol: Math.min(b.minCol, col),
              maxCol: Math.max(b.maxCol, col),
              minRow: b.minRow,
              maxRow: b.maxRow,
            };
      fillTargetRef.current = next;
      setFillTarget(next);
    }
  }, []);

  const handleStartFillDrag = useCallback(
    (event: React.MouseEvent<HTMLSpanElement>) => {
      event.preventDefault();
      event.stopPropagation();
      dragModeRef.current = "fill";
      fillTargetRef.current = null;
      setFillTarget(null);
    },
    []
  );

  const handleSelectCell = useCallback(
    (col: number, row: number, shiftKey: boolean, target: HTMLDivElement) => {
      if (shiftKey) setRangeEnd({ col, row });
      target.focus({ preventScroll: true });
    },
    []
  );

  const handleStartEditCell = useCallback(
    (cell: string, col: number, row: number) => {
      gridHandlersRef.current.startEdit(cell, col, row);
    },
    []
  );

  const handleCellKeyDown = useCallback(
    (
      event: React.KeyboardEvent<HTMLDivElement>,
      col: number,
      row: number,
      cell: string
    ) => {
      gridHandlersRef.current.cellKeyDown(event, col, row, cell);
    },
    []
  );

  const handleEditChange = useCallback((value: string) => {
    setEditing((previous) =>
      previous ? { ...previous, draft: value } : previous
    );
  }, []);

  const handleEditKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      gridHandlersRef.current.editKeyDown(event);
    },
    []
  );

  const handleCommitEdit = useCallback(() => {
    gridHandlersRef.current.commitEdit(null);
  }, []);

  function retry() {
    setFatal(null);
    setRetryToken((value) => value + 1);
  }

  if (!meta) {
    return (
      <div className="sheet-opening">
        <span className="sheet-opening-icon">
          <Table size={34} strokeWidth={1.6} />
        </span>
        <h1>云合表格</h1>
        <p>{fatal?.message || "正在读取表格与单元格…"}</p>
        {fatal?.kind === "auth" && (
          <a
            className="sheet-opening-primary"
            href={"/login?return_to=" + encodeURIComponent("/sheets/" + id)}
          >
            登录并打开
          </a>
        )}
        {fatal && (
          <button
            type="button"
            className="sheet-opening-secondary"
            onClick={retry}
          >
            <RefreshCw size={14} />
            重试
          </button>
        )}
        <a className="sheet-opening-back" href="/">
          返回首页
        </a>
        {!fatal && <LoaderCircle className="spin" size={22} />}
      </div>
    );
  }

  function conditionalStyle(col: number, row: number, value: string) {
    const c = col + 1;
    const r = row + 1;
    for (const entry of parsedConditionalRules) {
      if (
        c >= entry.minCol &&
        c <= entry.maxCol &&
        r >= entry.minRow &&
        r <= entry.maxRow &&
        conditionalMatches(value, entry.rule)
      ) {
        return entry.rule.style;
      }
    }
    return null;
  }

  async function saveCharts(next: SheetChart[]) {
    const response = await fetch("/api/sheets/" + id + "/charts" + pageSuffix, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ charts: next }),
    });
    const data = (await response.json().catch(() => ({}))) as {
      charts?: SheetChart[];
      error?: string;
    };
    if (!response.ok) throw new Error(data.error || "图表保存失败。");
    setCharts(data.charts ?? []);
    setNotice("图表已保存。");
  }

  async function saveRules(
    mode: "conditional" | "validation",
    rules: Array<ConditionalRule | ValidationRule>
  ) {
    const type = mode === "conditional" ? "conditional" : "validations";
    const response = await fetch("/api/sheets/" + id + "/rules" + pageSuffix, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, rules }),
    });
    const data = (await response.json().catch(() => ({}))) as {
      conditional?: ConditionalRule[];
      validations?: ValidationRule[];
      error?: string;
    };
    if (!response.ok) throw new Error(data.error || "规则保存失败。");
    if (mode === "conditional") setConditionalRules(data.conditional ?? []);
    else setValidationRules(data.validations ?? []);
    setNotice(mode === "conditional" ? "条件格式已保存。" : "数据验证已保存。");
  }

  function jumpToCommentAnchor(cell: string, endCell?: string | null) {
    const start = parseCellRef(cell);
    if (!start) return;
    const end = endCell ? parseCellRef(endCell) : null;
    setSelection({
      col: Math.max(0, Math.min(cols - 1, start.col - 1)),
      row: Math.max(0, Math.min(rows - 1, start.row - 1)),
    });
    setRangeEnd(
      end
        ? {
            col: Math.max(0, Math.min(cols - 1, end.col - 1)),
            row: Math.max(0, Math.min(rows - 1, end.row - 1)),
          }
        : null
    );
  }

  async function handleVersionRestored() {
    setPageCells({});
    pendingPagesRef.current.clear();
    undoStack.current = [];
    redoStack.current = [];
    syncHistoryFlags();
    setEditing(null);
    await load(false, activePageRef.current);
  }

  function buildFormulaContext() {
    const lines: string[] = [];
    lines.push(
      "当前选区：" +
        (rangeEnd
          ? cellName(bounds.minCol, bounds.minRow) +
            ":" +
            cellName(bounds.maxCol, bounds.maxRow)
          : activeCell)
    );
    const headerCells: string[] = [];
    for (let col = bounds.minCol; col <= bounds.maxCol; col += 1) {
      const name = cellName(col, bounds.minRow);
      headerCells.push(
        name + "=" + ((cells[name]?.value ?? "").trim() || "（空）")
      );
    }
    lines.push("首行（可能是表头）：" + headerCells.join(" | "));
    const rowStart = bounds.minRow + 1;
    for (
      let row = rowStart;
      row <= Math.min(bounds.maxRow, rowStart + 4);
      row += 1
    ) {
      const rowCells: string[] = [];
      for (let col = bounds.minCol; col <= bounds.maxCol; col += 1) {
        const name = cellName(col, row);
        rowCells.push(
          name + "=" + ((cells[name]?.value ?? "").trim() || "（空）")
        );
      }
      lines.push("第 " + (row + 1) + " 行：" + rowCells.join(" | "));
    }
    return lines.join("\n").slice(0, 1400);
  }

  const readOnly = !canEdit;
  const activePage =
    meta.pages.find((page) => page.id === meta.pageId) || meta.pages[0];
  const statusText = readOnly
    ? "只读"
    : offlinePending > 0 && saveState !== "saving"
    ? "离线待同步 " + offlinePending
    : saveState === "saving"
    ? "同步中…"
    : saveState === "error"
    ? "保存失败"
    : "已保存";
  const statusIcon = readOnly ? (
    <Eye size={13} />
  ) : offlinePending > 0 && saveState !== "saving" ? (
    <AlertCircle size={13} />
  ) : saveState === "saving" ? (
    <LoaderCircle className="spin" size={13} />
  ) : saveState === "error" ? (
    <AlertCircle size={13} />
  ) : (
    <CheckCheck size={13} />
  );

  return (
    <div className="sheet-app">
      <header className="sheet-header">
        <a
          className="sheet-back"
          href="/"
          title="返回首页"
          aria-label="返回首页"
        >
          <ArrowLeft size={19} />
        </a>
        <span className="sheet-logo">
          <Table size={21} strokeWidth={1.8} />
        </span>
        <div className="sheet-title-area">
          <input
            className="sheet-title"
            aria-label="表格标题"
            value={title}
            disabled={readOnly}
            maxLength={180}
            onFocus={() => {
              titleFocusedRef.current = true;
            }}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => {
              titleFocusedRef.current = false;
              void rename();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                setTitle(meta.name);
                titleFocusedRef.current = false;
                event.currentTarget.blur();
              }
            }}
          />
          <span
            className={
              "sheet-save" +
              (readOnly
                ? " readonly"
                : saveState === "saving" ||
                  (offlinePending > 0 && saveState !== "error")
                ? " saving"
                : saveState === "error"
                ? " failed"
                : "")
            }
            role="status"
          >
            {statusIcon}
            {statusText}
          </span>
        </div>
        {otherPeers.length > 0 && (
          <span className="sheet-presence" aria-label="在线协作者">
            {otherPeers.slice(0, 5).map((person) => (
              <span
                key={person.userId}
                className="sheet-presence-avatar"
                style={{ background: peerColor(person.userId) }}
                title={
                  person.name +
                  " · " +
                  person.cell +
                  (person.pageId === activePageId ? "" : "（在其他工作表）")
                }
              >
                {person.name.slice(0, 1)}
              </span>
            ))}
          </span>
        )}
        <button
          type="button"
          className="sheet-share-btn"
          onClick={() => setShareOpen(true)}
          title="分享表格或管理成员权限"
        >
          <Share2 size={14} />
          <span>分享</span>
        </button>
        <span className={"sheet-role " + meta.role}>
          {meta.role === "owner"
            ? "所有者"
            : meta.role === "editor"
            ? "可编辑"
            : "仅查看"}
        </span>
      </header>
      <div className="sheet-formula-bar">
        <button
          type="button"
          className="sheet-name-box"
          title="点击输入单元格或范围快速选区（如 A1:C8）"
          aria-label={"当前选区 " + rangeLabel + "，点击输入选区"}
          onClick={() => void selectRangeByPrompt()}
        >
          {rangeLabel}
        </button>
        <span className="sheet-fx" aria-hidden="true">
          fx
        </span>
        <input
          ref={formulaInputRef}
          className="sheet-formula-input"
          aria-label={"编辑 " + activeCell + " 的公式或内容"}
          title="可以直接编辑当前单元格；Enter 保存并下移，Esc 取消"
          value={
            editing?.cell === activeCell
              ? editing.draft
              : formulaDraft ?? rawActiveValue
          }
          disabled={readOnly || Boolean(editing)}
          onChange={(event) => {
            setFormulaEditing(true);
            setFormulaDraft(event.target.value);
          }}
          onFocus={() => {
            setFormulaEditing(true);
            formulaBaseRevRef.current = Number(cells[activeCell]?.rev ?? 0);
            if (formulaDraft === null) setFormulaDraft(rawActiveValue);
          }}
          onBlur={() => {
            if (formulaEditing) commitFormula(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitFormula("down");
            } else if (event.key === "Escape") {
              event.preventDefault();
              setFormulaDraft(null);
              setFormulaEditing(false);
              event.currentTarget.blur();
            } else if (event.key === "Tab") {
              event.preventDefault();
              commitFormula(event.shiftKey ? "left" : "right");
            }
          }}
        />
        <span
          className="sheet-formula-note"
          title="支持 SUM/AVERAGE/IF/SUMIF/VLOOKUP/INDEX/MATCH 等常用函数、跨表引用如 =SUM(Sheet2!A1:A3)"
        >
          支持 =SUM(A1:A3)、=IF(A1&gt;0,1,0)、=SUM(Sheet2!A1:A3) 等公式
        </span>
      </div>
      <div className="sheet-toolbar" role="toolbar" aria-label="表格工具栏">
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void resize({ rows: rows + 1 })}
          disabled={readOnly || resizing || rows >= 1000}
          title={rows >= 1000 ? "最多 1000 行" : "在末尾加一行"}
        >
          <Rows3 size={15} />
          加行
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={undoCell}
          disabled={readOnly || !canUndo}
          title="撤销单元格编辑（Ctrl+Z）"
        >
          <Undo2 size={15} />
          撤销
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={redoCell}
          disabled={readOnly || !canRedo}
          title="重做单元格编辑（Ctrl+Shift+Z）"
        >
          <Redo2 size={15} />
          重做
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void resize({ cols: cols + 1 })}
          disabled={readOnly || resizing || cols >= 52}
          title={cols >= 52 ? "最多 52 列" : "在右侧加一列"}
        >
          <Columns3 size={15} />
          加列
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void changeStructure("insertRow")}
          disabled={readOnly || rows >= 1000}
          title="在当前行上方插入一行（下方公式引用自动调整）"
        >
          上方插行
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void changeStructure("deleteRow")}
          disabled={readOnly || rows <= 5}
          title="删除当前行（下方单元格上移，公式引用自动调整）"
        >
          删除行
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void changeStructure("insertCol")}
          disabled={readOnly || cols >= 52}
          title="在当前列左侧插入一列（右侧公式引用自动调整）"
        >
          左侧插列
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void changeStructure("deleteCol")}
          disabled={readOnly || cols <= 4}
          title="删除当前列（右侧单元格左移，公式引用自动调整）"
        >
          删除列
        </button>
        <span className="sheet-tool-sep" aria-hidden="true" />
        <button
          type="button"
          className="sheet-tool"
          onClick={() => importInput.current?.click()}
          disabled={readOnly || importing}
          title="导入 Excel 或 CSV（会覆盖当前内容）"
        >
          <Upload size={15} />
          导入
        </button>
        <input
          ref={importInput}
          type="file"
          accept=".xlsx,.csv,text/csv"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importSpreadsheet(file);
          }}
        />
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void exportExcel()}
          disabled={importing}
          title="导出 Excel（.xlsx）"
        >
          <FileSpreadsheet size={15} />
          导出 Excel
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() =>
            downloadSheetCsvPure(
              meta.name,
              cols,
              rows,
              cells,
              buildSheetLookup(cells, meta.pageName, meta.pages, pageCells)
            )
          }
          disabled={importing}
          title="导出 CSV"
        >
          <Download size={15} />
          导出 CSV
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => window.print()}
          title="打印当前表格，或在打印窗口选择“另存为 PDF”"
        >
          <Printer size={15} />
          打印
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void downloadServerPdf()}
          title={
            hasDesktopPdfExport()
              ? "使用桌面版本机引擎生成当前工作表的 PDF"
              : "服务端生成 PDF（当前工作表）"
          }
        >
          <Download size={15} />
          导出 PDF
        </button>
        <button
          type="button"
          className="sheet-size"
          onClick={() => void resizeByPrompt()}
          disabled={readOnly || resizing}
          title={
            readOnly
              ? "当前为只读模式"
              : "点击调整表格大小（列 4–52，行 5–1000）"
          }
        >
          {cols} 列 × {rows} 行
        </button>
        <span className="sheet-tool-sep" aria-hidden="true" />
        <div
          className="sheet-format-group"
          role="group"
          aria-label="单元格格式"
        >
          <button
            type="button"
            className={
              "sheet-tool sheet-tool-icon" +
              (activeStyle?.bold ? " active" : "")
            }
            aria-label="加粗"
            aria-pressed={Boolean(activeStyle?.bold)}
            title="加粗"
            onClick={() => void applyStyle({ bold: !activeStyle?.bold })}
            disabled={readOnly}
          >
            <Bold size={15} />
          </button>
          <button
            type="button"
            className={
              "sheet-tool sheet-tool-icon" +
              (activeStyle?.italic ? " active" : "")
            }
            aria-label="斜体"
            aria-pressed={Boolean(activeStyle?.italic)}
            title="斜体"
            onClick={() => void applyStyle({ italic: !activeStyle?.italic })}
            disabled={readOnly}
          >
            <Italic size={15} />
          </button>
          <button
            type="button"
            className={
              "sheet-tool sheet-tool-icon" +
              (activeStyle?.align === "left" || !activeStyle?.align
                ? " active"
                : "")
            }
            aria-label="左对齐"
            title="左对齐"
            onClick={() => void applyStyle({ align: "left" })}
            disabled={readOnly}
          >
            <AlignLeft size={15} />
          </button>
          <button
            type="button"
            className={
              "sheet-tool sheet-tool-icon" +
              (activeStyle?.align === "center" ? " active" : "")
            }
            aria-label="居中"
            title="居中"
            onClick={() => void applyStyle({ align: "center" })}
            disabled={readOnly}
          >
            <AlignCenter size={15} />
          </button>
          <button
            type="button"
            className={
              "sheet-tool sheet-tool-icon" +
              (activeStyle?.align === "right" ? " active" : "")
            }
            aria-label="右对齐"
            title="右对齐"
            onClick={() => void applyStyle({ align: "right" })}
            disabled={readOnly}
          >
            <AlignRight size={15} />
          </button>
          <label className="sheet-color" title="文字颜色">
            <Palette size={14} />
            <input
              type="color"
              aria-label="文字颜色"
              value={activeStyle?.color || "#2f3d36"}
              onChange={(event) =>
                void applyStyle({ color: event.target.value })
              }
              disabled={readOnly}
            />
          </label>
          <label className="sheet-color" title="填充颜色">
            <PaintBucket size={14} />
            <input
              type="color"
              aria-label="填充颜色"
              value={activeStyle?.background || "#ffffff"}
              onChange={(event) =>
                void applyStyle({ background: event.target.value })
              }
              disabled={readOnly}
            />
          </label>
          <select
            className="sheet-format-select"
            aria-label="数字格式"
            title="数字格式"
            value={activeStyle?.numberFormat || "general"}
            onChange={(event) =>
              void applyStyle({
                numberFormat: event.target.value as CellNumberFormat,
              })
            }
            disabled={readOnly}
          >
            <option value="general">常规</option>
            <option value="number">数字</option>
            <option value="percent">百分比</option>
            <option value="currency">货币</option>
          </select>
          <button
            type="button"
            className={"sheet-tool" + (activeStyle?.border ? " active" : "")}
            title="给选中的单元格加边框"
            onClick={() => void applyStyle({ border: !activeStyle?.border })}
            disabled={readOnly}
          >
            边框
          </button>
          <button
            type="button"
            className="sheet-tool"
            title="清除格式"
            onClick={() =>
              void applyStyle({
                bold: false,
                italic: false,
                color: null,
                background: null,
                align: "left",
                numberFormat: "general",
                border: false,
              })
            }
            disabled={readOnly}
          >
            清除格式
          </button>
          <button
            type="button"
            className="sheet-tool"
            onClick={() => setRulesMode("conditional")}
            title="按选区设置条件格式"
          >
            条件格式
          </button>
          <button
            type="button"
            className="sheet-tool"
            onClick={() => setRulesMode("validation")}
            title="按选区设置数据验证"
          >
            数据验证
          </button>
          <button
            type="button"
            className="sheet-tool"
            onClick={() => setChartsMode(true)}
            title="用选区创建图表"
          >
            图表
          </button>
          <button
            type="button"
            className="sheet-tool"
            onClick={() => setPivotMode(true)}
            title="按选区生成透视汇总"
          >
            数据透视
          </button>
          <button
            type="button"
            className="sheet-tool"
            onClick={() => setAiMode(true)}
            disabled={readOnly}
            title="AI 生成公式（会把当前选区作为上下文）"
          >
            <Sparkles size={15} />
            AI 公式
          </button>
          <button
            type="button"
            className="sheet-tool"
            onClick={() => setCommentsOpen(true)}
            title="为当前选区添加或查看单元格批注"
          >
            <MessageSquare size={15} />
            批注{activeCommentCount > 0 ? "（" + activeCommentCount + "）" : ""}
          </button>
          <button
            type="button"
            className="sheet-tool"
            onClick={() => setVersionsOpen(true)}
            title="查看表格历史版本并恢复"
          >
            <History size={15} />
            历史版本
          </button>
          <button
            type="button"
            className="sheet-tool"
            title="合并或取消合并选区"
            onClick={() => void toggleMerge()}
            disabled={readOnly}
          >
            {mergedAtSelection ? "取消合并" : "合并单元格"}
          </button>
        </div>
        <span className="sheet-tool-sep" aria-hidden="true" />
        <button
          type="button"
          className={"sheet-tool" + (freezeFirst ? " active" : "")}
          onClick={toggleFreeze}
          title="冻结/取消冻结第一行"
        >
          <Pin size={15} />
          {freezeFirst ? "已冻结首行" : "冻结首行"}
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void sortSelection("asc")}
          disabled={readOnly}
          title="按选区第一列升序排列"
        >
          <ArrowUp size={15} />
          升序
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void sortSelection("desc")}
          disabled={readOnly}
          title="按选区第一列降序排列"
        >
          <ArrowDown size={15} />
          降序
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void copySelection()}
          title="复制选区（Ctrl+C）"
        >
          <Copy size={15} />
          复制
        </button>
        <button
          type="button"
          className="sheet-tool"
          onClick={() => void pasteSelection()}
          disabled={readOnly}
          title="粘贴到当前单元格（Ctrl+V）"
        >
          <ClipboardPaste size={15} />
          粘贴
        </button>
        <button
          type="button"
          className={"sheet-tool" + (filterOpen ? " active" : "")}
          onClick={() => {
            setFilterOpen((value) => !value);
            if (filterOpen) setFilterText("");
          }}
          title="按当前选中列筛选行"
        >
          筛选
        </button>
        {filterOpen && (
          <>
            <input
              className="sheet-filter-input"
              aria-label="筛选当前列"
              placeholder={"筛选 " + columnLabel(bounds.minCol) + " 列…"}
              value={filterText}
              onChange={(event) => setFilterText(event.target.value)}
            />
            <button
              type="button"
              className="sheet-tool"
              onClick={() => {
                setFilterText("");
                setFilterOpen(false);
              }}
              title="清除筛选"
            >
              清除筛选
            </button>
          </>
        )}
        <button
          type="button"
          className={"sheet-tool" + (findOpen ? " active" : "")}
          onClick={() => {
            setFindOpen((value) => !value);
            setTimeout(() => findInputRef.current?.focus(), 30);
          }}
          title="查找单元格（Ctrl+F）"
        >
          <Search size={15} />
          查找
        </button>
        {findOpen && (
          <input
            ref={findInputRef}
            className="sheet-find-input"
            aria-label="查找单元格内容"
            placeholder="查找内容，Enter 定位…"
            value={findText}
            onChange={(event) => setFindText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                findNextCell();
              } else if (event.key === "Escape") {
                setFindOpen(false);
                setFindText("");
              }
            }}
          />
        )}
        {readOnly && (
          <span className="sheet-readonly">
            <Eye size={14} />
            只读模式，单元格不可编辑
          </span>
        )}
        <span className="sheet-toolbar-spacer" />
      </div>
      <main className="sheet-main">
        <div
          className="sheet-grid-wrap"
          ref={gridRef}
          tabIndex={0}
          role="region"
          aria-label={meta.name + " 表格滚动区域"}
          onScroll={handleGridScroll}
        >
          <table
            className={"sheet-grid" + (freezeFirst ? " freeze-first" : "")}
            role="grid"
            aria-label={meta.name + " 表格"}
            aria-readonly={readOnly}
          >
            <thead>
              <tr>
                <th
                  className="sheet-corner"
                  scope="col"
                  aria-label="行号与列标"
                />
                {Array.from({ length: cols }, (_, col) => (
                  <th
                    key={col}
                    scope="col"
                    style={{
                      width: widthFor(col) + "px",
                      minWidth: widthFor(col) + "px",
                      maxWidth: widthFor(col) + "px",
                    }}
                    className={
                      col >= bounds.minCol && col <= bounds.maxCol
                        ? "active"
                        : ""
                    }
                  >
                    {columnLabel(col)}
                    <span
                      className="sheet-col-resize"
                      role="separator"
                      aria-label={"拖动调整 " + columnLabel(col) + " 列宽"}
                      onPointerDown={(event) => startColResize(event, col)}
                      onClick={(event) => event.stopPropagation()}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {virtualizeRows && visibleStart > 0 && (
                <tr className="sheet-vspacer" aria-hidden="true">
                  <td
                    colSpan={cols + 1}
                    style={{ height: visibleStart * VIRTUAL_ROW_PX }}
                  />
                </tr>
              )}
              {Array.from(
                { length: visibleEnd - visibleStart + 1 },
                (_, offset) => visibleStart + offset
              ).map((row) => {
                const filterCell = cellName(bounds.minCol, row);
                const filterValue = (
                  (shown[filterCell] ||
                    evaluated[filterCell] ||
                    cells[filterCell]?.value) ??
                  ""
                ).toLowerCase();
                if (
                  filterOpen &&
                  filterText.trim() &&
                  !filterValue.includes(filterText.trim().toLowerCase())
                )
                  return null;
                return (
                  <tr key={row}>
                    <th
                      scope="row"
                      className={
                        row >= bounds.minRow && row <= bounds.maxRow
                          ? "active"
                          : ""
                      }
                    >
                      {row + 1}
                    </th>
                    {Array.from({ length: cols }, (_, col) => {
                      const cell = cellName(col, row);
                      if (mergeView.covered.has(cell)) return null;
                      const merge = mergeView.starts.get(cell);
                      const style = cells[cell];
                      const raw = style?.value ?? "";
                      const evalVal = evaluated[cell] ?? raw;
                      const isEditing = editing?.cell === cell;
                      const condition = parsedConditionalRules.length
                        ? conditionalStyle(col, row, evalVal)
                        : null;
                      const mark = peerMarks[cell];
                      return (
                        <GridCell
                          key={cell}
                          cell={cell}
                          col={col}
                          row={row}
                          rowSpan={merge?.rowSpan}
                          colSpan={merge?.colSpan}
                          isMerged={Boolean(merge)}
                          style={style}
                          display={shown[cell] ?? ""}
                          condBg={condition?.background}
                          condColor={condition?.color}
                          condBold={condition?.bold}
                          isEditing={isEditing}
                          editDraft={isEditing ? editing.draft : ""}
                          isSelected={inSelection(col, row)}
                          isActive={
                            selection.col === col && selection.row === row
                          }
                          isFillAnchor={
                            !readOnly &&
                            !isEditing &&
                            col === bounds.maxCol &&
                            row === bounds.maxRow
                          }
                          isFillTarget={Boolean(
                            fillTarget &&
                              col >= fillTarget.minCol &&
                              col <= fillTarget.maxCol &&
                              row >= fillTarget.minRow &&
                              row <= fillTarget.maxRow &&
                              !inSelection(col, row)
                          )}
                          readOnly={readOnly}
                          width={widthFor(col)}
                          hasComment={commentCells.has(cell)}
                          peerActive={
                            mark?.active
                              ? {
                                  name: mark.name,
                                  color: mark.color,
                                  editing: mark.editing,
                                }
                              : undefined
                          }
                          peerOutline={
                            mark && !mark.active ? mark.color : undefined
                          }
                          onSelect={handleSelectCell}
                          onDragStartSelect={handleDragStartSelect}
                          onDragEnterCell={handleDragEnterCell}
                          onStartFillDrag={handleStartFillDrag}
                          onStartEdit={handleStartEditCell}
                          onCellKeyDown={handleCellKeyDown}
                          onEditChange={handleEditChange}
                          onEditKeyDown={handleEditKeyDown}
                          onCommitEdit={handleCommitEdit}
                        />
                      );
                    })}
                  </tr>
                );
              })}
              {virtualizeRows && visibleEnd < rows - 1 && (
                <tr className="sheet-vspacer" aria-hidden="true">
                  <td
                    colSpan={cols + 1}
                    style={{ height: (rows - 1 - visibleEnd) * VIRTUAL_ROW_PX }}
                  />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </main>
      <nav className="sheet-tabs" aria-label="工作表">
        <div className="sheet-tablist" role="tablist" aria-label="工作表标签">
          {meta.pages.map((page) => (
            <button
              key={page.id}
              type="button"
              role="tab"
              aria-selected={page.id === meta.pageId}
              className={
                "sheet-tab" + (page.id === meta.pageId ? " active" : "")
              }
              onClick={() => switchPage(page.id)}
              onDoubleClick={() => void renamePage(page)}
              title="单击切换，双击重命名"
            >
              {page.name}
            </button>
          ))}
        </div>
        {!readOnly && (
          <button
            type="button"
            className="sheet-tab-add"
            onClick={() => void addPage()}
            disabled={pageBusy}
            title="新建工作表"
            aria-label="新建工作表"
          >
            ＋
          </button>
        )}
        {activePage && !readOnly && (
          <span className="sheet-tab-actions">
            <button
              type="button"
              onClick={() => void renamePage(activePage)}
              disabled={pageBusy}
            >
              重命名
            </button>
            <button
              type="button"
              onClick={() => void deletePage(activePage)}
              disabled={pageBusy}
            >
              删除
            </button>
          </span>
        )}
      </nav>
      <footer className="sheet-statusbar">
        <span className="sheet-active-cell">{activeCell}</span>
        <span>{readOnly ? "查看权限" : "编辑权限"}</span>
        {selectionStats.count > 1 && (
          <span className="sheet-selection-stats">
            计数 {selectionStats.count}
            {selectionStats.numeric > 0
              ? " · 求和 " +
                selectionStats.sum.toLocaleString("zh-CN", {
                  maximumFractionDigits: 2,
                }) +
                " · 平均 " +
                (selectionStats.average ?? 0).toLocaleString("zh-CN", {
                  maximumFractionDigits: 2,
                })
              : ""}
          </span>
        )}
        <span className="sheet-status-spacer" />
        <span
          className={
            "sheet-realtime" + (realtimeStatus === "open" ? " online" : "")
          }
        >
          {realtimeStatus === "open" ? "实时协作已连接" : "同步中"}
        </span>
        <span>Enter 下移 · Tab 右移 · 双击或直接输入编辑</span>
        <span>
          {meta.cols} × {meta.rows}
        </span>
      </footer>
      <Suspense fallback={null}>
        {pivotMode && (
          <SheetPivotPanel
            range={
              cellName(bounds.minCol, bounds.minRow) +
              (bounds.minCol === bounds.maxCol &&
              bounds.minRow === bounds.maxRow
                ? ""
                : ":" + cellName(bounds.maxCol, bounds.maxRow))
            }
            values={evaluated}
            config={pivotConfig}
            canEdit={canEdit}
            onChange={savePivot}
            onClose={() => setPivotMode(false)}
          />
        )}
        {chartsMode && (
          <SheetChartsPanel
            range={
              cellName(bounds.minCol, bounds.minRow) +
              (bounds.minCol === bounds.maxCol &&
              bounds.minRow === bounds.maxRow
                ? ""
                : ":" + cellName(bounds.maxCol, bounds.maxRow))
            }
            charts={charts}
            values={evaluated}
            canEdit={canEdit}
            onClose={() => setChartsMode(false)}
            onSave={saveCharts}
          />
        )}
        {rulesMode && (
          <SheetRulesPanel
            mode={rulesMode}
            range={
              cellName(bounds.minCol, bounds.minRow) +
              (bounds.minCol === bounds.maxCol &&
              bounds.minRow === bounds.maxRow
                ? ""
                : ":" + cellName(bounds.maxCol, bounds.maxRow))
            }
            conditional={conditionalRules}
            validations={validationRules}
            canEdit={canEdit}
            onClose={() => setRulesMode(null)}
            onSave={saveRules}
          />
        )}
        {aiMode && (
          <SheetAiPanel
            id={id}
            spaceId={meta?.spaceId || ""}
            context={buildFormulaContext()}
            canEdit={canEdit}
            onClose={() => setAiMode(false)}
            onNotice={setNotice}
            onInsert={(formula) => {
              const target = cellName(bounds.minCol, bounds.minRow);
              void writeBatch([{ cell: target, value: formula }])
                .then(() => setNotice("AI 公式已写入 " + target + "。"))
                .catch(() => undefined);
            }}
          />
        )}
        {commentsOpen && activePageId && (
          <SheetCommentsPanel
            id={id}
            pageId={activePageId}
            pageName={
              meta.pages.find((page) => page.id === activePageId)?.name ||
              meta.pageName
            }
            anchorLabel={rangeLabel}
            anchorCell={cellName(bounds.minCol, bounds.minRow)}
            anchorEndCell={
              bounds.minCol === bounds.maxCol && bounds.minRow === bounds.maxRow
                ? null
                : cellName(bounds.maxCol, bounds.maxRow)
            }
            canEdit={canEdit}
            currentUserId={selfUserId}
            comments={sheetComments}
            onReload={reloadSheetComments}
            onJump={jumpToCommentAnchor}
            onClose={() => setCommentsOpen(false)}
            onNotice={setNotice}
          />
        )}
        {versionsOpen && (
          <SheetVersionsPanel
            id={id}
            canEdit={canEdit}
            canRestore={meta.role === "owner"}
            onClose={() => setVersionsOpen(false)}
            onRestored={handleVersionRestored}
            onNotice={setNotice}
          />
        )}
        {shareOpen && (
          <SharePanel
            id={id}
            name={meta.name}
            kindLabel="表格"
            onClose={() => setShareOpen(false)}
            onNotice={setNotice}
          />
        )}
      </Suspense>
      <ActionDialog spec={dialogSpec} onDone={() => setDialogSpec(null)} />
      {notice && (
        <div className="sheet-notice" role="status">
          <AlertCircle size={16} />
          <span>{notice}</span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setNotice("")}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

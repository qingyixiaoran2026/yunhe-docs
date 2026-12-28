"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ChevronLeft,
  ChevronRight,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  LoaderCircle,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  Scan,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useDialogTrap } from "./useDialogTrap";

export type PreviewTarget = {
  id: string;
  name: string;
  mime: string;
  size: number;
  updatedAt?: string;
  version?: number;
};

type PreviewMode = "image" | "video" | "audio" | "pdf" | "text" | "unsupported";

const IMAGE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp", "ico",
]);
const VIDEO_EXTENSIONS = new Set(["mp4", "webm", "ogv", "mov", "m4v"]);
const AUDIO_EXTENSIONS = new Set([
  "mp3", "wav", "ogg", "m4a", "aac", "flac", "opus", "weba",
]);
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
const TEXT_EXTENSIONS = new Set([
  "md", "markdown", "mdx", "txt", "text", "csv", "tsv", "json", "jsonl", "geojson", "log",
  "js", "mjs", "cjs", "jsx", "ts", "tsx", "css", "scss", "sass", "less", "html", "htm", "xml",
  "yml", "yaml", "toml", "ini", "cfg", "conf", "env", "properties", "sh", "bash", "zsh",
  "ps1", "bat", "cmd", "py", "java", "c", "h", "cpp", "hpp", "cc", "cs", "go", "rs", "rb",
  "php", "sql", "swift", "kt", "kts", "dart", "vue", "svelte", "r", "lua", "pl", "dockerfile",
  "gitignore", "editorconfig", "lock", "srt", "vtt",
]);
const TEXT_MIME_EXTRA = new Set([
  "application/json", "application/ld+json", "application/xml", "application/javascript",
  "application/x-javascript", "application/x-httpd-php", "application/sql", "application/x-yaml",
  "application/yaml", "application/x-sh", "application/x-shellscript",
]);
const TEXT_PREVIEW_LIMIT = 2 * 1024 * 1024;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;

function clampZoom(value: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function fileExtension(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function previewModeFor(file: Pick<PreviewTarget, "name" | "mime">): PreviewMode {
  const mime = (file.mime || "").toLowerCase();
  const ext = fileExtension(file.name);
  if (mime.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) return "image";
  if (mime.startsWith("video/") || VIDEO_EXTENSIONS.has(ext)) return "video";
  if (mime.startsWith("audio/") || AUDIO_EXTENSIONS.has(ext)) return "audio";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.startsWith("text/") || TEXT_MIME_EXTRA.has(mime) || TEXT_EXTENSIONS.has(ext)) return "text";
  return "unsupported";
}

const MODE_LABEL: Record<PreviewMode, string> = {
  image: "图片预览",
  video: "视频播放",
  audio: "音频播放",
  pdf: "PDF 预览",
  text: "文本预览",
  unsupported: "暂不支持预览",
};

function formatDuration(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(hours > 0 ? 2 : 1, "0");
  const ss = String(secs).padStart(2, "0");
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatBytes(value: number) {
  if (!value) return "0 B";
  const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), 3);
  return (value / 1024 ** unit).toFixed(unit ? 1 : 0) + " " + ["B", "KB", "MB", "GB"][unit];
}

function formatTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function TypeIcon({ mode }: { mode: PreviewMode }) {
  if (mode === "image") return <FileImage size={20} />;
  if (mode === "video") return <FileVideo size={20} />;
  if (mode === "audio") return <FileAudio size={20} />;
  if (mode === "text") return <FileText size={20} />;
  return <FileArchive size={20} />;
}

export default function FilePreview({
  file,
  items,
  onSelect,
  onClose,
}: {
  file: PreviewTarget | null;
  items?: PreviewTarget[];
  onSelect?: (next: PreviewTarget) => void;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  if (!file) return null;
  return (
    <FilePreviewModal
      key={file.id + ":" + attempt}
      file={file}
      items={items}
      onSelect={onSelect}
      onClose={onClose}
      onRetry={() => setAttempt((value) => value + 1)}
    />
  );
}

function FilePreviewModal({
  file,
  items,
  onSelect,
  onClose,
  onRetry,
}: {
  file: PreviewTarget;
  items?: PreviewTarget[];
  onSelect?: (next: PreviewTarget) => void;
  onClose: () => void;
  onRetry: () => void;
}) {
  const mode: PreviewMode = previewModeFor(file);
  const isDirectStream = mode === "video" || mode === "audio";
  const [status, setStatus] = useState<"loading" | "ready" | "error" | "unsupported">(() =>
    mode === "unsupported" ? "unsupported" : isDirectStream ? "ready" : "loading",
  );
  const [message, setMessage] = useState("");
  const [text, setText] = useState("");
  const [objectUrl, setObjectUrl] = useState("");
  const [truncated, setTruncated] = useState(false);

  // 图片与音视频查看器交互状态
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [mediaDuration, setMediaDuration] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  }>({ active: false, pointerId: -1, startX: 0, startY: 0, originX: 0, originY: 0, moved: false });

  const onCloseRef = useRef(onClose);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onCloseRef.current = onClose;
    onSelectRef.current = onSelect;
  }, [onClose, onSelect]);

  const stableClose = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    onCloseRef.current();
  }, []);
  useDialogTrap(dialogRef, stableClose);

  const imageList = useMemo(() => {
    if (mode !== "image" || !items?.length) return [];
    return items.filter((item) => previewModeFor(item) === "image");
  }, [items, mode]);

  const currentIndex = useMemo(() => {
    if (!imageList.length) return -1;
    return imageList.findIndex((item) => item.id === file.id);
  }, [imageList, file.id]);

  const hasSiblings = mode === "image" && imageList.length > 1 && currentIndex >= 0 && Boolean(onSelect);

  const goRelative = useCallback(
    (delta: number) => {
      if (!hasSiblings || !onSelectRef.current) return;
      const nextIndex = (currentIndex + delta + imageList.length) % imageList.length;
      const target = imageList[nextIndex];
      if (target) onSelectRef.current(target);
    },
    [hasSiblings, currentIndex, imageList],
  );

  const resetView = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, []);

  const stepZoom = useCallback((factor: number) => {
    setZoom((prev) => {
      const next = clampZoom(prev * factor);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const toggleActualSize = useCallback(() => {
    if (zoom !== 1) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const img = imgRef.current;
    if (img && img.naturalWidth > 0 && img.clientWidth > 0) {
      const ratio = clampZoom(img.naturalWidth / img.clientWidth);
      setZoom(ratio > 1.05 ? ratio : 2);
    } else {
      setZoom(2);
    }
    setPan({ x: 0, y: 0 });
  }, [zoom]);

  const toggleFullscreen = useCallback(async () => {
    const el = dialogRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      // 部分受限环境禁用 Fullscreen API 时静默忽略
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // 图片模式：键盘快捷键与非被动滚轮缩放
  useEffect(() => {
    if (mode !== "image") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "ArrowLeft") {
        if (hasSiblings) {
          event.preventDefault();
          goRelative(-1);
        }
      } else if (event.key === "ArrowRight") {
        if (hasSiblings) {
          event.preventDefault();
          goRelative(1);
        }
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        stepZoom(1.25);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        stepZoom(0.8);
      } else if (event.key === "0") {
        event.preventDefault();
        resetView();
      } else if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        setRotation((prev) => prev + 90);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, hasSiblings, goRelative, stepZoom, resetView]);

  useEffect(() => {
    if (mode !== "image" || status !== "ready") return;
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      stepZoom(factor);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [mode, status, stepZoom]);

  const downloadHref = "/api/files/" + file.id;
  const mediaStreamUrl = "/api/files/" + file.id + "?inline=1";

  const applyPlaybackRate = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (mediaRef.current) mediaRef.current.playbackRate = rate;
  }, []);

  // 视频/音频空格键播放与暂停
  useEffect(() => {
    if (mode !== "video" && mode !== "audio") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "BUTTON" || target.tagName === "A" || target.tagName === "INPUT" || target.tagName === "VIDEO" || target.tagName === "AUDIO")) {
        return;
      }
      const el = mediaRef.current;
      if (!el) return;
      event.preventDefault();
      if (el.paused) void el.play().catch(() => {});
      else el.pause();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode]);

  useEffect(() => {
    if (mode === "unsupported" || isDirectStream) return;
    let cancelled = false;
    let createdUrl = "";
    const controller = new AbortController();

    void (async () => {
      try {
        const response = await fetch("/api/files/" + file.id + "?preview=1", { cache: "no-store", signal: controller.signal });
        if (!response.ok) {
          let reason = "文件加载失败，请稍后重试。";
          if (response.status === 401) reason = "登录状态已失效，请刷新页面后重试。";
          else {
            const body = (await response.json().catch(() => null)) as { error?: string } | null;
            if (body?.error) reason = body.error;
          }
          throw new Error(reason);
        }
        const blob = await response.blob();
        if (mode === "text") {
          const shown = blob.size > TEXT_PREVIEW_LIMIT ? blob.slice(0, TEXT_PREVIEW_LIMIT) : blob;
          const content = await shown.text();
          if (cancelled) return;
          setText(content);
          setTruncated(blob.size > TEXT_PREVIEW_LIMIT);
          setStatus("ready");
          return;
        }
        const fallbackType = mode === "pdf" ? "application/pdf" : "image/png";
        const type = file.mime?.startsWith("image/")
          ? file.mime
          : mode === "pdf"
          ? "application/pdf"
          : blob.type || fallbackType;
        const typed = blob.type === type ? blob : new Blob([blob], { type });
        createdUrl = URL.createObjectURL(typed);
        if (cancelled) {
          URL.revokeObjectURL(createdUrl);
          createdUrl = "";
          return;
        }
        setObjectUrl(createdUrl);
        setStatus("ready");
      } catch (error) {
        if (cancelled || (error instanceof DOMException && error.name === "AbortError")) return;
        setMessage(error instanceof Error ? error.message : "文件加载失败，请稍后重试。");
        setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [file.id, file.mime, mode, isDirectStream]);

  const canPan = mode === "image" && zoom > 1.01;

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!canPan || event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, a")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      active: true,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.pointerId !== event.pointerId) return;
    const dx = event.clientX - dragRef.current.startX;
    const dy = event.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true;
    setPan({ x: dragRef.current.originX + dx, y: dragRef.current.originY + dy });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || dragRef.current.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current.active = false;
    setDragging(false);
    // 延迟一帧清除 moved，防止拖拽结束触发点击背景关闭
    window.setTimeout(() => {
      dragRef.current.moved = false;
    }, 0);
  };

  const metaParts: string[] = [];
  if ((mode === "image" || mode === "video") && naturalSize) {
    metaParts.push(`${naturalSize.width} × ${naturalSize.height}`);
  } else {
    metaParts.push(MODE_LABEL[mode]);
  }
  if ((mode === "video" || mode === "audio") && mediaDuration > 0) {
    metaParts.push(formatDuration(mediaDuration));
  }
  metaParts.push(formatBytes(file.size));
  if (file.updatedAt) metaParts.push(formatTime(file.updatedAt));
  if (hasSiblings) metaParts.push(`${currentIndex + 1} / ${imageList.length}`);
  const darkChrome = mode === "image" || mode === "video";

  return (
    <div
      className={"file-preview-layer mode-" + mode}
      onClick={(event) => {
        if (event.target === event.currentTarget) stableClose();
      }}
    >
      <div
        ref={dialogRef}
        className={"file-preview-dialog mode-" + mode}
        role="dialog"
        aria-modal="true"
        aria-labelledby="file-preview-title"
      >
        <header className={"file-preview-head mode-" + mode}>
          <span className={"file-preview-type " + mode} aria-hidden="true">
            <TypeIcon mode={mode} />
          </span>
          <div className="file-preview-title">
            <h2 id="file-preview-title" title={file.name}>
              {file.name}
            </h2>
            <p>{metaParts.join(" · ")}</p>
          </div>
          <div className="file-preview-actions">
            {darkChrome && (
              <button
                type="button"
                className="icon-button file-preview-head-btn"
                aria-label={isFullscreen ? "退出全屏" : "全屏查看"}
                title={isFullscreen ? "退出全屏" : "全屏查看"}
                onClick={() => void toggleFullscreen()}
              >
                {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
              </button>
            )}
            <a
              className={
                darkChrome
                  ? "file-preview-download-dark"
                  : "button secondary file-preview-download"
              }
              href={downloadHref}
              download={file.name}
              aria-label={"下载 " + file.name}
              title="下载原文件"
            >
              <ArrowDownToLine size={16} />
              <span>下载</span>
            </a>
            <button
              type="button"
              className="icon-button file-preview-close"
              aria-label="关闭预览"
              title="关闭预览（Esc）"
              onClick={stableClose}
            >
              <X size={20} />
            </button>
          </div>
        </header>

        <div
          ref={stageRef}
          className={
            "file-preview-body mode-" +
            mode +
            (canPan ? " can-pan" : "") +
            (dragging ? " is-dragging" : "")
          }
          onClick={(event) => {
            if (mode === "image" && event.target === event.currentTarget && !dragRef.current.moved) {
              stableClose();
            }
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {status === "loading" && (
            <div className="file-preview-state" role="status">
              <LoaderCircle className="spin" size={27} />
              <span>正在加载预览…</span>
            </div>
          )}

          {status === "error" && (
            <div className="file-preview-state file-preview-error" role="alert">
              <AlertTriangle size={29} />
              <strong>预览加载失败</strong>
              <span>{message}</span>
              <div className="file-preview-state-actions">
                <button type="button" className="button secondary" onClick={onRetry}>
                  重试
                </button>
                <a className="button primary" href={downloadHref} download={file.name}>
                  <ArrowDownToLine size={15} />
                  下载文件
                </a>
              </div>
            </div>
          )}

          {status === "unsupported" && (
            <div className="file-preview-state file-preview-unsupported">
              <span className="file-preview-unsupported-icon">
                <FileArchive size={30} />
              </span>
              <strong>该类型暂不支持预览，可下载</strong>
              <span>
                {file.mime || (fileExtension(file.name) ? "." + fileExtension(file.name) : "未知类型")} ·{" "}
                {formatBytes(file.size)}
              </span>
              <div className="file-preview-state-actions">
                <a className="button primary" href={downloadHref} download={file.name}>
                  <ArrowDownToLine size={15} />
                  下载文件
                </a>
              </div>
            </div>
          )}

          {status === "ready" && mode === "image" && (
            <>
              {hasSiblings && (
                <button
                  type="button"
                  className="file-preview-nav prev"
                  aria-label="上一张图片"
                  title="上一张（←）"
                  onClick={() => goRelative(-1)}
                >
                  <ChevronLeft size={24} />
                </button>
              )}
              <img
                ref={imgRef}
                className={"file-preview-image" + (dragging ? " is-dragging" : "")}
                src={objectUrl}
                alt={file.name}
                draggable={false}
                style={{
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
                }}
                onLoad={(event) => {
                  const img = event.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                  }
                }}
                onDoubleClick={toggleActualSize}
                onError={() => {
                  setMessage("图片内容无法显示，请下载后查看。");
                  setStatus("error");
                }}
              />
              {hasSiblings && (
                <button
                  type="button"
                  className="file-preview-nav next"
                  aria-label="下一张图片"
                  title="下一张（→）"
                  onClick={() => goRelative(1)}
                >
                  <ChevronRight size={24} />
                </button>
              )}
              <div className="file-preview-dock" role="toolbar" aria-label="图片预览控制栏">
                <button
                  type="button"
                  aria-label="缩小"
                  title="缩小（-）"
                  disabled={zoom <= MIN_ZOOM}
                  onClick={() => stepZoom(0.8)}
                >
                  <ZoomOut size={17} />
                </button>
                <button
                  type="button"
                  className="file-preview-zoom-pct"
                  aria-label="重置视图"
                  title="点击恢复适应窗口（0）"
                  onClick={resetView}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  aria-label="放大"
                  title="放大（+）"
                  disabled={zoom >= MAX_ZOOM}
                  onClick={() => stepZoom(1.25)}
                >
                  <ZoomIn size={17} />
                </button>
                <span className="file-preview-dock-sep" aria-hidden="true" />
                <button
                  type="button"
                  aria-label={zoom === 1 ? "查看原图比例" : "适应窗口"}
                  title={zoom === 1 ? "放大查看细节（双击图片）" : "适应窗口（0）"}
                  onClick={toggleActualSize}
                >
                  <Scan size={16} />
                  <span>{zoom === 1 ? "1:1" : "适应"}</span>
                </button>
                <button
                  type="button"
                  aria-label="向左旋转 90 度"
                  title="向左旋转 90°"
                  onClick={() => setRotation((prev) => prev - 90)}
                >
                  <RotateCcw size={16} />
                </button>
                <button
                  type="button"
                  aria-label="向右旋转 90 度"
                  title="向右旋转 90°（R）"
                  onClick={() => setRotation((prev) => prev + 90)}
                >
                  <RotateCw size={16} />
                </button>
              </div>
            </>
          )}

          {status === "ready" && mode === "video" && (
            <>
              <video
                ref={(node) => {
                  mediaRef.current = node;
                }}
                className="file-preview-video"
                src={mediaStreamUrl}
                controls
                playsInline
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const el = event.currentTarget;
                  el.playbackRate = playbackRate;
                  if (el.videoWidth > 0 && el.videoHeight > 0) {
                    setNaturalSize({ width: el.videoWidth, height: el.videoHeight });
                  }
                  if (Number.isFinite(el.duration) && el.duration > 0) {
                    setMediaDuration(el.duration);
                  }
                }}
                onError={() => {
                  setMessage("当前浏览器不支持此视频编码，请下载后使用本地播放器打开。");
                  setStatus("error");
                }}
              />
              <div className="file-preview-dock file-preview-rate-dock" role="toolbar" aria-label="视频倍速控制">
                <span className="file-preview-rate-label">倍速</span>
                {PLAYBACK_RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={playbackRate === rate ? "active" : ""}
                    onClick={() => applyPlaybackRate(rate)}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </>
          )}

          {status === "ready" && mode === "audio" && (
            <div className="file-preview-audio-card">
              <div className="file-preview-audio-art" aria-hidden="true">
                <FileAudio size={44} strokeWidth={1.6} />
              </div>
              <strong className="file-preview-audio-name">{file.name}</strong>
              <p className="file-preview-audio-meta">
                {mediaDuration > 0 ? formatDuration(mediaDuration) + " · " : ""}
                {formatBytes(file.size)}
              </p>
              <audio
                ref={(node) => {
                  mediaRef.current = node;
                }}
                className="file-preview-audio"
                src={mediaStreamUrl}
                controls
                preload="metadata"
                onLoadedMetadata={(event) => {
                  const el = event.currentTarget;
                  el.playbackRate = playbackRate;
                  if (Number.isFinite(el.duration) && el.duration > 0) {
                    setMediaDuration(el.duration);
                  }
                }}
                onError={() => {
                  setMessage("当前浏览器不支持此音频编码，请下载后播放。");
                  setStatus("error");
                }}
              />
              <div className="file-preview-audio-rates" role="toolbar" aria-label="音频倍速控制">
                <span>播放速度</span>
                {PLAYBACK_RATES.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={playbackRate === rate ? "active" : ""}
                    onClick={() => applyPlaybackRate(rate)}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>
          )}

          {status === "ready" && mode === "pdf" && (
            <iframe className="file-preview-frame" src={objectUrl} title={file.name} />
          )}

          {status === "ready" && mode === "text" && (
            <>
              <pre className="file-preview-text" tabIndex={0} aria-label={file.name + " 文本内容"}>
                {text || "（空文件）"}
              </pre>
              {truncated && (
                <p className="file-preview-note">
                  文件较大，仅显示前 2 MB 内容，完整内容请下载查看。
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

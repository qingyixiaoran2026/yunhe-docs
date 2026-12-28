"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { Copy, Minus, Square, X } from "lucide-react";
import { TOPBAR_SELECTOR } from "./topbar-selectors";

export default function DesktopShell() {
  const pathname = usePathname();
  const [desktop, setDesktop] = useState(false);
  const [platform, setPlatform] = useState("");
  const [maximized, setMaximized] = useState(false);
  const [titlebarTarget, setTitlebarTarget] = useState<HTMLElement | null>(
    null
  );

  useEffect(() => {
    const bridge = window.yunheDesktop;
    const active = Boolean(bridge?.isDesktop);
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      setDesktop(active);
      setPlatform(bridge?.platform || "");
    });
    document.body.classList.toggle("desktop-shell", active);
    return () => {
      mounted = false;
      document.body.classList.remove("desktop-shell");
    };
  }, []);

  useEffect(() => {
    const bridge = window.yunheDesktop;
    if (!desktop || !bridge || platform === "darwin") return;
    let active = true;
    bridge
      .isWindowMaximized()
      .then((result) => {
        if (active) setMaximized(Boolean(result.maximized));
      })
      .catch(() => undefined);
    const unsubscribe = bridge.onWindowStateChange((value) =>
      setMaximized(Boolean(value))
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [desktop, platform]);

  useEffect(() => {
    if (!desktop) return;
    let frame = 0;
    let observer: ResizeObserver | null = null;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const header = Array.from(
          document.querySelectorAll<HTMLElement>(TOPBAR_SELECTOR)
        ).find((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        if (!header) return;
        setTitlebarTarget((current) => (current === header ? current : header));
        const style = getComputedStyle(header);
        const rootStyle = document.documentElement.style;
        rootStyle.setProperty(
          "--desktop-titlebar-height",
          Math.round(header.getBoundingClientRect().height) + "px"
        );
        rootStyle.setProperty(
          "--desktop-titlebar-bg",
          style.backgroundColor || "#ffffff"
        );
        const borderWidth = parseFloat(style.borderBottomWidth) || 0;
        rootStyle.setProperty(
          "--desktop-titlebar-border-width",
          borderWidth > 0 ? borderWidth + "px" : "0px"
        );
        rootStyle.setProperty(
          "--desktop-titlebar-border-color",
          style.borderBottomColor || "transparent"
        );
        observer?.disconnect();
        observer = new ResizeObserver(update);
        observer.observe(header);
      });
    };
    update();
    const timers = [
      window.setTimeout(update, 120),
      window.setTimeout(update, 500),
    ];
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      timers.forEach(window.clearTimeout);
      observer?.disconnect();
      window.removeEventListener("resize", update);
      const rootStyle = document.documentElement.style;
      rootStyle.removeProperty("--desktop-titlebar-height");
      rootStyle.removeProperty("--desktop-titlebar-bg");
      rootStyle.removeProperty("--desktop-titlebar-border-width");
      rootStyle.removeProperty("--desktop-titlebar-border-color");
    };
  }, [desktop, pathname]);

  if (!desktop || platform === "darwin" || !titlebarTarget) return null;
  const bridge = window.yunheDesktop;
  if (!bridge) return null;

  // 按钮挂载到当前页面顶栏内部，让顶栏拖动区域与按钮的 no-drag 区域
  // 处于同一层级；否则固定定位的兄弟节点会被下层拖动区域拦截点击。
  return createPortal(
    <div className="desktop-window-controls">
      <button
        type="button"
        aria-label="最小化"
        title="最小化"
        onClick={() => bridge.minimizeWindow()}
      >
        <Minus size={15} strokeWidth={1.8} />
      </button>
      <button
        type="button"
        aria-label={maximized ? "还原窗口" : "最大化"}
        title={maximized ? "还原窗口" : "最大化"}
        onClick={() => {
          void bridge.toggleMaximizeWindow().then((result) => {
            setMaximized(Boolean(result.maximized));
          });
        }}
      >
        {maximized ? (
          <Copy size={13} strokeWidth={1.7} />
        ) : (
          <Square size={12} strokeWidth={1.8} />
        )}
      </button>
      <button
        type="button"
        className="desktop-window-close"
        aria-label="关闭"
        title="关闭"
        onClick={() => bridge.closeWindow()}
      >
        <X size={16} strokeWidth={1.8} />
      </button>
    </div>,
    titlebarTarget
  );
}

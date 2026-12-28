"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { usePathname } from "next/navigation";
import { TOPBAR_SELECTOR } from "./topbar-selectors";

type ScrollMetrics = {
  visible: boolean;
  top: number;
  height: number;
  thumbTop: number;
  thumbHeight: number;
};

const HIDDEN: ScrollMetrics = {
  visible: false,
  top: 0,
  height: 0,
  thumbTop: 0,
  thumbHeight: 0,
};

export default function AppScrollbar() {
  const pathname = usePathname();
  const [metrics, setMetrics] = useState<ScrollMetrics>(HIDDEN);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startScroll: number;
  } | null>(null);

  useEffect(() => {
    let frame = 0;
    let active = true;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!active) return;
        const root = document.documentElement;
        const scroller = (document.scrollingElement || root) as HTMLElement;
        const scrollHeight = Math.max(
          root.scrollHeight,
          document.body.scrollHeight
        );
        const clientHeight = root.clientHeight;
        const scrollRange = scrollHeight - clientHeight;
        const bodyOverflow = getComputedStyle(document.body).overflowY;
        const rootOverflow = getComputedStyle(root).overflowY;
        if (
          scrollRange <= 1 ||
          bodyOverflow === "hidden" ||
          rootOverflow === "hidden" ||
          document.body.classList.contains("messenger-sidepanel")
        ) {
          setMetrics((current) => (current.visible ? HIDDEN : current));
          return;
        }
        const header = Array.from(
          document.querySelectorAll<HTMLElement>(TOPBAR_SELECTOR)
        ).find((element) => {
          if (element.closest(".messenger-panel")) return false;
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        const headerBottom = header
          ? Math.max(0, Math.min(header.getBoundingClientRect().bottom, 96))
          : 0;
        const top = headerBottom + 8;
        const bottom = 8;
        const height = Math.max(0, window.innerHeight - top - bottom);
        if (height < 48) {
          setMetrics((current) => (current.visible ? HIDDEN : current));
          return;
        }
        const thumbHeight = Math.max(
          38,
          Math.min(height, (height * clientHeight) / scrollHeight)
        );
        const progress = Math.max(
          0,
          Math.min(1, scroller.scrollTop / scrollRange)
        );
        const next: ScrollMetrics = {
          visible: true,
          top,
          height,
          thumbTop: top + progress * Math.max(0, height - thumbHeight),
          thumbHeight,
        };
        setMetrics((current) =>
          current.visible &&
          current.top === next.top &&
          current.height === next.height &&
          Math.abs(current.thumbTop - next.thumbTop) < 0.25 &&
          Math.abs(current.thumbHeight - next.thumbHeight) < 0.25
            ? current
            : next
        );
      });
    };
    measure();
    const timers = [
      window.setTimeout(measure, 120),
      window.setTimeout(measure, 520),
    ];
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(measure)
        : null;
    observer?.observe(document.body);
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      timers.forEach(window.clearTimeout);
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [pathname]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    const scroller = (document.scrollingElement ||
      document.documentElement) as HTMLElement;
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startScroll: scroller.scrollTop,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    event.preventDefault();
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const range = metrics.height - metrics.thumbHeight;
    if (range <= 0) return;
    const scroller = (document.scrollingElement ||
      document.documentElement) as HTMLElement;
    const scrollRange = scroller.scrollHeight - scroller.clientHeight;
    scroller.scrollTop =
      drag.startScroll + ((event.clientY - drag.startY) / range) * scrollRange;
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }

  if (!metrics.visible) return null;
  return (
    <div
      className="app-scrollbar"
      aria-hidden="true"
      style={{
        top: metrics.top,
        height: metrics.height,
      }}
    >
      <div
        className={"app-scrollbar-thumb " + (dragging ? "dragging" : "")}
        style={{
          transform: "translateY(" + (metrics.thumbTop - metrics.top) + "px)",
          height: metrics.thumbHeight,
        }}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      />
    </div>
  );
}

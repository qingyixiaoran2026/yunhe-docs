"use client";
import { useEffect } from "react";

// 禁止复制/导出的分享页保护：拦截复制、剪切、右键菜单、选中、拖拽图片与打印/另存快捷键。
export default function ShareGuard() {
  useEffect(() => {
    document.documentElement.classList.add("share-no-copy");
    const block = (event: Event) => event.preventDefault();
    const keydown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (["c", "x", "s", "p", "u"].includes(key)) event.preventDefault();
    };
    document.addEventListener("copy", block);
    document.addEventListener("cut", block);
    document.addEventListener("contextmenu", block);
    document.addEventListener("selectstart", block);
    document.addEventListener("dragstart", block);
    window.addEventListener("keydown", keydown);
    return () => {
      document.documentElement.classList.remove("share-no-copy");
      document.removeEventListener("copy", block);
      document.removeEventListener("cut", block);
      document.removeEventListener("contextmenu", block);
      document.removeEventListener("selectstart", block);
      document.removeEventListener("dragstart", block);
      window.removeEventListener("keydown", keydown);
    };
  }, []);
  return null;
}

"use client";
import { useEffect, useState } from "react";

// 注册 PWA 应用壳 Service Worker（/sw.js），并在断网时显示离线提示条。
export default function PwaRegister() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(typeof navigator !== "undefined" && navigator.onLine === false);
    queueMicrotask(update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);

    let removeLoadListener: (() => void) | null = null;
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      const register = () => {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
          console.warn("PWA service worker registration failed", error);
        });
      };
      if (document.readyState === "complete") register();
      else {
        window.addEventListener("load", register, { once: true });
        removeLoadListener = () => window.removeEventListener("load", register);
      }
    }

    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      if (removeLoadListener) removeLoadListener();
    };
  }, []);

  if (!offline) return null;
  return <div className="pwa-offline-banner" role="status">当前处于离线状态，改动会在恢复网络后自动同步。</div>;
}

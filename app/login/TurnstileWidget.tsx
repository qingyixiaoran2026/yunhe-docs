"use client";

import { useEffect, useRef } from "react";

type TurnstileApi = {
  render: (target: HTMLElement, options: { sitekey: string; theme?: "light" | "dark" | "auto"; callback: (token: string) => void; "expired-callback"?: () => void; "error-callback"?: () => void }) => string;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let turnstileLoader: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileLoader) return turnstileLoader;
  const loader = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-yunhe-turnstile="1"]');
    const script = existing || document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.yunheTurnstile = "1";
    script.onload = () => window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile unavailable"));
    script.onerror = () => reject(new Error("Turnstile failed to load"));
    if (!existing) document.head.appendChild(script);
  });
  turnstileLoader = loader.catch((error) => {
    turnstileLoader = null;
    throw error;
  });
  return turnstileLoader;
}

export default function TurnstileWidget({ siteKey, onToken, resetKey = 0 }: { siteKey: string; onToken: (token: string) => void; resetKey?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);

  useEffect(() => {
    callback.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey || !host.current) return;
    let active = true;
    let widgetId = "";
    loadTurnstile()
      .then((turnstile) => {
        if (!active || !host.current) return;
        host.current.innerHTML = "";
        widgetId = turnstile.render(host.current, {
          sitekey: siteKey,
          theme: "light",
          callback: (token) => { if (active) callback.current(token); },
          "expired-callback": () => { if (active) callback.current(""); },
          "error-callback": () => { if (active) callback.current(""); },
        });
      })
      .catch(() => callback.current(""));
    return () => {
      active = false;
      if (widgetId && window.turnstile) {
        try { window.turnstile.remove(widgetId); } catch { /* ignore */ }
      }
    };
  }, [siteKey, resetKey]);

  return <div ref={host} className="turnstile-host" aria-label="Cloudflare 人机验证" />;
}

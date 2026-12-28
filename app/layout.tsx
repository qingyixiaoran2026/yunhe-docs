import type { Metadata, Viewport } from "next";
import Script from "next/script";
import PwaRegister from "./PwaRegister";
import MessengerDock from "./MessengerDock";
import DesktopShell from "./DesktopShell";
import AppScrollbar from "./AppScrollbar";
import "./globals.css";
import "./lark-theme.css";
import "./desktop-shell.css";
import "./appearance.css";
import "./app-scrollbar.css";
import "./brand-logo.css";

export const metadata: Metadata = {
  title: "云合文档 · 团队协作空间",
  description:
    "在线文档、在线表格与团队文件管理，支持多人实时协作、评论、历史版本和权限控制。",
  applicationName: "云合文档",
  manifest: "/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    title: "云合文档",
    statusBarStyle: "default",
  },
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
    shortcut: "/favicon.svg",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f5f6f7",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <head>
        <Script
          id="yunhe-appearance-init"
          src="/appearance-init.js"
          strategy="beforeInteractive"
        />
      </head>
      <body className="antialiased">
        <PwaRegister />
        <DesktopShell />
        <AppScrollbar />
        <div id="app-content">{children}</div>
        <MessengerDock />
      </body>
    </html>
  );
}

import type { Metadata } from "next";
import AppSettingsClient from "./AppSettingsClient";
import "./app-settings.css";

export const metadata: Metadata = {
  title: "软件设置 · 云合文档",
  description: "自定义云合文档的主题外观、消息提醒和桌面工作区连接。",
};

export default function AppSettingsPage() {
  return <AppSettingsClient />;
}

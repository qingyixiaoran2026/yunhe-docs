import type { Metadata } from "next";
import SsoSettingsClient from "./SsoSettingsClient";

export const metadata: Metadata = {
  title: "SSO 设置 · 云合文档",
  description: "为工作空间配置企业 OIDC 单点登录。",
};

export default function SsoPage() {
  return <SsoSettingsClient />;
}

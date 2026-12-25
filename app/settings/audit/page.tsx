import type { Metadata } from "next";
import AuditClient from "./AuditClient";

export const metadata: Metadata = {
  title: "审计日志 · 云合文档",
  description: "查看工作空间的协作动态与账号安全事件，并导出审计日志。",
};

export default function AuditPage() {
  return <AuditClient />;
}

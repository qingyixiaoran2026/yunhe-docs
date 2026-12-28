import type { Metadata } from "next";
import AboutClient from "./AboutClient";

export const metadata: Metadata = {
  title: "关于云合文档",
  description: "云合文档的创作过程、项目介绍与 GitHub 仓库。",
};

export default function AboutPage() {
  return <AboutClient />;
}

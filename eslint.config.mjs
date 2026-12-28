import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    "dist/**",
    ".vinext/**",
    ".wrangler/**",
    ".sites-runtime/**",
    "outputs/**",
    "work/**",
    "release/**",
    ".desktop-test/**",
    "android/**",
    "ios/**",
  ]),
  {
    // 本项目运行在 Vinext (Vite + Cloudflare Workers) 环境，站内导航统一采用原生 <a> 与 location.assign，
    // 图片也直接走本地/R2 接口而不依赖 Next Image 优化服务端，避免无效告警或 Hook 冲突。
    rules: {
      "@next/next/no-html-link-for-pages": "off",
      "@next/next/no-location-assign-relative-destination": "off",
      "@next/next/no-img-element": "off",
    },
  },
  {
    files: ["desktop/**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
    },
  },
]);

export default eslintConfig;

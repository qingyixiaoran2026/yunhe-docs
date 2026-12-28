import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const outDir = path.join(process.cwd(), "assets", "icon-candidates");
fs.mkdirSync(outDir, { recursive: true });

const commonDefs = `
  <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%">
    <feDropShadow dx="0" dy="24" stdDeviation="28" flood-color="#0b1b3a" flood-opacity=".28"/>
  </filter>
  <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity=".48"/>
    <stop offset=".38" stop-color="#fff" stop-opacity=".08"/>
    <stop offset="1" stop-color="#fff" stop-opacity=".22"/>
  </linearGradient>
`;

function wrap(title, defs, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-label="${title}">
<defs>${commonDefs}${defs}</defs>
${body}
</svg>`;
}

const icons = [
  {
    id: "01-liuyun",
    name: "流云",
    description: "通透白云 · 蓝紫渐变",
    svg: wrap(
      "流云",
      `
      <linearGradient id="bg" x1="150" y1="100" x2="880" y2="930" gradientUnits="userSpaceOnUse">
        <stop stop-color="#0ea5e9"/><stop offset=".5" stop-color="#2563eb"/><stop offset="1" stop-color="#4338ca"/>
      </linearGradient>
      <linearGradient id="cloud" x1="230" y1="300" x2="840" y2="730" gradientUnits="userSpaceOnUse">
        <stop stop-color="#fff"/><stop offset=".55" stop-color="#eff9ff"/><stop offset="1" stop-color="#bae6fd"/>
      </linearGradient>
      <radialGradient id="glow" cx="0" cy="0" r="1" gradientTransform="translate(280 180) rotate(48) scale(760)">
        <stop stop-color="#fff" stop-opacity=".34"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
      `,
      `
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#glow)"/>
      <rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="url(#sheen)" stroke-width="12"/>
      <g filter="url(#shadow)">
        <rect x="240" y="500" width="560" height="190" rx="95" fill="url(#cloud)"/>
        <circle cx="365" cy="520" r="132" fill="url(#cloud)"/>
        <circle cx="512" cy="438" r="170" fill="url(#cloud)"/>
        <circle cx="672" cy="522" r="138" fill="url(#cloud)"/>
      </g>
      <path d="M328 606c20-78 90-135 174-135 77 0 144 47 170 114" fill="none" stroke="#60a5fa" stroke-opacity=".72" stroke-width="34" stroke-linecap="round"/>
      <path d="M357 648c47 30 101 45 157 45 95 0 178-45 233-116" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="26" stroke-linecap="round"/>
      <circle cx="404" cy="417" r="30" fill="#fff" fill-opacity=".54"/>
      <circle cx="648" cy="326" r="20" fill="#fff" fill-opacity=".34"/>`
    ),
  },
  {
    id: "02-moyun",
    name: "墨云",
    description: "深色极光 · 线性云",
    svg: wrap(
      "墨云",
      `
      <linearGradient id="bg" x1="130" y1="80" x2="900" y2="950" gradientUnits="userSpaceOnUse">
        <stop stop-color="#0f172a"/><stop offset=".52" stop-color="#172554"/><stop offset="1" stop-color="#0e7490"/>
      </linearGradient>
      <linearGradient id="aurora" x1="220" y1="310" x2="840" y2="700" gradientUnits="userSpaceOnUse">
        <stop stop-color="#60a5fa"/><stop offset=".48" stop-color="#67e8f9"/><stop offset="1" stop-color="#5eead4"/>
      </linearGradient>
      <radialGradient id="edge" cx="0" cy="0" r="1" gradientTransform="translate(290 160) rotate(46) scale(760)">
        <stop stop-color="#93c5fd" stop-opacity=".34"/><stop offset="1" stop-color="#93c5fd" stop-opacity="0"/>
      </radialGradient>
      `,
      `
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#edge)"/>
      <rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="url(#sheen)" stroke-width="12"/>
      <g filter="url(#shadow)">
        <path d="M306 706h446c82 0 148-62 148-140 0-77-62-140-140-140-24 0-47 6-68 17-39-103-139-174-251-174-125 0-229 89-249 207-65 13-113 69-113 136 0 52 28 94 72 117 42 23 92 17 155-23Z" fill="none" stroke="url(#aurora)" stroke-width="76" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <path d="M372 620c31-84 105-139 191-139 86 0 158 54 190 136" fill="none" stroke="#fff" stroke-opacity=".86" stroke-width="34" stroke-linecap="round"/>
      <circle cx="668" cy="430" r="23" fill="#a5f3fc"/>`
    ),
  },
  {
    id: "03-dieyun",
    name: "叠云",
    description: "双云相叠 · 协作感",
    svg: wrap(
      "叠云",
      `
      <linearGradient id="bg" x1="120" y1="90" x2="900" y2="930" gradientUnits="userSpaceOnUse">
        <stop stop-color="#1e40af"/><stop offset=".55" stop-color="#2563eb"/><stop offset="1" stop-color="#0e7490"/>
      </linearGradient>
      <linearGradient id="backCloud" x1="220" y1="330" x2="700" y2="650" gradientUnits="userSpaceOnUse">
        <stop stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#93c5fd" stop-opacity=".48"/>
      </linearGradient>
      <linearGradient id="frontCloud" x1="390" y1="390" x2="900" y2="780" gradientUnits="userSpaceOnUse">
        <stop stop-color="#fff"/><stop offset=".62" stop-color="#e0f2fe"/><stop offset="1" stop-color="#7dd3fc"/>
      </linearGradient>
      <radialGradient id="bloom" cx="0" cy="0" r="1" gradientTransform="translate(520 520) rotate(45) scale(300)">
        <stop stop-color="#fff" stop-opacity=".42"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
      `,
      `
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>
      <rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="url(#sheen)" stroke-width="12"/>
      <circle cx="520" cy="520" r="300" fill="url(#bloom)"/>
      <g filter="url(#shadow)" opacity=".86">
        <rect x="190" y="390" width="430" height="200" rx="100" fill="url(#backCloud)"/>
        <circle cx="315" cy="410" r="126" fill="url(#backCloud)"/>
        <circle cx="452" cy="350" r="148" fill="url(#backCloud)"/>
        <circle cx="535" cy="430" r="106" fill="url(#backCloud)"/>
      </g>
      <g filter="url(#shadow)">
        <rect x="392" y="500" width="440" height="210" rx="105" fill="url(#frontCloud)"/>
        <circle cx="520" cy="520" r="138" fill="url(#frontCloud)"/>
        <circle cx="670" cy="444" r="160" fill="url(#frontCloud)"/>
        <circle cx="748" cy="544" r="110" fill="url(#frontCloud)"/>
      </g>
      <path d="M487 633c39-37 89-57 150-57 66 0 125 24 169 67" fill="none" stroke="#38bdf8" stroke-opacity=".55" stroke-width="28" stroke-linecap="round"/>
      <circle cx="471" cy="431" r="26" fill="#fff" fill-opacity=".46"/>`
    ),
  },
  {
    id: "04-yunhuan",
    name: "云环",
    description: "冰白底 · 渐变线框",
    svg: wrap(
      "云环",
      `
      <linearGradient id="bg" x1="120" y1="90" x2="900" y2="930" gradientUnits="userSpaceOnUse">
        <stop stop-color="#fff"/><stop offset=".5" stop-color="#e6f1ff"/><stop offset="1" stop-color="#bfdbfe"/>
      </linearGradient>
      <linearGradient id="ring" x1="250" y1="330" x2="800" y2="710" gradientUnits="userSpaceOnUse">
        <stop stop-color="#1d4ed8"/><stop offset=".52" stop-color="#2563eb"/><stop offset="1" stop-color="#06b6d4"/>
      </linearGradient>
      <radialGradient id="light" cx="0" cy="0" r="1" gradientTransform="translate(340 260) rotate(50) scale(600)">
        <stop stop-color="#fff" stop-opacity=".96"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
      </radialGradient>
      `,
      `
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#light)"/>
      <rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="#fff" stroke-opacity=".92" stroke-width="12"/>
      <g filter="url(#shadow)">
        <path d="M300 692h454c74 0 134-56 134-127 0-69-55-126-124-128-35-102-133-174-248-174-127 0-232 91-251 211-54 15-93 64-93 122 0 55 30 96 128 96Z" fill="none" stroke="url(#ring)" stroke-width="72" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <path d="M394 556c32-51 83-81 144-81 62 0 117 29 151 78" fill="none" stroke="#60a5fa" stroke-opacity=".68" stroke-width="30" stroke-linecap="round"/>
      <circle cx="720" cy="386" r="20" fill="#38bdf8" fill-opacity=".72"/>`
    ),
  },
  {
    id: "05-qinglan",
    name: "青岚",
    description: "松石青 · 柔光云",
    svg: wrap(
      "青岚",
      `
      <linearGradient id="bg" x1="130" y1="80" x2="900" y2="940" gradientUnits="userSpaceOnUse">
        <stop stop-color="#0d9488"/><stop offset=".48" stop-color="#0891b2"/><stop offset="1" stop-color="#2563eb"/>
      </linearGradient>
      <linearGradient id="mist" x1="230" y1="300" x2="820" y2="700" gradientUnits="userSpaceOnUse">
        <stop stop-color="#fff"/><stop offset=".58" stop-color="#ecfeff"/><stop offset="1" stop-color="#99f6e4"/>
      </linearGradient>
      <radialGradient id="glow" cx="0" cy="0" r="1" gradientTransform="translate(300 190) rotate(48) scale(760)">
        <stop stop-color="#ccfbf1" stop-opacity=".46"/><stop offset="1" stop-color="#ccfbf1" stop-opacity="0"/>
      </radialGradient>
      `,
      `
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#glow)"/>
      <rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="url(#sheen)" stroke-width="12"/>
      <g filter="url(#shadow)">
        <rect x="238" y="500" width="556" height="190" rx="95" fill="url(#mist)"/>
        <circle cx="365" cy="520" r="132" fill="url(#mist)"/>
        <circle cx="512" cy="438" r="170" fill="url(#mist)"/>
        <circle cx="670" cy="522" r="138" fill="url(#mist)"/>
      </g>
      <path d="M310 584c53-66 132-106 220-106 101 0 191 52 243 132" fill="none" stroke="#14b8a6" stroke-opacity=".54" stroke-width="34" stroke-linecap="round"/>
      <path d="M326 650c81 35 164 43 249 23 80-19 146-62 197-126" fill="none" stroke="#fff" stroke-opacity=".92" stroke-width="26" stroke-linecap="round"/>
      <circle cx="420" cy="417" r="31" fill="#fff" fill-opacity=".58"/>
      <circle cx="666" cy="329" r="20" fill="#fff" fill-opacity=".4"/>`
    ),
  },
  {
    id: "06-yunpo",
    name: "云珀",
    description: "深墨蓝 · 琥珀金云",
    svg: wrap(
      "云珀",
      `
      <linearGradient id="bg" x1="130" y1="80" x2="900" y2="950" gradientUnits="userSpaceOnUse">
        <stop stop-color="#0b1f3a"/><stop offset=".56" stop-color="#123b5e"/><stop offset="1" stop-color="#164e63"/>
      </linearGradient>
      <linearGradient id="amber" x1="260" y1="300" x2="810" y2="710" gradientUnits="userSpaceOnUse">
        <stop stop-color="#fff7d6"/><stop offset=".42" stop-color="#ffe08a"/><stop offset="1" stop-color="#f6a723"/>
      </linearGradient>
      <radialGradient id="halo" cx="0" cy="0" r="1" gradientTransform="translate(360 330) rotate(50) scale(520)">
        <stop stop-color="#fde68a" stop-opacity=".3"/><stop offset="1" stop-color="#fde68a" stop-opacity="0"/>
      </radialGradient>
      `,
      `
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>
      <rect x="32" y="32" width="960" height="960" rx="232" fill="url(#halo)"/>
      <rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="url(#sheen)" stroke-width="12"/>
      <g filter="url(#shadow)">
        <rect x="250" y="500" width="540" height="188" rx="94" fill="url(#amber)"/>
        <circle cx="370" cy="522" r="132" fill="url(#amber)"/>
        <circle cx="510" cy="438" r="168" fill="url(#amber)"/>
        <circle cx="670" cy="520" r="138" fill="url(#amber)"/>
      </g>
      <path d="M340 614c25-79 96-135 178-135 78 0 146 48 172 116" fill="none" stroke="#d97706" stroke-opacity=".42" stroke-width="32" stroke-linecap="round"/>
      <path d="M351 649c51 30 106 43 164 39 89-6 164-48 212-114" fill="none" stroke="#fff8db" stroke-opacity=".82" stroke-width="25" stroke-linecap="round"/>
      <circle cx="410" cy="418" r="30" fill="#fff" fill-opacity=".52"/>
      <circle cx="650" cy="328" r="19" fill="#fff" fill-opacity=".34"/>`
    ),
  },
];

const oldIds = [
  "01-yunjian",
  "02-liuyun",
  "03-heliu",
  "04-moyun",
  "05-zheye",
  "06-hebi",
];
for (const id of oldIds) {
  for (const ext of [".svg", ".png"]) {
    const oldPath = path.join(outDir, id + ext);
    if (fs.existsSync(oldPath)) fs.rmSync(oldPath);
  }
}

for (const icon of icons) {
  const svgPath = path.join(outDir, icon.id + ".svg");
  const pngPath = path.join(outDir, icon.id + ".png");
  fs.writeFileSync(svgPath, icon.svg, "utf8");
  await sharp(Buffer.from(icon.svg)).resize(512, 512).png().toFile(pngPath);
}

const sheetWidth = 1680;
const sheetHeight = 1220;
const cardWidth = 500;
const cardHeight = 520;
const sheetCards = icons
  .map((icon, index) => {
    const col = index % 3;
    const row = Math.floor(index / 3);
    const x = 70 + col * (cardWidth + 35);
    const y = 138 + row * (cardHeight + 32);
    return `
      <g>
        <rect x="${x}" y="${y}" width="${cardWidth}" height="${cardHeight}" rx="36" fill="#ffffff" fill-opacity=".76" stroke="#ffffff" stroke-width="3"/>
        <image href="data:image/svg+xml;base64,${Buffer.from(icon.svg).toString(
          "base64"
        )}" x="${x + 94}" y="${y + 28}" width="312" height="312"/>
        <text x="${x + 250}" y="${
      y + 390
    }" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="34" font-weight="700" fill="#14213d">方案 ${
      index + 1
    } · ${icon.name}</text>
        <text x="${x + 250}" y="${
      y + 438
    }" text-anchor="middle" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="22" fill="#64748b">${
      icon.description
    }</text>
      </g>`;
  })
  .join("");

const sheetSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${sheetWidth}" height="${sheetHeight}" viewBox="0 0 ${sheetWidth} ${sheetHeight}">
  <defs>
    <linearGradient id="sheetBg" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="#e9f2ff"/><stop offset=".45" stop-color="#f5f8ff"/><stop offset="1" stop-color="#e8f7f1"/>
    </linearGradient>
    <filter id="blur"><feGaussianBlur stdDeviation="44"/></filter>
  </defs>
  <rect width="${sheetWidth}" height="${sheetHeight}" fill="url(#sheetBg)"/>
  <circle cx="180" cy="90" r="210" fill="#93c5fd" fill-opacity=".28" filter="url(#blur)"/>
  <circle cx="1480" cy="1050" r="250" fill="#6ee7b7" fill-opacity=".22" filter="url(#blur)"/>
  <text x="70" y="76" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="44" font-weight="700" fill="#15213a">云合文档 · 纯云朵图标候选</text>
  <text x="72" y="116" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="22" fill="#65758b">六套方案都只保留云朵意象，不加入文档或字母；请选择一个编号</text>
  ${sheetCards}
</svg>`;

fs.writeFileSync(path.join(outDir, "contact-sheet.svg"), sheetSvg, "utf8");
await sharp(Buffer.from(sheetSvg))
  .png()
  .toFile(path.join(outDir, "contact-sheet.png"));
console.log(
  "Generated " + icons.length + " cloud icon candidates in " + outDir
);

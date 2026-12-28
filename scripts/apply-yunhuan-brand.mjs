import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const sourceSvg = fs
  .readFileSync(
    path.join(root, "assets/icon-candidates/04-yunhuan.svg"),
    "utf8"
  )
  .trim();
const svgBuffer = Buffer.from(sourceSvg);

const fullBleedSvg = sourceSvg
  .replace(
    '<rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>',
    '<rect x="0" y="0" width="1024" height="1024" fill="url(#bg)"/>'
  )
  .replace(
    '<rect x="32" y="32" width="960" height="960" rx="232" fill="url(#light)"/>',
    '<rect x="0" y="0" width="1024" height="1024" fill="url(#light)"/>'
  )
  .replace(
    '<rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="#fff" stroke-opacity=".92" stroke-width="12"/>',
    ""
  );

const foregroundSvg = sourceSvg
  .replace(
    '<rect x="32" y="32" width="960" height="960" rx="232" fill="url(#bg)"/>',
    ""
  )
  .replace(
    '<rect x="32" y="32" width="960" height="960" rx="232" fill="url(#light)"/>',
    ""
  )
  .replace(
    '<rect x="55" y="55" width="914" height="914" rx="212" fill="none" stroke="#fff" stroke-opacity=".92" stroke-width="12"/>',
    ""
  );

const master = await sharp(svgBuffer).resize(1024, 1024).png().toBuffer();
const fullBleed = await sharp(Buffer.from(fullBleedSvg))
  .resize(1024, 1024)
  .flatten({ background: "#e6f1ff" })
  .png()
  .toBuffer();

async function pngFrom(input, size) {
  return sharp(input).resize(size, size, { fit: "fill" }).png().toBuffer();
}

function write(relative, data) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
}

function buildIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const directory = Buffer.alloc(16 * entries.length);
  let offset = 6 + directory.length;
  entries.forEach((entry, index) => {
    const base = index * 16;
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base);
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, base + 1);
    directory.writeUInt8(0, base + 2);
    directory.writeUInt8(0, base + 3);
    directory.writeUInt16LE(1, base + 4);
    directory.writeUInt16LE(32, base + 6);
    directory.writeUInt32LE(entry.data.length, base + 8);
    directory.writeUInt32LE(offset, base + 12);
    offset += entry.data.length;
  });
  return Buffer.concat([
    header,
    directory,
    ...entries.map((entry) => entry.data),
  ]);
}

function buildIcns(chunks) {
  const parts = chunks.map((chunk) => {
    const header = Buffer.alloc(8);
    header.write(chunk.type, 0, 4, "ascii");
    header.writeUInt32BE(chunk.data.length + 8, 4);
    return Buffer.concat([header, chunk.data]);
  });
  const header = Buffer.alloc(8);
  header.write("icns", 0, 4, "ascii");
  header.writeUInt32BE(
    8 + parts.reduce((sum, part) => sum + part.length, 0),
    4
  );
  return Buffer.concat([header, ...parts]);
}

write("assets/logo.png", master);
write("build/icon.png", master);
write("public/favicon.svg", sourceSvg + "\n");
write("public/about/app-icon.png", master);
write("mobile/www/assets/app-icon.png", master);

const buildSizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
for (const size of buildSizes)
  write(
    "build/icons/" + size + "x" + size + ".png",
    await pngFrom(master, size)
  );

for (const [relative, size] of [
  ["public/icons/favicon-32.png", 32],
  ["public/icons/icon-192.png", 192],
  ["public/icons/icon-512.png", 512],
])
  write(relative, await pngFrom(master, size));

write("public/icons/apple-touch-icon.png", await pngFrom(fullBleed, 180));
write("public/icons/icon-maskable-512.png", await pngFrom(fullBleed, 512));

const icoEntries = [];
for (const size of [16, 24, 32, 48, 64, 128, 256])
  icoEntries.push({ size, data: await pngFrom(master, size) });
write("build/icon.ico", buildIco(icoEntries));

const icnsSizes = [
  ["icp4", 16],
  ["icp5", 32],
  ["icp6", 64],
  ["ic07", 128],
  ["ic08", 256],
  ["ic09", 512],
  ["ic10", 1024],
  ["ic11", 32],
  ["ic12", 64],
  ["ic13", 256],
  ["ic14", 512],
];
const icnsChunks = [];
for (const [type, size] of icnsSizes)
  icnsChunks.push({ type, data: await pngFrom(master, size) });
write("build/icon.icns", buildIcns(icnsChunks));

write(
  "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png",
  await pngFrom(fullBleed, 1024)
);

async function walk(dir, filter, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, filter, out);
    else if (filter(full)) out.push(full);
  }
  return out;
}

const androidRes = path.join(root, "android/app/src/main/res");
for (const file of await walk(androidRes, (name) =>
  /mipmap-[^/\\]+[\\/]ic_launcher(_round)?\.png$/i.test(name)
)) {
  const meta = await sharp(file).metadata();
  const size = meta.width || 192;
  const round = /ic_launcher_round\.png$/i.test(file);
  let buffer;
  if (round) {
    const mask = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
        size +
        '" height="' +
        size +
        '"><circle cx="' +
        size / 2 +
        '" cy="' +
        size / 2 +
        '" r="' +
        size / 2 +
        '" fill="#fff"/></svg>'
    );
    buffer = await sharp(fullBleed)
      .resize(size, size)
      .composite([{ input: mask, blend: "dest-in" }])
      .png()
      .toBuffer();
  } else {
    buffer = await pngFrom(master, size);
  }
  fs.writeFileSync(file, buffer);
}

for (const file of await walk(androidRes, (name) =>
  /mipmap-[^/\\]+[\\/]ic_launcher_foreground\.png$/i.test(name)
)) {
  const meta = await sharp(file).metadata();
  const size = meta.width || 432;
  fs.writeFileSync(
    file,
    await sharp(Buffer.from(foregroundSvg))
      .resize(size, size, { fit: "fill" })
      .png()
      .toBuffer()
  );
}

for (const file of await walk(androidRes, (name) =>
  /mipmap-[^/\\]+[\\/]ic_launcher_background\.png$/i.test(name)
)) {
  const meta = await sharp(file).metadata();
  fs.writeFileSync(file, await pngFrom(fullBleed, meta.width || 432));
}

async function createSplash(file, dark) {
  const meta = await sharp(file).metadata();
  const width = meta.width || 1280;
  const height = meta.height || 1920;
  const iconSize = Math.max(
    112,
    Math.min(360, Math.round(Math.min(width, height) * 0.28))
  );
  const icon = await pngFrom(master, iconSize);
  const background = dark ? "#0f172a" : "#f3f7ff";
  const output = await sharp({
    create: {
      width,
      height,
      channels: 4,
      background,
    },
  })
    .composite([
      {
        input: icon,
        left: Math.round((width - iconSize) / 2),
        top: Math.round((height - iconSize) / 2),
      },
    ])
    .png()
    .toBuffer();
  fs.writeFileSync(file, output);
}

for (const file of await walk(androidRes, (name) =>
  /(?:^|[\\/])splash\.png$/i.test(name)
))
  await createSplash(file, /night/i.test(file));

const iosSplash = path.join(
  root,
  "ios/App/App/Assets.xcassets/Splash.imageset"
);
for (const file of await walk(iosSplash, (name) => /\.png$/i.test(name)))
  await createSplash(file, /dark/i.test(file));

console.log("Yunhuan brand assets applied.");

// Renders every icon set from the SVG masters in assets/brand/svg.
// Usage: cd tools/icons && npm install && node generate.mjs
import sharp from 'sharp';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SVG = join(ROOT, 'assets/brand/svg');
const OUT = join(ROOT, 'assets');
const WEB_PUBLIC = join(ROOT, 'web/public');

const src = {
  icon: await readFile(join(SVG, 'trinity-icon.svg')),
  mark: await readFile(join(SVG, 'trinity-mark.svg')),
  bleed: await readFile(join(SVG, 'trinity-icon-fullbleed.svg')),
  mono: await readFile(join(SVG, 'trinity-mono.svg')),
};

async function png(svg, size, file, { bg, pad = 0, flatten } = {}) {
  await mkdir(dirname(file), { recursive: true });
  const inner = Math.round(size * (1 - pad * 2));
  let img = sharp(svg, { density: Math.max(72, Math.ceil((72 * inner) / 500) * 2) }).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } });
  if (pad) {
    const off = Math.floor((size - inner) / 2);
    img = sharp(await img.png().toBuffer()).extend({ top: off, left: off, bottom: size - inner - off, right: size - inner - off, background: bg ?? { r: 0, g: 0, b: 0, alpha: 0 } });
  }
  if (flatten) img = img.flatten({ background: flatten });
  const buf = await img.png({ compressionLevel: 9 }).toBuffer();
  await writeFile(file, buf);
  return buf;
}

// ICO / ICNS are simple containers of PNG frames.
function ico(frames) {
  const head = Buffer.alloc(6 + 16 * frames.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(frames.length, 4);
  let offset = head.length;
  frames.forEach(({ size, buf }, i) => {
    const e = 6 + i * 16;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(buf.length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += buf.length;
  });
  return Buffer.concat([head, ...frames.map((f) => f.buf)]);
}
function icns(entries) {
  const chunks = entries.map(({ type, buf }) => {
    const h = Buffer.alloc(8); h.write(type, 0, 'ascii'); h.writeUInt32BE(buf.length + 8, 4);
    return Buffer.concat([h, buf]);
  });
  const total = chunks.reduce((n, c) => n + c.length, 8);
  const h = Buffer.alloc(8); h.write('icns', 0, 'ascii'); h.writeUInt32BE(total, 4);
  return Buffer.concat([h, ...chunks]);
}

const render = (svg, size, opts) => png(svg, size, join(OUT, '.tmp', `${size}-${Math.random()}.png`), opts);

// ---------- brand: plain PNG / JPG / WEBP exports ----------
for (const s of [16, 32, 48, 64, 128, 256, 512, 1024]) {
  await png(src.icon, s, join(OUT, 'brand/png', `trinity-icon-${s}.png`));
  await png(src.mark, s, join(OUT, 'brand/png', `trinity-mark-${s}.png`));
}
for (const s of [256, 512, 1024]) {
  const b = await png(src.bleed, s, join(OUT, 'brand/png', `trinity-icon-square-${s}.png`));
  await mkdir(join(OUT, 'brand/jpg'), { recursive: true });
  await sharp(b).jpeg({ quality: 92, mozjpeg: true }).toFile(join(OUT, 'brand/jpg', `trinity-icon-${s}.jpg`));
  await sharp(b).webp({ quality: 92 }).toFile(join(OUT, 'brand/png', `trinity-icon-square-${s}.webp`));
}
{
  const logo = await readFile(join(SVG, 'trinity-logo.svg'));
  await sharp(logo, { density: 144 }).png().toFile(join(OUT, 'brand/png', 'trinity-logo.png'));
  await sharp(logo, { density: 144 }).flatten({ background: '#000' }).jpeg({ quality: 92 }).toFile(join(OUT, 'brand/jpg', 'trinity-logo.jpg'));
}

// ---------- original artwork, cropped to the tile ----------
{
  const orig = join(OUT, 'first-icon/TrinityIcon.jpeg');
  await mkdir(join(OUT, 'brand/original'), { recursive: true });
  const crop = sharp(orig).extract({ left: 152, top: 152, width: 720, height: 720 });
  await crop.clone().jpeg({ quality: 95 }).toFile(join(OUT, 'brand/original/TrinityIcon-cropped.jpg'));
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="720"><rect x="6" y="6" width="708" height="708" rx="150" fill="#fff"/></svg>`);
  await crop.clone().ensureAlpha().composite([{ input: mask, blend: 'dest-in' }]).png().toFile(join(OUT, 'brand/original/TrinityIcon-cropped.png'));
}

// ---------- web ----------
const web = join(OUT, 'icons/web');
const fav = [];
for (const s of [16, 32, 48]) fav.push({ size: s, buf: await png(src.icon, s, join(web, `favicon-${s}x${s}.png`)) });
await writeFile(join(web, 'favicon.ico'), ico(fav));
await copyFile(join(SVG, 'trinity-icon.svg'), join(web, 'favicon.svg'));
await copyFile(join(SVG, 'trinity-mono.svg'), join(web, 'safari-pinned-tab.svg'));
await png(src.bleed, 180, join(web, 'apple-touch-icon.png'));
await png(src.icon, 192, join(web, 'icon-192.png'));
await png(src.icon, 512, join(web, 'icon-512.png'));
await png(src.bleed, 192, join(web, 'icon-maskable-192.png'));
await png(src.bleed, 512, join(web, 'icon-maskable-512.png'));
await png(src.icon, 150, join(web, 'mstile-150x150.png'), { pad: 0.18 });
await writeFile(join(web, 'site.webmanifest'), JSON.stringify({
  name: 'Trinity', short_name: 'Trinity', description: 'Docker manager and homelab dashboard',
  start_url: '/', display: 'standalone', background_color: '#000000', theme_color: '#000000',
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
    { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
  ],
}, null, 2));
await writeFile(join(web, 'browserconfig.xml'), `<?xml version="1.0" encoding="utf-8"?>
<browserconfig><msapplication><tile><square150x150logo src="/mstile-150x150.png"/><TileColor>#000000</TileColor></tile></msapplication></browserconfig>
`);
await writeFile(join(web, 'head-snippet.html'), `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="mask-icon" href="/safari-pinned-tab.svg" color="#000000">
<link rel="manifest" href="/site.webmanifest">
<meta name="msapplication-config" content="/browserconfig.xml">
<meta name="theme-color" content="#000000">
`);

// ---------- android ----------
const android = join(OUT, 'icons/android');
const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(dens)) {
  const dir = join(android, `mipmap-${d}`);
  await png(src.bleed, 48 * k, join(dir, 'ic_launcher.png'));
  const roundMask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${48 * k}" height="${48 * k}"><circle cx="${24 * k}" cy="${24 * k}" r="${24 * k}" fill="#fff"/></svg>`);
  const sq = await render(src.bleed, 48 * k);
  await sharp(sq).composite([{ input: roundMask, blend: 'dest-in' }]).png().toFile(join(dir, 'ic_launcher_round.png'));
  // adaptive icon layers: 108dp canvas, artwork in the inner 66dp safe zone
  await png(src.mark, 108 * k, join(dir, 'ic_launcher_foreground.png'), { pad: 0.24 });
  await png(src.mono, 108 * k, join(dir, 'ic_launcher_monochrome.png'), { pad: 0.24 });
}
await mkdir(join(android, 'mipmap-anydpi-v26'), { recursive: true });
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`;
await writeFile(join(android, 'mipmap-anydpi-v26/ic_launcher.xml'), adaptive);
await writeFile(join(android, 'mipmap-anydpi-v26/ic_launcher_round.xml'), adaptive);
await mkdir(join(android, 'values'), { recursive: true });
await writeFile(join(android, 'values/ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources><color name="ic_launcher_background">#000000</color></resources>
`);
await png(src.bleed, 512, join(android, 'playstore-icon-512.png'));

// ---------- apple (iOS / iPadOS / macOS) ----------
const apple = join(OUT, 'icons/apple');
const set = join(apple, 'AppIcon.appiconset');
const ios = [
  ['iphone', 20, [2, 3]], ['iphone', 29, [2, 3]], ['iphone', 40, [2, 3]], ['iphone', 60, [2, 3]],
  ['ipad', 20, [1, 2]], ['ipad', 29, [1, 2]], ['ipad', 40, [1, 2]], ['ipad', 76, [1, 2]], ['ipad', 83.5, [2]],
  ['ios-marketing', 1024, [1]],
];
const images = [];
for (const [idiom, pt, scales] of ios) {
  for (const sc of scales) {
    const px = Math.round(pt * sc);
    const name = `icon-${px}.png`;
    await png(src.bleed, px, join(set, name), { flatten: '#000' }); // App Store icons must not have alpha
    images.push({ idiom, size: `${pt}x${pt}`, scale: `${sc}x`, filename: name });
  }
}
await writeFile(join(set, 'Contents.json'), JSON.stringify({ images, info: { version: 1, author: 'trinity' } }, null, 2));
// macOS uses its own rounded tile with ~10% transparent margin
const mac = [];
for (const [type, s] of [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]]) {
  mac.push({ type, buf: await render(src.icon, s, { pad: s >= 128 ? 0.1 : 0.04 }) });
}
await writeFile(join(apple, 'Trinity.icns'), icns(mac));
await png(src.bleed, 180, join(apple, 'apple-touch-icon-180.png'));

// ---------- windows ----------
const win = join(OUT, 'icons/windows');
const wf = [];
for (const s of [16, 24, 32, 48, 64, 128, 256]) wf.push({ size: s, buf: await render(src.icon, s) });
await mkdir(win, { recursive: true });
await writeFile(join(win, 'Trinity.ico'), ico(wf));
for (const [name, w, h, pad] of [
  ['Square44x44Logo.png', 44, 44, 0], ['Square71x71Logo.png', 71, 71, 0.12], ['Square150x150Logo.png', 150, 150, 0.2],
  ['Square310x310Logo.png', 310, 310, 0.2], ['StoreLogo.png', 50, 50, 0],
]) await png(src.mark, w, join(win, name), { pad });
{
  const markBuf = await render(src.mark, 110);
  await sharp({ create: { width: 310, height: 150, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: markBuf, left: 100, top: 20 }]).png().toFile(join(win, 'Wide310x150Logo.png'));
}

// ---------- web app public folder ----------
await mkdir(WEB_PUBLIC, { recursive: true });
for (const f of ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png', 'safari-pinned-tab.svg', 'site.webmanifest', 'mstile-150x150.png', 'browserconfig.xml'])
  await copyFile(join(web, f), join(WEB_PUBLIC, f));
await copyFile(join(SVG, 'trinity-mark.svg'), join(WEB_PUBLIC, 'trinity-mark.svg'));

const { rm } = await import('node:fs/promises');
await rm(join(OUT, '.tmp'), { recursive: true, force: true });
console.log('icons generated');

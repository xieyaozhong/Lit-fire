// 主畫面圖示用的火：用網站自己的火環與火焰引擎，把二十八種火各拍一張，壓成 flame-pictures.bin。
// 伺服器（flame-icon.js）再依目前的火（種類、變體顏色、融合）做出 PNG 圖示。
//
// 用法：先 node server.js，再
//   PLAYWRIGHT=/路徑/playwright/index.mjs CHROME=/usr/bin/google-chrome node tools/make-icons.mjs http://localhost:3000 [預覽圖.png]
//   加上 --only=wisp,iron 只重拍這幾種，其他沿用原本的照片。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = process.argv[2] || 'http://localhost:3000';
const preview = process.argv[3]?.startsWith('--') ? '' : process.argv[3];
const only = (process.argv.find((item) => item.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const SIZE = 400; // 每張照片的邊長
const RING = 0.78; // 火環直徑佔照片多少：四周留給 Android 的安全區，iPhone 用的時候會裁近一點
// 每種火拍第幾秒的樣子（和火譜不同：圖示很小，要挑火最飽滿的一刻）
const AT = {
  ember: 3.6, azure: 2.8, dream: 3.6, forest: 2.8, spark: 3.2, rainbow: 5.2, frost: 5.2,
  thunder: 2.8, tide: 2.6, moon: 4, phoenix: 2, heart: 3.6, echo: 4, 'blue-party': 2.4,
  dawn: 5.6, sakura: 5.2, galaxy: 2.4, dark: 2.8, 'pure-spark': 4.4, aurora: 1.6, flint: 2,
  wildfire: 2.9, wisp: 2.2, whirl: 1.4, iron: 0.95, sparkler: 6.4, lotus: 5.4, lantern: 5
};

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 500, height: 800 } });
await page.goto(url);
await page.waitForFunction(() => window.firePassCodex && window.firePassFluidFire?.supported);
const shots = await page.evaluate(async ({ SIZE, RING, AT, only }) => {
  document.getElementById('persistentFlameCanvas').remove();
  window.firePassHearth.engine = ''; // 停下畫面上的火，引擎借來拍照
  const { FLAMES } = window.firePassFlames;
  const fire = window.firePassFluidFire;
  const image = (src) => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
  const [iron, light] = await Promise.all([image('/ring-iron.webp'), image('/ring-light.webp')]);
  const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const css = (rgb, a = 1) => `rgba(${rgb.map(Math.round).join(',')},${a})`;
  const make = (size) => Object.assign(document.createElement('canvas'), { width: size, height: size });
  const N = SIZE * 2; // 先畫兩倍大再縮
  const ring = N * RING;
  const at = (N - ring) / 2;
  const out = {};
  for (const type of window.firePassCodex.order) {
    if (only.length && !only.includes(type)) {
      out[type] = null;
      continue;
    }
    const [, primary, secondary] = FLAMES[type][2].map(hex);
    const colors = { primary, secondary, light: primary.map((v) => Math.min(255, v + 80)), dark: secondary.map((v) => Math.max(0, v - 45)) };
    const flame = make(Math.round(ring * 1.04));
    const f = flame.getContext('2d');
    fire.reset();
    fire.quality = 1;
    const last = Math.round(AT[type] * 60);
    for (let i = 1; i <= last; i += 1) {
      const size = flame.width;
      f.clearRect(0, 0, size, size);
      const radius = size / 2.6;
      fire.draw(type, f, { cx: size / 2, cy: size / 2, radius, baseY: size / 2 + radius * 0.6, width: size, height: size, dpr: 1, time: 5000 + (i * 1000) / 60, variant: '', colors, skipRender: i !== last });
      if (i % 30 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const big = make(N);
    const c = big.getContext('2d');
    // 夜色：被火映著一點顏色，四角沉下去
    c.fillStyle = '#070506';
    c.fillRect(0, 0, N, N);
    let g = c.createRadialGradient(N / 2, N * 0.52, 0, N / 2, N * 0.52, N * 0.74);
    g.addColorStop(0, css(primary, 0.34));
    g.addColorStop(0.55, css(secondary, 0.17));
    g.addColorStop(1, css(secondary, 0.03));
    c.fillStyle = g;
    c.fillRect(0, 0, N, N);
    // 環裡的深處
    const inside = ring * (0.5 - 0.094);
    g = c.createRadialGradient(N / 2, at + ring * 0.78, 0, N / 2, at + ring * 0.78, inside * 1.5);
    g.addColorStop(0, '#171112');
    g.addColorStop(0.58, '#0a0708');
    g.addColorStop(1, '#060405');
    c.fillStyle = g;
    c.beginPath();
    c.arc(N / 2, N / 2, inside, 0, Math.PI * 2);
    c.fill();
    // 鐵環，與火照在鐵上的光
    const box = [at - ring * 0.04, at - ring * 0.04, ring * 1.08, ring * 1.08];
    c.drawImage(iron, ...box);
    const lit = make(N);
    const l = lit.getContext('2d');
    l.drawImage(light, ...box);
    l.globalCompositeOperation = 'source-in';
    l.fillStyle = css(primary);
    l.fillRect(0, 0, N, N);
    l.globalCompositeOperation = 'source-atop';
    g = l.createRadialGradient(N / 2, at + ring * 0.6, 0, N / 2, at + ring * 0.6, ring * 0.62);
    g.addColorStop(0, css(colors.light, 0.9));
    g.addColorStop(1, css(colors.light, 0));
    l.fillStyle = g;
    l.fillRect(0, 0, N, N);
    c.drawImage(lit, 0, 0);
    c.drawImage(flame, at - ring * 0.02, at - ring * 0.02, ring * 1.04, ring * 1.04);
    const small = make(SIZE);
    const s = small.getContext('2d');
    s.imageSmoothingQuality = 'high';
    s.drawImage(big, 0, 0, SIZE, SIZE);
    const { data } = s.getImageData(0, 0, SIZE, SIZE);
    let text = '';
    for (let i = 0; i < data.length; i += 4) text += String.fromCharCode(data[i], data[i + 1], data[i + 2]);
    out[type] = [btoa(text), FLAMES[type][2].map((color) => color.slice(1).toLowerCase()).join('-')];
  }
  return out;
}, { SIZE, RING, AT, only });
await browser.close();

// 一張照片：每一列先記和左邊、上面的差（壓得比較小），再壓縮
const parts = [];
const items = {};
let offset = 0;
const file = path.join(root, 'flame-pictures.bin');
const old = only.length ? fs.readFileSync(file) : null;
const oldHead = old && JSON.parse(old.subarray(4, 4 + old.readUInt32LE(0)));
for (const [type, shot] of Object.entries(shots)) {
  if (!shot) {
    const [from, long, palette] = oldHead.items[type];
    const start = 4 + old.readUInt32LE(0) + from;
    items[type] = [offset, long, palette];
    offset += long;
    parts.push(old.subarray(start, start + long));
    continue;
  }
  const [text, palette] = shot;
  const rgb = Buffer.from(text, 'base64');
  const flat = Buffer.alloc(rgb.length);
  const row = SIZE * 3;
  for (let i = 0; i < rgb.length; i += 1) {
    const left = i % row >= 3 ? rgb[i - 3] : 0;
    const up = i >= row ? rgb[i - row] : 0;
    flat[i] = (rgb[i] - ((left + up) >> 1)) & 255;
  }
  const packed = zlib.deflateRawSync(flat, { level: 9, memLevel: 9 });
  items[type] = [offset, packed.length, palette];
  offset += packed.length;
  parts.push(packed);
  if (preview) (shots[type] = rgb);
}
const head = Buffer.from(JSON.stringify({ size: SIZE, ring: RING, items }));
const length = Buffer.alloc(4);
length.writeUInt32LE(head.length);
fs.writeFileSync(file, Buffer.concat([length, head, ...parts]));
console.log(file, Math.round(fs.statSync(file).size / 1024), 'KB');
if (preview) fs.writeFileSync(preview, Buffer.concat(Object.values(shots).filter(Boolean)));

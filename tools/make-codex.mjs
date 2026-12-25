// 火譜的圖：用網站自己的火焰引擎，把二十一種火各拍一張，拼成 public/codex-fires.webp（7 欄 × 3 列）。
//
// 用法：先 node server.js，再
//   PLAYWRIGHT=/路徑/playwright/index.mjs CHROME=/usr/bin/google-chrome node tools/make-codex.mjs http://localhost:3000
//   加上 --only=tide,dawn 只重拍這幾種，其他沿用原本的圖。
//   加上 --times 會輸出每種火在不同時間的樣子（codex-times.jpg），用來挑下面 AT 的秒數。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = process.argv[2] || 'http://localhost:3000';
const compare = process.argv.includes('--times');
const only = (process.argv.find((item) => item.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const CELL = compare ? 130 : 240;
// 每種火拍第幾秒的樣子
const AT = {
  ember: 3.6, azure: 3.6, dream: 4.9, forest: 4.6, spark: 3.6, rainbow: 3.6, frost: 3,
  thunder: 1.2, tide: 2.1, moon: 1.5, phoenix: 5.9, heart: 3.6, echo: 2.4, 'blue-party': 2.4,
  dawn: 6.6, sakura: 3.8, galaxy: 4.6, dark: 3.6, 'pure-spark': 6.35, aurora: 4.2, flint: 2.4
};
const TIMES = [1.6, 2.0, 2.4, 2.8, 3.2, 3.6, 4.0, 4.4, 4.8, 5.2];

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 500, height: 800 } });
await page.goto(url);
await page.waitForFunction(() => window.firePassCodex && window.firePassFluidFire?.supported);
const data = await page.evaluate(async ({ CELL, AT, TIMES, compare, only }) => {
  document.getElementById('persistentFlameCanvas').remove();
  window.firePassHearth.engine = ''; // 停下畫面上的火，引擎借來拍照
  const { FLAMES } = window.firePassFlames;
  const fire = window.firePassFluidFire;
  const order = window.firePassCodex.order;
  const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const columns = compare ? TIMES.length * 2 : 7;
  const shots = compare ? TIMES.length : 1;
  const sheet = document.createElement('canvas');
  sheet.width = columns * CELL;
  sheet.height = Math.ceil((order.length * shots) / columns) * CELL;
  const s = sheet.getContext('2d');
  s.fillStyle = '#0b090a';
  s.fillRect(0, 0, sheet.width, sheet.height);
  if (only.length) {
    const old = new Image();
    old.src = '/codex-fires.webp';
    await old.decode();
    s.drawImage(old, 0, 0);
  }
  const canvas = document.createElement('canvas');
  const size = Math.round((CELL * 2.6) / 2.04); // 只留環裡面的部分
  canvas.width = canvas.height = size * 2;
  const ctx = canvas.getContext('2d');
  let index = 0;
  for (const type of order) {
    if (only.length && !only.includes(type)) {
      index += 1;
      continue;
    }
    fire.reset();
    fire.quality = 1;
    const [, primary, secondary] = FLAMES[type][2].map(hex);
    const colors = { primary, secondary, light: primary.map((v) => Math.min(255, v + 80)), dark: secondary.map((v) => Math.max(0, v - 45)) };
    const marks = (compare ? TIMES : [AT[type]]).map((t) => Math.round(t * 60));
    for (let i = 1; i <= Math.max(...marks); i += 1) {
      const shot = marks.includes(i);
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.clearRect(0, 0, size, size);
      const radius = size / 2.6;
      fire.draw(type, ctx, { cx: size / 2, cy: size / 2, radius, baseY: size / 2 + radius * 0.6, width: size, height: size, dpr: 2, time: 5000 + (i * 1000) / 60, variant: '', colors, skipRender: !shot });
      if (shot) {
        const x = (index % columns) * CELL;
        const y = Math.floor(index / columns) * CELL;
        s.save();
        s.beginPath();
        s.rect(x, y, CELL, CELL);
        s.clip();
        s.fillStyle = '#0b090a'; // 只重拍一種的時候，底下還留著舊的那張
        s.fillRect(x, y, CELL, CELL);
        s.drawImage(canvas, x + (CELL - size) / 2, y + (CELL - size) / 2, size, size);
        if (compare) { s.fillStyle = '#fff'; s.font = '11px sans-serif'; s.fillText(`${type} ${(i / 60).toFixed(1)}`, x + 4, y + 12); }
        s.restore();
        index += 1;
      }
      if (i % 30 === 0) await new Promise((r) => setTimeout(r, 0));
    }
  }
  return sheet.toDataURL(compare ? 'image/jpeg' : 'image/webp', 0.86);
}, { CELL, AT, TIMES, compare, only });
const out = compare ? path.join(process.cwd(), 'codex-times.jpg') : path.join(root, 'public', 'codex-fires.webp');
fs.writeFileSync(out, Buffer.from(data.split(',')[1], 'base64'));
console.log(out, Math.round(fs.statSync(out).size / 1024), 'KB');
await browser.close();

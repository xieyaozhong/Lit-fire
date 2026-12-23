'use strict';

// 以純 Node.js（內建 zlib）繪製火焰 PNG 圖示，不需要任何第三方套件。
// 用於 PWA 安裝圖示（iPhone apple-touch-icon、Android manifest icons），
// 讓「加入主畫面」時的 App 圖示就是使用者目前那一把火的顏色。

const zlib = require('zlib');
const { Worker, isMainThread, parentPort } = require('worker_threads');

const DEFAULT_COLORS = ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b'];
const ALLOWED_SIZES = new Set([32, 48, 96, 144, 180, 192, 256, 512]);
const cache = new Map();
const CACHE_LIMIT = 240;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

function encodePng(width, height, rgb, compressed) {
  let idat = compressed;
  if (!idat) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y += 1) rgb.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
    idat = zlib.deflateSync(raw, { level: 9 });
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function hexToRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mix(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** 火焰半寬：上半部是尖細的火舌，下半部是圓潤的焰底。u = 0 為火尖、u = 1 為焰底。 */
function flameHalfWidth(u, maxWidth) {
  const belly = 0.68;
  if (u <= 0 || u >= 1) return 0;
  if (u <= belly) return maxWidth * Math.sin((Math.PI / 2) * (u / belly)) ** 1.55;
  const v = (u - belly) / (1 - belly);
  return maxWidth * Math.sqrt(Math.max(0, 1 - v * v));
}

/**
 * 回傳 3 × size × size 的 RGB 緩衝區。
 * 背景填滿整個方形（Android maskable 與 iPhone 圓角都安全），火焰位於中央安全區內。
 */
function renderFlameRgb(colors, size) {
  const [c0, c1, c2, c3] = colors.map(hexToRgb);
  const white = [255, 255, 255];
  // 炭黑的底，和 App 裡一樣有一個鐵環圍著火
  const bgCenter = mix([30, 24, 25], c3, 0.24);
  const bgEdge = [8, 6, 7];
  const RING_INNER = 0.33;
  const RING_WIDTH = 0.072;

  const layers = [
    { top: 0.15, bottom: 0.82, width: 0.245, lean: 0.055, phase: 0.0, base: c3, tip: c2, alpha: 0.95 },
    { top: 0.27, bottom: 0.81, width: 0.19, lean: -0.045, phase: 1.7, base: c2, tip: c1, alpha: 0.96 },
    { top: 0.4, bottom: 0.795, width: 0.128, lean: 0.035, phase: 3.1, base: c1, tip: c0, alpha: 0.97 },
    { top: 0.54, bottom: 0.78, width: 0.07, lean: -0.02, phase: 4.4, base: c0, tip: mix(c0, white, 0.6), alpha: 0.98 }
  ];
  const sparks = [
    { x: 0.69, y: 0.27, r: 0.017 },
    { x: 0.31, y: 0.36, r: 0.012 },
    { x: 0.61, y: 0.13, r: 0.01 }
  ];

  const samples = size >= 256 ? 2 : 3;
  const n = samples * samples;
  const out = Buffer.alloc(size * size * 3);
  const sparkColor = mix(c0, white, 0.4);
  const rowGeometry = layers.map(() => ({ inside: false, center: 0, half: 0, shade: null }));

  const acc = new Float64Array(size * 3);
  for (let py = 0; py < size; py += 1) {
    acc.fill(0);
    for (let sy = 0; sy < samples; sy += 1) {
      const y = (py + (sy + 0.5) / samples) / size;
      // 每一列只需計算一次火焰的中心、寬度與顏色。
      layers.forEach((layer, index) => {
        const geometry = rowGeometry[index];
        const u = (y - layer.top) / (layer.bottom - layer.top);
        geometry.inside = u > 0 && u < 1;
        if (!geometry.inside) return;
        geometry.center = 0.5 + layer.lean * Math.sin(u * Math.PI * 1.35 + layer.phase) * (1 - u) ** 1.2;
        geometry.half = flameHalfWidth(u, layer.width);
        geometry.shade = mix(layer.base, layer.tip, smoothstep(0.15, 1, 1 - u));
      });
      const dyBg = (y - 0.4) * 1.05;
      const dyGlow = (y - 0.58) * 0.92;
      const dyRing = y - 0.5;

      for (let px = 0; px < size; px += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const x = (px + (sx + 0.5) / samples) / size;
          const dx = x - 0.5;

          // 背景：炭黑，中央帶一點火的顏色。
          let color = mix(bgCenter, bgEdge, smoothstep(0, 0.78, Math.sqrt(dx * dx + dyBg * dyBg)));

          // 火焰周圍的光暈。
          const glow = (1 - smoothstep(0, 0.42, Math.sqrt(dx * dx + dyGlow * dyGlow))) ** 2 * 0.55;
          if (glow > 0) color = mix(color, c1, glow);

          // 鐵環：兩側捲起的邊、中間一道溝；左上是月光，內緣與下方被火照亮。
          const ringRadius = Math.sqrt(dx * dx + dyRing * dyRing);
          const across = (ringRadius - RING_INNER) / RING_WIDTH;
          if (across > 0 && across < 1) {
            const facing = (dx * -0.5 + dyRing * -0.86) / ringRadius; // 1＝朝左上
            const slope = across < 0.26 ? Math.cos((across / 0.26) * Math.PI) : across > 0.7 ? Math.cos(((across - 0.7) / 0.3) * Math.PI) : 0;
            const groove = Math.abs(across - 0.48) < 0.07 ? 0.5 : 1;
            const cold = (34 + 46 * Math.max(0, -slope * facing) ** 1.5 + 10 * (1 - across)) * groove;
            const warm = (0.62 * (1 - smoothstep(0, 0.3, across)) + 0.34 * Math.max(0, slope) * (across > 0.5 ? 1 : 0) + 0.12) * (0.62 + 0.38 * (dyRing / ringRadius)) * groove;
            color = mix([cold * 1.02, cold * 0.96, cold], c1, warm);
          } else if (across >= 1 && across < 1.5) {
            color = mix(color, bgEdge, 0.6 * (1.5 - across) * 2); // 環的影子
          }

          for (let index = 0; index < layers.length; index += 1) {
            const geometry = rowGeometry[index];
            if (geometry.inside && Math.abs(x - geometry.center) < geometry.half) {
              color = mix(color, geometry.shade, layers[index].alpha);
            }
          }

          for (const spark of sparks) {
            const d = Math.hypot(x - spark.x, y - spark.y);
            if (d < spark.r) color = mix(color, sparkColor, 0.9 * (1 - d / spark.r));
          }

          acc[px * 3] += color[0];
          acc[px * 3 + 1] += color[1];
          acc[px * 3 + 2] += color[2];
        }
      }
    }
    const rowStart = py * size * 3;
    for (let i = 0; i < size * 3; i += 1) out[rowStart + i] = Math.round(acc[i] / n);
  }
  return out;
}

/** 解析 ?c=fff0a8-ff9f43-ff4d2e-7e1f2b；不足四色時重複最後一色。 */
function parseColors(value) {
  const parts = String(value || '')
    .split(/[-,]/)
    .map((part) => part.trim().replace(/^#/, ''))
    .filter((part) => /^[0-9a-f]{6}$/i.test(part))
    .slice(0, 4)
    .map((part) => `#${part.toLowerCase()}`);
  if (parts.length < 2) return DEFAULT_COLORS.slice();
  while (parts.length < 4) parts.push(parts[parts.length - 1]);
  return parts;
}

function parseSize(value) {
  const size = Number(value);
  return ALLOWED_SIZES.has(size) ? size : 192;
}

// 在背景執行緒繪圖，避免大圖示卡住伺服器（以及正在等待配對的碰撞請求）。
let worker = null;
let nextJob = 1;
const jobs = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(__filename);
  worker.unref();
  worker.on('message', ({ id, rgb, error }) => {
    const job = jobs.get(id);
    if (!job) return;
    jobs.delete(id);
    if (error) job.reject(new Error(error));
    else job.resolve(Buffer.from(rgb));
  });
  worker.on('error', (error) => {
    for (const job of jobs.values()) job.reject(error);
    jobs.clear();
    worker = null;
  });
  worker.on('exit', () => {
    worker = null;
  });
  return worker;
}

function renderInWorker(colors, size) {
  return new Promise((resolve, reject) => {
    const id = nextJob++;
    jobs.set(id, { resolve, reject });
    getWorker().postMessage({ id, colors, size });
  });
}

function deflate(buffer) {
  return new Promise((resolve, reject) => {
    zlib.deflate(buffer, { level: 9 }, (error, result) => (error ? reject(error) : resolve(result)));
  });
}

async function flameIconPng(colors, size) {
  const key = `${colors.join('')}@${size}`;
  if (cache.has(key)) return cache.get(key);
  const pending = (async () => {
    const rgb = await renderInWorker(colors, size);
    const raw = Buffer.alloc((size * 3 + 1) * size);
    for (let y = 0; y < size; y += 1) rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3);
    return encodePng(size, size, null, await deflate(raw));
  })();
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, pending);
  pending.catch(() => cache.delete(key));
  return pending;
}

if (!isMainThread && parentPort) {
  parentPort.on('message', ({ id, colors, size }) => {
    try {
      const rgb = renderFlameRgb(colors, size);
      parentPort.postMessage({ id, rgb }, [rgb.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: String(error?.message || error) });
    }
  });
}

function colorsKey(colors) {
  return colors.map((color) => color.slice(1)).join('-');
}

module.exports = { flameIconPng, parseColors, parseSize, colorsKey, DEFAULT_COLORS };

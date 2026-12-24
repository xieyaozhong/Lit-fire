'use strict';

// 主畫面圖示：用純 Node.js（內建 zlib）做出 PNG，不需要任何第三方套件。
//
// flame-pictures.bin 是二十一種火在火環裡的照片（tools/make-icons.mjs 用網站自己的火焰引擎拍的）。
// 圖示就是「目前那把火」的照片：變體用和畫面一樣的濾鏡換顏色，融合火是兩把火各佔半個環。
// 用於 PWA 安裝圖示（iPhone apple-touch-icon、Android manifest icons）與「換圖示」。

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Worker, isMainThread, parentPort } = require('worker_threads');

const DEFAULT_COLORS = ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b'];
const ALLOWED_SIZES = new Set([32, 48, 96, 144, 180, 192, 256, 512]);
const PICTURES = path.join(__dirname, 'flame-pictures.bin');
const cache = new Map();
const CACHE_LIMIT = 160;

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

/** 每一列選一種「和鄰居的差」來記，照片壓起來小得多。 */
function filterRows(rgb, size) {
  const row = size * 3;
  const out = Buffer.alloc((row + 1) * size);
  const tries = Array.from({ length: 4 }, () => Buffer.alloc(row));
  for (let y = 0; y < size; y += 1) {
    const at = y * row;
    const sums = [0, 0, 0, 0];
    for (let i = 0; i < row; i += 1) {
      const value = rgb[at + i];
      const left = i >= 3 ? rgb[at + i - 3] : 0;
      const up = y ? rgb[at + i - row] : 0;
      const corner = y && i >= 3 ? rgb[at + i - row - 3] : 0;
      const p = left + up - corner;
      const [pa, pb, pc] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      const paeth = pa <= pb && pa <= pc ? left : pb <= pc ? up : corner;
      const values = [value - left, value - up, value - ((left + up) >> 1), value - paeth];
      for (let k = 0; k < 4; k += 1) {
        const byte = values[k] & 255;
        tries[k][i] = byte;
        sums[k] += byte < 128 ? byte : 256 - byte;
      }
    }
    const best = sums.indexOf(Math.min(...sums));
    out[y * (row + 1)] = best + 1;
    tries[best].copy(out, y * (row + 1) + 1);
  }
  return out;
}

function encodePng(size, compressed) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', compressed),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function hexToRgb(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------- 照片 ----------
let album = null;
function openAlbum() {
  if (album) return album;
  const file = fs.readFileSync(PICTURES);
  const length = file.readUInt32LE(0);
  const { size, ring, items } = JSON.parse(file.subarray(4, 4 + length).toString('utf8'));
  album = { size, ring, items, body: file.subarray(4 + length), open: new Map() };
  return album;
}

/** 一種火的照片（RGB）。最近用過的八張留在記憶體裡。 */
function picture(type) {
  const { size, items, body, open } = openAlbum();
  const [offset, length] = items[type];
  let rgb = open.get(type);
  if (!rgb) {
    rgb = zlib.inflateRawSync(body.subarray(offset, offset + length));
    const row = size * 3;
    for (let i = 0; i < rgb.length; i += 1) {
      const left = i % row >= 3 ? rgb[i - 3] : 0;
      const up = i >= row ? rgb[i - row] : 0;
      rgb[i] = (rgb[i] + ((left + up) >> 1)) & 255;
    }
  }
  open.delete(type);
  open.set(type, rgb);
  if (open.size > 8) open.delete(open.keys().next().value);
  return rgb;
}

/** 融合火：左右各一把火，中間一道彎彎的交界互相滲過去。 */
function blendPictures(a, b, size) {
  const out = Buffer.alloc(a.length);
  for (let y = 0; y < size; y += 1) {
    const edge = 0.5 + 0.035 * Math.sin((y / size) * 9 + 1.2);
    for (let x = 0; x < size; x += 1) {
      const t = Math.min(1, Math.max(0, (x / size - edge) / 0.16 + 0.5));
      const k = t * t * (3 - 2 * t);
      const at = (y * size + x) * 3;
      for (let c = 0; c < 3; c += 1) out[at + c] = a[at + c] + (b[at + c] - a[at + c]) * k;
    }
  }
  return out;
}

/** 縮放用的權重：Mitchell 曲線，縮小時連同鄰近的點一起平均，不會有鋸齒。 */
function weights(from, to, start, span) {
  const scale = span / to;
  const reach = 2 * Math.max(1, scale);
  const curve = (x) => {
    const v = Math.abs(x);
    if (v < 1) return (7 * v ** 3 - 12 * v ** 2 + 16 / 3) / 6;
    if (v < 2) return ((-7 / 3) * v ** 3 + 12 * v ** 2 - 20 * v + 32 / 3) / 6;
    return 0;
  };
  return Array.from({ length: to }, (_, i) => {
    const center = start + (i + 0.5) * scale - 0.5;
    const first = Math.ceil(center - reach);
    const list = [];
    let sum = 0;
    for (let j = first; j <= center + reach; j += 1) {
      const w = curve((j - center) / Math.max(1, scale));
      if (!w) continue;
      list.push([Math.min(from - 1, Math.max(0, j)) * 3, w]);
      sum += w;
    }
    return list.map(([at, w]) => [at, w / sum]);
  });
}

function resize(rgb, from, to, crop) {
  const table = weights(from, to, (from - crop) / 2, crop);
  const wide = new Float32Array(from * to * 3);
  for (let y = 0; y < from; y += 1) {
    const row = y * from * 3;
    for (let x = 0; x < to; x += 1) {
      const at = (y * to + x) * 3;
      for (const [j, w] of table[x]) {
        wide[at] += rgb[row + j] * w;
        wide[at + 1] += rgb[row + j + 1] * w;
        wide[at + 2] += rgb[row + j + 2] * w;
      }
    }
  }
  const out = new Float32Array(to * to * 3);
  for (let y = 0; y < to; y += 1) {
    for (const [j, w] of table[y]) {
      const row = j * to;
      const at = y * to * 3;
      for (let i = 0; i < to * 3; i += 1) out[at + i] += wide[row + i] * w;
    }
  }
  return out;
}

// ---------- 顏色 ----------
// CSS 濾鏡（hue-rotate / saturate / brightness）的色彩矩陣，與瀏覽器的計算方式相同。
function matrixOf([name, value]) {
  if (name === 'b') return [value, 0, 0, 0, value, 0, 0, 0, value];
  const [c, s] = name === 'h' ? [Math.cos((value * Math.PI) / 180), Math.sin((value * Math.PI) / 180)] : [value, 0];
  return [
    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283,
    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072
  ];
}

function hsl([r, g, b]) {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const d = max - min;
  const hue = !d ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hue * 60, max ? d / max : 0];
}

/** 只知道顏色、不知道是哪一種火（舊的圖示網址）：顏色一樣的就是那種火，否則把恆星火轉成那個顏色。 */
function guessLook(colors) {
  const { items } = openAlbum();
  const key = colorsKey(colors);
  const same = Object.keys(items).find((type) => items[type][2] === key);
  if (same) return { types: [same], filter: [] };
  const [h0, s0] = hsl(hexToRgb(DEFAULT_COLORS[1]));
  const [h1, s1] = hsl(hexToRgb(colors[1]));
  return { types: ['ember'], filter: [['h', h1 - h0], ['s', Math.min(1.5, Math.max(0.2, s1 / s0))]] };
}

/** 回傳 size × size × 3 的 RGB。maskable 是 Android 會自己裁形狀的圖示，四周要留多一點。 */
function renderIcon({ colors, types, filter }, size, maskable) {
  const { size: from, ring, items } = openAlbum();
  const known = types.filter((type) => items[type]);
  const look = known.length ? { types: known, filter } : guessLook(colors);
  const [a, b] = look.types;
  const source = b && b !== a ? blendPictures(picture(a), picture(b), from) : picture(a);
  // 火環佔九成；小縮圖裁到環裡面，火才看得清楚
  const crop = maskable ? from : size <= 96 ? from * ring * 0.86 : (from * ring) / 0.9;
  const pixels = resize(source, from, size, crop);
  const out = Buffer.alloc(size * size * 3);
  const steps = look.filter.map(matrixOf);
  const clamp = (value) => (value < 0 ? 0 : value > 255 ? 255 : value);
  for (let i = 0; i < pixels.length; i += 3) {
    let [r, g, bl] = [clamp(pixels[i]), clamp(pixels[i + 1]), clamp(pixels[i + 2])];
    // 瀏覽器在每一個濾鏡步驟後都會把顏色限制在 0–255，這裡照做才會一致
    for (const m of steps) [r, g, bl] = [clamp(m[0] * r + m[1] * g + m[2] * bl), clamp(m[3] * r + m[4] * g + m[5] * bl), clamp(m[6] * r + m[7] * g + m[8] * bl)];
    out[i] = Math.round(r);
    out[i + 1] = Math.round(g);
    out[i + 2] = Math.round(bl);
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

/**
 * 一把火的樣子寫成一段字：顏色_火的種類_濾鏡，例如 fff2f8-ffadd2-ff5ca8-9b245f_heart_h185s1.15b1.05。
 * 融合火寫兩種：…_ember~azure。只有顏色的是舊網址，或還沒有火。
 */
function parseLook(value) {
  const [colors, types = '', filter = ''] = String(value || '').split('_');
  return {
    colors: parseColors(colors),
    types: types.split('~').filter((type) => /^[a-z-]{2,20}$/.test(type)).slice(0, 2),
    filter: [...filter.matchAll(/([hsb])(-?\d{1,4}(?:\.\d{1,3})?)/g)].slice(0, 6).map(([, name, number]) => [name, name === 'h' ? Number(number) % 360 : Math.min(3, Math.max(0, Number(number)))])
  };
}

function lookKey({ colors, types, filter }) {
  return colorsKey(colors) + (types.length ? `_${types.join('~')}` : '') + (types.length && filter.length ? `_${filter.map(([name, number]) => name + number).join('')}` : '');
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

function renderInWorker(look, size, maskable) {
  return new Promise((resolve, reject) => {
    const id = nextJob++;
    jobs.set(id, { resolve, reject });
    getWorker().postMessage({ id, look, size, maskable });
  });
}

function deflate(buffer) {
  return new Promise((resolve, reject) => {
    zlib.deflate(buffer, { level: 9 }, (error, result) => (error ? reject(error) : resolve(result)));
  });
}

async function flameIconPng(look, size, maskable = false) {
  const key = `${lookKey(look)}@${size}${maskable ? 'm' : ''}`;
  if (cache.has(key)) return cache.get(key);
  const pending = (async () => {
    const rows = await renderInWorker(look, size, maskable);
    return encodePng(size, await deflate(rows));
  })();
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
  cache.set(key, pending);
  pending.catch(() => cache.delete(key));
  return pending;
}

if (!isMainThread && parentPort) {
  parentPort.on('message', ({ id, look, size, maskable }) => {
    try {
      const rgb = Uint8Array.from(filterRows(renderIcon(look, size, maskable), size));
      parentPort.postMessage({ id, rgb }, [rgb.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: String(error?.message || error) });
    }
  });
}

function colorsKey(colors) {
  return colors.map((color) => color.slice(1)).join('-');
}

module.exports = { flameIconPng, parseLook, lookKey, parseSize, DEFAULT_COLORS };

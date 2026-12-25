'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { flameIconPng, parseLook, lookKey, parseSize } = require('./flame-icon');
const { readTouch, readHint, compareTouch, compareKnock } = require('./touch-match');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROOM_TTL_MS = 1000 * 60 * 60 * 8;
const DEVICE_TTL_MS = 1000 * 60 * 10;
const BUMP_WINDOW_MS = 1700;
const MATCH_COOLDOWN_MS = 2000;
const REMOTE_GRACE_MS = 320;
// 火環重疊：手機感應到「輕輕靠上」之後，等對方的報告（或輪詢帶來的線索）多久
const TOUCH_WINDOW_MS = 1500;
const TOUCH_COOLDOWN_MS = 6000; // 剛疊過的同一對，還疊著的時候不再算一次
const MET_TTL_MS = 1000 * 60 * 45; // 碰過面的兩台，這段時間內就算網路不同也認得
const HINT_TTL_MS = 2600;
const FUSION_MAX_PARTS = 6;
const LINEAGE_MAX = 12; // 一把火最多記得前面幾雙手的名字
const RARITY_RANK = {
  ember: 1, azure: 1, dream: 1, forest: 1, spark: 1,
  rainbow: 2, frost: 2, thunder: 2, tide: 2,
  heart: 3, echo: 3, 'blue-party': 3, dawn: 3,
  dark: 4, 'pure-spark': 4,
  moon: 2, phoenix: 2, sakura: 3, galaxy: 3, aurora: 4,
  flint: 4
};
// 拿掉的火：還拿在誰手上（存在手機裡）的，都換成星火
const RETIRED = new Set(['wildfire', 'wisp', 'whirl', 'iron', 'sparkler', 'lotus', 'lantern']);
const SPARK = { type: 'spark', name: '星火', colors: ['#ffffff', '#ffe47d', '#ff9d42', '#e64535'] };
// 燧火：兩支都還沒有火的手機，在幾秒內連續碰兩下（像敲燧石一樣）一起擦出的火。
const KINDLE_WINDOW_MS = 6000;
const KINDLE_MIN_GAP_MS = 450; // 太快的第二下是同一次碰撞的餘震
const FLINT_COLORS = ['#fffbe8', '#ffd27a', '#ff7a3d', '#46546e'];
// 和前端 flame-variant-system.js 的燧火變體一致（名稱後綴＝變體）
const FLINT_VARIANTS = [['火鐮', 0.2], ['火絨', 0.1], ['異界', 0.06]];
const ONLINE_MS = 8000;
// 開放模式：不需要房間代碼，所有手機都在同一個空間自動配對。
// 代碼含 O，一般房間代碼不會使用 O，因此不會衝突。
const LOBBY_CODE = 'LOBBY';

/** @type {Map<string, {createdAt:number, updatedAt:number, devices:Map<string, any>, lastTransfer:any}>} */
const rooms = new Map();

/**
 * 等待配對中的碰撞（跨所有房間）。每個請求最多保留 BUMP_WINDOW_MS，
 * 讓兩支手機在配對成功的同一刻一起收到結果。
 * @type {Map<string, {device:any, room:any, at:number, ip:string, res:any, timer:any, done:boolean}>}
 */
const pendingBumps = new Map();
/** 等待配對中的「疊在一起」（內容和 pendingBumps 一樣，多一份感測報告 touch）。 */
const pendingTouches = new Map();

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function text(res, status, body, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readJson(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function makeRoomCode() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 5; i += 1) {
    code += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return code;
}

function makeId() {
  return crypto.randomBytes(12).toString('hex');
}

function normalizeRoomCode(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^2-9A-HJ-NP-Z]/g, '')
    .slice(0, 5);
}

function resolveRoomCode(value) {
  const raw = String(value || '').trim().toUpperCase();
  if (raw === LOBBY_CODE) return LOBBY_CODE;
  return normalizeRoomCode(raw);
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket?.remoteAddress || '';
}

function sanitizeName(value) {
  const name = String(value || '').trim().replace(/[<>]/g, '').slice(0, 20);
  return name || '旅人';
}

/** 這把火走過的路：傳過幾次（passes）、前面每一雙手的暱稱（lineage，最近的在最後）。 */
function validJourney(flame) {
  const passes = Math.floor(Number(flame.passes));
  if (!(passes > 0)) return {};
  const names = Array.isArray(flame.lineage) ? flame.lineage : [];
  return { passes: Math.min(passes, 99999), lineage: names.map(sanitizeName).slice(-LINEAGE_MAX) };
}

/** 融合火的資料：素材名稱、兩把原本的火（素材），以及這支手機自己帶來的是哪一把（home）。 */
function validFusion(fusion, allowMaterials) {
  const result = { parts: fusion.parts.map((part) => String(part).slice(0, 12)).filter(Boolean).slice(0, FUSION_MAX_PARTS) };
  if (allowMaterials && Array.isArray(fusion.materials) && fusion.materials.length === 2) {
    const materials = fusion.materials.map((item) => validFlame(item, false)).filter(Boolean);
    if (materials.length === 2) {
      result.materials = materials;
      if (fusion.home === 0 || fusion.home === 1) result.home = fusion.home;
    }
  }
  return result;
}

function validFlame(flame, allowMaterials = true) {
  if (!flame || typeof flame !== 'object') return null;
  const mixed = Array.isArray(flame.fusion?.materials) ? flame.fusion.materials : [];
  if (RETIRED.has(flame.type) && !mixed.length) flame = { ...flame, ...SPARK, colors: SPARK.colors.slice() };
  const colors = Array.isArray(flame.colors)
    ? flame.colors.filter((item) => /^#[0-9a-f]{6}$/i.test(String(item))).slice(0, 4)
    : [];
  if (colors.length < 2) return null;

  const clean = {
    id: String(flame.id || makeId()).slice(0, 80),
    type: String(flame.type || 'ember').slice(0, 30),
    name: String(flame.name || '無名之火').slice(0, 30),
    colors,
    seed: Number.isFinite(Number(flame.seed)) ? Number(flame.seed) : crypto.randomInt(1, 1_000_000),
    tempo: Number.isFinite(Number(flame.tempo)) ? Math.max(0, Math.min(999, Number(flame.tempo))) : 0,
    rhythm: Array.isArray(flame.rhythm)
      ? flame.rhythm.map(Number).filter(Number.isFinite).slice(0, 12)
      : [],
    bornAt: Number.isFinite(Number(flame.bornAt)) ? Number(flame.bornAt) : Date.now(),
    origin: String(flame.origin || '').slice(0, 30),
    ...validJourney(flame),
    ...(Array.isArray(flame.fusion?.parts) ? { fusion: validFusion(flame.fusion, allowMaterials) } : {})
  };
  if (RETIRED.has(flame.type) || mixed.some((item) => RETIRED.has(item?.type))) {
    // 融合火裡有拿掉的火：用換過的素材重新混一次
    if (!clean.fusion?.materials) return { ...clean, ...SPARK, colors: SPARK.colors.slice() };
    const again = fuseFlame(...clean.fusion.materials);
    Object.assign(clean, { type: again.type, name: again.name, colors: again.colors });
    clean.fusion.parts = again.fusion.parts;
  }
  return clean;
}

function getRoom(code) {
  return rooms.get(resolveRoomCode(code));
}

function touchDevice(room, deviceId) {
  const device = room?.devices.get(deviceId);
  if (!device) return null;
  device.lastSeen = Date.now();
  room.updatedAt = Date.now();
  return device;
}

function roomState(room, currentDeviceId) {
  const now = Date.now();
  const isLobby = room.code === LOBBY_CODE;
  const all = [...room.devices.values()];
  // 開放模式不列出陌生人，只回傳自己與在線人數。
  const visible = isLobby ? all.filter((device) => device.id === currentDeviceId) : all;
  const devices = visible.map((device) => ({
    id: device.id,
    name: device.name,
    hasFlame: Boolean(device.flame),
    flameName: device.flame?.name || null,
    flameColor: device.flame?.colors?.[1] || null,
    lastSeen: device.lastSeen,
    isCurrent: device.id === currentDeviceId
  }));
  const current = room.devices.get(currentDeviceId) || null;

  return {
    roomCode: room.code,
    mode: isLobby ? 'open' : 'room',
    onlineCount: all.filter((device) => now - device.lastSeen < ONLINE_MS).length,
    devices,
    current: current
      ? { id: current.id, name: current.name, flame: current.flame, intent: current.intent, lastSeen: current.lastSeen }
      : null,
    lastTransfer: current?.lastTransfer || null
  };
}

function sameFlame(a, b) {
  return Boolean(a && b && a.seed === b.seed && a.bornAt === b.bornAt && a.type === b.type);
}

/** 依照「誰有火」自動決定傳火方向；兩邊都有火時才看手動選的角色。 */
/** 有兩把素材、可以拆回原本的火的融合火（舊版融合火沒有素材紀錄，視為一般的火）。 */
function isFusion(flame) {
  return Array.isArray(flame?.fusion?.materials) && flame.fusion.materials.length === 2;
}

function resolveRoles(a, b) {
  const aHas = Boolean(a.flame);
  const bHas = Boolean(b.flame);
  // 兩邊都沒有火：可以配對，連續碰兩下就一起擦出燧火
  if (!aHas && !bHas) return { kindle: true };
  if (aHas && !bHas) return { source: a, receiver: b };
  if (bHas && !aHas) return { source: b, receiver: a };
  const aFused = isFusion(a.flame);
  const bFused = isFusion(b.flame);
  if (!aFused && !bFused && sameFlame(a.flame, b.flame)) return { reason: 'same-flame' };
  // 兩邊都有火：只有手動按「我要接火」的一方會直接接收對方的火。
  const aTakes = a.intentManual && a.intent === 'receive';
  const bTakes = b.intentManual && b.intent === 'receive';
  if (aTakes && !bTakes) return { source: b, receiver: a };
  if (bTakes && !aTakes) return { source: a, receiver: b };
  // 兩把融合火：各自變回原本的火
  if (aFused && bFused) return { split: true };
  // 一把融合火＋一把一般的火：換掉融合火的一個素材，生成新的融合火給雙方
  if (aFused || bFused) {
    const holder = aFused ? a : b;
    const other = aFused ? b : a;
    if (holder.flame.fusion.materials.some((item) => sameFlame(item, other.flame))) return { reason: 'in-fusion' };
    return { swap: { holder, other } };
  }
  return { fuse: true };
}

function hexToRgb(hex) {
  const n = Number.parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a, b) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return `#${x.map((value, index) => Math.round((value + y[index]) / 2).toString(16).padStart(2, '0')).join('')}`;
}

function flameParts(flame) {
  if (Array.isArray(flame.fusion?.parts) && flame.fusion.parts.length) return flame.fusion.parts;
  return [String(flame.name || '火').split('・')[0]];
}

/** 兩把火融合：顏色各取一半、名稱列出所有來源，類型沿用較稀有的那一把（保留特效）。 */
function fuseFlame(first, second) {
  const rank = (flame) => RARITY_RANK[flame.type] || 0;
  const [major, minor] = [first, second].sort((x, y) => rank(y) - rank(x)
    || String(x.type).localeCompare(String(y.type))
    || (Number(x.seed) || 0) - (Number(y.seed) || 0));
  const pad = (colors) => {
    const list = colors.slice(0, 4);
    while (list.length < 4) list.push(list[list.length - 1]);
    return list;
  };
  const a = pad(major.colors);
  const b = pad(minor.colors);
  const parts = [...flameParts(major), ...flameParts(minor)].slice(0, FUSION_MAX_PARTS);
  const shown = parts.slice(0, 3).join('×') + (parts.length > 3 ? `等${parts.length}種` : '');
  const now = Date.now();
  return {
    id: makeId(),
    type: major.type,
    name: `融合火・${shown}`.slice(0, 30),
    colors: [mixHex(a[0], b[0]), a[1], b[2], mixHex(a[3], b[3])],
    seed: ((Number(major.seed) || 1) * 31 + (Number(minor.seed) || 1)) % 2147483647,
    tempo: Math.round(((Number(major.tempo) || 0) + (Number(minor.tempo) || 0)) / 2),
    rhythm: [...(major.rhythm || []).slice(0, 6), ...(minor.rhythm || []).slice(0, 6)],
    bornAt: now,
    origin: `${major.origin || ''}&${minor.origin || ''}`.slice(0, 30),
    fusion: { parts, materials: [materialOf(major), materialOf(minor)] }
  };
}

/** 存成素材的原本的火（不再帶著素材，避免一層包一層）。 */
function materialOf(flame) {
  return validFlame(flame, false);
}

/** 給某支手機的融合火：記下哪一把素材是這支手機自己帶來的。 */
function fusedFor(fused, ownFlame) {
  const home = ownFlame ? fused.fusion.materials.findIndex((item) => sameFlame(item, ownFlame)) : -1;
  const fusion = { ...fused.fusion };
  if (home === 0 || home === 1) fusion.home = home;
  else delete fusion.home;
  return { ...fused, id: makeId(), fusion };
}

function markMatched(devices, rooms, transfer, now) {
  for (const device of devices) {
    device.lastTransfer = transfer;
    device.matchedAt = now;
    device.lastBumpAt = 0;
    device.knock = null;
    device.intent = 'send';
    device.intentManual = false;
  }
  for (const room of new Set(rooms)) {
    room.lastTransfer = transfer;
    room.updatedAt = now;
  }
}

/** 兩把融合火相碰：各自變回原本的火。沒有自己素材的一方（融合火是別人傳來的）拿另一把。 */
function splitDevices(a, aRoom, b, bRoom) {
  const now = Date.now();
  const homeOf = (flame) => (flame.fusion.home === 0 || flame.fusion.home === 1 ? flame.fusion.home : -1);
  const pick = (self, other) => {
    const own = homeOf(self.flame);
    if (own >= 0) return self.flame.fusion.materials[own];
    const otherHome = homeOf(other.flame);
    if (otherHome >= 0 && sameFlame(self.flame, other.flame)) return self.flame.fusion.materials[1 - otherHome];
    return self.flame.fusion.materials[0];
  };
  const nextA = { ...pick(a, b), id: makeId() };
  const nextB = { ...pick(b, a), id: makeId() };
  a.flame = nextA;
  b.flame = nextB;
  const transfer = {
    id: makeId(),
    at: now,
    kind: 'split',
    fromId: a.id,
    fromName: a.name,
    toId: b.id,
    toName: b.name,
    fromFlameName: nextA.name,
    toFlameName: nextB.name,
    flameName: `${nextA.name}／${nextB.name}`.slice(0, 40),
    colors: nextA.colors
  };
  markMatched([a, b], [aRoom, bRoom], transfer, now);
  return transfer;
}

/** 融合火＋一般的火：留下融合火持有者自己的素材（或較稀有的那把），換掉另一把。 */
function swapDevices(holder, holderRoom, other, otherRoom) {
  const now = Date.now();
  const { materials, home } = holder.flame.fusion;
  const rank = (flame) => RARITY_RANK[flame.type] || 0;
  const keep = home === 0 || home === 1 ? home : rank(materials[1]) > rank(materials[0]) ? 1 : 0;
  const kept = materials[keep];
  const replaced = materials[1 - keep];
  const fused = fuseFlame(kept, other.flame);
  holder.flame = fusedFor(fused, kept);
  other.flame = fusedFor(fused, other.flame);
  const transfer = {
    id: makeId(),
    at: now,
    kind: 'fusion',
    fromId: holder.id,
    fromName: holder.name,
    toId: other.id,
    toName: other.name,
    flameName: fused.name,
    replaced: replaced.name,
    colors: fused.colors
  };
  markMatched([holder, other], [holderRoom, otherRoom], transfer, now);
  return transfer;
}

/** 燧火：兩個沒有火的人一起擦出的同一把火。 */
function kindleFlame(a, b) {
  const roll = Math.random();
  let cursor = 0;
  let label = '';
  for (const [name, chance] of FLINT_VARIANTS) {
    cursor += chance;
    if (roll <= cursor) {
      label = name;
      break;
    }
  }
  const gap = Math.max(0, Math.min(KINDLE_WINDOW_MS, Date.now() - Math.max(a.knock?.at || 0, b.knock?.at || 0)));
  return {
    id: makeId(),
    type: 'flint',
    name: label ? `燧火・${label}` : '燧火',
    colors: FLINT_COLORS.slice(),
    seed: crypto.randomInt(1, 2_000_000_000),
    tempo: gap ? Math.round(60000 / Math.max(gap, 250)) : 0,
    rhythm: gap ? [gap] : [],
    bornAt: Date.now(),
    origin: `${a.name}&${b.name}`.slice(0, 30)
  };
}

function kindleDevices(a, aRoom, b, bRoom) {
  const now = Date.now();
  const flame = kindleFlame(a, b);
  a.flame = { ...flame, id: makeId() };
  b.flame = { ...flame, id: makeId() };
  const transfer = {
    id: makeId(),
    at: now,
    kind: 'kindle',
    fromId: a.id,
    fromName: a.name,
    toId: b.id,
    toName: b.name,
    flameName: flame.name,
    colors: flame.colors
  };
  markMatched([a, b], [aRoom, bRoom], transfer, now);
  return transfer;
}

function fuseDevices(a, aRoom, b, bRoom) {
  const now = Date.now();
  const fused = fuseFlame(a.flame, b.flame);
  a.flame = fusedFor(fused, a.flame);
  b.flame = fusedFor(fused, b.flame);
  a.intent = 'send';
  b.intent = 'send';
  a.intentManual = false;
  b.intentManual = false;
  const transfer = {
    id: makeId(),
    at: now,
    kind: 'fusion',
    fromId: a.id,
    fromName: a.name,
    toId: b.id,
    toName: b.name,
    flameName: fused.name,
    colors: fused.colors
  };
  for (const device of [a, b]) {
    device.lastTransfer = transfer;
    device.matchedAt = now;
    device.lastBumpAt = 0;
  }
  for (const room of new Set([aRoom, bRoom])) {
    room.lastTransfer = transfer;
    room.updatedAt = now;
  }
  return transfer;
}

function transferFlame(source, sourceRoom, receiver, receiverRoom) {
  const now = Date.now();
  receiver.flame = {
    ...source.flame,
    id: makeId(),
    origin: source.flame.origin || source.name,
    passes: (source.flame.passes || 0) + 1,
    lineage: [...(source.flame.lineage || []), source.name].slice(-LINEAGE_MAX),
    receivedAt: now
  };
  // 傳來的融合火裡沒有接火者自己的素材
  if (receiver.flame.fusion?.home !== undefined) {
    receiver.flame.fusion = { ...receiver.flame.fusion };
    delete receiver.flame.fusion.home;
  }
  // 接到火的人立刻成為下一個傳火者，可以繼續往下傳。
  receiver.intent = 'send';
  source.intent = 'send';
  receiver.intentManual = false;
  source.intentManual = false;

  const transfer = {
    id: makeId(),
    at: now,
    fromId: source.id,
    fromName: source.name,
    toId: receiver.id,
    toName: receiver.name,
    flameName: source.flame.name,
    passes: receiver.flame.passes,
    colors: source.flame.colors
  };
  for (const device of [source, receiver]) {
    device.lastTransfer = transfer;
    device.matchedAt = now;
    device.lastBumpAt = 0;
  }
  for (const room of new Set([sourceRoom, receiverRoom])) {
    room.lastTransfer = transfer;
    room.updatedAt = now;
  }
  return transfer;
}

function finishPending(entry, payload) {
  if (!entry || entry.done) return;
  entry.done = true;
  clearTimeout(entry.timer);
  const list = entry.quiet ? pendingTouches : pendingBumps;
  if (list.get(entry.device.id) === entry) list.delete(entry.device.id);
  if (!entry.res || entry.res.writableEnded || entry.res.destroyed) return; // 只有線索的手機，下一次輪詢就會看到
  json(entry.res, 200, { ok: true, matched: false, ...payload, state: roomState(entry.room, entry.device.id) });
}

function bumpScore(entry, room, ip, now) {
  let score = now - entry.at;
  if (entry.room === room && room.code !== LOBBY_CODE) score -= 900;
  if (ip && entry.ip === ip) score -= 600;
  return score;
}

/**
 * 全域碰撞配對：不限同一房間。優先順序為同一私人房間 > 同一網路 > 時間最接近。
 * 沒有對象時，把請求保留到時間窗結束，對方一碰到就兩邊同時回應。
 */
function handleBump(req, res, room, device, body) {
  const now = Date.now();
  const ip = clientIp(req);
  device.ip = ip;
  device.lastBumpStrength = Math.max(0, Math.min(100, Number(body.strength) || 0));

  if (body.intent === 'send' || body.intent === 'receive') {
    device.intent = body.intent;
    device.intentManual = true;
  } else {
    device.intent = device.flame ? 'send' : 'receive';
    device.intentManual = false;
  }

  // 剛配對成功的手機，忽略碰撞後的餘震，避免重複傳火或跳出失敗訊息。
  if (device.matchedAt && now - device.matchedAt < MATCH_COOLDOWN_MS) {
    return json(res, 200, { ok: true, matched: false, ignored: true, state: roomState(room, device.id) });
  }

  device.lastBumpAt = now;
  finishPending(pendingBumps.get(device.id), { superseded: true });

  const self = { device, room, at: now, ip, res, timer: null, done: false, conflictReason: '' };
  // 疊得重一點，一支可能感覺像敲、另一支只覺得輕輕一頓：把姿勢也記下來，兩種都能互相比對
  self.touch = body.touch ? readTouch({ trip: body.trip, ...body.touch }, now) : null;
  const isLocal = (entry) => sameplace(self, entry) || met(self, entry);
  const candidates = [...pendingBumps.values()]
    .filter((entry) => !entry.done && entry.device.id !== device.id)
    .filter((entry) => now - entry.at <= BUMP_WINDOW_MS)
    .filter((entry) => entry.room.devices.get(entry.device.id) === entry.device)
    .sort((a, b) => bumpScore(a, room, ip, now) - bumpScore(b, room, ip, now));

  let remote = null;
  for (const entry of candidates) {
    const roles = resolveRoles(device, entry.device);
    const local = isLocal(entry);
    if (roles.reason) {
      if (local) {
        // 同一網路／同一私人房間的對方同時碰撞但角色衝突：立刻告訴兩邊原因。
        finishPending(entry, { reason: roles.reason });
        self.done = true;
        return json(res, 200, { ok: true, matched: false, reason: roles.reason, state: roomState(room, device.id) });
      }
      // 遠方的陌生人剛好同時碰撞：不打斷任何人，繼續等真正的對象。
      if (!self.conflictReason) self.conflictReason = roles.reason;
      if (!entry.conflictReason) entry.conflictReason = roles.reason;
      continue;
    }
    if (local) return matchEntries(self, entry);
    if (!remote) remote = entry;
  }

  if (self.touch && matchTouch(self, [...pendingTouches.values()])) return undefined;
  pendingBumps.set(device.id, self);
  self.timer = setTimeout(() => finishPending(self, { reason: self.conflictReason || 'no-partner' }), BUMP_WINDOW_MS);
  res.on('close', () => {
    if (!self.done) {
      self.done = true;
      clearTimeout(self.timer);
      if (pendingBumps.get(device.id) === self) pendingBumps.delete(device.id);
    }
  });

  if (remote) {
    // 只有不同網路的對象可配：先等一下，讓身邊同網路的手機有機會優先配對。
    const delay = Math.max(0, Math.min(REMOTE_GRACE_MS, remote.at + BUMP_WINDOW_MS - now - 40));
    setTimeout(() => {
      if (self.done || remote.done) return;
      if (!resolveRoles(self.device, remote.device).reason) matchEntries(self, remote);
    }, delay);
  }
  return undefined;
}

const sameplace = (a, b) => Boolean(a.ip && a.ip === b.ip) || (a.room === b.room && a.room.code !== LOBBY_CODE);
/** 不久前才碰過（手機用行動網路、平板用 Wi-Fi 時，看網路認不出是在一起的）。 */
const met = (a, b) => Date.now() - (a.device.met?.get(b.device.id) || 0) < MET_TTL_MS;
function remember(a, b) {
  for (const [me, other] of [[a.device, b.device], [b.device, a.device]]) {
    me.met = me.met || new Map();
    me.met.delete(other.id); // 重新放到最後面
    me.met.set(other.id, Date.now());
    if (me.met.size > 12) me.met.delete(me.met.keys().next().value);
  }
}

/** 線上除了這兩支，還有沒有別人。 */
function onlyTwo(a, b) {
  const now = Date.now();
  for (const room of rooms.values()) {
    for (const device of room.devices.values()) {
      if (device !== a.device && device !== b.device && now - device.lastSeen < ONLINE_MS) return false;
    }
  }
  return true;
}

/** 兩份報告是不是同一次碰觸：疊在一起，或是敲在一起。 */
function compareReports(a, b) {
  const near = sameplace(a, b) || met(a, b) || onlyTwo(a, b);
  // 剛碰到就送來的「輕輕一震」還不知道之後有沒有一起晃，不能用來認「疊著」
  const stacked = a.touch.knock || b.touch.knock ? null : compareTouch(a.touch, b.touch, { near });
  return stacked?.ok ? stacked : compareKnock(a.touch, b.touch, { near });
}

/** 在這些手機和平板裡，找出和 self 碰在一起的那一台；找到就傳火，回傳 true。 */
function matchTouch(self, others) {
  const now = Date.now();
  let best = null;
  for (const other of others) {
    if (other.done || !other.touch || other.device === self.device) continue;
    if (other.room.devices.get(other.device.id) !== other.device) continue;
    if (now - Math.max(self.device.matchedAt || 0, other.device.matchedAt || 0) < MATCH_COOLDOWN_MS) continue;
    const seen = compareReports(self, other);
    if (!seen.ok || (best && best.seen.score >= seen.score)) continue;
    // 剛疊過的同一對，拿開時也會碰一下；重重敲的不在此限
    const hard = seen.knock && Math.max(self.touch.jolt, other.touch.jolt) >= 7;
    if (self.device.stacked?.id === other.device.id && now - self.device.stacked.at < (hard ? 2600 : TOUCH_COOLDOWN_MS)) continue;
    // 同一下碰撞只算一次（剛剛已經用「敲」配對過，或是同一份線索又送來）
    if ([self, other].some((it) => Math.abs(seen.at - (it.device.lastContact || 0)) < (seen.knock ? 420 : 600))) continue;
    const roles = resolveRoles(self.device, other.device);
    // 火只是傳過去的話，認錯了也不要緊；兩把火都會變（或兩支都沒有火）的時候，要很有把握才做
    if ((roles.reason || roles.fuse || roles.split || roles.swap || roles.kindle) && !seen.sure) continue;
    best = { other, seen };
  }
  if (!best) return false;
  matchEntries(self, best.other, best.seen);
  return true;
}

/**
 * 感應到輕輕靠上（火環重疊，帶著姿勢和轉動），或是輕輕一震（被敲到，但是平板太重、還不到「敲」的力道）。
 * 找不到碰在一起的另一台就安靜地回應，不打擾任何人（放下手機、換手拿，也會輕輕一頓）。
 */
function handleTouch(req, res, room, device, body) {
  const now = Date.now();
  const ip = clientIp(req);
  device.ip = ip;
  const touch = readTouch(body, now);
  if (!touch || (device.matchedAt && now - device.matchedAt < MATCH_COOLDOWN_MS)) {
    return json(res, 200, { ok: true, matched: false, ignored: true, state: roomState(room, device.id) });
  }
  if (!device.intentManual) device.intent = device.flame ? 'send' : 'receive';
  finishPending(pendingTouches.get(device.id), { superseded: true });

  const self = { device, room, at: now, ip, res, timer: null, done: false, quiet: true, touch };
  const hints = [];
  for (const place of rooms.values()) {
    for (const other of place.devices.values()) {
      if (other.hint && other !== device && now - other.hint.at < HINT_TTL_MS && !pendingTouches.has(other.id)) {
        for (const seen of other.hint.list) hints.push({ device: other, room: place, ip: other.ip, touch: seen, quiet: true, done: false });
      }
    }
  }
  if (matchTouch(self, [...pendingTouches.values(), ...pendingBumps.values(), ...hints])) return undefined;

  pendingTouches.set(device.id, self);
  self.timer = setTimeout(() => finishPending(self, { reason: 'no-partner' }), TOUCH_WINDOW_MS);
  res.on('close', () => {
    if (self.done) return;
    self.done = true;
    clearTimeout(self.timer);
    if (pendingTouches.get(device.id) === self) pendingTouches.delete(device.id);
  });
  return undefined;
}

/** 輪詢帶來的線索：這支手機覺得「好像輕輕一頓」，看看有沒有人正在找它。 */
function noteHint(req, room, device, url) {
  const now = Date.now();
  const touch = readHint(url.searchParams.get('h'), url.searchParams.get('p'), now, Number(url.searchParams.get('t')));
  if (!touch) return;
  device.ip = clientIp(req);
  device.hint = { at: now, list: [touch, ...(device.hint && now - device.hint.at < HINT_TTL_MS ? device.hint.list : [])].slice(0, 2) };
  if (!pendingTouches.size) return;
  if (matchTouch({ device, room, ip: device.ip, touch, quiet: true, done: false }, [...pendingTouches.values()])) device.hint = null;
}

/** 疊在一起傳的火，儀式不一樣；螢幕被蓋住的那支，等拿開了再演。 */
function markStacked(transfer, a, b, seen) {
  const now = Date.now();
  a.device.stacked = { id: b.device.id, at: now };
  b.device.stacked = { id: a.device.id, at: now };
  transfer.way = 'ring';
  transfer.covered = seen.facing ? [a.device.id, b.device.id] : seen.under ? [(seen.under === 'a' ? a : b).device.id] : [];
}

function matchEntries(a, b, seen = null) {
  matchPair(a, b, seen?.knock ? null : seen);
  remember(a, b);
  for (const it of [a, b]) {
    it.device.lastContact = seen?.at || Math.max(a.at || 0, b.at || 0);
    // 同一支手機可能同時有「敲」和「疊」兩個請求在等
    for (const list of [pendingBumps, pendingTouches]) finishPending(list.get(it.device.id), { superseded: true });
  }
}

function matchPair(a, b, seen) {
  const roles = resolveRoles(a.device, b.device);
  if (roles.reason) {
    finishPending(a, { reason: roles.reason });
    finishPending(b, { reason: roles.reason });
    return undefined;
  }
  const roomOf = (device) => (device === a.device ? a.room : b.room);
  // 兩支都覺得是敲，但是姿勢看起來是疊上去的：一樣用火環重疊的儀式
  if (!seen && a.touch && b.touch) {
    const look = compareTouch(a.touch, b.touch, { near: true });
    if (look.ok && look.push > 0) seen = look;
  }
  if (roles.kindle) {
    const now = Date.now();
    const knocked = (self, other) => self.knock && self.knock.partnerId === other.id && now - self.knock.at <= KINDLE_WINDOW_MS;
    if (knocked(a.device, b.device) && knocked(b.device, a.device)) {
      if (now - Math.max(a.device.knock.at, b.device.knock.at) >= KINDLE_MIN_GAP_MS) {
        const transfer = kindleDevices(a.device, a.room, b.device, b.room);
        if (seen) markStacked(transfer, a, b, seen);
        finishPending(a, { matched: true, transfer });
        finishPending(b, { matched: true, transfer });
        return undefined;
      }
    } else {
      // 第一下：記住彼此，幾秒內再碰一下就會擦出火
      a.device.knock = { partnerId: b.device.id, at: now };
      b.device.knock = { partnerId: a.device.id, at: now };
    }
    const payload = { reason: 'first-knock', partnerName: '', windowMs: KINDLE_WINDOW_MS };
    finishPending(a, { ...payload, partnerName: b.device.name });
    finishPending(b, { ...payload, partnerName: a.device.name });
    return undefined;
  }
  let transfer;
  if (roles.split) transfer = splitDevices(a.device, a.room, b.device, b.room);
  else if (roles.swap) transfer = swapDevices(roles.swap.holder, roomOf(roles.swap.holder), roles.swap.other, roomOf(roles.swap.other));
  else if (roles.fuse) transfer = fuseDevices(a.device, a.room, b.device, b.room);
  else transfer = transferFlame(roles.source, roomOf(roles.source), roles.receiver, roomOf(roles.receiver));
  if (seen) markStacked(transfer, a, b, seen);
  finishPending(a, { matched: true, transfer });
  finishPending(b, { matched: true, transfer });
  return undefined;
}

async function handleApi(req, res, pathname, url) {
  try {
    if (req.method === 'POST' && pathname === '/api/join') {
      const body = await readJson(req);
      let roomCode = body.mode === 'open' ? LOBBY_CODE : resolveRoomCode(body.roomCode);
      if (!roomCode) {
        do roomCode = makeRoomCode(); while (rooms.has(roomCode));
      }

      let room = rooms.get(roomCode);
      if (!room) {
        room = {
          code: roomCode,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          devices: new Map(),
          lastTransfer: null
        };
        rooms.set(roomCode, room);
      }

      const deviceId = makeId();
      // 重新連線時可帶回原本的火焰，伺服器重啟後不必重新點火。
      const restoredFlame = body.flame ? validFlame(body.flame) : null;
      room.devices.set(deviceId, {
        id: deviceId,
        name: sanitizeName(body.name),
        flame: restoredFlame,
        intent: restoredFlame ? 'send' : 'receive',
        lastSeen: Date.now(),
        lastBumpAt: 0,
        lastBumpStrength: 0,
        matchedAt: 0,
        lastTransfer: null,
        ip: clientIp(req)
      });
      room.updatedAt = Date.now();

      return json(res, 200, {
        ok: true,
        roomCode,
        deviceId,
        state: roomState(room, deviceId)
      });
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      const deviceId = String(url.searchParams.get('device') || '');
      const room = getRoom(url.searchParams.get('room'));
      if (!room) return json(res, 404, { ok: false, error: '找不到房間' });
      const device = touchDevice(room, deviceId);
      if (!device) return json(res, 404, { ok: false, error: '裝置已離開房間' });
      if (url.searchParams.has('h')) noteHint(req, room, device, url);
      return json(res, 200, { ok: true, now: Date.now(), state: roomState(room, deviceId) }); // now：讓手機和伺服器對時
    }

    if (req.method === 'POST' && pathname === '/api/flame') {
      const body = await readJson(req);
      const room = getRoom(body.roomCode);
      if (!room) return json(res, 404, { ok: false, error: '找不到房間' });
      const device = touchDevice(room, String(body.deviceId || ''));
      if (!device) return json(res, 404, { ok: false, error: '找不到裝置' });

      device.intentManual = false;
      if (body.flame === null) {
        device.flame = null;
        device.intent = 'receive';
      } else {
        const flame = validFlame(body.flame);
        if (!flame) return json(res, 400, { ok: false, error: '火焰資料格式錯誤' });
        device.flame = flame;
        device.intent = 'send';
      }
      return json(res, 200, { ok: true, state: roomState(room, device.id) });
    }

    if (req.method === 'POST' && pathname === '/api/intent') {
      const body = await readJson(req);
      const room = getRoom(body.roomCode);
      if (!room) return json(res, 404, { ok: false, error: '找不到房間' });
      const device = touchDevice(room, String(body.deviceId || ''));
      if (!device) return json(res, 404, { ok: false, error: '找不到裝置' });
      device.intent = body.intent === 'send' ? 'send' : 'receive';
      device.intentManual = true;
      return json(res, 200, { ok: true, state: roomState(room, device.id) });
    }

    if (req.method === 'POST' && pathname === '/api/bump') {
      const body = await readJson(req);
      const room = getRoom(body.roomCode);
      if (!room) return json(res, 404, { ok: false, error: '找不到房間' });
      const device = touchDevice(room, String(body.deviceId || ''));
      if (!device) return json(res, 404, { ok: false, error: '找不到裝置' });

      return handleBump(req, res, room, device, body);
    }

    if (req.method === 'POST' && pathname === '/api/overlap') {
      const body = await readJson(req);
      const room = getRoom(body.roomCode);
      if (!room) return json(res, 404, { ok: false, error: '找不到房間' });
      const device = touchDevice(room, String(body.deviceId || ''));
      if (!device) return json(res, 404, { ok: false, error: '找不到裝置' });

      return handleTouch(req, res, room, device, body);
    }

    if (req.method === 'GET' && pathname === '/api/version') {
      return json(res, 200, { ok: true, version: CLIENT_VERSION });
    }

    if (req.method === 'GET' && pathname === '/api/health') {
      return json(res, 200, { ok: true, rooms: rooms.size, time: new Date().toISOString() });
    }

    return json(res, 404, { ok: false, error: 'API 不存在' });
  } catch (error) {
    console.error(error);
    return json(res, 400, { ok: false, error: error.message || '請求失敗' });
  }
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

function serveStatic(res, pathname, fingerprinted = false) {
  const decoded = decodeURIComponent(pathname);
  const requested = decoded === '/' ? '/index.html' : decoded;
  if (requested === '/index.html') {
    res.writeHead(200, { 'Content-Type': mimeTypes['.html'], 'Cache-Control': 'no-cache' });
    return res.end(STAMPED_INDEX);
  }
  if (requested === '/service-worker.js') {
    res.writeHead(200, { 'Content-Type': mimeTypes['.js'], 'Cache-Control': 'no-cache' });
    return res.end(STAMPED_SERVICE_WORKER);
  }
  const safePath = path.normalize(requested).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) return text(res, 403, 'Forbidden');

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      res.writeHead(200, { 'Content-Type': mimeTypes['.html'], 'Cache-Control': 'no-cache' });
      return res.end(STAMPED_INDEX);
    }

    fs.readFile(filePath, (error, data) => {
      if (error) return text(res, 500, 'Server error');
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': mimeTypes[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : fingerprinted ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
      });
      res.end(data);
    });
  });
}

// 前端版本：所有 public 檔案內容的雜湊。部署了新的前端，版本就會改變，手機會自動更新。
const FILE_HASHES = new Map(); // '/app.js' → 內容雜湊，用來自動替換網址上的 ?v=
const CLIENT_VERSION = (() => {
  const hash = crypto.createHash('sha1');
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else {
        const content = fs.readFileSync(full);
        hash.update(entry.name);
        hash.update(content);
        const webPath = `/${path.relative(PUBLIC_DIR, full).split(path.sep).join('/')}`;
        FILE_HASHES.set(webPath, crypto.createHash('sha1').update(content).digest('hex').slice(0, 10));
      }
    }
  };
  try {
    walk(PUBLIC_DIR);
  } catch {
    hash.update(String(Date.now()));
  }
  return hash.digest('hex').slice(0, 12);
})();

// 自動加上內容指紋：只要檔案內容改了，網址就跟著改，手機一定會抓到最新版，
// 不會再因為忘記手動改 ?v= 而一直用到舊的快取。
function stampUrl(webPath, fallback) {
  const fileHash = FILE_HASHES.get(webPath);
  return fileHash ? `${webPath}?v=${fileHash}` : fallback;
}

function buildStampedIndex() {
  // 頁面自己記得是哪一版：從離線快取打開舊頁面時，才知道要更新
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').replace('<html lang="zh-Hant">', `<html lang="zh-Hant" data-version="${CLIENT_VERSION}">`);
  return Buffer.from(html.replace(/(src|href)="(\/[^"?#]+\.(?:js|css))(?:\?v=[^"]*)?"/g, (match, attr, webPath) => `${attr}="${stampUrl(webPath, webPath)}"`));
}

function buildStampedServiceWorker() {
  let code = fs.readFileSync(path.join(PUBLIC_DIR, 'service-worker.js'), 'utf8');
  code = code.replace(/const CACHE_NAME = '[^']*';/, `const CACHE_NAME = 'fire-passing-shell-${CLIENT_VERSION}';`);
  // 只改「要預先快取的清單」，停用舊腳本的清單要保持原樣
  code = code.replace(/const APP_SHELL = \[[\s\S]*?\];/, (block) => block.replace(/'(\/[^'?#]+\.(?:js|css))(?:\?v=[^']*)?'/g, (match, webPath) => `'${stampUrl(webPath, webPath)}'`));
  return Buffer.from(code);
}

const STAMPED_INDEX = buildStampedIndex();
const STAMPED_SERVICE_WORKER = buildStampedServiceWorker();

const BASE_MANIFEST = JSON.parse(fs.readFileSync(path.join(PUBLIC_DIR, 'manifest.webmanifest'), 'utf8'));

/** 火焰圖示 PNG：/flame-icon.png?c=fff0a8-ff9f43-ff4d2e-7e1f2b_ember&s=192（格式見 flame-icon.js 的 parseLook） */
async function serveFlameIcon(res, url) {
  try {
    const size = parseSize(url.searchParams.get('s'));
    const png = await flameIconPng(parseLook(url.searchParams.get('c')), size, url.searchParams.has('m'));
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Content-Length': png.length,
      'Cache-Control': 'public, max-age=31536000, immutable'
    });
    res.end(png);
  } catch (error) {
    console.error(error);
    text(res, 500, 'Icon error');
  }
}

/** 動態 manifest：帶入 ?c= 時，安裝後的 App 圖示就是那一把火。 */
function readCookie(req, name) {
  const match = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : '';
}

function serveManifest(req, res, url) {
  // 沒有指定顏色時，使用「換圖示」存下的選擇（cookie），否則用預設火焰。
  const key = lookKey(parseLook(url.searchParams.get('c') || readCookie(req, 'fp_icon')));
  const icon = (size, purpose) => ({
    src: `/flame-icon.png?c=${key}&s=${size}${purpose === 'maskable' ? '&m=1' : ''}&v=9`,
    sizes: `${size}x${size}`,
    type: 'image/png',
    purpose
  });
  const manifest = {
    ...BASE_MANIFEST,
    // 手機鎖直的，敲的時候畫面才不會跟著轉；平板常常橫著放、立在桌上，不鎖
    ...(/Mobile|iPhone/.test(req.headers['user-agent'] || '') ? {} : { orientation: 'any' }),
    icons: [
      icon(192, 'any'),
      icon(512, 'any'),
      icon(192, 'maskable'),
      icon(512, 'maskable'),
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }
    ]
  };
  const body = JSON.stringify(manifest);
  res.writeHead(200, {
    'Content-Type': mimeTypes['.webmanifest'],
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
    Vary: 'Cookie, User-Agent'
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    return handleApi(req, res, url.pathname, url);
  }
  if (req.method === 'GET' && url.pathname === '/flame-icon.png') return serveFlameIcon(res, url);
  if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') return serveManifest(req, res, url);
  return serveStatic(res, url.pathname, url.searchParams.has('v'));
});

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    for (const [deviceId, device] of room.devices.entries()) {
      if (now - device.lastSeen > DEVICE_TTL_MS) room.devices.delete(deviceId);
    }
    if (room.devices.size === 0 && now - room.updatedAt > ROOM_TTL_MS) rooms.delete(code);
  }
  for (const [deviceId, entry] of pendingBumps.entries()) {
    if (entry.done || now - entry.at > BUMP_WINDOW_MS * 4) pendingBumps.delete(deviceId);
  }
  for (const [deviceId, entry] of pendingTouches.entries()) {
    if (entry.done || now - entry.at > TOUCH_WINDOW_MS * 4) pendingTouches.delete(deviceId);
  }
}, 60_000).unref();

// 預先做好每一種火的小圖示，第一次顯示就不必等待。
const ICON_LOOKS = Object.entries({
  ember: 'fff0a8-ff9f43-ff4d2e-7e1f2b', azure: 'e9ffff-69e7ff-168cff-3927a8', dream: 'fff0ff-ff8bd8-9a5cff-43206f',
  forest: 'f2ffd5-9cff64-1fd69a-15665c', spark: 'ffffff-ffe47d-ff9d42-e64535'
}).map(([type, colors]) => `${colors}_${type}`);

function prewarmIcons() {
  ICON_LOOKS.reduce(
    (chain, key) => chain.then(() => flameIconPng(parseLook(key), 96)).catch(() => {}),
    Promise.resolve()
  );
}

server.listen(PORT, HOST, () => {
  setTimeout(prewarmIcons, 1500).unref();
  console.log(`\n🔥 傳火計畫已啟動`);
  console.log(`本機：http://localhost:${PORT}`);
  console.log(`同網路手機：請以電腦區域網路 IP 開啟，例如 http://192.168.1.10:${PORT}`);
  console.log('正式使用碰撞感測時，建議部署到 HTTPS 網址。\n');
});

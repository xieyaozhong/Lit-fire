'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { flameIconPng, parseColors, parseSize, colorsKey } = require('./flame-icon');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const ROOM_TTL_MS = 1000 * 60 * 60 * 8;
const DEVICE_TTL_MS = 1000 * 60 * 10;
const BUMP_WINDOW_MS = 1700;
const MATCH_COOLDOWN_MS = 2000;
const REMOTE_GRACE_MS = 320;
const FUSION_MAX_PARTS = 6;
const RARITY_RANK = {
  ember: 1, azure: 1, dream: 1, forest: 1, spark: 1,
  rainbow: 2, frost: 2, thunder: 2, tide: 2,
  heart: 3, echo: 3, 'blue-party': 3, dawn: 3,
  dark: 4, 'pure-spark': 4,
  moon: 2, phoenix: 2, sakura: 3, galaxy: 3, aurora: 4
};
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

function validFlame(flame) {
  if (!flame || typeof flame !== 'object') return null;
  const colors = Array.isArray(flame.colors)
    ? flame.colors.filter((item) => /^#[0-9a-f]{6}$/i.test(String(item))).slice(0, 4)
    : [];
  if (colors.length < 2) return null;

  return {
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
    ...(Array.isArray(flame.fusion?.parts)
      ? { fusion: { parts: flame.fusion.parts.map((part) => String(part).slice(0, 12)).filter(Boolean).slice(0, FUSION_MAX_PARTS) } }
      : {})
  };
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
function resolveRoles(a, b) {
  const aHas = Boolean(a.flame);
  const bHas = Boolean(b.flame);
  if (!aHas && !bHas) return { reason: 'no-flame' };
  if (aHas && !bHas) return { source: a, receiver: b };
  if (bHas && !aHas) return { source: b, receiver: a };
  if (sameFlame(a.flame, b.flame)) return { reason: 'same-flame' };
  // 兩邊都有火：預設融合成同一把新火；只有手動按「我要接火」的一方會直接接收對方的火。
  const aTakes = a.intentManual && a.intent === 'receive';
  const bTakes = b.intentManual && b.intent === 'receive';
  if (aTakes && !bTakes) return { source: b, receiver: a };
  if (bTakes && !aTakes) return { source: a, receiver: b };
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
    fusion: { parts }
  };
}

function fuseDevices(a, aRoom, b, bRoom) {
  const now = Date.now();
  const fused = fuseFlame(a.flame, b.flame);
  a.flame = { ...fused, id: makeId() };
  b.flame = { ...fused, id: makeId() };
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
    receivedAt: now
  };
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
  if (pendingBumps.get(entry.device.id) === entry) pendingBumps.delete(entry.device.id);
  if (entry.res.writableEnded || entry.res.destroyed) return;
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
  const isLocal = (entry) => (ip && entry.ip === ip) || (entry.room === room && room.code !== LOBBY_CODE);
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

function matchEntries(a, b) {
  const roles = resolveRoles(a.device, b.device);
  if (roles.reason) {
    finishPending(a, { reason: roles.reason });
    finishPending(b, { reason: roles.reason });
    return undefined;
  }
  const roomOf = (device) => (device === a.device ? a.room : b.room);
  const transfer = roles.fuse
    ? fuseDevices(a.device, a.room, b.device, b.room)
    : transferFlame(roles.source, roomOf(roles.source), roles.receiver, roomOf(roles.receiver));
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
      if (!touchDevice(room, deviceId)) return json(res, 404, { ok: false, error: '裝置已離開房間' });
      return json(res, 200, { ok: true, state: roomState(room, deviceId) });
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
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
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

/** 火焰圖示 PNG：/flame-icon.png?c=fff0a8-ff9f43-ff4d2e-7e1f2b&s=192 */
async function serveFlameIcon(res, url) {
  try {
    const colors = parseColors(url.searchParams.get('c'));
    const size = parseSize(url.searchParams.get('s'));
    const png = await flameIconPng(colors, size);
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

/** 動態 manifest：帶入 ?c= 時，安裝後的 App 圖示就是那一把火的顏色。 */
function readCookie(req, name) {
  const match = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : '';
}

function serveManifest(req, res, url) {
  // 沒有指定顏色時，使用「換圖示」存下的選擇（cookie），否則用預設火焰。
  const key = colorsKey(parseColors(url.searchParams.get('c') || readCookie(req, 'fp_icon')));
  const icon = (size, purpose) => ({
    src: `/flame-icon.png?c=${key}&s=${size}`,
    sizes: `${size}x${size}`,
    type: 'image/png',
    purpose
  });
  const manifest = {
    ...BASE_MANIFEST,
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
    Vary: 'Cookie'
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
}, 60_000).unref();

// 預先畫好 15 種基本火焰的圖示，常見的圖示第一次顯示就不必等待。
const PICKER_PALETTES = [
  'fff0a8-ff9f43-ff4d2e-7e1f2b', 'e9ffff-69e7ff-168cff-3927a8', 'fff0ff-ff8bd8-9a5cff-43206f',
  'f2ffd5-9cff64-1fd69a-15665c', 'ffffff-ffe47d-ff9d42-e64535', 'ff5c5c-ffd65c-48e48d-6b71ff',
  'f7ffff-b8f4ff-4fc3ff-5b7cff', 'fff9b0-ffd60a-9d4edd-3a0ca3', 'd9fff8-4ee3c4-00a8cc-224d8f',
  'fff2f8-ffadd2-ff5ca8-9b245f', 'f7fbff-b9ddff-7f76ff-30236f', 'effcff-6ee7ff-147cff-2720a8',
  'fffdf0-ffe08a-ff9f5a-d84a32', 'e9e4ff-7660b8-2a1d45-050308', 'ffffff-fff7c7-ffd95e-ff8b35',
  'fbfdff-dfe8ff-9fb4ff-2d3170', 'fff6d6-ffcf5c-ff5a6e-7d1650', 'fffafc-ffd3e6-ff8fbf-5d7f4e',
  'f8f6ff-c3b6ff-6f6cff-1b1446', 'f2fff9-86ffcf-43c8ff-6a3dff'
];

function prewarmIcons() {
  PICKER_PALETTES.reduce(
    (chain, key) => chain.then(() => flameIconPng(parseColors(key), 144)).catch(() => {}),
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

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
    origin: String(flame.origin || '').slice(0, 30)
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
  if (a.intent === 'send' && b.intent === 'receive') return { source: a, receiver: b };
  if (b.intent === 'send' && a.intent === 'receive') return { source: b, receiver: a };
  return { reason: a.intent === 'receive' ? 'both-receive' : 'both-send' };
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
  } else {
    device.intent = device.flame ? 'send' : 'receive';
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
  const transfer = transferFlame(roles.source, roomOf(roles.source), roles.receiver, roomOf(roles.receiver));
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

function serveStatic(res, pathname) {
  const decoded = decodeURIComponent(pathname);
  const requested = decoded === '/' ? '/index.html' : decoded;
  const safePath = path.normalize(requested).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) return text(res, 403, 'Forbidden');

  fs.stat(filePath, (statError, stats) => {
    if (statError || !stats.isFile()) {
      const fallback = path.join(PUBLIC_DIR, 'index.html');
      return fs.readFile(fallback, (fallbackError, data) => {
        if (fallbackError) return text(res, 404, 'Not found');
        res.writeHead(200, { 'Content-Type': mimeTypes['.html'], 'Cache-Control': 'no-cache' });
        res.end(data);
      });
    }

    fs.readFile(filePath, (error, data) => {
      if (error) return text(res, 500, 'Server error');
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': mimeTypes[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
      });
      res.end(data);
    });
  });
}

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
function serveManifest(res, url) {
  const key = colorsKey(parseColors(url.searchParams.get('c')));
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
    'Cache-Control': 'no-cache'
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    return handleApi(req, res, url.pathname, url);
  }
  if (req.method === 'GET' && url.pathname === '/flame-icon.png') return serveFlameIcon(res, url);
  if (req.method === 'GET' && url.pathname === '/manifest.webmanifest') return serveManifest(res, url);
  return serveStatic(res, url.pathname);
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

server.listen(PORT, HOST, () => {
  console.log(`\n🔥 傳火計畫已啟動`);
  console.log(`本機：http://localhost:${PORT}`);
  console.log(`同網路手機：請以電腦區域網路 IP 開啟，例如 http://192.168.1.10:${PORT}`);
  console.log('正式使用碰撞感測時，建議部署到 HTTPS 網址。\n');
});

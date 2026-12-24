'use strict';

const $ = (selector) => document.querySelector(selector);

const elements = {
  ambientCanvas: $('#ambientCanvas'),
  joinPanel: $('#joinPanel'),
  experiencePanel: $('#experiencePanel'),
  nameInput: $('#nameInput'),
  roomInput: $('#roomInput'),
  createRoomButton: $('#createRoomButton'),
  joinRoomButton: $('#joinRoomButton'),
  joinMessage: $('#joinMessage'),
  roomCodeLabel: $('#roomCodeLabel'),
  connectionBadge: $('#connectionBadge'),
  shareRoomButton: $('#shareRoomButton'),
  leaveRoomButton: $('#leaveRoomButton'),
  ignitionStage: $('#ignitionStage'),
  flameCanvas: $('#flameCanvas'),
  ignitionButton: $('#ignitionButton'),
  ignitionText: $('#ignitionText'),
  tapRipples: $('#tapRipples'),
  rhythmDots: $('#rhythmDots'),
  tempoLabel: $('#tempoLabel'),
  flameCard: $('#flameCard'),
  flameSigil: $('#flameSigil'),
  flameName: $('#flameName'),
  flameDescription: $('#flameDescription'),
  resetFlameButton: $('#resetFlameButton'),
  sendRoleButton: $('#sendRoleButton'),
  receiveRoleButton: $('#receiveRoleButton'),
  motionOrb: $('#motionOrb'),
  motionStatus: $('#motionStatus'),
  motionHint: $('#motionHint'),
  enableMotionButton: $('#enableMotionButton'),
  sensitivityInput: $('#sensitivityInput'),
  sensitivityOutput: $('#sensitivityOutput'),
  simulateBumpButton: $('#simulateBumpButton'),
  copyLinkButton: $('#copyLinkButton'),
  transferStatus: $('#transferStatus'),
  peopleList: $('#peopleList'),
  helpButton: $('#helpButton'),
  helpDialog: $('#helpDialog'),
  closeHelpButton: $('#closeHelpButton'),
  toast: $('#toast')
};

const FLAME_TYPES = {
  ember: {
    name: '恆星火',
    description: '穩定而持續的節拍，像守住約定的橙紅火光。',
    colors: ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b'],
    sigil: '☀'
  },
  azure: {
    name: '疾風火',
    description: '快速密集的節奏，點燃清亮而銳利的藍色火焰。',
    colors: ['#e9ffff', '#69e7ff', '#168cff', '#3927a8'],
    sigil: '↯'
  },
  dream: {
    name: '夢燼',
    description: '緩慢留白的節奏，形成安靜流動的紫粉火光。',
    colors: ['#fff0ff', '#ff8bd8', '#9a5cff', '#43206f'],
    sigil: '☾'
  },
  forest: {
    name: '森靈火',
    description: '長短交錯的節奏，像枝葉間跳動的翠綠生命火。',
    colors: ['#f2ffd5', '#9cff64', '#1fd69a', '#15665c'],
    sigil: '✤'
  },
  spark: {
    name: '星火',
    description: '帶有切分與驚喜的節奏，迸發金白色的傳承火種。',
    colors: ['#ffffff', '#ffe47d', '#ff9d42', '#e64535'],
    sigil: '✦'
  }
};

const LOBBY_CODE = 'LOBBY';
const BUMP_COOLDOWN_MS = 900;
const SUCCESS_QUIET_MS = 2600;

const IDLE_TEXT = '用你的節奏<br>敲亮炭火';
const icon = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

const BUMP_REASONS = {
  'no-partner': ['沒有感應到另一支手機', '兩支手機要在差不多同一瞬間輕碰；或是把兩個火環疊在一起，停一秒。', 'bump'],
  'no-flame': ['兩支手機都還沒有火', '請其中一人先敲擊火環點出火焰，再碰一次。', 'ring'],

  'same-flame': ['你們已經擁有同一簇火', '這把火已經傳過了，試著碰碰下一位旅人吧！', 'flame'],
  'first-knock': ['再碰一下！', '兩支手機都還沒有火——像敲燧石一樣，6 秒內再碰一次，就能一起擦出火。', 'spark'],
  'in-fusion': ['這把火已經融在裡面了', '對方的火已經是你們融合火的素材，換一把不同的火再碰一次吧！', 'fuse']
};

const state = {
  roomCode: '',
  deviceId: '',
  deviceName: '',
  mode: 'open',
  role: 'receive',
  roleManual: false,
  lastFlamePresence: null,
  onlineCount: 0,
  pollInFlight: false,
  rejoining: false,
  successAt: 0,
  flame: null,
  isResettingFlame: false,
  flameRevision: 0,
  ignoreEmptyServerUntil: 0,
  tapTimes: [],
  finalizeTimer: null,
  pollTimer: null,
  lastTransferId: '',
  motionEnabled: false,
  motionHandler: null,
  lastMotionMagnitude: null,
  lastBumpAt: 0,
  lastApiErrorAt: 0,
  flameParticles: [],
  ambientParticles: [],
  toastTimer: null,
  heldState: null
};

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function mean(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function standardDeviation(values) {
  if (values.length < 2) return 0;
  const avg = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - avg) ** 2)));
}

function hashNumbers(values) {
  let hash = 2166136261;
  values.forEach((value) => {
    hash ^= Math.round(value * 1000);
    hash = Math.imul(hash, 16777619);
  });
  return Math.abs(hash >>> 0);
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => elements.toast.classList.remove('show'), 2200);
}

function setJoinMessage(message, isError = false) {
  elements.joinMessage.textContent = message;
  elements.joinMessage.style.color = isError ? '#ffb3c2' : '#caffdf';
}

// ---------- 手上的火記在這支手機裡：關掉 App 再打開，火還在 ----------
const KEEP_FLAME = 'firePassFlame';
function keepFlame(flame) {
  try {
    if (flame) localStorage.setItem(KEEP_FLAME, JSON.stringify(flame));
    else localStorage.removeItem(KEEP_FLAME);
  } catch {
    // 不能存就只在這次開著的時候有火
  }
}
function keptFlame() {
  try {
    const flame = JSON.parse(localStorage.getItem(KEEP_FLAME) || 'null');
    return flame && Array.isArray(flame.colors) ? flame : null;
  } catch {
    return null;
  }
}
// 同一個瀏覽器開了兩個分頁時，火只在其中一個手上，不會變成兩把
const tabs = typeof BroadcastChannel === 'function' ? new BroadcastChannel('fire-pass') : null;
tabs?.addEventListener('message', (event) => {
  if (event.data === 'who-has-fire' && state.flame) tabs.postMessage('i-have-fire');
});
window.addEventListener('pagehide', () => tabs?.close()); // 正在關掉的分頁不算
function heldInAnotherTab() {
  if (!tabs) return Promise.resolve(false);
  return new Promise((resolve) => {
    const hear = (event) => { if (event.data === 'i-have-fire') finish(true); };
    const timer = setTimeout(() => finish(false), 220);
    function finish(held) {
      clearTimeout(timer);
      tabs.removeEventListener('message', hear);
      resolve(held);
    }
    tabs.addEventListener('message', hear);
    tabs.postMessage('who-has-fire');
  });
}

async function api(path, options = {}) {
  const { timeout = 12000, ...fetchOptions } = options;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeout) : 0;
  try {
    const response = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(fetchOptions.headers || {}) },
      cache: 'no-store',
      ...fetchOptions,
      ...(controller ? { signal: controller.signal } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      const error = new Error(data.error || `連線失敗（${response.status}）`);
      error.status = response.status;
      throw error;
    }
    return data;
  } catch (error) {
    if (error?.name === 'AbortError') {
      const timeoutError = new Error('連線逾時，請再試一次');
      timeoutError.status = 0;
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function roomUrl() {
  const url = new URL(window.location.href);
  url.hash = '';
  url.searchParams.delete('airdrop');
  if (state.mode === 'room' && state.roomCode) url.searchParams.set('room', state.roomCode);
  else url.searchParams.delete('room');
  return url.toString();
}

async function copyText(text, successMessage) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMessage);
  } catch {
    const input = document.createElement('textarea');
    input.value = text;
    document.body.appendChild(input);
    input.select();
    document.execCommand('copy');
    input.remove();
    showToast(successMessage);
  }
}

/**
 * kind = 'open'：不需要房間代碼，和任何同時碰撞的手機自動配對。
 * kind = 'room'：使用私人房間代碼（留空則建立新的私人房間）。
 */
async function joinRoom(kind = 'open', { auto = false } = {}) {
  const name = elements.nameInput.value.trim() || '星火旅人';
  const requestedRoom = kind === 'room' ? elements.roomInput.value.trim() : '';
  if (kind === 'room' && requestedRoom && requestedRoom.length < 5) {
    setJoinMessage('請輸入完整的 5 碼房間代碼，或留空建立新的私人房間。', true);
    return false;
  }

  elements.createRoomButton.disabled = true;
  elements.joinRoomButton.disabled = true;
  setJoinMessage(auto ? '正在自動連線…（伺服器剛喚醒時要 30～60 秒）' : '正在連線…');
  // 等的時候炭火一下一下地迸，讓人知道還在連
  document.body.dataset.connecting = '';
  const pulse = setInterval(() => window.firePassHearth?.tap(0.6), 1500);

  try {
    // 「一鍵換圖示」重新整理時，把原本的火帶回來。
    let carriedFlame = null;
    try {
      carriedFlame = JSON.parse(sessionStorage.getItem('firePassCarryFlame') || 'null');
      sessionStorage.removeItem('firePassCarryFlame');
    } catch {
      carriedFlame = null;
    }
    const joinBody = kind === 'open' ? { name, mode: 'open' } : { name, roomCode: requestedRoom };
    if (!Array.isArray(carriedFlame?.colors)) {
      // 上次關掉 App 時手上的火
      carriedFlame = keptFlame();
      if (carriedFlame && (await heldInAnotherTab())) carriedFlame = null;
      if (!carriedFlame) document.body.classList.remove('asleep');
    }
    if (carriedFlame) joinBody.flame = carriedFlame;
    const data = await api('/api/join', {
      method: 'POST',
      timeout: 45000,
      body: JSON.stringify(joinBody)
    });

    state.deviceName = name;
    localStorage.setItem('firePassingName', name);
    document.body.classList.add('entering');
    await new Promise((resolve) => setTimeout(resolve, 240));
    enterExperience(data);
    setTimeout(wakeFlame, 650);
    setJoinMessage('');
    if (!document.body.classList.contains('waking')) showToast(state.mode === 'open' ? '已連線，碰一下身邊的手機就能傳火' : `已進入私人房間 ${state.roomCode}`);
    return true;
  } catch (error) {
    setJoinMessage(error.message, true);
    return false;
  } finally {
    clearInterval(pulse);
    delete document.body.dataset.connecting;
    document.body.classList.remove('entering');
    elements.createRoomButton.disabled = false;
    elements.joinRoomButton.disabled = false;
  }
}

function enterExperience(data) {
  state.roomCode = data.roomCode;
  state.deviceId = data.deviceId;
  state.mode = data.state?.mode || (data.roomCode === LOBBY_CODE ? 'open' : 'room');

  const isOpen = state.mode === 'open';
  const roomLabel = document.querySelector('.room-strip .mini-label');
  if (roomLabel) roomLabel.textContent = isOpen ? '傳火模式' : '私人房間';
  elements.roomCodeLabel.textContent = isOpen ? '自動配對' : state.roomCode;
  elements.copyLinkButton.textContent = isOpen ? '複製邀請連結' : '複製房間連結';
  elements.joinPanel.classList.add('hidden');
  elements.experiencePanel.classList.remove('hidden');
  setStage('live');
  setOnline(true);

  history.replaceState({}, '', roomUrl());

  applyServerState(data.state, true);
  syncAutoRole(Boolean(state.flame), { force: true });
  startPolling();
}

/** join：開始畫面（火環只是一盆炭）；live：可以點火、傳火。 */
function setStage(stage) {
  document.body.dataset.stage = stage;
  document.body.dataset.mode = state.mode;
  elements.ignitionButton.tabIndex = stage === 'live' ? 0 : -1;
  elements.ignitionButton.setAttribute('aria-hidden', String(stage !== 'live'));
}

function setOnline(online) {
  elements.connectionBadge.textContent = online ? '已連線' : '重新連線';
  elements.connectionBadge.classList.toggle('online', online);
}

function leaveRoom() {
  stopPolling();
  disableMotion();
  state.roomCode = '';
  state.deviceId = '';
  state.flame = null;
  state.lastTransferId = '';
  state.lastFlamePresence = null;
  elements.experiencePanel.classList.add('hidden');
  elements.joinPanel.classList.remove('hidden');
  setStage('join');
  elements.roomInput.value = '';
  resetFlameUi();
  const url = new URL(window.location.href);
  url.searchParams.delete('room');
  history.replaceState({}, '', url);
}

function startPolling() {
  stopPolling();
  pollState();
  state.pollTimer = setInterval(pollState, 850);
}

function stopPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  state.pollTimer = null;
}

async function pollState() {
  if (!state.roomCode || !state.deviceId || state.pollInFlight || state.rejoining) return;
  state.pollInFlight = true;
  try {
    const overlap = state.motionEnabled ? window.firePassOverlap : null;
    const asked = performance.now();
    const data = await api(`/api/state?room=${encodeURIComponent(state.roomCode)}&device=${encodeURIComponent(state.deviceId)}${overlap?.query() || ''}`, { timeout: 8000 });
    overlap?.timed(performance.now() - asked);
    setOnline(true);
    applyServerState(data.state);
  } catch (error) {
    if (error.status === 404) {
      // 伺服器重啟或手機休眠太久：自動重新加入並帶回原本的火焰。
      rejoinSilently();
      return;
    }
    setOnline(false);
    if (Date.now() - state.lastApiErrorAt > 5000) {
      state.lastApiErrorAt = Date.now();
      showToast(error.message);
    }
  } finally {
    state.pollInFlight = false;
  }
}

async function rejoinSilently() {
  if (state.rejoining || !state.roomCode) return;
  state.rejoining = true;
  setOnline(false);
  try {
    const body = { name: state.deviceName || elements.nameInput.value.trim() || '星火旅人' };
    if (state.mode === 'open') body.mode = 'open';
    else body.roomCode = state.roomCode;
    if (state.flame) body.flame = state.flame;
    const data = await api('/api/join', { method: 'POST', timeout: 45000, body: JSON.stringify(body) });
    state.roomCode = data.roomCode;
    state.deviceId = data.deviceId;
    setOnline(true);
    applyServerState(data.state);
    if (state.roleManual) syncIntent();
  } catch {
    // 下一次輪詢會再試。
  } finally {
    state.rejoining = false;
  }
}

function resumeConnection() {
  if (!state.roomCode || document.hidden) return;
  if (!state.pollTimer) startPolling();
  else pollState();
}

function applyServerState(serverState, initial = false) {
  if (!serverState) return;
  // 兩個火環還疊著、螢幕被蓋住：等拿開了再演，不然會錯過
  if (!initial && serverState.lastTransfer && serverState.lastTransfer.id !== state.lastTransferId
    && window.firePassOverlap?.waits(serverState.lastTransfer, state.deviceId, () => applyServerState(state.heldState))) {
    state.heldState = serverState;
    return;
  }
  if (Number.isFinite(serverState.onlineCount)) state.onlineCount = serverState.onlineCount;
  if (serverState.mode) state.mode = serverState.mode;
  renderPeople(serverState.devices || []);

  // 火要換人了：讓儀式先把舊的字收走，新的名字等儀式走完才揭曉
  const coming = serverState.lastTransfer;
  if (!initial && coming && coming.id !== state.lastTransferId && (coming.toId === state.deviceId || (coming.fromId === state.deviceId && coming.kind))) {
    window.dispatchEvent(new CustomEvent('firepass:before-transfer'));
  }

  const current = serverState.current;
  if (current) {
    const incomingFlame = current.flame || null;
    const ignoreStaleFlame = state.isResettingFlame && incomingFlame;
    const ignoreStaleEmpty = !incomingFlame && state.flame && Date.now() < state.ignoreEmptyServerUntil;
    const changed = JSON.stringify(incomingFlame) !== JSON.stringify(state.flame);
    if (changed && !ignoreStaleFlame && !ignoreStaleEmpty) {
      clearFlameVisuals();
      state.flame = incomingFlame;
      if (state.flame) {
        state.ignoreEmptyServerUntil = 0;
        renderFlame(state.flame, !initial);
      } else {
        keepFlame(null);
        resetFlameUi(false);
      }
    }
  }

  const transfer = serverState.lastTransfer;
  if (transfer && transfer.id !== state.lastTransferId) {
    state.lastTransferId = transfer.id;
    const involved = transfer.toId === state.deviceId || transfer.fromId === state.deviceId;
    // 首次載入時看到的是以前的紀錄，不再重播成功動畫。
    if (!initial && involved && transfer.kind === 'kindle') {
      const partner = transfer.fromId === state.deviceId ? transfer.toName : transfer.fromName;
      state.successAt = Date.now();
      setTransferStatus('success', '一起擦出了火', `你和 ${partner} 像敲燧石一樣，擦出了「${transfer.flameName}」。`, 'spark');
      window.dispatchEvent(new CustomEvent('firepass:transfer', { detail: { direction: 'kindle', transfer } }));
      scheduleRelayHint();
    } else if (!initial && involved && transfer.kind === 'split') {
      const mine = transfer.fromId === state.deviceId;
      const partner = mine ? transfer.toName : transfer.fromName;
      const myName = mine ? transfer.fromFlameName : transfer.toFlameName;
      state.successAt = Date.now();
      setTransferStatus('success', '融合火分開了', `你和 ${partner} 的融合火各自分開，你的火變回「${myName}」。`, 'split');
      window.dispatchEvent(new CustomEvent('firepass:transfer', { detail: { direction: 'split', transfer } }));
      scheduleRelayHint();
    } else if (!initial && involved && transfer.kind === 'fusion') {
      const partner = transfer.fromId === state.deviceId ? transfer.toName : transfer.fromName;
      state.successAt = Date.now();
      const swapped = transfer.replaced ? `換掉了「${transfer.replaced}」，` : '';
      setTransferStatus('success', '兩把火交融成功', `你和 ${partner} 的火${swapped}交融成「${transfer.flameName}」。`, 'fuse');
      window.dispatchEvent(new CustomEvent('firepass:transfer', { detail: { direction: 'fusion', transfer } }));
      scheduleRelayHint();
    } else if (!initial && transfer.toId === state.deviceId) {
      state.successAt = Date.now();
      setTransferStatus('success', '火焰已傳入你的手中', `${transfer.fromName} 把「${transfer.flameName}」傳給了你。`, 'flame');
      window.dispatchEvent(new CustomEvent('firepass:transfer', { detail: { direction: 'received', transfer } }));
      scheduleRelayHint();
    } else if (!initial && transfer.fromId === state.deviceId) {
      state.successAt = Date.now();
      setTransferStatus('success', '傳火成功', `你的「${transfer.flameName}」已傳給 ${transfer.toName}。`, 'check');
      window.dispatchEvent(new CustomEvent('firepass:transfer', { detail: { direction: 'sent', transfer } }));
    }
  }

  if (current) syncAutoRole(Boolean(state.flame));
}

function scheduleRelayHint() {
  const successAt = state.successAt;
  setTimeout(() => {
    if (state.successAt !== successAt || !state.flame) return;
    if (!elements.transferStatus.classList.contains('success')) return;
    setTransferStatus('idle', '火已在你手中', state.flame?.fusion?.materials
      ? '碰沒有火的手機就能傳下去；碰一般的火會換掉一個素材；碰另一把融合火就會各自變回原本的火。'
      : '碰沒有火的手機就能傳下去；碰有火的手機會再融合出新的火。', 'flame');
  }, SUCCESS_QUIET_MS + 600);
}

/** 有火就自動當傳火方，沒火就自動接火；手動選的角色保留到火焰狀態改變為止。 */
function syncAutoRole(hasFlame, { force = false } = {}) {
  if (!force && state.lastFlamePresence === hasFlame) return;
  state.lastFlamePresence = hasFlame;
  state.roleManual = false;
  const quiet = Date.now() - state.successAt < SUCCESS_QUIET_MS
    || elements.transferStatus.classList.contains('searching');
  setRole(hasFlame ? 'send' : 'receive', { manual: false, quiet });
}

function renderPeople(devices) {
  elements.peopleList.innerHTML = '';
  if (!devices.length) {
    elements.peopleList.innerHTML = '<div class="person-row"><small>還沒有其他旅人</small></div>';
    return;
  }

  if (state.mode === 'open') {
    const others = Math.max(0, state.onlineCount - 1);
    const summary = document.createElement('div');
    summary.className = 'person-row';
    summary.innerHTML = `
      <div class="person-main">
        <span class="person-avatar">${icon('bump')}</span>
        <div>
          <strong>${others ? `另有 ${others} 位旅人在線` : '目前只有你在線'}</strong>
          <small>不用房間代碼，碰到誰就傳給誰</small>
        </div>
      </div>
      <small>自動配對</small>
    `;
    elements.peopleList.appendChild(summary);
  }

  devices.forEach((device) => {
    const row = document.createElement('div');
    row.className = 'person-row';
    const label = device.isCurrent ? `${device.name}（你）` : device.name;
    // 自己的火用畫面上看到的顏色（含變體），別人的用傳來的顏色
    const flameColor = !device.hasFlame ? '' : device.isCurrent ? 'rgb(var(--fire-rgb))' : /^#[0-9a-f]{6}$/i.test(device.flameColor || '') ? device.flameColor : 'rgb(var(--fire-rgb))';
    row.innerHTML = `
      <div class="person-main">
        <span class="person-avatar"${flameColor ? ` data-lit style="--flame:${flameColor}"` : ''}>${icon(device.hasFlame ? 'flame' : 'ring')}</span>
        <div>
          <strong>${escapeHtml(label)}</strong>
          <small>${device.hasFlame ? escapeHtml(device.flameName || '擁有火焰') : '等待火種'}</small>
        </div>
      </div>
      <small>${Date.now() - device.lastSeen < 8000 ? '在線' : '暫離'}</small>
    `;
    elements.peopleList.appendChild(row);
  });

  const otherCount = state.mode === 'open'
    ? Math.max(0, state.onlineCount - 1)
    : devices.filter((device) => !device.isCurrent).length;
  const statusTitle = elements.transferStatus.querySelector('strong')?.textContent || '';
  if (otherCount > 0 && elements.transferStatus.classList.contains('idle') && statusTitle === '等待另一支手機') {
    setTransferStatus('idle', '準備好了', '兩支手機輕碰一下，或把兩個火環疊在一起停一秒，有火的就會傳給沒火的。', 'bump');
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function registerTap(event) {
  event.preventDefault();

  if (state.flame || state.isResettingFlame) {
    navigator.vibrate?.([25, 35, 25]);
    showToast(state.isResettingFlame ? '火種正在熄滅，請稍候' : '請先熄滅目前火種');
    return;
  }

  const now = performance.now();
  const lastTap = state.tapTimes.at(-1);
  if (lastTap && now - lastTap > 1700) state.tapTimes = [];
  if (state.tapTimes.length >= 10) state.tapTimes.shift();
  state.tapTimes.push(now);

  elements.ignitionButton.classList.add('tapped');
  setTimeout(() => elements.ignitionButton.classList.remove('tapped'), 120);
  addRipple();
  navigator.vibrate?.(18);
  renderRhythmPreview();

  clearTimeout(state.finalizeTimer);
  state.finalizeTimer = setTimeout(finalizeRhythm, 1050);
}

function addRipple() {
  const ripple = document.createElement('span');
  ripple.className = 'tap-ripple';
  elements.tapRipples.appendChild(ripple);
  setTimeout(() => ripple.remove(), 750);
}

function getIntervals() {
  return state.tapTimes.slice(1).map((time, index) => time - state.tapTimes[index]);
}

function renderRhythmPreview() {
  const intervals = getIntervals();
  elements.rhythmDots.innerHTML = '';
  state.tapTimes.forEach((_, index) => {
    if (index > 0) {
      const gap = document.createElement('span');
      gap.className = 'rhythm-gap';
      gap.style.width = `${clamp(intervals[index - 1] / 22, 7, 40)}px`;
      elements.rhythmDots.appendChild(gap);
    }
    const dot = document.createElement('span');
    dot.className = 'rhythm-dot';
    dot.style.transform = `scale(${1 + Math.min(index, 5) * 0.05})`;
    elements.rhythmDots.appendChild(dot);
  });

  if (intervals.length) {
    elements.tempoLabel.textContent = `${Math.round(60000 / mean(intervals))} BPM`;
  } else {
    elements.tempoLabel.textContent = '-- BPM';
  }
  elements.ignitionText.innerHTML = state.tapTimes.length < 3 ? `再點 ${3 - state.tapTimes.length} 次` : '停下<br>成火';
}

function classifyRhythm(intervals) {
  const avg = mean(intervals);
  const std = standardDeviation(intervals);
  const variation = avg ? std / avg : 0;

  if (avg < 290) return 'azure';
  if (avg > 720) return 'dream';
  if (variation < 0.13) return 'ember';

  const alternationScores = [];
  for (let index = 1; index < intervals.length; index += 1) {
    alternationScores.push(Math.abs(intervals[index] - intervals[index - 1]) / Math.max(intervals[index], intervals[index - 1]));
  }
  if (variation > 0.42 || mean(alternationScores) > 0.38) return 'forest';
  return 'spark';
}

async function finalizeRhythm() {
  if (state.tapTimes.length < 3) {
    elements.ignitionText.innerHTML = '至少<br>點 3 次';
    setTimeout(() => {
      if (!state.flame) elements.ignitionText.innerHTML = IDLE_TEXT;
    }, 900);
    return;
  }

  const intervals = getIntervals();
  const type = classifyRhythm(intervals);
  const meta = FLAME_TYPES[type];
  const tempo = Math.round(60000 / mean(intervals));
  const flame = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    name: meta.name,
    colors: meta.colors,
    seed: hashNumbers(intervals),
    tempo,
    rhythm: intervals.map((value) => Math.round(value)),
    bornAt: Date.now(),
    origin: state.deviceName
  };

  const flameRevision = ++state.flameRevision;
  clearFlameVisuals();
  state.isResettingFlame = false;
  state.ignoreEmptyServerUntil = Date.now() + 10000;
  state.flame = flame;
  renderFlame(flame, true);
  syncAutoRole(true);
  elements.ignitionText.innerHTML = '火種已成';
  navigator.vibrate?.([35, 40, 80]);

  try {
    await api('/api/flame', {
      method: 'POST',
      body: JSON.stringify({ roomCode: state.roomCode, deviceId: state.deviceId, flame })
    });
    if (flameRevision !== state.flameRevision) return;
    state.ignoreEmptyServerUntil = Date.now() + 1800;
    setTransferStatus('idle', '火焰已準備好', '讓另一支手機加入同一房間，準備進行傳火。', 'flame');
  } catch (error) {
    if (flameRevision !== state.flameRevision) return;
    showToast(`火焰已生成，但同步失敗：${error.message}`);
  }
}

function renderFlame(flame, celebrate = false) {
  const meta = FLAME_TYPES[flame.type] || {
    name: flame.name || '未知火焰',
    description: '一簇從遠方傳來的火焰。',
    colors: flame.colors,
    sigil: '✦'
  };
  const colors = flame.colors?.length >= 2 ? flame.colors : meta.colors;

  elements.flameCard.classList.remove('empty');
  elements.flameCard.style.setProperty('--flame-primary', colors[1] || colors[0]);
  elements.flameCard.style.setProperty('--flame-secondary', colors[2] || colors[1]);
  elements.ignitionButton.classList.add('lit');
  elements.ignitionButton.style.setProperty('--flame-primary', colors[1] || colors[0]);
  elements.ignitionButton.style.setProperty('--flame-secondary', colors[2] || colors[1]);
  elements.flameName.textContent = flame.name || meta.name;
  elements.flameDescription.textContent = meta.description;
  elements.flameSigil.textContent = meta.sigil;
  elements.resetFlameButton.disabled = false;
  elements.tempoLabel.textContent = flame.tempo ? `${flame.tempo} BPM` : '-- BPM';

  if (Array.isArray(flame.rhythm) && flame.rhythm.length) {
    elements.rhythmDots.innerHTML = '';
    flame.rhythm.forEach((interval, index) => {
      if (index === 0) {
        const first = document.createElement('span');
        first.className = 'rhythm-dot';
        elements.rhythmDots.appendChild(first);
      }
      const gap = document.createElement('span');
      gap.className = 'rhythm-gap';
      gap.style.width = `${clamp(interval / 22, 7, 40)}px`;
      const dot = document.createElement('span');
      dot.className = 'rhythm-dot';
      elements.rhythmDots.append(gap, dot);
    });
  }

  keepFlame(flame);
  announceFlame(flame);
}

/** 通知其他模組（例如 App 圖示）目前的火焰已改變。 */
function announceFlame(flame) {
  window.dispatchEvent(new CustomEvent('firepass:flame', { detail: { flame: flame || null } }));
}

async function resetFlame(sendToServer = true) {
  const resetRevision = ++state.flameRevision;
  state.isResettingFlame = true;
  state.ignoreEmptyServerUntil = 0;
  clearTimeout(state.finalizeTimer);
  state.finalizeTimer = null;
  state.flame = null;
  state.tapTimes = [];
  keepFlame(null);
  clearFlameVisuals();
  resetFlameUi();
  syncAutoRole(false);

  if (!sendToServer || !state.roomCode) {
    if (resetRevision === state.flameRevision) state.isResettingFlame = false;
    return;
  }

  try {
    const data = await api('/api/flame', {
      method: 'POST',
      body: JSON.stringify({ roomCode: state.roomCode, deviceId: state.deviceId, flame: null })
    });
    if (resetRevision !== state.flameRevision || state.flame) return;
    state.isResettingFlame = false;
    applyServerState(data.state);
  } catch (error) {
    if (resetRevision !== state.flameRevision) return;
    state.isResettingFlame = false;
    showToast(error.message);
  }
}

function clearFlameVisuals() {
  state.flameParticles.length = 0;
  elements.tapRipples.innerHTML = '';

  const canvas = elements.flameCanvas;
  const context = canvas.getContext('2d');
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.restore();
}

function resetFlameUi(clearState = true) {
  if (clearState) state.flame = null;
  clearFlameVisuals();
  elements.flameCard.classList.add('empty');
  elements.flameCard.style.removeProperty('--flame-primary');
  elements.flameCard.style.removeProperty('--flame-secondary');
  elements.ignitionButton.classList.remove('lit');
  elements.ignitionButton.style.removeProperty('--flame-primary');
  elements.ignitionButton.style.removeProperty('--flame-secondary');
  elements.flameName.textContent = '尚未點燃';
  elements.flameDescription.textContent = '讓你的節奏決定火焰的顏色與性格。';
  elements.flameSigil.textContent = '✦';
  elements.resetFlameButton.disabled = true;
  elements.tempoLabel.textContent = '-- BPM';
  elements.rhythmDots.innerHTML = '';
  elements.ignitionText.innerHTML = IDLE_TEXT;
  announceFlame(null);
}

function setRole(role, { manual = false, quiet = false } = {}) {
  state.role = role;
  if (manual) state.roleManual = true;
  elements.sendRoleButton.classList.toggle('active', role === 'send');
  elements.receiveRoleButton.classList.toggle('active', role === 'receive');
  elements.sendRoleButton.dataset.auto = String(!state.roleManual && role === 'send');
  elements.receiveRoleButton.dataset.auto = String(!state.roleManual && role === 'receive');

  // 剛用節奏點著時，火已經在環裡、資料還沒從伺服器回來，也算有火
  const holding = Boolean(state.flame) || elements.ignitionButton.classList.contains('lit');
  if (!quiet) {
    if (role === 'send' && !holding) {
      setTransferStatus('idle', '尚未擁有火焰', '先敲擊火環點出火焰；沒有火時會自動變成接火。', 'ring');
    } else if (role === 'send') {
      setTransferStatus('idle', '準備傳火', '碰沒有火的手機，火會傳過去；碰有火的手機，兩把火會融合。', 'flame');
    } else if (holding && state.roleManual) {
      setTransferStatus('idle', '只接火、不融合', '碰到有火的手機時，你會直接換成對方的火。', 'hand');
    } else {
      setTransferStatus('idle', '準備接收火焰', '和有火的手機輕碰一下，或把火環疊在一起，就會接到火。', 'hand');
    }
  }

  if (manual) syncIntent();
}

async function syncIntent() {
  if (!state.roomCode || !state.deviceId) return;
  try {
    await api('/api/intent', {
      method: 'POST',
      body: JSON.stringify({ roomCode: state.roomCode, deviceId: state.deviceId, intent: state.role })
    });
  } catch (error) {
    showToast(error.message);
  }
}

function setTransferStatus(kind, title, detail, sign) {
  elements.transferStatus.className = `transfer-status ${kind}`;
  elements.transferStatus.innerHTML = `
    <span class="status-icon">${icon(sign)}</span>
    <div><strong>${escapeHtml(title)}</strong><p>${escapeHtml(detail)}</p></div>
  `;
}

function motionNeedsPermission() {
  return typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function';
}

/**
 * iPhone 必須在使用者點擊的當下要求權限，所以要在 click 處理器一開始（任何 await 之前）呼叫。
 * Android 不需要權限，直接回傳 true。
 */
function requestMotionAccess() {
  if (state.motionEnabled) return Promise.resolve(true);
  if (typeof DeviceMotionEvent === 'undefined') return Promise.resolve(false);
  if (!motionNeedsPermission()) return Promise.resolve(true);
  try {
    return DeviceMotionEvent.requestPermission()
      .then((permission) => permission === 'granted')
      .catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

async function activateMotionFrom(permissionPromise, { announce = false } = {}) {
  const granted = await permissionPromise;
  if (granted) {
    startMotion(announce);
  } else if (typeof DeviceMotionEvent === 'undefined') {
    elements.motionStatus.textContent = '此裝置不支援';
    elements.motionHint.textContent = '仍可兩人同時按「模擬碰撞」來傳火。';
  } else if (motionNeedsPermission()) {
    // 選過「不允許」之後，iPhone 在這次開啟期間不會再問
    elements.motionStatus.textContent = '沒有取得權限';
    elements.motionHint.textContent = '把 App 完全關掉再打開，iPhone 問的時候選「允許」；或兩人同時按「模擬碰撞」。';
  }
  return granted;
}

function startMotion(announce = true) {
  if (state.motionEnabled) return;
  state.motionHandler = handleDeviceMotion;
  window.addEventListener('devicemotion', state.motionHandler, { passive: true });
  state.motionEnabled = true;
  elements.motionOrb.classList.add('active');
  elements.motionOrb.closest('.motion-card')?.classList.add('on');
  elements.motionStatus.textContent = '已啟用，等另一支手機';
  elements.motionHint.textContent = '用側邊輕碰另一支手機，或把兩個火環疊在一起，停一秒。';
  elements.enableMotionButton.textContent = '關閉';
  elements.enableMotionButton.setAttribute('aria-label', '關閉動作感測');
  if (announce) showToast('動作感測已啟用');
}

// 自己按「關閉」的人，下次打開就不再自動開
const MOTION_CHOICE = 'firePassMotion';
function motionTurnedOff() {
  try {
    return localStorage.getItem(MOTION_CHOICE) === 'off';
  } catch {
    return false;
  }
}
function rememberMotion(off) {
  try {
    if (off) localStorage.setItem(MOTION_CHOICE, 'off');
    else localStorage.removeItem(MOTION_CHOICE);
  } catch {
    // 記不住就每次都自動開
  }
}

async function enableMotion() {
  if (state.motionEnabled) {
    rememberMotion(true);
    disableMotion();
    return;
  }
  rememberMotion(false);
  const permission = requestMotionAccess();
  const granted = await activateMotionFrom(permission, { announce: true });
  if (!granted) showToast(typeof DeviceMotionEvent === 'undefined' ? '此瀏覽器無法使用動作感測' : '沒有取得動作感測權限');
}

function disableMotion() {
  if (state.motionHandler) window.removeEventListener('devicemotion', state.motionHandler);
  state.motionHandler = null;
  state.motionEnabled = false;
  state.lastMotionMagnitude = null;
  elements.motionOrb.classList.remove('active', 'bump');
  elements.motionOrb.closest('.motion-card')?.classList.remove('on');
  elements.motionOrb.style.transform = '';
  elements.motionStatus.textContent = '尚未啟用';
  elements.motionHint.textContent = motionNeedsPermission()
    ? 'iPhone 需點擊按鈕後允許「動作與方向」權限。'
    : '按下按鈕即可開始偵測碰撞。';
  elements.enableMotionButton.textContent = '啟用動作感測';
  elements.enableMotionButton.removeAttribute('aria-label');
}

function handleDeviceMotion(event) {
  const acceleration = event.acceleration || {};
  const withGravity = event.accelerationIncludingGravity || {};
  if (acceleration.x == null && withGravity.x == null) return; // 感測器還沒準備好的空資料，不能當成「突然變成零」
  const ax = Number(acceleration.x) || 0;
  const ay = Number(acceleration.y) || 0;
  const az = Number(acceleration.z) || 0;
  const gx = Number(withGravity.x) || 0;
  const gy = Number(withGravity.y) || 0;
  const gz = Number(withGravity.z) || 0;

  const linearMagnitude = Math.sqrt(ax * ax + ay * ay + az * az);
  const gravityMagnitude = Math.sqrt(gx * gx + gy * gy + gz * gz);
  const jerk = state.lastMotionMagnitude === null ? 0 : Math.abs(gravityMagnitude - state.lastMotionMagnitude);
  state.lastMotionMagnitude = gravityMagnitude;

  const touch = window.firePassOverlap?.feed(event);
  if (touch) reportOverlap(touch);

  const strength = Math.max(linearMagnitude, jerk * 1.6);
  const threshold = Number(elements.sensitivityInput.value);
  const scale = clamp(1 + strength / 35, 1, 1.3);
  elements.motionOrb.style.transform = `scale(${scale})`;

  if (strength >= threshold && Date.now() - state.lastBumpAt > BUMP_COOLDOWN_MS) {
    triggerBump(strength);
  }
}

// ---------- 醒火：打開 App 的第一下 ----------
// iPhone 規定手指碰過畫面，網頁才能問「動作與方向」。與其叫人去找按鈕，就把這一下做成叫醒炭火：
// 點一下，火從炭裡醒來，碰撞感測（和聲音）也同時打開。Android 不必問，連上就自己醒、自己打開。
const wakeGate = $('#wakeGate');
let wakeTimer = 0;

/** 不打擾地問：這次開著的期間答過的話，iPhone 會直接回答；還沒答過就會拒絕，要等手指碰到畫面。 */
async function motionPermission() {
  if (!motionNeedsPermission()) return 'granted';
  try {
    return (await DeviceMotionEvent.requestPermission()) === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'ask';
  }
}

async function autoMotion({ quiet = false } = {}) {
  if (motionTurnedOff() || typeof DeviceMotionEvent === 'undefined') return closeWakeGate();
  // 重新整理、更新之後不擋畫面，先靜靜地問
  if (motionNeedsPermission() && !quiet) document.body.classList.add('waking');
  const answer = (await within(motionPermission(), 900)) || 'ask';
  if (answer === 'ask') return openWakeGate();
  closeWakeGate();
  return activateMotionFrom(Promise.resolve(answer === 'granted'));
}

function openWakeGate() {
  const flame = document.body.classList.contains('asleep') ? keptFlame() : null;
  const place = () => wakeGate.style.setProperty('--below', `${Math.round(elements.ignitionButton.getBoundingClientRect().bottom + 2)}px`);
  $('#wakeTitle').textContent = flame ? '火還在炭裡' : '炭還是熱的';
  const tell = () => { $('#wakeFlame').textContent = flame ? `「${flame.name || '火'}」${window.firePassRing?.age(flame) || ''}` : ''; };
  tell();
  if (document.readyState !== 'complete') window.addEventListener('DOMContentLoaded', tell, { once: true }); // 燒了多久由 fire-ring.js 算，它比較晚載入
  window.scrollTo(0, 0);
  document.body.classList.add('waking');
  wakeGate.hidden = false;
  place();
  // 矮螢幕連上之後火環會變大、往下移，字要跟著走
  clearInterval(wakeTimer);
  wakeTimer = setInterval(place, 200);
  wakeGate.focus({ preventScroll: true });
}

function closeWakeGate() {
  clearInterval(wakeTimer);
  document.body.classList.remove('waking');
  wakeGate.hidden = true;
  wakeFlame();
}

/** 火從炭裡醒來：要連上了，而且（在 iPhone 上）已經被點過。 */
function wakeFlame() {
  const asleep = document.body.classList.contains('asleep');
  if (!asleep || !state.roomCode || document.body.classList.contains('waking')) return;
  document.body.classList.remove('asleep');
  if (state.flame) window.dispatchEvent(new CustomEvent('firepass:wake', { detail: { flame: state.flame } }));
}

wakeGate.addEventListener('click', () => {
  const permission = requestMotionAccess(); // 一定要在點擊的當下問
  window.firePassHearth?.tap(1.4);
  closeWakeGate();
  activateMotionFrom(permission, { announce: true });
});

async function triggerBump(strength = 12) {
  if (!state.roomCode || !state.deviceId) return;
  const now = Date.now();
  // 剛傳火成功時，碰撞後的晃動不要再觸發。
  if (now - state.successAt < 2200) return;
  state.lastBumpAt = now;
  elements.motionOrb.classList.add('bump');
  setTimeout(() => elements.motionOrb.classList.remove('bump'), 350);
  navigator.vibrate?.(40);
  setTransferStatus('searching', '感受到碰撞', '正在配對同一瞬間碰撞的手機…', 'seek');

  const bumpId = (state.bumpSeq = (state.bumpSeq || 0) + 1);
  try {
    const data = await api('/api/bump', {
      method: 'POST',
      timeout: 9000,
      body: JSON.stringify({
        roomCode: state.roomCode,
        deviceId: state.deviceId,
        intent: state.roleManual ? state.role : 'auto',
        strength: clamp(Math.round(strength * 4), 1, 100),
        touch: state.motionEnabled ? window.firePassOverlap?.strike() || undefined : undefined,
        trip: window.firePassOverlap?.trip()
      })
    });
    // 被新的碰撞取代或在冷卻中：交給最新的那一次處理。
    if (data.superseded || data.ignored) return;
    applyServerState(data.state);
    if (data.matched || bumpId !== state.bumpSeq) return;
    if (Date.now() - state.successAt < SUCCESS_QUIET_MS) return;
    tellReason(data);
  } catch (error) {
    if (error.status === 404) {
      rejoinSilently();
      setTransferStatus('idle', '正在重新連線', '連線恢復後再碰一次就可以了。', 'refresh');
      return;
    }
    if (bumpId === state.bumpSeq) setTransferStatus('idle', '碰撞同步失敗', error.message, 'alert');
  }
}

/** 碰到了卻沒有傳火：說明原因。 */
function tellReason(data) {
  const [title, detail, sign] = BUMP_REASONS[data.reason] || BUMP_REASONS['no-partner'];
  window.dispatchEvent(new CustomEvent('firepass:bump', { detail: { reason: data.reason || 'no-partner' } }));
  if (data.reason === 'first-knock') {
    // 第一下：提示再碰一下，並給一點像敲燧石的觸感
    const who = data.partnerName ? `你和 ${data.partnerName} ` : '兩支手機';
    setTransferStatus('idle', title, `${who}都還沒有火——像敲燧石一樣，6 秒內再碰一次，就能一起擦出火。`, sign);
    navigator.vibrate?.([12, 30, 12]);
    return;
  }
  setTransferStatus('idle', title, detail, sign);
  navigator.vibrate?.([20, 40, 20]);
}

/**
 * 火環重疊：fire-overlap.js 覺得有東西輕輕靠上來，把報告交給伺服器比對。
 * 放下手機、換手拿也會這樣，所以沒找到疊在一起的手機時不說話。
 */
async function reportOverlap(touch) {
  if (!state.roomCode || !state.deviceId || state.rejoining) return;
  const now = Date.now();
  if (now - state.successAt < 2200) return;
  if (Math.abs(now - touch.age - state.lastBumpAt) < 350) return; // 同一下已經當成「敲」送出去了
  try {
    const data = await api('/api/overlap', {
      method: 'POST',
      timeout: 6000,
      body: JSON.stringify({ roomCode: state.roomCode, deviceId: state.deviceId, ...touch })
    });
    if (data.superseded || data.ignored) return;
    applyServerState(data.state);
    if (!data.matched && data.reason && data.reason !== 'no-partner') tellReason(data);
  } catch (error) {
    if (error.status === 404) rejoinSilently();
  }
}

function resizeCanvas(canvas, context, cssWidth, cssHeight) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.floor(cssWidth * dpr));
  const height = Math.max(1, Math.floor(cssHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  return dpr;
}

function initAmbient() {
  const canvas = elements.ambientCanvas;
  const ctx = canvas.getContext('2d');

  function resize() {
    resizeCanvas(canvas, ctx, window.innerWidth, window.innerHeight);
    const count = Math.min(60, Math.floor(window.innerWidth / 12));
    state.ambientParticles = Array.from({ length: count }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: Math.random() * 1.5 + 0.25,
      speed: Math.random() * 0.16 + 0.03,
      drift: (Math.random() - 0.5) * 0.08,
      alpha: Math.random() * 0.45 + 0.08
    }));
  }

  function frame() {
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    state.ambientParticles.forEach((particle) => {
      particle.y -= particle.speed;
      particle.x += particle.drift;
      if (particle.y < -5) {
        particle.y = window.innerHeight + 5;
        particle.x = Math.random() * window.innerWidth;
      }
      ctx.beginPath();
      ctx.fillStyle = `rgba(255, 189, 106, ${particle.alpha})`;
      ctx.arc(particle.x, particle.y, particle.r, 0, Math.PI * 2);
      ctx.fill();
    });
    requestAnimationFrame(frame);
  }

  resize();
  window.addEventListener('resize', resize);
  frame();
}

function initFlameRenderer() {
  const canvas = elements.flameCanvas;
  const ctx = canvas.getContext('2d');

  function getSize() {
    const rect = elements.ignitionStage.getBoundingClientRect();
    resizeCanvas(canvas, ctx, rect.width, rect.height);
    return rect;
  }

  function spawnParticle(cx, cy, radius, colors) {
    state.flameParticles.push({
      x: cx + (Math.random() - 0.5) * radius * 0.58,
      y: cy + radius * 0.38 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 0.34,
      vy: -(Math.random() * 0.9 + 0.45),
      life: 1,
      decay: Math.random() * 0.012 + 0.009,
      r: Math.random() * 3 + 1,
      color: colors[Math.floor(Math.random() * Math.min(colors.length, 3))]
    });
  }

  function drawFlameShape(cx, baseY, width, height, color, time, phase, alpha) {
    const waveA = Math.sin(time * 0.0038 + phase) * width * 0.09;
    const waveB = Math.sin(time * 0.0061 + phase * 1.7) * width * 0.06;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.moveTo(cx, baseY - height);
    ctx.bezierCurveTo(
      cx - width * 0.1 + waveA,
      baseY - height * 0.72,
      cx - width * 0.62 + waveB,
      baseY - height * 0.3,
      cx - width * 0.46,
      baseY
    );
    ctx.quadraticCurveTo(cx, baseY + height * 0.08, cx + width * 0.46, baseY);
    ctx.bezierCurveTo(
      cx + width * 0.62 - waveA,
      baseY - height * 0.34,
      cx + width * 0.08 - waveB,
      baseY - height * 0.68,
      cx,
      baseY - height
    );
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.shadowBlur = 24;
    ctx.shadowColor = color;
    ctx.fill();
    ctx.restore();
  }

  function drawOrbHalo(cx, cy, radius, colors, time) {
    const outerGlow = ctx.createRadialGradient(cx, cy, radius * 0.18, cx, cy, radius * 1.72);
    outerGlow.addColorStop(0, `${colors[1]}1c`);
    outerGlow.addColorStop(0.42, `${colors[2] || colors[1]}22`);
    outerGlow.addColorStop(0.8, `${colors[3] || colors[2] || colors[1]}10`);
    outerGlow.addColorStop(1, 'transparent');
    ctx.fillStyle = outerGlow;
    ctx.fillRect(cx - radius * 1.9, cy - radius * 1.9, radius * 3.8, radius * 3.8);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.lineWidth = radius * 0.07;
    ctx.strokeStyle = `${colors[1]}99`;
    ctx.shadowBlur = 16;
    ctx.shadowColor = colors[1];
    ctx.beginPath();
    ctx.arc(cx, cy, radius * (1.01 + Math.sin(time * 0.0024) * 0.012), 0, Math.PI * 2);
    ctx.stroke();

    ctx.lineWidth = radius * 0.028;
    ctx.strokeStyle = `${colors[0]}d0`;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * (0.78 + Math.sin(time * 0.0033 + 1.4) * 0.014), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  function frame(time) {
    const rect = getSize();
    const width = rect.width;
    const height = rect.height;
    ctx.clearRect(0, 0, width, height);

    if (state.flame) {
      const colors = state.flame.colors || FLAME_TYPES.ember.colors;
      const cx = width / 2;
      const cy = height * 0.53;
      const radius = Math.min(width, height) * 0.29;
      const baseY = cy + radius * 0.54;
      const seedPhase = (state.flame.seed % 1000) / 100;

      drawOrbHalo(cx, cy, radius, colors, time);

      const orbFill = ctx.createRadialGradient(cx, cy - radius * 0.24, radius * 0.12, cx, cy, radius * 1.05);
      orbFill.addColorStop(0, 'rgba(255,255,255,0.16)');
      orbFill.addColorStop(0.24, `${colors[0]}22`);
      orbFill.addColorStop(0.55, 'rgba(23, 15, 36, 0.8)');
      orbFill.addColorStop(1, 'rgba(7, 5, 14, 0.97)');
      ctx.fillStyle = orbFill;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.98, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.92, 0, Math.PI * 2);
      ctx.clip();

      const innerGlow = ctx.createRadialGradient(cx, cy + radius * 0.08, radius * 0.1, cx, cy + radius * 0.14, radius * 0.98);
      innerGlow.addColorStop(0, `${colors[1]}26`);
      innerGlow.addColorStop(0.52, `${colors[2] || colors[1]}10`);
      innerGlow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = innerGlow;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

      drawFlameShape(cx, baseY, radius * 0.7, radius * 0.98, colors[3] || colors[2], time, seedPhase, 0.38);
      drawFlameShape(cx + Math.sin(time * 0.0022) * radius * 0.08, baseY - radius * 0.03, radius * 0.54, radius * 0.82, colors[2] || colors[1], time, seedPhase + 2.2, 0.62);
      drawFlameShape(cx - Math.sin(time * 0.0034) * radius * 0.06, baseY - radius * 0.06, radius * 0.4, radius * 0.62, colors[1], time, seedPhase + 4.6, 0.88);
      drawFlameShape(cx, baseY - radius * 0.1, radius * 0.24, radius * 0.42, colors[0], time, seedPhase + 6.3, 0.96);

      const core = ctx.createRadialGradient(cx, cy + radius * 0.12, radius * 0.03, cx, cy + radius * 0.2, radius * 0.46);
      core.addColorStop(0, `${colors[0]}dd`);
      core.addColorStop(0.42, `${colors[1]}6e`);
      core.addColorStop(1, 'transparent');
      ctx.fillStyle = core;
      ctx.beginPath();
      ctx.ellipse(cx, cy + radius * 0.22, radius * 0.34, radius * 0.22, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = `${colors[0]}35`;
      ctx.lineWidth = radius * 0.016;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      if (Math.random() < 0.44) spawnParticle(cx, cy, radius, colors);
    }

    state.flameParticles = state.flameParticles.filter((particle) => particle.life > 0);
    state.flameParticles.forEach((particle) => {
      particle.x += particle.vx;
      particle.y += particle.vy;
      particle.vx += Math.sin(time * 0.002 + particle.y) * 0.003;
      particle.life -= particle.decay;
      ctx.save();
      ctx.globalAlpha = particle.life;
      ctx.fillStyle = particle.color;
      ctx.shadowBlur = 12;
      ctx.shadowColor = particle.color;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, particle.r * particle.life, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });

    requestAnimationFrame(frame);
  }

  window.addEventListener('resize', getSize);
  frame(0);
}

function bindEvents() {
  elements.createRoomButton.addEventListener('click', () => startFromTap('open'));
  elements.joinRoomButton.addEventListener('click', () => startFromTap('room'));
  elements.roomInput.addEventListener('input', () => {
    elements.roomInput.value = elements.roomInput.value.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, '').slice(0, 5);
  });
  elements.roomInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') startFromTap('room');
  });
  elements.ignitionButton.addEventListener('pointerdown', registerTap);
  elements.resetFlameButton.addEventListener('click', () => resetFlame(true));
  elements.sendRoleButton.addEventListener('click', () => {
    if (!state.motionEnabled) activateMotionFrom(requestMotionAccess());
    setRole('send', { manual: true });
  });
  elements.receiveRoleButton.addEventListener('click', () => {
    if (!state.motionEnabled) activateMotionFrom(requestMotionAccess());
    setRole('receive', { manual: true });
  });
  elements.enableMotionButton.addEventListener('click', enableMotion);
  elements.simulateBumpButton.addEventListener('click', () => triggerBump(12));
  elements.sensitivityInput.addEventListener('input', () => {
    elements.sensitivityOutput.textContent = elements.sensitivityInput.value;
  });
  elements.shareRoomButton.addEventListener('click', async () => {
    const shareData = state.mode === 'open'
      ? { title: '傳火計畫', text: '打開傳火計畫，跟我碰一下手機就能接火！', url: roomUrl() }
      : { title: '傳火計畫', text: `加入我的傳火房間：${state.roomCode}`, url: roomUrl() };
    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (error) {
        if (error.name !== 'AbortError') copyText(roomUrl(), '房間連結已複製');
      }
    } else {
      copyText(roomUrl(), '房間連結已複製');
    }
  });
  elements.copyLinkButton.addEventListener('click', () => copyText(roomUrl(), '房間連結已複製'));
  elements.leaveRoomButton.addEventListener('click', leaveRoom);
  elements.helpButton.addEventListener('click', () => elements.helpDialog.showModal());
  elements.closeHelpButton.addEventListener('click', () => elements.helpDialog.close());
  elements.helpDialog.addEventListener('click', (event) => {
    if (event.target === elements.helpDialog) elements.helpDialog.close();
  });
  window.addEventListener('pagehide', stopPolling);
  window.addEventListener('pageshow', resumeConnection);
  window.addEventListener('online', resumeConnection);
  document.addEventListener('visibilitychange', resumeConnection);

  // 點火完成（火焰亮起）的瞬間就切換成傳火方，不必等下一次同步。
  new MutationObserver(() => {
    if (state.roomCode) syncAutoRole(elements.ignitionButton.classList.contains('lit'));
  }).observe(elements.ignitionButton, { attributes: true, attributeFilter: ['class'] });
}

// ---------- 自動更新：部署新版本後，手機回到 App 時自動換成最新版 ----------
const UPDATE_CHECK_MS = 3 * 60 * 1000;
const update = { loadedVersion: document.documentElement.dataset.version || '', lastCheckAt: 0, lastInteractionAt: 0, applying: false };

async function fetchClientVersion() {
  try {
    const data = await api('/api/version', { timeout: 8000 });
    return String(data.version || '');
  } catch {
    return '';
  }
}

async function checkForUpdate(force = false) {
  if (update.applying || document.hidden) return;
  if (!force && Date.now() - update.lastCheckAt < 15000) return;
  update.lastCheckAt = Date.now();
  const version = await fetchClientVersion();
  if (!version) return;
  if (!update.loadedVersion) {
    update.loadedVersion = version;
    return;
  }
  if (version !== update.loadedVersion) {
    update.button?.classList.add('has-update');
    // 同一個版本自動更新過一次還是舊的，就不要一直重新整理，留給右上角的按鈕
    const attempt = `${update.loadedVersion}>${version}`;
    try {
      if (sessionStorage.getItem('firePassUpdateTried') === attempt) return;
      sessionStorage.setItem('firePassUpdateTried', attempt);
    } catch {
      // 不能暫存就照常更新
    }
    applyUpdate();
  }
}

/** 不在點火、碰撞配對或對話框開著的時候才更新，避免打斷正在做的事。 */
function updateIsSafe() {
  if (Date.now() - update.lastInteractionAt < 4000) return false;
  if (elements.transferStatus.classList.contains('searching')) return false;
  if (document.querySelector('dialog[open]')) return false;
  return !document.hidden;
}

/** 最多等這麼久。清快取、更新離線服務有時會一直沒有回應，不能讓更新卡在那裡。 */
function within(promise, ms) {
  return Promise.race([Promise.resolve(promise).catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);
}

async function clearCaches() {
  const keys = (await within(caches.keys(), 1500)) || [];
  await within(Promise.all(keys.map((key) => caches.delete(key))), 1500);
}

async function applyUpdate() {
  if (update.applying) return;
  if (!updateIsSafe()) {
    setTimeout(applyUpdate, 3000);
    return;
  }
  update.applying = true;
  try {
    if (state.flame) sessionStorage.setItem('firePassCarryFlame', JSON.stringify(state.flame));
    sessionStorage.setItem('firePassUpdated', '1');
  } catch {
    // 無法暫存時仍然更新。
  }
  try {
    await clearCaches();
  } catch {
    // 沒有快取可清也沒關係。
  }
  try {
    const registration = await within(navigator.serviceWorker?.getRegistration(), 1500);
    if (registration) await within(registration.update(), 2500);
  } catch {
    // 更新 service worker 失敗不影響重新整理。
  }
  window.location.reload();
}

function initAutoUpdate() {
  const markInteraction = () => { update.lastInteractionAt = Date.now(); };
  document.addEventListener('pointerdown', markInteraction, { capture: true, passive: true });
  document.addEventListener('keydown', markInteraction, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkForUpdate();
  });
  window.addEventListener('online', () => checkForUpdate(true));
  setInterval(() => checkForUpdate(true), UPDATE_CHECK_MS);
  checkForUpdate(true);

  initUpdateButton();

  let updated = '';
  let updatedVersion = '';
  try {
    updated = sessionStorage.getItem('firePassUpdated') || '';
    updatedVersion = sessionStorage.getItem('firePassUpdatedVersion') || '';
    sessionStorage.removeItem('firePassUpdated');
    sessionStorage.removeItem('firePassUpdatedVersion');
  } catch {
    updated = '';
  }
  if (updated) {
    const message = updated === 'manual'
      ? `已更新到最新版本 ✓${updatedVersion ? `（版本 ${updatedVersion.slice(0, 6)}）` : ''}`
      : '已自動更新到最新版本 ✓';
    // 等自動重新連線的提示過去後再顯示，並停留久一點。
    setTimeout(() => {
      showToast(message);
      clearTimeout(state.toastTimer);
      state.toastTimer = setTimeout(() => elements.toast.classList.remove('show'), 4500);
    }, 2600);
  }
}

// ---------- 「更新到最新版本」按鈕 ----------
function initUpdateButton() {
  const help = elements.helpButton;
  if (!help?.parentElement || document.getElementById('updateButton')) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.id = 'updateButton';
  button.className = 'icon-button update-button';
  button.setAttribute('aria-label', '更新到最新版本');
  button.title = '更新到最新版本';
  button.innerHTML = icon('refresh');
  help.parentElement.insertBefore(button, help);
  button.addEventListener('click', () => forceUpdate(button));
  update.button = button;
}

/** 手動更新：清掉所有快取與離線服務，保留火焰後重新載入，保證拿到伺服器上的最新版本。 */
async function forceUpdate(button) {
  if (update.applying) return;
  button.classList.add('spinning');
  button.disabled = true;
  const version = await fetchClientVersion();
  if (!version) {
    button.classList.remove('spinning');
    button.disabled = false;
    showToast('目前連不到伺服器，請連上網路後再試一次');
    return;
  }
  update.applying = true;
  try {
    if (state.flame) sessionStorage.setItem('firePassCarryFlame', JSON.stringify(state.flame));
    sessionStorage.setItem('firePassUpdated', 'manual');
    sessionStorage.setItem('firePassUpdatedVersion', version);
  } catch {
    // 無法暫存時仍然更新。
  }
  try {
    await clearCaches();
  } catch {
    // 沒有快取可清也沒關係。
  }
  try {
    const registrations = (await within(navigator.serviceWorker?.getRegistrations(), 1500)) || [];
    await within(Promise.all(registrations.map((registration) => registration.unregister())), 1500);
  } catch {
    // 重新載入後會再註冊。
  }
  window.location.reload();
}

/** 一次點擊完成：連線＋要求動作感測權限（iPhone 必須在點擊當下要求）。 */
function startFromTap(kind) {
  window.firePassHearth?.tap(1.2); // 按下去的同時，炭火醒過來
  const permission = motionTurnedOff() ? null : requestMotionAccess();
  joinRoom(kind).then((joined) => {
    if (joined && permission) activateMotionFrom(permission, { announce: true });
  });
}

function initialize() {
  const savedName = localStorage.getItem('firePassingName');
  let reloaded = false; // 更新或換圖示後的重新整理：火直接接著燒
  try {
    reloaded = Boolean(sessionStorage.getItem('firePassCarryFlame') || sessionStorage.getItem('firePassUpdated'));
  } catch {
    reloaded = false;
  }
  if (keptFlame() && !reloaded) document.body.classList.add('asleep');
  if (savedName) elements.nameInput.value = savedName;
  const roomFromUrl = new URL(window.location.href).searchParams.get('room');
  const privateRoom = roomFromUrl ? roomFromUrl.toUpperCase().replace(/[^2-9A-HJ-NP-Z]/g, '').slice(0, 5) : '';
  if (privateRoom) {
    elements.roomInput.value = privateRoom;
    elements.roomInput.closest('details')?.setAttribute('open', '');
  }
  // 用滑鼠的裝置多半沒有動作感測，直接把「模擬碰撞」攤開
  if (window.matchMedia?.('(pointer: fine)').matches) elements.simulateBumpButton.closest('details')?.setAttribute('open', '');
  setStage('join');

  bindEvents();
  initAutoUpdate();
  // 背景（星空、餘燼、火光）由 fire-atmosphere.js 負責
  initFlameRenderer();
  setRole('receive', { quiet: true });
  disableMotion();

  // 回訪的旅人直接自動連線，碰撞感測也自動打開（iPhone 要先碰一下畫面，見「醒火」）
  if (savedName) {
    autoMotion({ quiet: reloaded });
    const connect = async (tries) => {
      const joined = await joinRoom(privateRoom.length === 5 ? 'room' : 'open', { auto: true });
      if (!joined && tries > 1 && !state.roomCode) {
        setJoinMessage('伺服器還在醒來，馬上再試一次…');
        setTimeout(() => { if (!state.roomCode && !elements.createRoomButton.disabled) connect(tries - 1); }, 4000);
      }
    };
    connect(3);
  }
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('/service-worker.js').catch(() => {});
  }
}

window.firePassMe = () => state.deviceId; // 讓儀式知道傳火紀錄裡哪一個是自己
initialize();
// 開機完成（index.html 的開機監看會收起「正在載入」提示；之後出問題可以再自動重試一次）
window.__firePassBooted = true;
try {
  sessionStorage.removeItem('firePassBootRetry');
} catch {
  // 不能用 sessionStorage 也沒關係
}

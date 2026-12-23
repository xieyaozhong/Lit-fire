'use strict';

// 火焰 App 圖示：圖示永遠就是「目前的火焰」。
// 1. 「換圖示」按鈕：預覽目前火焰的圖示，並說明如何套用到主畫面（也可下載圖示）。
// 2. 顏色與畫面上看到的火完全一致：變體（例如「異界」會把顏色翻轉）與融合火的顏色都會算進去。
// 3. 安裝圖示：套用到 iPhone「加入主畫面」與 Android 安裝用的圖示。
//    （主畫面圖示在安裝後由系統固定，網頁無法直接替換；換圖示需要重新加入主畫面。）
// 4. 分頁圖示：瀏覽器分頁上的小圖示是一簇會跳動的火。
// 5. App 角標：在支援的裝置上，持有火焰時 App 圖示會出現角標（數字為你傳出去的次數）。

(() => {
  if (window.__flameAppIconLoaded) return;
  window.__flameAppIconLoaded = true;

  const DEFAULT_COLORS = ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b'];
  const PASS_COUNT_KEY = 'firePassSentCount';
  const COOKIE_NAME = 'fp_icon';
  const FRAME_MS = 125;

  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /android/i.test(navigator.userAgent);

  function storageGet(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : value;
    } catch {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // 無痕模式可能無法寫入。
    }
  }

  function ensureLink(rel) {
    let link = document.querySelector(`link[rel="${rel}"]`);
    if (!link) {
      link = document.createElement('link');
      link.rel = rel;
      document.head.appendChild(link);
    }
    return link;
  }

  const faviconLink = ensureLink('icon');
  const appleIconLink = ensureLink('apple-touch-icon');
  const manifestLink = document.querySelector('link[rel="manifest"]');
  const originalFavicon = { href: faviconLink.getAttribute('href'), type: faviconLink.getAttribute('type') };

  function readCookie(name) {
    const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    return match ? decodeURIComponent(match[1]) : '';
  }

  // 這次開啟時 manifest（主畫面圖示）用的是哪一個圖示。
  const loadedKey = readCookie(COOKIE_NAME) || DEFAULT_COLORS.map((color) => color.slice(1)).join('-');
  const APPLIED_FLAG = 'firePassIconApplied';
  const CARRY_FLAME = 'firePassCarryFlame';
  let installable = Boolean(window.firePassInstall?.available());
  let lastFlame = null;
  let justApplied = false;
  try {
    justApplied = sessionStorage.getItem(APPLIED_FLAG) === '1';
    sessionStorage.removeItem(APPLIED_FLAG);
  } catch {
    justApplied = false;
  }
  let flameColors = null; // 伺服器上的火焰顏色
  let isFusion = false; // 融合火：分頁圖示也會在正／逆反之間循環
  let shownColors = null; // 套用畫面濾鏡後、實際看到的顏色
  let appliedKey = '';
  let recolorTimers = [];
  // 舊版「固定選擇某種火焰」的設定不再使用。
  try {
    localStorage.removeItem('firePassIconChoice');
    localStorage.removeItem('firePassOwnedTypes');
  } catch {
    // 無痕模式可能無法存取。
  }
  let installTimer = 0;
  let frameTimer = 0;

  function normalizeColors(list) {
    const valid = Array.isArray(list) ? list.filter((color) => /^#[0-9a-f]{6}$/i.test(String(color))).slice(0, 4) : [];
    if (valid.length < 2) return null;
    while (valid.length < 4) valid.push(valid[valid.length - 1]);
    return valid.map((color) => color.toLowerCase());
  }

  function colorsKey(list) {
    return list.map((color) => color.slice(1)).join('-');
  }

  function iconUrl(colors, size) {
    return `/flame-icon.png?c=${colorsKey(colors)}&s=${size}`;
  }

  // ---------- 讓圖示顏色和畫面上的火一致 ----------
  // CSS 濾鏡（hue-rotate / saturate / brightness）的色彩矩陣，與瀏覽器的計算方式相同。
  function hueRotateMatrix(degrees) {
    const angle = (degrees * Math.PI) / 180;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return [
      [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
      [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283],
      [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]
    ];
  }

  function saturateMatrix(amount) {
    return [
      [0.213 + 0.787 * amount, 0.715 - 0.715 * amount, 0.072 - 0.072 * amount],
      [0.213 - 0.213 * amount, 0.715 + 0.285 * amount, 0.072 - 0.072 * amount],
      [0.213 - 0.213 * amount, 0.715 - 0.715 * amount, 0.072 + 0.928 * amount]
    ];
  }

  function parseAngle(value) {
    const number = Number.parseFloat(value);
    if (!Number.isFinite(number)) return 0;
    if (/turn/.test(value)) return number * 360;
    if (/grad/.test(value)) return number * 0.9;
    if (/rad/.test(value)) return (number * 180) / Math.PI;
    return number;
  }

  function parseAmount(value) {
    const number = Number.parseFloat(value);
    if (!Number.isFinite(number)) return 1;
    return /%/.test(value) ? number / 100 : number;
  }

  /** 讀取火焰畫布與外層元素目前套用的濾鏡（由內而外的順序）。 */
  function readFilterChain() {
    const button = document.getElementById('ignitionButton');
    const flameCanvas = document.getElementById('persistentFlameCanvas');
    const stage = document.getElementById('ignitionStage');
    const chain = [];
    let node = flameCanvas || button;
    while (node && node !== document.body) {
      const filter = getComputedStyle(node).filter;
      if (filter && filter !== 'none') {
        const pattern = /(hue-rotate|saturate|brightness)\(([^)]*)\)/g;
        let match;
        while ((match = pattern.exec(filter))) chain.push([match[1], match[2]]);
      }
      if (node === stage) break;
      node = node.parentElement;
    }
    return chain;
  }

  function applyFilterChain(hex, chain) {
    const n = Number.parseInt(hex.slice(1), 16);
    let rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    // 瀏覽器在每一個濾鏡步驟後都會把顏色限制在 0–255，這裡照做才會一致。
    const clampChannel = (channel) => Math.min(255, Math.max(0, channel));
    chain.forEach(([name, value]) => {
      if (name === 'brightness') {
        // 動畫中的亮度會跳動，只取溫和的範圍。
        const amount = Math.min(1.3, Math.max(0.85, parseAmount(value)));
        rgb = rgb.map((channel) => clampChannel(channel * amount));
        return;
      }
      const matrix = name === 'hue-rotate' ? hueRotateMatrix(parseAngle(value)) : saturateMatrix(parseAmount(value));
      rgb = matrix.map((row) => clampChannel(row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2]));
    });
    return `#${rgb.map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`;
  }

  // 讓其他模組（例如全頁的火光）也用和畫面一致的顏色
  window.firePassColorMath = { readFilterChain, applyFilterChain };

  function recolor() {
    if (!flameColors) {
      shownColors = null;
    } else {
      const chain = readFilterChain();
      shownColors = chain.length ? flameColors.map((color) => applyFilterChain(color, chain)) : flameColors.slice();
    }
    applyInstallIcons();
    animateFavicon();
    if (dialog.open) refreshDialog();
  }

  /** 變體特效是在火焰出現後才套上，所以稍等一下再讀取，並再確認一次。 */
  function scheduleRecolor() {
    recolorTimers.forEach((timer) => clearTimeout(timer));
    recolorTimers = [450, 1500].map((delay) => window.setTimeout(recolor, delay));
  }

  /** 實際要用在圖示上的顏色：目前的火（沒有火時用預設）。 */
  function effectiveColors() {
    return shownColors || DEFAULT_COLORS;
  }

  function effectiveName() {
    if (!flameColors) return '還沒有火焰';
    return document.getElementById('flameName')?.textContent?.trim() || '目前的火';
  }

  // ---------- 安裝圖示（iPhone apple-touch-icon、Android manifest） ----------
  function applyInstallIcons() {
    clearTimeout(installTimer);
    installTimer = window.setTimeout(() => {
      const colors = effectiveColors();
      const key = colorsKey(colors);
      appleIconLink.href = iconUrl(colors, 180);
      // cookie 讓伺服器的 /manifest.webmanifest 在下次開啟時就直接回傳選好的圖示。
      document.cookie = `${COOKIE_NAME}=${key}; Max-Age=31536000; Path=/; SameSite=Lax`;
      if (manifestLink) {
        // 已安裝的 App 要用固定的 manifest 網址，Chrome 才會把它當成同一個 App 來更新圖示；
        // 還沒安裝時才直接帶入顏色，讓「安裝」立刻使用目前的火。
        const href = installable ? `/manifest.webmanifest?c=${key}` : '/manifest.webmanifest';
        if (manifestLink.getAttribute('href') !== href) manifestLink.setAttribute('href', href);
      }
      appliedKey = key;
      updatePickerButton();
    }, 250);
  }

  // ---------- 會動的分頁圖示 ----------
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  function flamePath(cx, baseY, width, height, sway) {
    ctx.beginPath();
    ctx.moveTo(cx + sway, baseY - height);
    ctx.bezierCurveTo(cx - width * 0.1 + sway, baseY - height * 0.7, cx - width * 0.62, baseY - height * 0.32, cx - width * 0.46, baseY);
    ctx.quadraticCurveTo(cx, baseY + height * 0.1, cx + width * 0.46, baseY);
    ctx.bezierCurveTo(cx + width * 0.62, baseY - height * 0.32, cx + width * 0.1 + sway, baseY - height * 0.7, cx + sway, baseY - height);
    ctx.closePath();
  }

  function drawFavicon(colors, time) {
    const [c0, c1, c2, c3] = colors;
    ctx.clearRect(0, 0, 64, 64);
    ctx.fillStyle = '#120d1f';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(0, 0, 64, 64, 14);
    else ctx.rect(0, 0, 64, 64);
    ctx.fill();

    const pulse = 1 + Math.sin(time * 0.006) * 0.06;
    const glow = ctx.createRadialGradient(32, 40, 2, 32, 40, 30 * pulse);
    glow.addColorStop(0, `${c1}aa`);
    glow.addColorStop(1, `${c1}00`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 64, 64);

    [[c3, 40, 50, 0.0], [c2, 31, 41, 1.6], [c1, 21, 30, 3.1], [c0, 11, 17, 4.5]].forEach(([color, width, height, phase]) => {
      const flicker = 1 + Math.sin(time * 0.011 + phase) * 0.07 + Math.sin(time * 0.023 + phase * 2) * 0.04;
      const sway = Math.sin(time * 0.008 + phase) * width * 0.12;
      flamePath(32, 57, width, height * flicker, sway);
      ctx.fillStyle = color;
      ctx.fill();
    });
  }

  function setFavicon(href, type) {
    faviconLink.setAttribute('href', href);
    if (type) faviconLink.setAttribute('type', type);
    else faviconLink.removeAttribute('type');
  }

  function animateFavicon() {
    clearTimeout(frameTimer);
    if (!shownColors) {
      setFavicon(originalFavicon.href || '/icon.svg', originalFavicon.type);
      return;
    }
    const now = performance.now();
    let colors = effectiveColors();
    const cycleApi = window.firePassFusionCycle;
    if (isFusion && cycleApi && !reduceMotion) {
      const t = cycleApi.phase(now);
      colors = [colors[0], cycleApi.blendHex(colors[1], colors[2], t), cycleApi.blendHex(colors[2], colors[1], t), colors[3]];
    }
    drawFavicon(colors, now);
    try {
      setFavicon(canvas.toDataURL('image/png'), 'image/png');
    } catch {
      return;
    }
    // 安裝成 App 時沒有分頁圖示可看；減少動態效果時只畫一張靜態圖。
    if (isStandalone || reduceMotion) return;
    frameTimer = window.setTimeout(animateFavicon, FRAME_MS);
  }

  // ---------- App 角標 ----------
  function passCount() {
    return Number(storageGet(PASS_COUNT_KEY, 0)) || 0;
  }

  function updateBadge() {
    if (!('setAppBadge' in navigator)) return;
    try {
      const request = flameColors ? navigator.setAppBadge(passCount() || undefined) : navigator.clearAppBadge();
      request?.catch?.(() => {});
    } catch {
      // 不支援角標的裝置直接略過。
    }
  }

  // ---------- 「換圖示」按鈕與選擇視窗 ----------
  const style = document.createElement('style');
  style.textContent = `
    .topbar-actions { display: flex; align-items: center; gap: 8px; }
    .icon-picker-button {
      display: inline-flex; align-items: center; gap: 7px;
      min-height: 42px; padding: 4px 12px 4px 4px;
      border: 1px solid var(--line, rgba(255,255,255,.14)); border-radius: 999px;
      background: rgba(255,255,255,.055); color: inherit;
      font: inherit; font-size: .8rem; font-weight: 800; cursor: pointer; touch-action: manipulation;
    }
    .icon-picker-button img { width: 32px; height: 32px; border-radius: 9px; box-shadow: 0 0 14px rgba(255,160,80,.25); }
    .icon-dialog { max-height: min(88vh, 820px); overflow: auto; }
    .icon-dialog h2 { margin: 4px 0 14px; }
    .icon-preview { display: flex; align-items: center; gap: 16px; margin-bottom: 16px; }
    .icon-preview img { width: 92px; height: 92px; border-radius: 22px; box-shadow: 0 12px 34px rgba(0,0,0,.45), 0 0 26px rgba(255,170,90,.18); }
    .icon-preview strong { display: block; font-size: 1.05rem; }
    .icon-preview small { color: var(--muted, rgba(255,255,255,.6)); line-height: 1.5; }
    .icon-apply { display: grid; gap: 10px; padding: 14px; border-radius: 16px; background: rgba(255,179,98,.08); }
    .icon-apply p { margin: 0; font-size: .84rem; line-height: 1.6; color: #eee4f5; }
    .icon-apply .button-row { display: flex; flex-wrap: wrap; gap: 8px; }
    .icon-apply a.secondary-button { display: inline-flex; align-items: center; text-decoration: none; color: inherit; }
  `;
  document.head.appendChild(style);

  const topbar = document.querySelector('.topbar');
  const helpButton = document.getElementById('helpButton');
  const pickerButton = document.createElement('button');
  pickerButton.type = 'button';
  pickerButton.id = 'iconPickerButton';
  pickerButton.className = 'icon-picker-button';
  pickerButton.setAttribute('aria-label', '更換 App 圖示');
  pickerButton.innerHTML = '<img alt="" /><span>換圖示</span>';
  pickerButton.title = 'App 圖示會跟著目前的火焰';
  if (topbar && helpButton) {
    const actions = document.createElement('div');
    actions.className = 'topbar-actions';
    helpButton.replaceWith(actions);
    actions.append(pickerButton, helpButton);
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'help-dialog icon-dialog';
  dialog.id = 'iconDialog';
  dialog.innerHTML = `
    <button class="dialog-close" type="button" aria-label="關閉">×</button>
    <p class="eyebrow">APP ICON</p>
    <h2>更換 App 圖示</h2>
    <div class="icon-preview">
      <img id="iconPreviewImage" alt="" />
      <div>
        <strong id="iconPreviewName"></strong>
        <small id="iconPreviewNote"></small>
      </div>
    </div>
    <div class="icon-apply">
      <p id="iconApplyText"></p>
      <div class="button-row">
        <button id="iconInstallButton" class="primary-button" type="button" hidden>一鍵安裝（使用這個圖示）</button>
        <button id="iconApplyButton" class="primary-button" type="button" hidden>一鍵換成這個圖示</button>
        <a id="iconDownloadLink" class="secondary-button" download="傳火圖示.png" target="_blank" rel="noopener">下載圖示圖片</a>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);

  const previewImage = dialog.querySelector('#iconPreviewImage');
  const previewName = dialog.querySelector('#iconPreviewName');
  const previewNote = dialog.querySelector('#iconPreviewNote');
  const applyText = dialog.querySelector('#iconApplyText');
  const installButton = dialog.querySelector('#iconInstallButton');
  const applyButton = dialog.querySelector('#iconApplyButton');
  const downloadLink = dialog.querySelector('#iconDownloadLink');

  function updatePickerButton() {
    const img = pickerButton.querySelector('img');
    const url = iconUrl(effectiveColors(), 96);
    if (img.getAttribute('src') !== url) img.src = url;
  }

  const canAutoUpdate = !isIos; // Android／電腦的 Chrome 會依 manifest 更新已安裝 App 的圖示

  function currentKey() {
    return colorsKey(effectiveColors());
  }

  function applyInstructions() {
    if (isIos) {
      return 'iPhone 不允許網頁更換已安裝 App 的圖示，只能手動：長按舊圖示選「移除 App」，再用 Safari 打開網站 → 分享 → 「加入主畫面」，就會是這個圖示。';
    }
    if (installable) {
      return '還沒安裝：按「一鍵安裝」，裝好的 App 圖示就是這把火。';
    }
    if (!isStandalone) {
      return '如果已經安裝傳火 App，請從主畫面打開 App，再按「換圖示」→「一鍵換成這個圖示」。';
    }
    if (justApplied && currentKey() === loadedKey) {
      return '新圖示已交給系統 ✓ Chrome 會自動換上（可能先跳出視窗請你確認）；通常在關閉 App 後生效，有些手機要等充電並連上 Wi-Fi 時才會換。';
    }
    if (currentKey() === loadedKey) {
      return '這個圖示已經交給系統了。Chrome 會自動換上（可能先跳出視窗請你確認）；通常在關閉 App 後生效，有些手機要等充電並連上 Wi-Fi 時才會換。';
    }
    return '按一下就把新圖示交給系統：App 會重新整理（火焰會保留），之後由 Chrome 換上新圖示，可能會先請你確認。';
  }

  function refreshDialog() {
    const colors = effectiveColors();
    previewImage.src = iconUrl(colors, 256);
    previewName.textContent = effectiveName();
    installButton.hidden = true;
    applyButton.hidden = true;
    if (!flameColors) {
      previewNote.textContent = '先在中央點火區點出火焰，圖示就會變成你的火。';
      applyText.textContent = '目前使用預設圖示。點出火焰後再回來這裡套用。';
    } else {
      previewNote.textContent = '圖示和你目前的火焰一模一樣，換火時也會跟著改變。';
      applyText.textContent = applyInstructions();
      installButton.hidden = !installable || isStandalone;
      applyButton.hidden = !(canAutoUpdate && isStandalone && !installable) || currentKey() === loadedKey;
    }
    downloadLink.href = iconUrl(colors, 512);
  }

  /** 一鍵套用：存好圖示與目前的火，重新整理讓 Chrome 讀到新的 manifest 圖示。 */
  function applyToInstalledApp() {
    applyInstallIcons();
    const key = currentKey();
    document.cookie = `${COOKIE_NAME}=${key}; Max-Age=31536000; Path=/; SameSite=Lax`;
    try {
      sessionStorage.setItem(APPLIED_FLAG, '1');
      if (lastFlame) sessionStorage.setItem(CARRY_FLAME, JSON.stringify(lastFlame));
    } catch {
      // 無法暫存時仍然重新整理；火焰可能需要重新點燃。
    }
    applyButton.disabled = true;
    applyButton.textContent = '套用中…';
    window.setTimeout(() => window.location.reload(), 250);
  }

  pickerButton.addEventListener('click', openDialog);
  dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  installButton.addEventListener('click', async () => {
    await window.firePassInstall?.prompt();
    refreshDialog();
  });
  applyButton.addEventListener('click', applyToInstalledApp);
  window.addEventListener('firepass:installable', () => {
    installable = true;
    applyInstallIcons();
    if (dialog.open) refreshDialog();
  });

  function openDialog() {
    recolor();
    refreshDialog();
    if (dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  // ---------- 與遊戲同步 ----------
  function applyFlame(flame) {
    lastFlame = flame && typeof flame === 'object' ? flame : null;
    const next = normalizeColors(flame?.colors);
    const changed = colorsKey(next || []) !== colorsKey(flameColors || []);
    flameColors = next;
    isFusion = Boolean(next && Array.isArray(flame?.fusion?.parts) && flame.fusion.parts.length >= 2);
    if (changed) {
      if (!next) recolor();
      else scheduleRecolor();
    }
    updateBadge();
  }

  // 變體或特效改變畫面上的火時，重新計算顏色。
  const ignitionButton = document.getElementById('ignitionButton');
  if (ignitionButton) {
    new MutationObserver(() => {
      if (flameColors) scheduleRecolor();
    }).observe(ignitionButton, { attributes: true, attributeFilter: ['data-flame-variant', 'data-flame-variant-style', 'data-flame-type'] });
  }

  window.addEventListener('firepass:flame', (event) => applyFlame(event.detail?.flame));

  window.addEventListener('firepass:transfer', (event) => {
    if (event.detail?.direction !== 'sent' && event.detail?.direction !== 'fusion') return;
    storageSet(PASS_COUNT_KEY, String(passCount() + 1));
    updateBadge();
  });

  recolor();
  updatePickerButton();

  // 一鍵套用後重新整理回來：告訴使用者接下來由系統完成。
  if (justApplied) {
    const showApplied = () => openDialog();
    let shown = false;
    const once = () => {
      if (shown) return;
      shown = true;
      window.setTimeout(showApplied, 1600);
    };
    window.addEventListener('firepass:flame', once, { once: true });
    window.setTimeout(once, 5000);
  }
})();

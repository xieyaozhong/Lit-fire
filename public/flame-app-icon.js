'use strict';

// 火焰 App 圖示：
// 1. 「換圖示」按鈕：從 15 種火焰中挑一個當 App 圖示，或讓圖示跟著目前的火。
// 2. 安裝圖示：選好的火焰會套用到 iPhone「加入主畫面」與 Android 安裝用的圖示。
//    （主畫面圖示在安裝後由系統固定，網頁無法直接替換；換圖示需要重新加入主畫面。）
// 3. 分頁圖示：瀏覽器分頁上的小圖示是一簇會跳動的火。
// 4. App 角標：在支援的裝置上，持有火焰時 App 圖示會出現角標（數字為你傳出去的次數）。

(() => {
  if (window.__flameAppIconLoaded) return;
  window.__flameAppIconLoaded = true;

  const DEFAULT_COLORS = ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b'];
  const FLAME_ICONS = [
    ['ember', '恆星火', '常見', ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b']],
    ['azure', '疾風火', '常見', ['#e9ffff', '#69e7ff', '#168cff', '#3927a8']],
    ['dream', '夢燼', '常見', ['#fff0ff', '#ff8bd8', '#9a5cff', '#43206f']],
    ['forest', '森靈火', '常見', ['#f2ffd5', '#9cff64', '#1fd69a', '#15665c']],
    ['spark', '星火', '常見', ['#ffffff', '#ffe47d', '#ff9d42', '#e64535']],
    ['rainbow', '虹焰', '稀有', ['#ff5c5c', '#ffd65c', '#48e48d', '#6b71ff']],
    ['frost', '霜晶火', '稀有', ['#f7ffff', '#b8f4ff', '#4fc3ff', '#5b7cff']],
    ['thunder', '雷脈火', '稀有', ['#fff9b0', '#ffd60a', '#9d4edd', '#3a0ca3']],
    ['tide', '潮汐火', '稀有', ['#d9fff8', '#4ee3c4', '#00a8cc', '#224d8f']],
    ['heart', '心願火', '罕見', ['#fff2f8', '#ffadd2', '#ff5ca8', '#9b245f']],
    ['echo', '回聲火', '罕見', ['#f7fbff', '#b9ddff', '#7f76ff', '#30236f']],
    ['blue-party', '歸藍趴火', '罕見', ['#effcff', '#6ee7ff', '#147cff', '#2720a8']],
    ['dawn', '破曉火', '罕見', ['#fffdf0', '#ffe08a', '#ff9f5a', '#d84a32']],
    ['dark', '黯火', '特殊', ['#e9e4ff', '#7660b8', '#2a1d45', '#050308']],
    ['pure-spark', '純正星火', '特殊', ['#ffffff', '#fff7c7', '#ffd95e', '#ff8b35']]
  ];
  const FLAME_BY_TYPE = new Map(FLAME_ICONS.map((entry) => [entry[0], entry]));

  const CHOICE_KEY = 'firePassIconChoice';
  const OWNED_KEY = 'firePassOwnedTypes';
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

  let flameColors = null;
  let flameType = '';
  let choice = storageGet(CHOICE_KEY, 'auto');
  if (choice !== 'auto' && !FLAME_BY_TYPE.has(choice)) choice = 'auto';
  let owned = new Set(String(storageGet(OWNED_KEY, '')).split(',').filter(Boolean));
  let appliedKey = '';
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

  /** 實際要用在圖示上的顏色：手動選擇的火焰，或跟著目前的火（沒有火時用預設）。 */
  function effectiveColors() {
    if (choice !== 'auto') return FLAME_BY_TYPE.get(choice)[3];
    return flameColors || DEFAULT_COLORS;
  }

  function effectiveName() {
    if (choice !== 'auto') return FLAME_BY_TYPE.get(choice)[1];
    if (flameColors) return FLAME_BY_TYPE.get(flameType)?.[1] || '目前的火';
    return '傳火計畫預設';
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
      if (manifestLink && appliedKey !== key) manifestLink.href = `/manifest.webmanifest?c=${key}`;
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
    const showFlame = choice !== 'auto' || flameColors;
    if (!showFlame) {
      setFavicon(originalFavicon.href || '/icon.svg', originalFavicon.type);
      return;
    }
    drawFavicon(effectiveColors(), performance.now());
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
    .icon-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 10px; margin-bottom: 16px; }
    .icon-option {
      position: relative; display: grid; justify-items: center; gap: 5px;
      padding: 9px 4px 8px; border: 1px solid rgba(255,255,255,.1); border-radius: 16px;
      background: rgba(255,255,255,.04); color: inherit; font: inherit; cursor: pointer; touch-action: manipulation;
    }
    .icon-option img { width: 56px; height: 56px; border-radius: 14px; background: #120d1f; }
    .icon-option span { font-size: .74rem; font-weight: 800; line-height: 1.2; }
    .icon-option small { font-size: .64rem; color: var(--muted, rgba(255,255,255,.58)); }
    .icon-option.owned small { color: #ffd28a; }
    .icon-option[aria-pressed="true"] { border-color: #ffb45e; background: rgba(255,170,80,.13); box-shadow: 0 0 0 2px rgba(255,170,80,.35); }
    .icon-option[aria-pressed="true"]::after {
      content: '✓'; position: absolute; top: 5px; right: 7px; font-size: .8rem; font-weight: 900; color: #ffcf7a;
    }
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
    <div class="icon-grid" id="iconGrid" role="group" aria-label="選擇圖示"></div>
    <div class="icon-apply">
      <p id="iconApplyText"></p>
      <div class="button-row">
        <button id="iconInstallButton" class="primary-button" type="button" hidden>安裝到主畫面</button>
        <a id="iconDownloadLink" class="secondary-button" download="傳火圖示.png" target="_blank" rel="noopener">下載圖示圖片</a>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);

  const grid = dialog.querySelector('#iconGrid');
  const previewImage = dialog.querySelector('#iconPreviewImage');
  const previewName = dialog.querySelector('#iconPreviewName');
  const previewNote = dialog.querySelector('#iconPreviewNote');
  const applyText = dialog.querySelector('#iconApplyText');
  const installButton = dialog.querySelector('#iconInstallButton');
  const downloadLink = dialog.querySelector('#iconDownloadLink');

  function updatePickerButton() {
    const img = pickerButton.querySelector('img');
    const url = iconUrl(effectiveColors(), 96);
    if (img.getAttribute('src') !== url) img.src = url;
  }

  function optionTile(value, name, label, colors, isOwned) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `icon-option${isOwned ? ' owned' : ''}`;
    button.dataset.choice = value;
    button.setAttribute('aria-pressed', String(choice === value));
    button.innerHTML = `<img alt="" loading="lazy" src="${iconUrl(colors, 144)}" /><span></span><small></small>`;
    button.querySelector('span').textContent = name;
    button.querySelector('small').textContent = label;
    button.addEventListener('click', () => select(value));
    return button;
  }

  function renderGrid() {
    grid.innerHTML = '';
    grid.appendChild(optionTile('auto', '跟著我的火', flameColors ? '目前的火' : '沒有火時用預設', flameColors || DEFAULT_COLORS, false));
    FLAME_ICONS.forEach(([type, name, rarity, colors]) => {
      const isOwned = owned.has(type);
      grid.appendChild(optionTile(type, name, isOwned ? `${rarity}・擁有過` : rarity, colors, isOwned));
    });
  }

  function applyInstructions() {
    if (isStandalone) {
      return isAndroid
        ? '已套用。主畫面圖示是安裝時決定的：Chrome 之後可能會詢問是否更新圖示；若沒有，請在 Chrome 開啟網站，移除舊 App 後重新安裝。'
        : '已套用。主畫面圖示是安裝時決定的：請用 Safari 開啟網站，長按舊圖示選「移除 App」，再重新「加入主畫面」。';
    }
    if (isIos) {
      return '已套用。點 Safari 的分享按鈕 → 「加入主畫面」，就會使用這個圖示。如果之前加過，先長按舊圖示移除，再重新加入。';
    }
    if (window.firePassInstall?.available()) {
      return '已套用。按下「安裝到主畫面」，就會使用這個圖示。';
    }
    return '已套用。用瀏覽器選單的「安裝應用程式」或「加到主畫面」，就會使用這個圖示；如果之前裝過，請先移除再重新安裝。';
  }

  function refreshDialog() {
    const colors = effectiveColors();
    previewImage.src = iconUrl(colors, 256);
    previewName.textContent = effectiveName();
    previewNote.textContent = choice === 'auto'
      ? '圖示會跟著你目前擁有的火焰改變。'
      : '已固定使用這個火焰當圖示。';
    grid.querySelectorAll('.icon-option').forEach((tile) => {
      tile.setAttribute('aria-pressed', String(tile.dataset.choice === choice));
    });
    applyText.textContent = applyInstructions();
    installButton.hidden = isStandalone || !window.firePassInstall?.available();
    downloadLink.href = iconUrl(colors, 512);
  }

  function select(value) {
    choice = value === 'auto' || FLAME_BY_TYPE.has(value) ? value : 'auto';
    storageSet(CHOICE_KEY, choice);
    applyInstallIcons();
    animateFavicon();
    refreshDialog();
    navigator.vibrate?.(14);
  }

  pickerButton.addEventListener('click', () => {
    renderGrid();
    refreshDialog();
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });
  dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  installButton.addEventListener('click', async () => {
    await window.firePassInstall?.prompt();
    refreshDialog();
  });
  window.addEventListener('firepass:installable', () => {
    if (dialog.open) refreshDialog();
  });

  // ---------- 與遊戲同步 ----------
  function applyFlame(flame) {
    const next = normalizeColors(flame?.colors);
    const type = String(flame?.baseType || flame?.type || '');
    if (next && type && FLAME_BY_TYPE.has(type) && !owned.has(type)) {
      owned.add(type);
      storageSet(OWNED_KEY, [...owned].join(','));
    }
    const changed = colorsKey(next || []) !== colorsKey(flameColors || []);
    flameColors = next;
    flameType = next ? type : '';
    if (changed) {
      if (choice === 'auto') {
        applyInstallIcons();
        animateFavicon();
      } else if (!frameTimer) {
        animateFavicon();
      }
      if (dialog.open) {
        renderGrid();
        refreshDialog();
      }
    }
    updateBadge();
  }

  window.addEventListener('firepass:flame', (event) => applyFlame(event.detail?.flame));

  window.addEventListener('firepass:transfer', (event) => {
    if (event.detail?.direction !== 'sent' && event.detail?.direction !== 'fusion') return;
    storageSet(PASS_COUNT_KEY, String(passCount() + 1));
    updateBadge();
  });

  applyInstallIcons();
  updatePickerButton();
  animateFavicon();
})();

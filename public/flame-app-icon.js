'use strict';

// 讓火焰出現在 App 圖示上：
// 1. 安裝圖示：目前的火焰顏色會套用到 iPhone「加入主畫面」與 Android 安裝用的圖示。
//    （主畫面圖示在安裝後由系統固定，網頁無法再即時更換或做成動畫。）
// 2. 分頁圖示：瀏覽器分頁上的小圖示是一簇會跳動的火，顏色跟著目前火焰改變。
// 3. App 角標：在支援的裝置上，持有火焰時 App 圖示會出現角標（數字為你傳出去的次數）。

(() => {
  if (window.__flameAppIconLoaded) return;
  window.__flameAppIconLoaded = true;

  const DEFAULT_COLORS = ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b'];
  const PASS_COUNT_KEY = 'firePassSentCount';
  const FRAME_MS = 125;

  const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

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

  let colors = null;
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

  // ---------- 1. 安裝圖示 ----------
  function updateInstallIcons() {
    clearTimeout(installTimer);
    installTimer = window.setTimeout(() => {
      const key = colorsKey(colors || DEFAULT_COLORS);
      appleIconLink.href = `/flame-icon.png?c=${key}&s=180`;
      if (manifestLink) manifestLink.href = colors ? `/manifest.webmanifest?c=${key}` : '/manifest.webmanifest';
    }, 350);
  }

  // ---------- 2. 會動的分頁圖示 ----------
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

  function drawFavicon(time) {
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

    const layers = [
      [c3, 40, 50, 0.0],
      [c2, 31, 41, 1.6],
      [c1, 21, 30, 3.1],
      [c0, 11, 17, 4.5]
    ];
    layers.forEach(([color, width, height, phase]) => {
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
    if (!colors) {
      setFavicon(originalFavicon.href || '/icon.svg', originalFavicon.type);
      return;
    }
    drawFavicon(performance.now());
    try {
      setFavicon(canvas.toDataURL('image/png'), 'image/png');
    } catch {
      return;
    }
    // 安裝成 App 時沒有分頁圖示可看；減少動態效果時只畫一張靜態圖。
    if (isStandalone || reduceMotion) return;
    frameTimer = window.setTimeout(animateFavicon, FRAME_MS);
  }

  // ---------- 3. App 角標 ----------
  function passCount() {
    try {
      return Number(localStorage.getItem(PASS_COUNT_KEY) || 0);
    } catch {
      return 0;
    }
  }

  function updateBadge() {
    if (!('setAppBadge' in navigator)) return;
    try {
      const request = colors
        ? navigator.setAppBadge(passCount() || undefined)
        : navigator.clearAppBadge();
      request?.catch?.(() => {});
    } catch {
      // 不支援角標的裝置直接略過。
    }
  }

  function applyFlame(flame) {
    const next = normalizeColors(flame?.colors);
    const changed = colorsKey(next || []) !== colorsKey(colors || []);
    colors = next;
    if (changed) {
      updateInstallIcons();
      animateFavicon();
    }
    updateBadge();
  }

  window.addEventListener('firepass:flame', (event) => applyFlame(event.detail?.flame));

  window.addEventListener('firepass:transfer', (event) => {
    if (event.detail?.direction !== 'sent') return;
    try {
      localStorage.setItem(PASS_COUNT_KEY, String(passCount() + 1));
    } catch {
      // 無痕模式可能無法寫入。
    }
    updateBadge();
  });

  updateInstallIcons();
})();

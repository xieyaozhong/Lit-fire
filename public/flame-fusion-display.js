'use strict';

// 融合火：兩個都有火的人碰撞時，雙方會得到同一把融合火（伺服器產生）。
// 融合火沿用較稀有那把火的類型（保留特效），其他顯示模組會把名稱改回原本的火，
// 這個模組負責把名稱、說明與符號固定成融合火的內容，並加上「融合」標籤。
// 融合火會慢慢漸變成「逆反」版本（火心與外焰的顏色對調），再漸變回來，反覆循環。

(() => {
  if (window.__flameFusionDisplayLoaded) return;
  window.__flameFusionDisplayLoaded = true;

  const card = document.getElementById('flameCard');
  const nameNode = document.getElementById('flameName');
  const descriptionNode = document.getElementById('flameDescription');
  const sigilNode = document.getElementById('flameSigil');
  if (!card || !nameNode || !descriptionNode) return;

  const SIGIL = '✺';
  const CYCLE_MS = 6000; // 正 → 逆反 → 正 一個循環的時間
  const button = document.getElementById('ignitionButton');
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let fusion = null;
  let enforcing = false;
  let cycle = null; // { primary, secondary }：融合火原本的兩個主色
  let cycleFrame = 0;
  let applied = null; // 最近一次寫入的顏色，用來擋掉其他模組把顏色改回去

  // ---------- 正／逆反循環 ----------
  function hexToHsl(hex) {
    const n = Number.parseInt(hex.slice(1), 16);
    const r = ((n >> 16) & 255) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, sat, l];
  }

  function hslToHex([h, sat, l]) {
    const k = (n) => (n + h / 30) % 12;
    const a = sat * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return `#${[f(0), f(8), f(4)].map((value) => Math.round(value * 255).toString(16).padStart(2, '0')).join('')}`;
  }

  /** 以色相環最短路徑漸變，避免中途變成灰濁的顏色。 */
  function blendHex(from, to, t) {
    const a = hexToHsl(from);
    const b = hexToHsl(to);
    let dh = b[0] - a[0];
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    // 灰階顏色沒有色相，直接沿用另一邊的色相。
    const h = a[1] < 0.05 ? b[0] : b[1] < 0.05 ? a[0] : a[0] + dh * t;
    return hslToHex([(h + 360) % 360, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
  }

  /** 0 = 原本的融合火，1 = 逆反版本；用餘弦曲線讓兩端停留得比較久、變化柔和。 */
  function phase(time) {
    return (1 - Math.cos((2 * Math.PI * time) / CYCLE_MS)) / 2;
  }

  // 讓 App 分頁圖示也用同一個節奏循環。
  window.firePassFusionCycle = { phase, blendHex };

  function writeColors(primary, secondary) {
    applied = { primary, secondary };
    for (const node of [button, card]) {
      if (!node) continue;
      if (node.style.getPropertyValue('--flame-primary') !== primary) node.style.setProperty('--flame-primary', primary);
      if (node.style.getPropertyValue('--flame-secondary') !== secondary) node.style.setProperty('--flame-secondary', secondary);
    }
  }

  function tickCycle(time) {
    if (!cycle) return;
    const t = phase(time ?? performance.now());
    writeColors(blendHex(cycle.primary, cycle.secondary, t), blendHex(cycle.secondary, cycle.primary, t));
    cycleFrame = requestAnimationFrame(tickCycle);
  }

  function startCycle(colors) {
    cancelAnimationFrame(cycleFrame);
    const primary = String(colors?.[1] || '').toLowerCase();
    const secondary = String(colors?.[2] || '').toLowerCase();
    const valid = /^#[0-9a-f]{6}$/.test(primary) && /^#[0-9a-f]{6}$/.test(secondary) && primary !== secondary;
    cycle = valid && !reduceMotion ? { primary, secondary } : null;
    applied = null;
    if (cycle) cycleFrame = requestAnimationFrame(tickCycle);
  }

  function stopCycle() {
    cancelAnimationFrame(cycleFrame);
    cycle = null;
    applied = null;
  }

  // 其他模組每次同步都會把顏色寫回原本的值：立刻改回目前循環到的顏色，畫面才不會閃。
  const reassert = () => {
    if (!cycle || !applied) return;
    for (const node of [button, card]) {
      if (!node) continue;
      if (node.style.getPropertyValue('--flame-primary') !== applied.primary
        || node.style.getPropertyValue('--flame-secondary') !== applied.secondary) {
        writeColors(applied.primary, applied.secondary);
        return;
      }
    }
  };
  [button, card].filter(Boolean).forEach((node) => new MutationObserver(reassert).observe(node, { attributes: true, attributeFilter: ['style'] }));
  if (button) {
    new MutationObserver(() => {
      if (!button.classList.contains('lit')) stopCycle();
    }).observe(button, { attributes: true, attributeFilter: ['class'] });
  }

  const style = document.createElement('style');
  style.textContent = `
    .flame-fusion-badge {
      display: inline-flex; width: fit-content; margin: 4px 0 6px 6px; padding: 3px 9px;
      border: 1px solid rgba(255, 214, 150, .32); border-radius: 999px;
      font-size: 11px; font-weight: 800; letter-spacing: .12em; color: #fff1cf;
      background: linear-gradient(90deg, color-mix(in srgb, var(--flame-primary, #ff9f43) 38%, transparent), color-mix(in srgb, var(--flame-secondary, #69e7ff) 38%, transparent));
    }
    .flame-fusion-badge[hidden] { display: none !important; }
  `;
  document.head.appendChild(style);

  const badge = document.createElement('span');
  badge.id = 'flameFusionBadge';
  badge.className = 'flame-fusion-badge';
  badge.textContent = '融合';
  badge.hidden = true;

  function placeBadge() {
    if (badge.isConnected) return;
    const anchor = document.getElementById('flameRarityBadge') || card.querySelector('.mini-label');
    anchor?.insertAdjacentElement('afterend', badge);
  }

  function describe(parts) {
    if (parts.length === 2) {
      return `「${parts[0]}」與「${parts[1]}」在碰撞的瞬間交融，同時保有兩把火的顏色與性格。`;
    }
    return `由${parts.map((part) => `「${part}」`).join('、')}共 ${parts.length} 把火層層交融而成，每一次相遇都留在這把火裡。`;
  }

  function enforce() {
    if (!fusion || enforcing) return;
    enforcing = true;
    if (nameNode.textContent !== fusion.name) nameNode.textContent = fusion.name;
    if (descriptionNode.textContent !== fusion.description) descriptionNode.textContent = fusion.description;
    if (sigilNode && sigilNode.textContent !== SIGIL) sigilNode.textContent = SIGIL;
    enforcing = false;
  }

  const options = { childList: true, subtree: true, characterData: true };
  [nameNode, descriptionNode, sigilNode].filter(Boolean).forEach((node) => new MutationObserver(enforce).observe(node, options));

  window.addEventListener('firepass:flame', (event) => {
    const flame = event.detail?.flame;
    const parts = Array.isArray(flame?.fusion?.parts) ? flame.fusion.parts.filter(Boolean) : [];
    if (parts.length >= 2) {
      fusion = { name: String(flame.name || `融合火・${parts.slice(0, 3).join('×')}`), description: describe(parts) };
      card.dataset.fusion = 'true';
      placeBadge();
      badge.hidden = false;
      enforce();
      startCycle(flame.colors);
    } else {
      fusion = null;
      delete card.dataset.fusion;
      badge.hidden = true;
      stopCycle();
    }
  });
})();

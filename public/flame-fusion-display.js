'use strict';

// 融合火：兩個都有火的人碰撞時，雙方會得到同一把融合火（伺服器產生）。
// 融合火沿用較稀有那把火的類型（保留特效），其他顯示模組會把名稱改回原本的火，
// 這個模組負責把名稱、說明與符號固定成融合火的內容，並加上「融合」標籤。

(() => {
  if (window.__flameFusionDisplayLoaded) return;
  window.__flameFusionDisplayLoaded = true;

  const card = document.getElementById('flameCard');
  const nameNode = document.getElementById('flameName');
  const descriptionNode = document.getElementById('flameDescription');
  const sigilNode = document.getElementById('flameSigil');
  if (!card || !nameNode || !descriptionNode) return;

  const SIGIL = '✺';
  let fusion = null;
  let enforcing = false;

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
    } else {
      fusion = null;
      delete card.dataset.fusion;
      badge.hidden = true;
    }
  });
})();

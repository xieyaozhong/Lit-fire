'use strict';

// 火印：每敲一下，就在鐵環上烙一道痕。繞一圈是八秒，所以環上的位置就是你的節奏。
//
//   敲擊時：一點火星沿著溝槽往前走，敲到哪裡、烙到哪裡。
//   停手後：火印的熱往炭裡流（凝火），火就在這時成形；凝火時再敲一下，會接著原本的節奏。
//   燒著時：火印是這把火的簽名，傳到別人手上也不會變。融合火有兩種顏色的火印，各屬於一把火。
//   熄滅後：火印慢慢冷掉、消失。
//
// 這裡也負責「這把火走過的路」（誰點起的、傳過幾雙手）。
(() => {
  const button = document.getElementById('ignitionButton');
  const text = document.getElementById('ignitionText');
  const lineageNode = document.getElementById('flameLineage');
  const hearth = window.firePassHearth;
  if (!button || !hearth) return;

  const TURN = 8000; // 一圈是幾毫秒
  const FORGET = 1650; // 停太久就重新開始（和 flame-rarity-engine-v3.js 一致）
  const FORM = 1300; // 最後一下之後多久成火
  const GATHER_FROM = 620; // 最後一下之後多久開始凝火
  const DARK_FORM = 7000; // 只敲兩下、一直等下去
  const RADIUS = 44.75;
  const frames = window.firePassFrames || { request: window.requestAnimationFrame.bind(window) };
  const vibrate = (pattern) => navigator.vibrate?.(pattern);

  // ---------- 環上的圖 ----------
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('class', 'fire-marks');
  svg.setAttribute('aria-hidden', 'true');
  const track = (className) => `<circle class="track ${className}" cx="50" cy="50" r="${RADIUS}" pathLength="360" stroke-dasharray="0 400" transform="rotate(-90 50 50)"/>`;
  svg.innerHTML = `
    <defs>
      <radialGradient id="markHalo0"><stop offset="0" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:.9"/><stop offset=".3" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:.34"/><stop offset=".62" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:.09"/><stop offset="1" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:0"/></radialGradient>
      <radialGradient id="markHalo1"><stop offset="0" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:.9"/><stop offset=".3" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:.34"/><stop offset=".62" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:.09"/><stop offset="1" style="stop-color:rgb(var(--mark-rgb, 255, 146, 58));stop-opacity:0"/></radialGradient>
      <radialGradient id="tipHalo"><stop offset="0" stop-color="#fff6d8"/><stop offset=".2" stop-color="#ffd08a" stop-opacity=".9"/><stop offset="1" stop-color="#ff7a2a" stop-opacity="0"/></radialGradient>
    </defs>
    ${track('wide')}${track('thin')}
    <g class="marks"></g>
    <g class="tip"><circle cx="50" cy="${50 - RADIUS}" r="3.4" fill="url(#tipHalo)"/><circle cx="50" cy="${50 - RADIUS}" r=".75" fill="#fffaf0"/></g>`;
  button.insertBefore(svg, document.getElementById('persistentFlameCanvas'));
  const marksNode = svg.querySelector('.marks');
  const tracks = [...svg.querySelectorAll('.track')];
  const tip = svg.querySelector('.tip');
  const halos = [...svg.querySelectorAll('radialGradient')].slice(0, 2);

  const hexToRgb = (hex) => {
    const match = String(hex || '').match(/^#([0-9a-f]{6})$/i);
    if (!match) return '';
    const n = Number.parseInt(match[1], 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  };

  /** 一道火印：鑿出來的細長刻痕，中間是熱的。 */
  function makeMark(angle, { rgb = '', side = 0, fresh = false } = {}) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    node.setAttribute('class', `mark${fresh ? ' new' : ''}`);
    node.style.transform = `rotate(${angle}deg)`;
    if (rgb) node.style.setProperty('--mark-rgb', rgb);
    const top = 50 - RADIUS;
    node.innerHTML = `
      <circle class="halo" cx="50" cy="${top}" r="7" fill="url(#markHalo${side})"/>
      <path class="cut" d="M50 ${top - 3.9}C50.5 ${top - 2.2} 51.35 ${top - 1.4} 51.3 ${top - 0.2}C51.2 ${top + 1.3} 50.4 ${top + 2.4} 50 ${top + 3.7}C49.6 ${top + 2.4} 48.8 ${top + 1.3} 48.7 ${top - 0.2}C48.65 ${top - 1.4} 49.5 ${top - 2.2} 50 ${top - 3.9}Z"/>
      <path class="edge" d="M51.3 ${top - 0.2}C51.2 ${top + 1.3} 50.4 ${top + 2.4} 50 ${top + 3.7}"/>
      <path class="heat" d="M50 ${top - 3.2}C50.3 ${top - 1.9} 50.85 ${top - 1.2} 50.8 ${top - 0.2}C50.7 ${top + 1} 50.25 ${top + 2} 50 ${top + 3}C49.75 ${top + 2} 49.3 ${top + 1} 49.2 ${top - 0.2}C49.15 ${top - 1.2} 49.7 ${top - 1.9} 50 ${top - 3.2}Z"/>
      <path class="core" d="M50 ${top - 2.1}L50.36 ${top - 0.2}L50 ${top + 1.9}L49.64 ${top - 0.2}Z"/>`;
    marksNode.appendChild(node);
    return node;
  }
  function clearMarks() {
    marksNode.replaceChildren();
    halos.forEach((node) => node.style.removeProperty('--mark-rgb'));
    svg.classList.remove('cold', 'gone', 'tapping');
    hearth.marks = [];
    shown = '';
  }

  /** 節奏（間隔毫秒）→ 每一下的角度（度）。超過一圈就等比例縮到一圈以內。 */
  function anglesOf(rhythm) {
    const at = [0];
    for (const gap of rhythm) at.push(at[at.length - 1] + Math.max(0, Number(gap) || 0));
    const span = Math.max(TURN, at[at.length - 1] * 1.09);
    return at.map((time) => (time / span) * 360);
  }

  // ---------- 敲擊 ----------
  let taps = [];
  let shown = ''; // 目前環上是哪一組火印
  let running = false;
  let gatherFrom = 0;
  let gatherSpan = 1;
  let fadeTimer = 0;

  const live = () => document.body.dataset.stage !== 'join';

  function strike(event) {
    if (!button.contains(event.target) || button.classList.contains('lit') || !live()) return;
    const now = performance.now();
    if (!taps.length || now - taps[taps.length - 1] > FORGET) {
      clearTimeout(fadeTimer);
      clearMarks();
      taps = [];
    }
    taps.push(now);
    if (taps.length > 12) taps.shift();
    gatherFrom = 0;
    hearth.gather = 0;
    button.classList.remove('gathering');
    hearth.tap(Math.min(1.5, 0.8 + taps.length * 0.09));
    makeMark(0, { fresh: true });
    while (marksNode.children.length > taps.length) marksNode.firstChild.remove();
    svg.classList.add('tapping');
    layout(now);
    if (!running) {
      running = true;
      frames.request(step);
    }
  }

  function layout(now) {
    const start = taps[0];
    const span = Math.max(TURN, (now - start) * 1.09);
    const angles = taps.map((at) => ((at - start) / span) * 360);
    [...marksNode.children].forEach((node, i) => {
      const value = `rotate(${angles[i].toFixed(2)}deg)`;
      if (node.style.transform !== value) node.style.transform = value;
    });
    hearth.marks = angles.map((angle) => (angle / 180) * Math.PI);
    const head = ((now - start) / span) * 360;
    tip.setAttribute('transform', `rotate(${head.toFixed(2)} 50 50)`);
    tracks.forEach((node) => node.setAttribute('stroke-dasharray', `${head.toFixed(2)} 400`));
  }

  function step(now) {
    if (!taps.length || button.classList.contains('lit')) {
      running = false;
      return;
    }
    const since = now - taps[taps.length - 1];
    const patient = taps.length === 2; // 敲兩下之後一直等：等的是另一種火
    const form = patient ? DARK_FORM : FORM;
    const from = patient ? DARK_FORM - 1100 : GATHER_FROM;
    if (taps.length === 1 && since > FORGET) {
      fade();
      return;
    }
    if (since >= from && !gatherFrom) {
      gatherFrom = taps[taps.length - 1] + from;
      gatherSpan = form - from;
      button.classList.add('gathering');
      svg.classList.remove('tapping');
      window.firePassSound?.cue('gather', { seconds: gatherSpan / 1000 });
    }
    if (gatherFrom) {
      hearth.gather = Math.min(1, (now - gatherFrom) / gatherSpan);
      if (since > form + 1500) { // 應該成火卻沒有：放掉，不要卡在這裡
        fade();
        return;
      }
    } else {
      layout(now);
    }
    frames.request(step);
  }

  /** 沒成火：火印冷掉。 */
  function fade() {
    running = false;
    taps = [];
    gatherFrom = 0;
    hearth.gather = 0;
    button.classList.remove('gathering');
    svg.classList.remove('tapping');
    cool();
  }
  function cool() {
    if (!marksNode.children.length) return;
    shown = '';
    svg.classList.add('cold');
    clearTimeout(fadeTimer);
    fadeTimer = window.setTimeout(() => {
      svg.classList.add('gone');
      fadeTimer = window.setTimeout(() => {
        if (!taps.length && !button.classList.contains('lit')) clearMarks();
      }, 1000);
    }, 2200);
  }

  // 節奏引擎會在 document 擋下事件，所以要在 window 先聽
  window.addEventListener('pointerdown', strike, true);

  // 鍵盤：空白鍵或 Enter 也是一下
  button.addEventListener('keydown', (event) => {
    if ((event.key !== ' ' && event.key !== 'Enter') || event.repeat) return;
    event.preventDefault();
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  });

  // 開始畫面的環還不能點火，但碰得到炭：會迸火星
  document.getElementById('ignitionStage')?.addEventListener('pointerdown', () => {
    if (live()) return;
    hearth.tap(0.8);
    vibrate(10);
  });

  // ---------- 這把火的火印 ----------
  function engrave(flame) {
    const materials = flame?.fusion?.materials;
    const pair = Array.isArray(materials) && materials.length === 2;
    const rhythm = Array.isArray(flame?.rhythm) ? flame.rhythm : [];
    const key = JSON.stringify([pair ? materials.map((item) => [item.rhythm, item.colors?.[1]]) : rhythm, flame?.type]);
    if (key === shown && marksNode.children.length) return;
    clearTimeout(fadeTimer);
    const mine = taps.length;
    clearMarks();
    taps = [];
    shown = key;
    if (pair) {
      // 兩把火各佔半圈，各用自己的顏色
      materials.forEach((item, side) => {
        const rgb = hexToRgb(item.colors?.[1]);
        halos[side].style.setProperty('--mark-rgb', rgb);
        const angles = anglesOf(item.rhythm || []);
        const last = Math.max(1, angles[angles.length - 1]);
        const scale = Math.min(1, 156 / last);
        angles.forEach((angle) => makeMark(side * 180 + 6 + angle * scale, { rgb, side, fresh: true }));
      });
    } else if (rhythm.length) {
      anglesOf(rhythm).forEach((angle) => makeMark(angle, { fresh: !mine }));
    } else {
      [0, 180].forEach((angle) => makeMark(angle, { fresh: true })); // 沒有節奏的火（兩個人一起擦出來的）
    }
    hearth.marks = [];
  }

  window.addEventListener('firepass:ignite', () => {
    running = false;
    gatherFrom = 0;
    hearth.gather = 0;
    button.classList.remove('gathering');
    svg.classList.remove('tapping');
    clearTimeout(fadeTimer);
    for (const node of marksNode.children) {
      node.classList.remove('new');
      void node.getBoundingClientRect();
      node.classList.add('new');
    }
  });
  window.addEventListener('firepass:flame', (event) => {
    const flame = event.detail?.flame || null;
    svg.style.setProperty('--mark-rgb', flame ? 'var(--fire-rgb)' : '');
    if (flame) engrave(flame);
    burning = flame;
    showAge();
    showLineage(flame);
  });

  let wasLit = button.classList.contains('lit');
  new MutationObserver(() => {
    const lit = button.classList.contains('lit');
    if (lit === wasLit) return;
    wasLit = lit;
    if (lit) {
      svg.style.setProperty('--mark-rgb', 'var(--fire-rgb)');
      svg.classList.remove('cold', 'gone');
    } else {
      taps = [];
      running = false;
      gatherFrom = 0;
      hearth.gather = 0;
      cool();
      showLineage(null);
    }
  }).observe(button, { attributes: true, attributeFilter: ['class'] });

  // ---------- 燒了多久 ----------
  const ageNode = document.getElementById('flameAge');
  let burning = null;
  /** 一分鐘以上才說；太新的火回傳空字串。 */
  function age(flame) {
    const minutes = Math.floor((Date.now() - Number(flame?.bornAt || Date.now())) / 60000);
    if (!(minutes >= 1)) return '';
    if (minutes < 60) return `燒了 ${minutes} 分鐘`;
    if (minutes < 1440) return `燒了 ${Math.floor(minutes / 60)} 小時`;
    return `燒了 ${Math.floor(minutes / 1440)} 天`;
  }
  function showAge() {
    if (ageNode) ageNode.textContent = burning ? age(burning) || '剛點著' : '';
  }
  window.setInterval(showAge, 20000);

  // ---------- 這把火走過的路 ----------
  const strong = (value) => {
    const node = document.createElement('b');
    node.textContent = value;
    return node;
  };
  function showLineage(flame) {
    if (!lineageNode) return;
    lineageNode.replaceChildren();
    const passes = Number(flame?.passes) || 0;
    const path = Array.isArray(flame?.lineage) ? flame.lineage.filter(Boolean) : [];
    lineageNode.hidden = !(passes > 0);
    if (lineageNode.hidden) return;
    const origin = String(flame.origin || path[0] || '').split('&').filter(Boolean).join(' 和 ');
    if (origin) lineageNode.append('由 ', strong(origin), ' 點起，');
    lineageNode.append('你是第 ', strong(String(passes + 1)), ' 雙手');
    if (path.length > 1) {
      const recent = path.slice(-4);
      const line = document.createElement('span');
      line.className = 'path';
      line.textContent = `${path.length > recent.length || passes > path.length ? '…　' : ''}${recent.join('　')}　你`;
      lineageNode.append(document.createElement('br'), line);
    }
  }

  /** 小小的火印（給火譜用）。 */
  function seal(rhythm) {
    const list = Array.isArray(rhythm) && rhythm.length ? anglesOf(rhythm) : [0, 180];
    return `<svg viewBox="0 0 100 100" class="seal" aria-hidden="true"><circle cx="50" cy="50" r="41" fill="none" stroke="currentColor" stroke-opacity=".28" stroke-width="5"/>${list.map((angle) => `<path d="M50 1L54 9L50 17L46 9Z" fill="currentColor" transform="rotate(${angle.toFixed(1)} 50 50)"/>`).join('')}</svg>`;
  }

  window.firePassRing = { engrave, seal, burned: age, age: (flame) => { const text = age(flame); return text ? `，已經${text}` : ''; }, get marks() { return marksNode.children.length; } };
  if (text && live()) text.hidden = false;
})();

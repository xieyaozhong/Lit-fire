// 傳火計畫的沉浸氛圍：讓整個畫面像坐在火邊。
//
//   火光：火會用自己的顏色照亮整頁，跟著火一起明暗閃動；沒有火時是冷冷的夜色。
//   夜空與餘燼：沒火時是微微閃爍的星空；點著後，餘燼從你的火往上飄，顏色就是火的顏色；
//              手機傾斜時，遠近的星與餘燼會有前後的景深位移。
//   點著與熄滅：點著（或接到、融合）的那一刻，一圈光從火裡擴散到整個畫面、迸出一把餘燼；
//              熄滅時冒出一縷煙，畫面慢慢冷下來。
//   沉浸模式：點火圈右上角的「沉浸」，只留下黑暗中的一團大火（螢幕不會自動關閉），輕點空白處顯示／隱藏文字。
//
// 只動 transform 與 opacity（不重畫大面積），背景畫布最多 1.5 倍解析度；切到背景就停；偏好減少動態時大幅減量。
(() => {
  const canvas = document.getElementById('ambientCanvas');
  const button = document.getElementById('ignitionButton');
  const stage = document.getElementById('ignitionStage');
  if (!canvas || !button || !stage) return;

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const ctx = canvas.getContext('2d');
  const TAU = Math.PI * 2;
  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const mix = (a, b, t) => a.map((channel, i) => channel + (b[i] - channel) * t);
  const rgba = (rgb, alpha) => `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${alpha})`;

  // ---------- 樣式 ----------
  const style = document.createElement('style');
  style.textContent = `
    .fire-light, .night-glow { position: fixed; left: 0; top: 0; pointer-events: none; z-index: 0; will-change: transform, opacity; }
    .fire-light { border-radius: 50%; opacity: 0; }
    .night-glow {
      width: 100vw; height: 100vh;
      background:
        radial-gradient(ellipse 80% 45% at 78% -6%, rgba(150, 170, 255, .16), transparent 70%),
        radial-gradient(ellipse 120% 60% at 50% 115%, rgba(40, 30, 90, .35), transparent 70%);
      transition: opacity 1.8s ease;
    }
    .ember-layer { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 55; }
    .fire-bloom { position: fixed; left: 0; top: 0; border-radius: 50%; pointer-events: none; z-index: 60; opacity: 0; will-change: transform, opacity; }
    .room-strip { background: linear-gradient(180deg, rgba(33, 23, 51, .97), rgba(20, 15, 32, .97)); }
    .ignition-panel { transition: border-color 1.2s ease, box-shadow 1.2s ease; }
    html.fire-lit .ignition-panel {
      background: linear-gradient(180deg, rgba(35, 25, 54, .66), rgba(17, 13, 28, .74));
      border-color: rgba(var(--fire-rgb), .22);
      box-shadow: var(--shadow), 0 -1px 0 0 rgba(var(--fire-rgb), .18) inset, 0 30px 90px -40px rgba(var(--fire-rgb), .55);
    }
    html.fire-lit .panel:not(.ignition-panel) { box-shadow: var(--shadow), 0 0 0 1px rgba(var(--fire-rgb), .07) inset; }

    .immersive-toggle {
      position: absolute; top: 8px; right: 14px; z-index: 6;
      display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px 7px 10px;
      border: 1px solid rgba(255, 255, 255, .14); border-radius: 999px;
      background: rgba(20, 14, 32, .55); color: rgba(255, 244, 228, .86);
      font-size: .82rem; font-weight: 700; letter-spacing: .06em;
      -webkit-backdrop-filter: blur(10px); backdrop-filter: blur(10px);
    }
    .immersive-toggle svg { width: 15px; height: 15px; }

    .immersive-overlay { position: fixed; inset: 0; z-index: 70; pointer-events: none; opacity: 0; transition: opacity .8s ease; }
    body.immersive .immersive-overlay { opacity: 1; }
    .immersive-exit {
      position: absolute; top: calc(14px + env(safe-area-inset-top)); right: 16px; pointer-events: auto;
      width: 44px; height: 44px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, .16);
      background: rgba(12, 8, 20, .5); color: #fff4e4; font-size: 1.25rem; line-height: 1;
      transition: opacity .6s ease;
    }
    .immersive-caption {
      position: absolute; left: 24px; right: 24px; bottom: calc(34px + env(safe-area-inset-bottom));
      text-align: center; color: #fff6ea; transition: opacity 1.2s ease;
      text-shadow: 0 2px 18px rgba(0, 0, 0, .7);
    }
    .immersive-caption strong { display: block; font-size: 1.5rem; letter-spacing: .14em; }
    .immersive-caption p { margin: .5rem auto 0; max-width: 30em; font-size: .92rem; line-height: 1.7; color: rgba(255, 240, 225, .78); }
    .immersive-caption small { display: block; margin-top: .8rem; font-size: .78rem; letter-spacing: .08em; color: rgba(255, 230, 200, .55); }
    body.immersive.immersive-quiet .immersive-exit { opacity: 0; pointer-events: none; }
    body.immersive.immersive-quiet .immersive-caption { opacity: .0; }

    body.immersive { overflow: hidden; }
    body.immersive .app-shell > :not(#experiencePanel),
    body.immersive #experiencePanel > :not(.ignition-panel),
    body.immersive .ignition-panel > :not(#ignitionStage),
    body.immersive .pwa-install-card,
    body.immersive .immersive-toggle { visibility: hidden; opacity: 0; }
    body.immersive .app-shell, body.immersive #experiencePanel, body.immersive .ignition-panel {
      transform: none !important; filter: none !important; animation: none !important;
      -webkit-backdrop-filter: none !important; backdrop-filter: none !important;
    }
    body.immersive .ignition-panel { background: transparent; border-color: transparent; box-shadow: none; transition: none; }
    body.immersive #ignitionStage {
      position: fixed; inset: 0; z-index: 50; margin: 0; min-height: 100vh; min-height: 100dvh;
      display: grid; place-items: center; animation: immersive-in 1s ease both;
    }
    body.immersive #ignitionStage::before { width: min(150vw, 760px); }
    body.immersive .ignition-button { width: min(84vw, 58vh, 480px); width: min(84vw, 58dvh, 480px); }
    @keyframes immersive-in { from { opacity: 0; transform: scale(.94); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { body.immersive #ignitionStage { animation: none; } }
  `;
  document.head.appendChild(style);

  // ---------- 光的圖層 ----------
  const nightGlow = document.createElement('div');
  nightGlow.className = 'night-glow';
  const fireLight = document.createElement('div');
  fireLight.className = 'fire-light';
  canvas.after(nightGlow, fireLight);
  const bloom = document.createElement('div');
  bloom.className = 'fire-bloom';
  document.body.appendChild(bloom);
  // 餘燼與煙飄在畫面最上層（不擋點擊），才不會被卡片遮住
  const emberCanvas = document.createElement('canvas');
  emberCanvas.className = 'ember-layer';
  emberCanvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(emberCanvas);
  const ectx = emberCanvas.getContext('2d');

  // ---------- 火的顏色（和畫面上看到的一致：含變體、異界、融合的漸變） ----------
  const parseHex = (value, fallback) => {
    const match = String(value || '').trim().match(/^#([0-9a-f]{6})$/i);
    if (!match) return fallback;
    const n = Number.parseInt(match[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const toHex = (rgb) => `#${rgb.map((c) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0')).join('')}`;
  let colors = { light: [255, 240, 200], primary: [255, 154, 72], secondary: [255, 77, 46] };
  let colorKey = '';
  function readColors() {
    const styles = getComputedStyle(button);
    let primary = parseHex(styles.getPropertyValue('--flame-primary'), [255, 154, 72]);
    let secondary = parseHex(styles.getPropertyValue('--flame-secondary'), [255, 77, 46]);
    const math = window.firePassColorMath;
    if (math) {
      const chain = math.readFilterChain();
      if (chain.length) {
        primary = parseHex(math.applyFilterChain(toHex(primary), chain), primary);
        secondary = parseHex(math.applyFilterChain(toHex(secondary), chain), secondary);
      }
    }
    const key = `${primary}|${secondary}`;
    if (key === colorKey) return;
    colorKey = key;
    colors = { light: mix(primary, [255, 255, 255], 0.6), primary, secondary };
    // 火光：中心是火的亮色，往外漸漸變成火的深色，最後融進夜色
    fireLight.style.background = `radial-gradient(closest-side, ${rgba(colors.light, 0.46)}, ${rgba(primary, 0.32)} 16%, ${rgba(secondary, 0.16)} 38%, ${rgba(secondary, 0.06)} 64%, transparent)`;
    bloom.style.background = `radial-gradient(closest-side, ${rgba(colors.light, 0.75)}, ${rgba(primary, 0.4)} 26%, ${rgba(secondary, 0.14)} 55%, transparent)`;
    document.documentElement.style.setProperty('--fire-rgb', primary.map(Math.round).join(','));
    emberSprites.clear();
  }

  // ---------- 畫布 ----------
  let width = 1;
  let height = 1;
  let dpr = 1;
  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = emberCanvas.width = Math.round(width * dpr);
    canvas.height = emberCanvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ectx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const size = Math.max(width, height) * 2.1;
    fireLight.style.width = fireLight.style.height = `${size}px`;
    bloom.style.width = bloom.style.height = `${size}px`;
    makeStars();
  }

  // 星空：遠近不同（depth 越大越近、位移越多）
  let stars = [];
  function makeStars() {
    const count = Math.round(clamp((width * height) / 7000, 30, 120) * (reduceMotion ? 0.5 : 1));
    stars = Array.from({ length: count }, () => ({
      x: Math.random(), y: Math.random(), r: rand(0.35, 1.25), alpha: rand(0.18, 0.75),
      speed: rand(0.4, 1.6), phase: rand(0, TAU), depth: rand(0.2, 1)
    }));
  }

  // 餘燼的光點（依顏色預先畫好）
  const emberSprites = new Map();
  function emberSprite(rgb) {
    const key = rgb.map((c) => Math.round(c / 8)).join(',');
    if (emberSprites.has(key)) return emberSprites.get(key);
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 32;
    const g = sprite.getContext('2d');
    const gradient = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gradient.addColorStop(0, rgba(mix(rgb, [255, 255, 255], 0.55), 1));
    gradient.addColorStop(0.18, rgba(rgb, 0.85));
    gradient.addColorStop(0.45, rgba(rgb, 0.22));
    gradient.addColorStop(1, rgba(rgb, 0));
    g.fillStyle = gradient;
    g.fillRect(0, 0, 32, 32);
    emberSprites.set(key, sprite);
    return sprite;
  }
  let smokeSprite = null;
  function getSmokeSprite() {
    if (smokeSprite) return smokeSprite;
    smokeSprite = document.createElement('canvas');
    smokeSprite.width = smokeSprite.height = 64;
    const g = smokeSprite.getContext('2d');
    const gradient = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(150,140,170,0.5)');
    gradient.addColorStop(0.5, 'rgba(110,100,130,0.2)');
    gradient.addColorStop(1, 'rgba(90,80,110,0)');
    g.fillStyle = gradient;
    g.fillRect(0, 0, 64, 64);
    return smokeSprite;
  }

  const MAX_EMBERS = reduceMotion ? 18 : 80;
  const embers = [];
  const smoke = [];

  function flameRect() {
    const rect = button.getBoundingClientRect();
    return { cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2, size: rect.width };
  }

  function spawnEmber(fire, { burst = false } = {}) {
    if (embers.length >= MAX_EMBERS) return;
    const angle = burst ? rand(-Math.PI * 0.95, -Math.PI * 0.05) : -Math.PI / 2 + rand(-0.35, 0.35);
    const speed = burst ? rand(90, 260) : rand(22, 58);
    embers.push({
      x: fire.cx + rand(-0.18, 0.18) * fire.size,
      y: fire.cy - fire.size * rand(0.05, 0.3),
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      age: 0,
      life: burst ? rand(1.6, 3.2) : rand(3.5, 7),
      size: rand(2.6, 6) * (burst ? 1.2 : 1),
      depth: rand(0.35, 1),
      seed: rand(0, TAU)
    });
  }

  // ---------- 手機傾斜：景深位移 ----------
  const tilt = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener('devicemotion', (event) => {
    const g = event.accelerationIncludingGravity;
    if (!g || g.x == null) return;
    tilt.tx = clamp(g.x / 9.8, -1, 1);
    tilt.ty = clamp((g.y || 0) / 9.8 + 0.6, -1, 1);
  }, { passive: true });

  // ---------- 點著、熄滅、換火的光 ----------
  let bloomStart = -10;
  let bloomScale = 1;
  function playBloom(strength = 1) {
    if (reduceMotion) return;
    readColors();
    bloomStart = performance.now() / 1000;
    bloomScale = strength;
    const fire = flameRect();
    for (let i = 0; i < Math.round(34 * strength); i += 1) spawnEmber(fire, { burst: true });
  }
  function playSmoke() {
    const fire = flameRect();
    const count = reduceMotion ? 4 : 14;
    for (let i = 0; i < count; i += 1) {
      smoke.push({ x: fire.cx + rand(-0.06, 0.06) * fire.size, y: fire.cy - fire.size * 0.1, vx: rand(-8, 8), vy: -rand(18, 34), age: -i * 0.09, life: rand(2.6, 3.8), size: rand(18, 30), spin: rand(-0.4, 0.4) });
    }
  }

  let wasLit = button.classList.contains('lit');
  let litType = button.dataset.flameType || '';
  new MutationObserver(() => {
    const lit = button.classList.contains('lit');
    const type = button.dataset.flameType || '';
    document.documentElement.classList.toggle('fire-lit', lit);
    if (lit && !wasLit) setTimeout(() => playBloom(1), 60);
    else if (!lit && wasLit) playSmoke();
    else if (lit && type && type !== litType) setTimeout(() => playBloom(0.7), 60);
    wasLit = lit;
    litType = type;
    setTimeout(readColors, 80);
    setTimeout(readColors, 600);
  }).observe(button, { attributes: true, attributeFilter: ['class', 'data-flame-type', 'data-flame-variant', 'style'] });
  document.documentElement.classList.toggle('fire-lit', wasLit);
  window.addEventListener('firepass:transfer', () => setTimeout(() => playBloom(0.8), 120));

  // ---------- 每一格 ----------
  let glow = wasLit ? 1 : 0;
  let last = performance.now();
  let colorTimer = 0;
  let running = true;
  function noise(t) {
    return 0.55 * Math.sin(t * 9.1) * Math.sin(t * 3.7 + 1.3) + 0.3 * Math.sin(t * 14.3 + 0.7) + 0.15 * Math.sin(t * 23.9 + 2.1);
  }

  function frame(now) {
    if (!running) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const t = now / 1000;
    const lit = button.classList.contains('lit');
    const immersive = document.body.classList.contains('immersive');
    glow += ((lit ? 1 : 0) - glow) * Math.min(1, dt * (lit ? 1.6 : 0.7));
    colorTimer -= dt;
    if (colorTimer <= 0) {
      readColors();
      colorTimer = 0.25; // 融合火的顏色會漸變，定期讀
    }
    tilt.x += (tilt.tx - tilt.x) * Math.min(1, dt * 3);
    tilt.y += (tilt.ty - tilt.y) * Math.min(1, dt * 3);

    const fire = flameRect();
    const flicker = reduceMotion ? 1 : 0.88 + 0.12 * noise(t);
    // 火光：中心跟著火，閃動時大小與亮度一起微微變化
    const size = Math.max(width, height) * 2.1;
    const lightScale = (immersive ? 1.08 : 0.92) * (0.97 + 0.05 * flicker);
    fireLight.style.opacity = String(clamp(glow * flicker * (immersive ? 1 : 0.85), 0, 1));
    fireLight.style.transform = `translate3d(${fire.cx - size / 2 - tilt.x * 10}px, ${fire.cy - size / 2}px, 0) scale(${lightScale})`;
    nightGlow.style.opacity = String(1 - glow * 0.85);

    // 擴散的光
    const sinceBloom = t - bloomStart;
    if (sinceBloom < 1.4) {
      const p = sinceBloom / 1.4;
      bloom.style.opacity = String((1 - p) ** 1.6 * 0.85 * Math.min(1, bloomScale));
      bloom.style.transform = `translate3d(${fire.cx - size / 2}px, ${fire.cy - size / 2}px, 0) scale(${0.08 + p * 1.1 * bloomScale})`;
    } else if (bloom.style.opacity !== '0') {
      bloom.style.opacity = '0';
    }

    ctx.clearRect(0, 0, width, height);
    // 星空：越亮的火，星星越淡
    const starAlpha = 1 - glow * (immersive ? 0.55 : 0.75);
    if (starAlpha > 0.02) {
      const scrollShift = (window.scrollY || 0) * 0.04;
      for (const star of stars) {
        const twinkle = reduceMotion ? 0.8 : 0.55 + 0.45 * Math.sin(t * star.speed + star.phase);
        const x = star.x * width + tilt.x * 6 * star.depth;
        const y = ((star.y * height - scrollShift * star.depth) % height + height) % height + tilt.y * 4 * star.depth;
        ctx.globalAlpha = star.alpha * twinkle * starAlpha;
        ctx.fillStyle = 'rgb(214, 222, 255)';
        ctx.beginPath();
        ctx.arc(x, y, star.r, 0, TAU);
        ctx.fill();
      }
    }

    // 餘燼：從火裡飄出來
    const onScreen = fire.cy > -fire.size && fire.cy < height + fire.size * 0.5;
    if (lit && onScreen && !reduceMotion) {
      const rate = immersive ? 10 : 3.2;
      if (Math.random() < rate * dt) spawnEmber(fire);
    }
    ctx.globalAlpha = 1;
    ectx.clearRect(0, 0, width, height);
    ectx.globalCompositeOperation = 'lighter';
    for (let i = embers.length - 1; i >= 0; i -= 1) {
      const e = embers[i];
      e.age += dt;
      if (e.age >= e.life) {
        embers.splice(i, 1);
        continue;
      }
      const k = e.age / e.life;
      // 熱空氣往上推，空氣阻力讓迸出的餘燼慢下來，再被微風帶著搖擺
      e.vx *= 1 - Math.min(1, dt * 1.6);
      e.vy = e.vy * (1 - Math.min(1, dt * 1.6)) - 34 * dt;
      e.x += (e.vx + Math.sin(t * 0.9 + e.seed + e.y * 0.012) * 16) * dt;
      e.y += e.vy * dt;
      const color = k < 0.35 ? mix(colors.light, colors.primary, k / 0.35) : mix(colors.primary, colors.secondary, (k - 0.35) / 0.65);
      const blink = reduceMotion ? 1 : 0.7 + 0.3 * Math.sin(t * 11 + e.seed * 7);
      const fade = Math.min(1, e.age / 0.25) * (1 - k) ** 1.3;
      const s = e.size * (1 - 0.45 * k) * 2.6;
      ectx.globalAlpha = clamp(fade * blink * (0.55 + 0.45 * e.depth), 0, 1);
      ectx.drawImage(emberSprite(color), e.x + tilt.x * 14 * e.depth - s / 2, e.y + tilt.y * 8 * e.depth - s / 2, s, s);
    }
    ectx.globalCompositeOperation = 'source-over';
    // 熄滅的煙
    for (let i = smoke.length - 1; i >= 0; i -= 1) {
      const puff = smoke[i];
      puff.age += dt;
      if (puff.age >= puff.life) {
        smoke.splice(i, 1);
        continue;
      }
      if (puff.age < 0) continue;
      const k = puff.age / puff.life;
      puff.x += (puff.vx + Math.sin(t * 1.3 + i) * 10) * dt;
      puff.y += puff.vy * dt;
      const s = puff.size * (1 + k * 2.6);
      ectx.globalAlpha = Math.min(1, puff.age / 0.4) * (1 - k) * 0.55;
      ectx.drawImage(getSmokeSprite(), puff.x - s / 2, puff.y - s / 2, s, s);
    }
    ectx.globalAlpha = 1;
    requestAnimationFrame(frame);
  }

  resize();
  readColors();
  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', () => {
    running = !document.hidden;
    if (running) {
      last = performance.now();
      requestAnimationFrame(frame);
    }
  });
  requestAnimationFrame(frame);

  // ---------- 沉浸模式 ----------
  const ICON_EXPAND = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'immersiveButton';
  toggle.className = 'immersive-toggle';
  toggle.setAttribute('aria-label', '沉浸模式：只留下火');
  toggle.innerHTML = `${ICON_EXPAND}<span>沉浸</span>`;
  stage.appendChild(toggle);

  const overlay = document.createElement('div');
  overlay.className = 'immersive-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = '<button type="button" class="immersive-exit" aria-label="離開沉浸模式">✕</button><div class="immersive-caption"><strong></strong><p></p><small></small></div>';
  document.body.appendChild(overlay);
  const caption = overlay.querySelector('.immersive-caption');
  const exitButton = overlay.querySelector('.immersive-exit');

  function fillCaption() {
    const lit = button.classList.contains('lit');
    const name = document.getElementById('flameName')?.textContent.trim() || '';
    const description = document.getElementById('flameDescription')?.textContent.trim() || '';
    caption.querySelector('strong').textContent = lit ? name : '黑暗之中';
    caption.querySelector('p').textContent = lit ? (description.includes('。') ? `${description.split('。')[0]}。` : description) : '在中央用你的節奏輕點，停下後，火就會在黑暗裡亮起來。';
    caption.querySelector('small').textContent = lit ? '輕碰另一支手機也能傳火 ・ 輕點空白處隱藏文字' : '輕點空白處隱藏文字';
  }
  const nameNode = document.getElementById('flameName');
  if (nameNode) new MutationObserver(() => document.body.classList.contains('immersive') && fillCaption()).observe(nameNode, { childList: true, characterData: true, subtree: true });

  let wakeLock = null;
  async function keepAwake() {
    try {
      wakeLock = (await navigator.wakeLock?.request('screen')) || null;
    } catch {
      wakeLock = null;
    }
  }
  let quietTimer = 0;
  function scheduleQuiet() {
    clearTimeout(quietTimer);
    document.body.classList.remove('immersive-quiet');
    quietTimer = setTimeout(() => document.body.classList.add('immersive-quiet'), 6000);
  }
  let savedScroll = 0;
  function enter() {
    if (document.body.classList.contains('immersive')) return;
    savedScroll = window.scrollY;
    fillCaption();
    document.body.classList.add('immersive');
    overlay.setAttribute('aria-hidden', 'false');
    scheduleQuiet();
    keepAwake();
    try {
      history.pushState({ firePassImmersive: true }, '');
    } catch {
      // 不能改瀏覽紀錄也沒關係
    }
    window.dispatchEvent(new CustomEvent('firepass:immersive', { detail: { on: true } }));
  }
  function exit({ fromHistory = false } = {}) {
    if (!document.body.classList.contains('immersive')) return;
    document.body.classList.remove('immersive', 'immersive-quiet');
    overlay.setAttribute('aria-hidden', 'true');
    clearTimeout(quietTimer);
    wakeLock?.release?.().catch(() => {});
    wakeLock = null;
    window.scrollTo(0, savedScroll);
    if (!fromHistory && history.state?.firePassImmersive) history.back();
    window.dispatchEvent(new CustomEvent('firepass:immersive', { detail: { on: false } }));
  }
  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    enter();
  });
  exitButton.addEventListener('click', () => exit());
  window.addEventListener('popstate', () => exit({ fromHistory: true }));
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') exit();
  });
  // 輕點火以外的地方：顯示／隱藏文字與離開按鈕
  stage.addEventListener('click', (event) => {
    if (!document.body.classList.contains('immersive') || event.target.closest('#ignitionButton')) return;
    if (document.body.classList.contains('immersive-quiet')) scheduleQuiet();
    else {
      clearTimeout(quietTimer);
      document.body.classList.add('immersive-quiet');
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && document.body.classList.contains('immersive') && !wakeLock) keepAwake();
  });

  window.firePassAtmosphere = {
    enter,
    exit,
    bloom: playBloom,
    get state() {
      return { glow, embers: embers.length, stars: stars.length, immersive: document.body.classList.contains('immersive'), colors };
    }
  };
})();

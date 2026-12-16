'use strict';

// 五種新火焰的專屬特效：
// 月輪火（環繞的月亮盈缺＋星光）、鳳翼火（振翅的火翼＋飛羽）、櫻吹雪火（飄落的花瓣）、
// 星河火（旋轉的雙臂星河）、極光火（流動的極光光帶）。
// 顏色取自目前火焰的 --flame-primary / --flame-secondary，融合火與變體也會跟著變色。

(() => {
  if (window.__newFlameEffectsLoaded) return;
  window.__newFlameEffectsLoaded = true;

  const button = document.getElementById('ignitionButton');
  if (!button) return;

  const TYPES = new Set(['moon', 'phoenix', 'sakura', 'galaxy', 'aurora']);
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const TAU = Math.PI * 2;

  button.style.isolation = 'isolate';
  const canvas = document.createElement('canvas');
  canvas.id = 'newFlameEffectCanvas';
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: '158%',
    height: '158%',
    transform: 'translate(-50%, -50%)',
    zIndex: '7',
    pointerEvents: 'none',
    opacity: '0',
    visibility: 'hidden',
    transition: 'opacity 260ms ease',
    mixBlendMode: 'screen'
  });
  button.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  let width = 1;
  let height = 1;
  let frame = 0;
  let running = false;
  let lastTime = 0;
  let particles = [];
  let particleType = '';
  let stars = [];

  function activeType() {
    const type = button.dataset.flameType;
    return button.classList.contains('lit') && TYPES.has(type) ? type : '';
  }

  function resize() {
    const rect = button.getBoundingClientRect();
    const size = Math.max(1, Math.max(rect.width, rect.height) * 1.58);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = size;
    height = size;
    const pixels = Math.round(size * dpr);
    if (canvas.width !== pixels || canvas.height !== pixels) {
      canvas.width = pixels;
      canvas.height = pixels;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function parseColor(value, fallback) {
    const hex = String(value || '').trim().match(/^#([0-9a-f]{6})$/i);
    if (!hex) return fallback;
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgba(rgb, alpha) {
    return `rgba(${rgb[0] | 0}, ${rgb[1] | 0}, ${rgb[2] | 0}, ${alpha})`;
  }

  function lighten(rgb, amount) {
    return rgb.map((value) => value + (255 - value) * amount);
  }

  function palette() {
    const styles = getComputedStyle(button);
    const primary = parseColor(styles.getPropertyValue('--flame-primary'), [255, 200, 120]);
    const secondary = parseColor(styles.getPropertyValue('--flame-secondary'), [255, 110, 80]);
    return { primary, secondary, light: lighten(primary, 0.6) };
  }

  function glowDot(x, y, radius, rgb, alpha) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, rgba(rgb, alpha));
    gradient.addColorStop(1, rgba(rgb, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  // ---------- 月輪火 ----------
  function drawMoon(time, colors) {
    const cx = width / 2;
    const cy = height / 2;
    const orb = width / 1.58 / 2;

    if (!stars.length) {
      stars = Array.from({ length: 12 }, () => ({
        angle: Math.random() * TAU,
        distance: orb * (0.95 + Math.random() * 0.55),
        size: 0.8 + Math.random() * 1.6,
        phase: Math.random() * TAU,
        speed: 0.6 + Math.random() * 1.4
      }));
    }
    stars.forEach((star) => {
      const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(time * 0.001 * star.speed + star.phase));
      glowDot(cx + Math.cos(star.angle) * star.distance, cy + Math.sin(star.angle) * star.distance, star.size * 4, colors.light, twinkle * 0.8);
    });

    // 繞著火焰的小月亮，一邊公轉一邊盈缺。
    const orbitAngle = (time / 12000) * TAU - Math.PI / 2;
    const mx = cx + Math.cos(orbitAngle) * orb * 1.13;
    const my = cy + Math.sin(orbitAngle) * orb * 1.13;
    const moonRadius = orb * 0.15;
    const lunar = (time / 8000) % 1; // 0 新月 → 0.5 滿月 → 1 新月
    glowDot(mx, my, moonRadius * 3.2, colors.light, 0.35);
    ctx.save();
    ctx.beginPath();
    ctx.arc(mx, my, moonRadius, 0, TAU);
    ctx.fillStyle = rgba(lighten(colors.light, 0.5), 0.95);
    ctx.fill();
    // 用陰影圓蓋出月相。
    const shadowOffset = Math.cos(lunar * TAU) * moonRadius * 2;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(mx + shadowOffset, my, moonRadius * 1.02, 0, TAU);
    ctx.fill();
    ctx.restore();

    // 銀色光環緩慢呼吸。
    ctx.save();
    ctx.strokeStyle = rgba(colors.light, 0.18 + 0.12 * Math.sin(time * 0.0012));
    ctx.lineWidth = Math.max(1, orb * 0.02);
    ctx.beginPath();
    ctx.arc(cx, cy, orb * 1.13, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // ---------- 鳳翼火 ----------
  function drawWing(cx, cy, span, lift, side, colors, alpha) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(side, 1);
    ctx.rotate(-lift);
    for (let feather = 0; feather < 4; feather += 1) {
      const reach = span * (1 - feather * 0.16);
      const droop = span * (0.12 + feather * 0.1);
      const gradient = ctx.createLinearGradient(0, 0, reach, -droop);
      gradient.addColorStop(0, rgba(colors.primary, alpha));
      gradient.addColorStop(0.7, rgba(colors.secondary, alpha * 0.55));
      gradient.addColorStop(1, rgba(colors.secondary, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(reach * 0.45, -droop * 1.6 - span * 0.12, reach, -droop);
      ctx.quadraticCurveTo(reach * 0.55, -droop * 0.35, 0, span * 0.07);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPhoenix(time, colors, dt) {
    const cx = width / 2;
    const cy = height / 2;
    const orb = width / 1.58 / 2;
    const flap = Math.sin((time / 1500) * TAU);
    const lift = 0.15 + flap * 0.32;
    drawWing(cx - orb * 0.18, cy + orb * 0.05, orb * 0.95, lift, -1, colors, 0.5);
    drawWing(cx + orb * 0.18, cy + orb * 0.05, orb * 0.95, lift, 1, colors, 0.5);

    if (particleType !== 'phoenix') { particles = []; particleType = 'phoenix'; }
    if (particles.length < 24 && Math.random() < 0.35) {
      particles.push({ x: cx + (Math.random() - 0.5) * orb * 0.9, y: cy + orb * 0.45, vy: -orb * (0.35 + Math.random() * 0.35), sway: Math.random() * TAU, life: 1, angle: (Math.random() - 0.5) * 0.8 });
    }
    particles = particles.filter((p) => p.life > 0);
    particles.forEach((p) => {
      p.life -= dt * 0.45;
      p.y += p.vy * dt;
      p.sway += dt * 3;
      const x = p.x + Math.sin(p.sway) * orb * 0.06;
      ctx.save();
      ctx.translate(x, p.y);
      ctx.rotate(p.angle + Math.sin(p.sway) * 0.3);
      ctx.fillStyle = rgba(p.life > 0.5 ? colors.light : colors.primary, Math.max(0, p.life) * 0.85);
      ctx.beginPath();
      ctx.ellipse(0, 0, orb * 0.018, orb * 0.06, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    });
  }

  // ---------- 櫻吹雪火 ----------
  function drawPetal(x, y, size, angle, rgb, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = rgba(rgb, alpha);
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.bezierCurveTo(size * 0.9, -size * 0.7, size * 0.75, size * 0.6, 0, size);
    ctx.bezierCurveTo(-size * 0.75, size * 0.6, -size * 0.9, -size * 0.7, 0, -size);
    ctx.fill();
    // 櫻花瓣尖端的小缺口
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(0, -size * 1.02, size * 0.22, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawSakura(time, colors, dt) {
    const orb = width / 1.58 / 2;
    if (particleType !== 'sakura') { particles = []; particleType = 'sakura'; }
    if (particles.length < 34 && Math.random() < 0.45) {
      particles.push({
        x: width * (0.2 + Math.random() * 0.7),
        y: height * (0.16 + Math.random() * 0.12),
        vx: -orb * (0.08 + Math.random() * 0.16),
        vy: orb * (0.22 + Math.random() * 0.22),
        size: orb * (0.05 + Math.random() * 0.04),
        angle: Math.random() * TAU,
        spin: (Math.random() - 0.5) * 3,
        sway: Math.random() * TAU,
        tint: Math.random()
      });
    }
    particles = particles.filter((p) => p.y < height * 0.9 && p.x > -20);
    particles.forEach((p) => {
      p.sway += dt * 2.2;
      p.x += (p.vx + Math.sin(p.sway) * orb * 0.12) * dt;
      p.y += p.vy * dt;
      p.angle += p.spin * dt;
      const fade = Math.min(1, (height * 0.9 - p.y) / (height * 0.2));
      const rgb = p.tint < 0.6 ? colors.light : colors.primary;
      drawPetal(p.x, p.y, p.size, p.angle, rgb, 0.92 * fade);
    });
  }

  // ---------- 星河火 ----------
  function drawGalaxy(time, colors) {
    const cx = width / 2;
    const cy = height / 2;
    const orb = width / 1.58 / 2;
    if (!stars.length || stars.length !== 110) {
      stars = Array.from({ length: 110 }, (_, index) => {
        const arm = index % 2;
        const t = Math.random();
        return { arm, t, jitter: (Math.random() - 0.5) * 0.35, size: 1 + Math.random() * 2.2, phase: Math.random() * TAU };
      });
    }
    const rotation = (time / 9000) * TAU;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    stars.forEach((star) => {
      const radius = orb * (0.25 + star.t * 1.15);
      const angle = rotation + star.arm * Math.PI + star.t * 4.2 + star.jitter;
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius * 0.55; // 傾斜成橢圓盤面
      const twinkle = 0.45 + 0.55 * Math.sin(time * 0.003 + star.phase);
      const rgb = star.t < 0.45 ? colors.light : star.t < 0.75 ? colors.primary : colors.secondary;
      ctx.fillStyle = rgba(rgb, Math.max(0.15, twinkle) * (1 - star.t * 0.35));
      ctx.beginPath();
      ctx.arc(x, y, star.size, 0, TAU);
      ctx.fill();
    });
    ctx.restore();
    glowDot(cx, cy, orb * 0.6, colors.primary, 0.2);
  }

  // ---------- 極光火 ----------
  function drawAurora(time, colors) {
    const orb = width / 1.58 / 2;
    const ribbons = [
      { base: height * 0.26, amp: orb * 0.1, freq: 0.018, speed: 0.0011, rgb: colors.light, alpha: 0.38, depth: orb * 0.42 },
      { base: height * 0.32, amp: orb * 0.13, freq: 0.013, speed: -0.0008, rgb: colors.primary, alpha: 0.36, depth: orb * 0.5 },
      { base: height * 0.38, amp: orb * 0.09, freq: 0.021, speed: 0.0014, rgb: colors.secondary, alpha: 0.3, depth: orb * 0.38 }
    ];
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const step = Math.max(2, width / 110);
    ribbons.forEach((ribbon, index) => {
      for (let x = width * 0.08; x < width * 0.92; x += step) {
        const edge = Math.sin(((x - width * 0.08) / (width * 0.84)) * Math.PI);
        const y = ribbon.base
          + Math.sin(x * ribbon.freq + time * ribbon.speed + index) * ribbon.amp
          + Math.sin(x * ribbon.freq * 2.3 - time * ribbon.speed * 1.7) * ribbon.amp * 0.35;
        const shimmer = 0.6 + 0.4 * Math.sin(x * 0.05 + time * 0.004 + index * 2);
        const gradient = ctx.createLinearGradient(x, y, x, y + ribbon.depth);
        gradient.addColorStop(0, rgba(ribbon.rgb, 0));
        gradient.addColorStop(0.25, rgba(ribbon.rgb, ribbon.alpha * shimmer * edge));
        gradient.addColorStop(1, rgba(ribbon.rgb, 0));
        ctx.fillStyle = gradient;
        ctx.fillRect(x, y, step + 0.5, ribbon.depth);
      }
    });
    ctx.restore();
  }

  const DRAW = { moon: drawMoon, phoenix: drawPhoenix, sakura: drawSakura, galaxy: drawGalaxy, aurora: drawAurora };
  let lastType = '';

  function tick(time) {
    const type = activeType();
    if (!type) {
      stop();
      return;
    }
    if (type !== lastType) {
      stars = [];
      particles = [];
      particleType = '';
      lastType = type;
    }
    const now = time ?? performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - (lastTime || now)) / 1000));
    lastTime = now;
    resize();
    ctx.clearRect(0, 0, width, height);
    DRAW[type](now, palette(), dt);
    if (!reduceMotion) frame = requestAnimationFrame(tick);
  }

  function start() {
    canvas.style.opacity = '1';
    canvas.style.visibility = 'visible';
    if (running) return;
    running = true;
    lastTime = 0;
    frame = requestAnimationFrame(tick);
  }

  function stop() {
    running = false;
    cancelAnimationFrame(frame);
    canvas.style.opacity = '0';
    canvas.style.visibility = 'hidden';
    lastType = '';
  }

  function sync() {
    if (activeType()) start();
    else stop();
  }

  new MutationObserver(sync).observe(button, { attributes: true, attributeFilter: ['class', 'data-flame-type'] });
  window.addEventListener('resize', () => { if (running) resize(); }, { passive: true });
  sync();
})();

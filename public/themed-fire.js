'use strict';

// 每一種火焰的「燃燒方式」：不是在火上加裝飾，而是火本身用不同的方式燃燒。
// 以粒子模擬真實火焰：熱氣上升（浮力）、亂流、由白熱逐漸冷卻成暗色再消散。
// 常見：恆星火（穩定的燭火與脈動的核心）、疾風火（被陣風抽長的急速火舌）、夢燼（慢動作的柔軟火團與遊走餘燼）、
//       森靈火（像植物一樣分枝生長的火）、星火（劈啪作響、迸出火星）。
// 稀有：虹焰（光譜色帶沿火焰往上爬）、霜晶火（冷火，餘燼凝結成冰晶、底部冒寒氣）、
//       雷脈火（電弧在火上竄動、定時放電）、潮汐火（火焰漲落，火浪橫向推進）。
// 罕見：心願火（心形火緣隨心跳搏動）、回聲火（火環一圈圈向外擴散、一次比一次弱）、
//       歸藍趴火（幾簇小火跟著節拍跳動、灑出彩屑火花）、破曉火（火焰化成的太陽從地平線升起放出光芒）。
// 特殊：黯火（黑色的火，外緣透出紫光）、純正星火（完全對稱的金色火焰與核心星芒）。
//   月輪火：火沿著月牙狀的火緣燃燒，慢慢盈滿成滿月再虧缺回餘燼。
//   鳳翼火：中央火柱加上兩片會拍動的火翼；每隔一段時間燒成餘燼再猛然復燃（涅槃）。
//   櫻吹雪火：火被一陣陣的風吹彎，火尖剝落成花瓣形狀的餘燼，邊飄邊冷卻。
//   星河火：火旋風，火焰繞著中心越轉越快，從頂端甩出星點般的火花。
//   極光火：火向上燒成一片片垂直的火幕，摺痕左右流動、顏色橫向漸變。
//   燧火：一股完整的火，白熱火心、溫暖外焰、火根透藍光；兩側像敲燧石一樣擦出火星，火星落進火裡讓火猛地竄高。
// 由 persistent-flame.js 在同一個畫布上呼叫，因此變體濾鏡、融合火顏色與 App 圖示都保持一致。

(() => {
  if (window.firePassThemedFire) return;

  const TAU = Math.PI * 2;
  const MAX_PARTICLES = 480;
  const SPRITE_SIZE = 64;
  const RAMP_STEPS = 10;

  const particles = [];
  let currentType = '';
  let lastTime = 0;
  let spriteKey = '';
  let sprites = [];
  const carries = new Map(); // 每個發射點的小數粒子量，累積到下一幀
  const arcs = []; // 雷脈火的電弧
  const sprouts = []; // 森靈火正在生長的火枝
  let typeState = {}; // 各火焰自己的計時器
  let rainbowSprites = null;
  let shadowSprite = null;
  let crispSprites = null;
  // 變體的燒法（由 flame-variant-system.js 提供）；沒有變體時全部是預設值
  const NEUTRAL = Object.freeze({});
  let burn = NEUTRAL;
  const B = (key, fallback) => (burn[key] ?? fallback);
  let clock = 0; // 依變體快慢調整過的時間（秒）
  let twinFlip = 0;
  const FIRE_KINDS = new Set(['fire', 'prism', 'vortex']);
  /** 讓音效跟畫面同步：雷擊、燧石互擊、火星迸裂、心跳、回聲、節拍、涅槃復燃。 */
  const cue = (name, detail) => {
    try {
      window.firePassSound?.cue(name, detail);
    } catch {
      // 音效失敗不影響火焰
    }
  };

  // ---------- 色彩與貼圖 ----------
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const rgba = (rgb, alpha) => `rgba(${rgb[0] | 0}, ${rgb[1] | 0}, ${rgb[2] | 0}, ${alpha})`;

  /** 由熱到冷的色階：白熱 → 亮色 → 主色 → 次色 → 暗色。 */
  function buildRamp(colors) {
    const stops = [mix(colors.light, [255, 255, 255], 0.55), colors.light, colors.primary, mix(colors.primary, colors.secondary, 0.5), colors.secondary, colors.dark];
    return Array.from({ length: RAMP_STEPS }, (_, index) => {
      const position = (index / (RAMP_STEPS - 1)) * (stops.length - 1);
      const lower = Math.floor(position);
      const upper = Math.min(stops.length - 1, lower + 1);
      return mix(stops[lower], stops[upper], position - lower);
    });
  }

  // 柔的火團（外焰、煙、光）與邊緣較清楚的火團（火心、火舌：讓火有明確的輪廓）
  const SOFT_STOPS = [[0, 0.9], [0.28, 0.48], [0.62, 0.11], [1, 0]];
  const CRISP_STOPS = [[0, 0.95], [0.4, 0.78], [0.66, 0.3], [0.86, 0.05], [1, 0]];
  function makeSprite(rgb, stops = SOFT_STOPS) {
    const canvas = document.createElement('canvas');
    canvas.width = SPRITE_SIZE;
    canvas.height = SPRITE_SIZE;
    const context = canvas.getContext('2d');
    const half = SPRITE_SIZE / 2;
    const gradient = context.createRadialGradient(half, half, 0, half, half, half);
    for (const [at, alpha] of stops) gradient.addColorStop(at, rgba(rgb, alpha));
    context.fillStyle = gradient;
    context.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    return canvas;
  }

  function ensureSprites(colors) {
    const key = [colors.light, colors.primary, colors.secondary, colors.dark].map((rgb) => rgb.map((v) => v | 0).join(',')).join('|');
    if (key === spriteKey) return;
    spriteKey = key;
    const ramp = buildRamp(colors);
    sprites = ramp.map((rgb) => makeSprite(rgb));
    crispSprites = ramp.map((rgb) => makeSprite(rgb, CRISP_STOPS));
    shadowSprite = makeSprite(mix(colors.dark, [0, 0, 0], 0.55));
  }

  function hslToRgb(h, s, l) {
    const k = (n) => (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0) * 255, f(8) * 255, f(4) * 255];
  }

  function ensureRainbow() {
    if (!rainbowSprites) rainbowSprites = Array.from({ length: 18 }, (_, i) => makeSprite(hslToRgb(i / 18, 0.95, 0.62)));
  }

  // ---------- 粒子系統 ----------
  function noise(x, y, t) {
    return Math.sin(x * 0.061 + t * 1.7) * Math.cos(y * 0.047 - t * 1.1) + 0.5 * Math.sin((x + y) * 0.093 + t * 2.6);
  }

  function emit(particle) {
    if (particles.length >= MAX_PARTICLES) return;
    const p = { age: 0, stretch: 1, heatBias: 0, alpha: 0.5, kind: 'fire', ...particle };
    if (burn !== NEUTRAL && FIRE_KINDS.has(p.kind)) {
      // 變體：火團大小與溫度（負值＝更白熱、正值＝更深沉的顏色）
      p.size *= B('size', 1);
      p.heatBias += B('cool', 0);
    }
    particles.push(p);
  }

  /** 本幀要生成幾顆（依每秒數量換算，保留小數到下一幀）。 */
  function spawnCount(perSecond, dt, key = 'main') {
    const value = (carries.get(key) || 0) + Math.max(0, perSecond) * dt;
    const count = Math.floor(value);
    carries.set(key, value - count);
    return count;
  }

  const rand = (min, max) => min + Math.random() * (max - min);

  function drawSpriteParticle(ctx, base, p, t, spriteOverride = null) {
    const heat = Math.max(0, Math.min(1, 0.1 + t * 0.95 + p.heatBias));
    const sprite = spriteOverride || (p.crisp ? crispSprites : sprites)[Math.min(RAMP_STEPS - 1, Math.floor(heat * (RAMP_STEPS - 1)))];
    const fadeIn = Math.min(1, t / (p.fadeIn || 0.08));
    const alpha = fadeIn * (1 - t) ** 1.25 * p.alpha;
    if (alpha <= 0.01) return;
    const size = p.size * (0.75 + 0.7 * Math.sin(Math.min(t, 0.92) / 0.92 * Math.PI * 0.5 + 0.3)) * (1 - t * 0.35);
    const angle = Math.atan2(p.vy, p.vx) + Math.PI / 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const k = p.stretch;
    const scale = base.a;
    ctx.globalAlpha = alpha;
    ctx.setTransform(scale * c, scale * s, -scale * s * k, scale * c * k, base.e + scale * p.x, base.f + scale * p.y);
    ctx.drawImage(sprite, -size, -size, size * 2, size * 2);
  }

  function stepFire(p, dt, env, config) {
    p.age += dt;
    const t = p.age / p.life;
    if (t >= 1) return false;
    let wind = config.wind ? config.wind(p, env) : 0;
    if (env.sway) wind += env.sway * env.radius * 1.6 * Math.max(0, (env.baseY - p.y) / env.radius);
    const turbulence = noise(p.x, p.y, env.seconds * (config.noiseSpeed ?? 1) * B('flicker', 1)) * (p.turbulence ?? config.turbulence ?? 0.9) * B('turbulence', 1) * env.radius;
    p.vx += (turbulence + wind) * dt;
    p.vy -= (p.buoyancy ?? config.buoyancy ?? 1.2) * B('height', 1) * env.radius * dt;
    const damping = Math.exp(-(p.damping ?? config.damping ?? 1.6) * dt);
    p.vx *= damping;
    p.vy *= Math.exp(-0.4 * dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    return true;
  }

  // ---------- 共用的燃燒元件 ----------
  /** 一般火焰本體：從火底往上燒的火團。 */
  /**
   * 火焰本體。一般的火會長成真實火焰的層次：
   *   外焰——寬、偏暖、半透明，決定火的輪廓；
   *   火心——窄而白熱，從火根上方一點開始亮（火根本身較暗）；
   *   火舌——火尖不時斷開一小截往上竄，很快熄掉。
   * 並在火的下方留下隨火閃動的地面火光。layered: false 時只燒單層（黯火的火緣、燧火自己分層）。
   */
  function flameBody(env, dt, options) {
    const { kind = 'fire', layered = kind === 'fire' || kind === 'prism', core = 1 } = options;
    if (!layered) {
      flameLayer(env, dt, options);
      return;
    }
    const {
      rate, spread = 0.09, rise = [0.42, 0.64], life = [0.65, 1], size = [0.065, 0.105], stretch = 1.9,
      alpha = 0.42, heatBias = 0.04, y = env.baseY, key = 'body'
    } = options;
    const r = env.radius;
    flameLayer(env, dt, {
      ...options, key: `${key}:outer`, rate: rate * 0.62, spread: spread * 1.2,
      size: [size[0] * 1.12, size[1] * 1.12], life: [life[0] * 1.05, life[1] * 1.05],
      alpha: alpha * 0.72, heatBias: heatBias + 0.14, fadeIn: 0.2
    });
    if (core > 0) {
      flameLayer(env, dt, {
        ...options, key: `${key}:core`, rate: rate * 0.5 * core, spread: spread * 0.42, y: y - r * 0.05,
        rise: [rise[0] * 1.02, rise[1] * 1.05], size: [size[0] * 0.66, size[1] * 0.66], life: [life[0] * 0.74, life[1] * 0.74],
        stretch: stretch * 1.25, alpha: alpha * 0.62, heatBias: heatBias - 0.03, fadeIn: 0.28,
        extra: mergeExtra(options.extra, { crisp: true })
      });
    }
    // 火舌：從火的上半部斷開一小截，快速往上竄後熄掉
    const tips = spawnCount(rate * 0.028 * B('density', 1), dt, `${key}:tip`);
    if (tips) {
      const upper = [];
      for (const p of particles) {
        if (p.kind === kind && p.age / p.life > 0.45 && p.age / p.life < 0.7) upper.push(p);
      }
      for (let i = 0; i < tips && upper.length; i += 1) {
        const from = upper[Math.floor(Math.random() * upper.length)];
        emit({
          kind, x: from.x, y: from.y - r * 0.03, vx: from.vx * 0.5 + rand(-0.06, 0.06) * r, vy: -rand(0.75, 1.05) * r * B('height', 1),
          life: rand(0.2, 0.34), size: rand(size[0], size[1]) * 0.7 * r, stretch: stretch * 1.6, alpha: alpha * 0.4,
          heatBias: heatBias + 0.2, fadeIn: 0.12, buoyancy: 1.6, crisp: true
        });
      }
    }
    // 地面火光：記下火根位置，主流程畫一圈隨火閃動的光
    if (!env.floor) env.floor = { x: options.x ?? env.cx, y, width: spread * 1.6 * B('width', 1) };
  }

  function mergeExtra(extra, fixed) {
    return extra ? () => ({ ...fixed, ...extra() }) : () => fixed;
  }

  function flameLayer(env, dt, options) {
    const {
      rate, spread = 0.09, rise = [0.42, 0.64], life = [0.65, 1], size = [0.065, 0.105], stretch = 1.9,
      alpha = 0.42, heatBias = 0.04, x = env.cx, y = env.baseY, key = 'body', kind = 'fire', extra = null, fadeIn = 0
    } = options;
    const r = env.radius;
    // 讓火焰本體填滿點火圓（寬度、火團大小、高度都放大，單顆亮度略降避免整團變白）
    const BODY = { spread: 1.6, size: 1.4, rise: 1.65, life: 1.15, alpha: 0.8 };
    // 變體：火的高矮、寬窄、旺盛程度；脈動的火會一陣旺一陣弱；雙子火從左右兩處燒起
    const breath = 1 + B('pulse', 0) * Math.sin((env.seconds / B('pulsePeriod', 2)) * TAU);
    const height = B('height', 1) * breath;
    const width = B('width', 1);
    const twin = B('twin', 0);
    const count = spawnCount(rate * B('density', 1) * breath, dt, key);
    for (let i = 0; i < count; i += 1) {
      twinFlip = 1 - twinFlip;
      const sourceX = twin ? x + (twinFlip ? -1 : 1) * twin * r : x;
      emit({
        kind, x: sourceX + rand(-spread, spread) * BODY.spread * width * r, y: y - rand(0, 0.05) * r,
        vx: rand(-0.04, 0.04) * r, vy: -rand(rise[0], rise[1]) * BODY.rise * height * r,
        life: rand(life[0], life[1]) * BODY.life, size: rand(size[0], size[1]) * BODY.size * r, stretch, alpha: alpha * BODY.alpha, heatBias,
        ...(fadeIn ? { fadeIn } : {}),
        ...(extra ? extra() : {})
      });
    }
  }

  /** 迸出的火星：受重力影響的小亮點。 */
  function burstSparks(env, x, y, count, options = {}) {
    const { speed = [0.5, 1.1], spreadAngle = 0.55, life = [0.5, 0.9], size = [0.014, 0.024], gravity = 1.3, heatBias = 0, alpha = 0.95 } = options;
    for (let i = 0; i < count; i += 1) {
      const angle = -Math.PI / 2 + rand(-1, 1) * spreadAngle * Math.PI;
      const velocity = rand(speed[0], speed[1]) * env.radius;
      emit({ kind: 'spark', x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity, life: rand(life[0], life[1]), size: rand(size[0], size[1]) * env.radius, gravity, alpha, heatBias });
    }
  }

  function stepSpark(p, dt, env) {
    p.age += dt;
    if (p.age >= p.life) return false;
    p.vy += (p.gravity || 0) * env.radius * dt;
    const damping = Math.exp(-0.9 * dt);
    p.vx *= damping;
    p.vy *= damping;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.stretch = 1 + Math.min(3, (Math.hypot(p.vx, p.vy) / env.radius) * 2.2);
    return true;
  }

  /** 遊走的小光點（夢燼的餘燼、森靈火的螢火、黯火的紫燼）。 */
  function emitMote(env, x, y, options = {}) {
    emit({ kind: 'mote', x, y, vx: 0, vy: 0, life: rand(...(options.life || [3, 5])), size: rand(...(options.size || [0.018, 0.032])) * env.radius, wander: Math.random() * TAU, phase: Math.random() * TAU, blink: Boolean(options.blink), blinkSpeed: options.blinkSpeed || rand(2.5, 4.5), lift: options.lift ?? 0.05, alpha: options.alpha ?? 0.85, heatBias: options.heatBias ?? 0.05 });
  }

  function stepMote(p, dt, env) {
    p.age += dt;
    if (p.age >= p.life) return false;
    p.wander += rand(-1, 1) * dt * 3;
    p.vx += Math.cos(p.wander) * env.radius * 0.25 * dt;
    p.vy += (Math.sin(p.wander) * 0.25 - p.lift) * env.radius * dt;
    const damping = Math.exp(-1.2 * dt);
    p.vx *= damping;
    p.vy *= damping;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.phase += dt * p.blinkSpeed;
    return true;
  }

  function drawMote(ctx, base, p, t) {
    const pulse = p.blink ? Math.max(0, Math.sin(p.phase)) ** 3 : 0.6 + 0.4 * Math.sin(p.phase);
    const alpha = Math.min(1, t / 0.15) * (1 - t) * pulse * p.alpha;
    if (alpha <= 0.01) return;
    const sprite = sprites[Math.min(RAMP_STEPS - 1, Math.floor(Math.min(1, 0.1 + p.heatBias) * (RAMP_STEPS - 1)))];
    const scale = base.a;
    ctx.globalAlpha = alpha;
    ctx.setTransform(scale, 0, 0, scale, base.e + scale * p.x, base.f + scale * p.y);
    ctx.drawImage(sprite, -p.size * 2, -p.size * 2, p.size * 4, p.size * 4);
  }

  /** 把一條路徑畫成連續發光的火緣（月輪火、心願火）。可再用柔和的圓擦掉一部分。 */
  let glowCanvas = null;
  function glowOutline(ctx, base, env, buildPath, options) {
    const target = ctx.canvas;
    if (!glowCanvas) glowCanvas = document.createElement('canvas');
    if (glowCanvas.width !== target.width || glowCanvas.height !== target.height) {
      glowCanvas.width = target.width;
      glowCanvas.height = target.height;
    }
    const c = glowCanvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, glowCanvas.width, glowCanvas.height);
    c.setTransform(base.a, base.b, base.c, base.d, base.e, base.f);
    const flicker = 1 + Math.sin(env.seconds * 9) * 0.04 + Math.sin(env.seconds * 23) * 0.03;
    c.lineJoin = 'round';
    c.lineWidth = options.width * flicker;
    c.strokeStyle = rgba(env.colors.light, 0.95);
    c.shadowBlur = options.blur * base.a;
    c.shadowColor = rgba(env.colors.primary, 1);
    c.beginPath();
    buildPath(c);
    c.stroke();
    c.lineWidth = options.width * 0.36;
    c.shadowBlur = 0;
    c.strokeStyle = rgba(mix(env.colors.light, [255, 255, 255], 0.6), 0.9);
    c.stroke();
    if (options.erase) {
      const { x, y, r0, r1 } = options.erase;
      c.globalCompositeOperation = 'destination-out';
      const soft = c.createRadialGradient(x, y, r0, x, y, r1);
      soft.addColorStop(0, 'rgba(0,0,0,1)');
      soft.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = soft;
      c.beginPath();
      c.arc(x, y, r1, 0, TAU);
      c.fill();
      c.globalCompositeOperation = 'source-over';
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = options.alpha;
    ctx.drawImage(glowCanvas, 0, 0);
    ctx.restore();
  }

  /** 火焰中心的一團亮光（恆星火的核心、雷脈火放電時的閃光）。 */
  function coreGlow(ctx, x, y, radius, rgb, alpha) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, rgba(rgb, alpha));
    gradient.addColorStop(1, rgba(rgb, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  // ---------- 月輪火 ----------
  let crescentCanvas = null;
  /** 月牙狀的火緣本體：連續發光的火環，被「月影」遮住的部分不燒。 */
  function drawCrescentBody(ctx, base, env, center, ringRadius, shadow, litFraction) {
    const target = ctx.canvas;
    if (!crescentCanvas) crescentCanvas = document.createElement('canvas');
    if (crescentCanvas.width !== target.width || crescentCanvas.height !== target.height) {
      crescentCanvas.width = target.width;
      crescentCanvas.height = target.height;
    }
    const c = crescentCanvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, crescentCanvas.width, crescentCanvas.height);
    c.setTransform(base.a, base.b, base.c, base.d, base.e, base.f);
    const flicker = 1 + Math.sin(env.seconds * 9) * 0.04 + Math.sin(env.seconds * 23) * 0.03;
    c.lineWidth = ringRadius * 0.17 * flicker;
    c.strokeStyle = rgba(env.colors.light, 0.95);
    c.shadowBlur = ringRadius * 0.35 * base.a;
    c.shadowColor = rgba(env.colors.primary, 1);
    c.beginPath();
    c.arc(center[0], center[1], ringRadius, 0, TAU);
    c.stroke();
    c.lineWidth = ringRadius * 0.06;
    c.shadowBlur = 0;
    c.strokeStyle = rgba(mix(env.colors.light, [255, 255, 255], 0.6), 0.9);
    c.stroke();
    // 月影：柔和的邊緣把沒亮的那一側擦掉
    c.globalCompositeOperation = 'destination-out';
    const soft = c.createRadialGradient(shadow[0], shadow[1], ringRadius * 0.86, shadow[0], shadow[1], ringRadius * 1.12);
    soft.addColorStop(0, 'rgba(0,0,0,1)');
    soft.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = soft;
    c.beginPath();
    c.arc(shadow[0], shadow[1], ringRadius * 1.12, 0, TAU);
    c.fill();
    c.globalCompositeOperation = 'source-over';

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.45 + 0.25 * litFraction;
    ctx.drawImage(crescentCanvas, 0, 0);
    ctx.restore();
  }

  function moon(ctx, base, env, dt) {
    const { cx, cy, radius } = env;
    const ringRadius = radius * 0.44;
    const center = [cx, cy + radius * 0.02];
    const phase = (env.time / 14000) % 1;
    // 0 → 0.5：右側亮面由新月盈到滿月；0.5 → 1：亮面從右側虧缺到左側新月（中間短暫熄成餘燼）。
    const ease = (x) => (1 - Math.cos(Math.PI * x)) / 2;
    let reach = phase < 0.5 ? ease(phase * 2) : 1 - ease((phase - 0.5) * 2);
    // 變體：滿月停在滿的時間更長；新月只盈到細細的月牙
    const fullness = B('fullness', 1);
    reach = fullness >= 1 ? 1 - (1 - reach) ** fullness : reach * fullness;
    const shadowOffset = (phase < 0.5 ? -1 : 1) * reach * ringRadius * 2.3;
    const shadow = [center[0] + shadowOffset, center[1]];
    const litFraction = Math.min(1, reach * 1.15);

    drawCrescentBody(ctx, base, env, center, ringRadius, shadow, litFraction);

    const count = spawnCount(70 + 330 * litFraction, dt);
    for (let i = 0; i < count; i += 1) {
      for (let tries = 0; tries < 5; tries += 1) {
        const angle = Math.random() * TAU;
        const depth = rand(-0.12, 0.1) * ringRadius;
        const x = center[0] + Math.cos(angle) * (ringRadius + depth);
        const y = center[1] + Math.sin(angle) * (ringRadius + depth);
        const lit = Math.hypot(x - shadow[0], y - shadow[1]) > ringRadius * 0.98;
        if (!lit) continue;
        emit({ x, y, vx: rand(-0.04, 0.04) * radius, vy: -rand(0.12, 0.3) * radius, life: rand(0.4, 0.7), size: rand(0.045, 0.075) * radius, stretch: 1.9, alpha: 0.6 });
        break;
      }
    }
    // 月面暗部的微光：永遠留著一點點餘燼，火不會完全熄滅。
    if (Math.random() < dt * 14) {
      const angle = Math.random() * TAU;
      emit({ x: center[0] + Math.cos(angle) * ringRadius, y: center[1] + Math.sin(angle) * ringRadius, vx: 0, vy: -0.04 * radius, life: rand(0.8, 1.3), size: rand(0.03, 0.05) * radius, heatBias: 0.45, alpha: 0.5 });
    }
    return { buoyancy: 0.85, turbulence: 0.45, damping: 2.2 };
  }

  // ---------- 鳳翼火 ----------
  function phoenix(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    const cycle = (env.time / 11000) % 1; // 涅槃循環
    let intensity = 1;
    let burst = 0;
    if (cycle > 0.82 && cycle <= 0.92) intensity = 1 - ((cycle - 0.82) / 0.1) * 0.85; // 燒成餘燼
    else if (cycle > 0.92) {
      burst = 1 - (cycle - 0.92) / 0.08; // 猛然復燃
      const rebirth = Math.floor(env.time / 11000);
      if (typeState.rebirth !== rebirth) {
        typeState.rebirth = rebirth;
        cue('rebirth');
      }
      intensity = 0.15 + 2.2 * burst;
    }
    const flap = Math.sin((env.time / 1500) * TAU);

    // 中央火柱
    flameBody(env, dt, {
      rate: 135 * intensity, spread: 0.069, rise: [0.24, 0.42], life: [0.48, 0.83],
      size: [0.046 * (1 + burst * 0.5), 0.079 * (1 + burst * 0.5)], stretch: 1.8, alpha: 0.52,
      heatBias: intensity < 0.5 ? 0.35 : 0.05, key: 'body'
    });
    // 兩片火翼：沿著翼骨生成，向外上方燒出羽毛般的長火舌；下拍時火最旺。
    const wingLift = 0.35 + 0.45 * flap;
    const wings = B('wings', 1);
    const wingPower = (0.55 + 0.45 * Math.max(0, -Math.cos((env.time / 1500) * TAU))) * Math.min(1.6, intensity) * wings;
    for (const side of [-1, 1]) {
      const wingCount = spawnCount(110 * wingPower, dt, `wing${side}`);
      for (let i = 0; i < wingCount; i += 1) {
        const u = Math.random() ** 0.8;
        const rootX = cx + side * radius * 0.06;
        const rootY = baseY - radius * 0.42;
        const span = 0.66 * Math.min(1.3, 0.75 + 0.25 * wings);
        const x = rootX + side * u * radius * span;
        const y = rootY - u * radius * (0.18 + wingLift * 0.34 * wings) + u * u * radius * 0.22;
        const outward = side * radius * rand(0.18, 0.4) * (0.4 + u);
        emit({ x, y, vx: outward, vy: -radius * rand(0.25, 0.5) * (0.6 + wingLift), life: rand(0.35, 0.6) * (1 - u * 0.35), size: rand(0.045, 0.08) * radius * (1.15 - u * 0.5), stretch: 2.6, alpha: 0.6, heatBias: 0.08 });
      }
    }
    return { buoyancy: 1.25, turbulence: 0.6, damping: 1.4 };
  }

  // ---------- 櫻吹雪火 ----------
  function drawPetalEmber(ctx, base, p, t) {
    const heat = Math.min(1, 0.42 + t * 0.58); // 花瓣餘燼：從粉紅慢慢冷卻成暗色
    const color = buildRampColor(heat);
    const alpha = Math.min(1, t / 0.1) * (1 - t) ** 1.1;
    const scale = base.a;
    const size = p.size;
    const c = Math.cos(p.rotation);
    const s = Math.sin(p.rotation);
    const flip = Math.cos(p.flutter); // 花瓣翻轉時看起來變窄
    ctx.setTransform(scale * c * flip, scale * s * flip, -scale * s, scale * c, base.e + scale * p.x, base.f + scale * p.y);
    ctx.globalAlpha = alpha * 0.55;
    ctx.drawImage(sprites[Math.min(RAMP_STEPS - 1, Math.floor(heat * (RAMP_STEPS - 1)))], -size * 2, -size * 2, size * 4, size * 4);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = rgba(color, 1);
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.bezierCurveTo(size * 0.95, -size * 0.65, size * 0.7, size * 0.65, 0, size);
    ctx.bezierCurveTo(-size * 0.7, size * 0.65, -size * 0.95, -size * 0.65, 0, -size);
    ctx.fill();
  }

  let rampCache = null;
  let rampCacheKey = '';
  function buildRampColor(heat) {
    if (rampCacheKey !== spriteKey) {
      rampCacheKey = spriteKey;
      rampCache = buildRamp(lastColors);
    }
    return rampCache[Math.min(RAMP_STEPS - 1, Math.floor(heat * (RAMP_STEPS - 1)))];
  }

  function sakura(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    const gust = (Math.sin(env.time * 0.00072) * 0.6 + Math.sin(env.time * 0.0019 + 1.3) * 0.32) * B('gust', 1);
    env.gust = gust;
    const petals = B('petals', 1);
    flameBody(env, dt, { rate: 150, spread: 0.069, rise: [0.27, 0.45], life: [0.7, 1.04], size: [0.054, 0.086], stretch: 2, alpha: 0.3, heatBias: 0.4, key: 'sakura' });
    // 火尖剝落成花瓣狀的餘燼
    for (const p of particles) {
      if (p.kind !== 'fire' || p.petalChecked) continue;
      const t = p.age / p.life;
      if (t > 0.5) {
        p.petalChecked = true;
        if (Math.random() < 0.12 * petals && particles.filter((q) => q.kind === 'petal').length < 40 * Math.max(1, petals)) {
          emit({ kind: 'petal', x: p.x, y: p.y, vx: p.vx * 0.5, vy: p.vy * 0.25, life: rand(2.4, 3.8), size: rand(0.05, 0.075) * radius, rotation: Math.random() * TAU, spin: rand(-2.5, 2.5), flutter: Math.random() * TAU, flutterSpeed: rand(3, 6) });
        }
      }
    }
    return {
      buoyancy: 1.05,
      turbulence: 0.7,
      damping: 1.5,
      wind: (p, e) => e.gust * e.radius * 1.4 * Math.max(0, (e.baseY - p.y) / e.radius)
    };
  }

  function stepPetal(p, dt, env) {
    p.age += dt;
    if (p.age >= p.life) return false;
    const gustForce = (env.gust || 0) * env.radius * 0.9;
    p.vx += (gustForce - p.vx) * dt * 1.3;
    p.vy += (env.radius * 0.12 - p.vy) * dt * 0.9; // 飄浮後慢慢落下
    p.flutter += p.flutterSpeed * dt;
    p.rotation += p.spin * dt;
    p.x += (p.vx + Math.sin(p.flutter) * env.radius * 0.08) * dt;
    p.y += p.vy * dt;
    return true;
  }

  // ---------- 星河火 ----------
  function galaxy(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    const spinCycle = (env.time / 9000) % 1;
    const spin = 1 + 1.3 * (1 - Math.cos(Math.PI * Math.min(1, spinCycle * 1.25))) / 2 * (spinCycle < 0.8 ? 1 : 1 - (spinCycle - 0.8) / 0.2);
    env.spin = spin * B('spin', 1);
    env.funnel = B('funnel', 1);
    const count = spawnCount(230, dt);
    for (let i = 0; i < count; i += 1) {
      emit({ kind: 'vortex', theta: Math.random() * TAU, height: rand(0, 0.06), riseSpeed: rand(0.55, 0.85), radial: rand(0.8, 1.15), life: rand(1.0, 1.45), size: rand(0.04, 0.068) * radius, x: cx, y: baseY, vx: 0, vy: -1, alpha: 0.5 });
    }
    return null;
  }

  function stepVortex(p, dt, env) {
    p.age += dt;
    const t = p.age / p.life;
    if (t >= 1) return false;
    const { cx, baseY, radius } = env;
    p.height += p.riseSpeed * dt * (0.7 + t * 0.6);
    const columnHeight = radius * 1.25;
    const funnel = radius * 0.34 * (env.funnel || 1) * p.radial * (1 - Math.min(1, p.height) * 0.5) * (1 + 0.15 * Math.sin(p.height * 9 + env.seconds * 3));
    const angular = (3.2 + p.height * 6.5) * env.spin;
    p.theta += angular * dt;
    const prevX = p.x;
    const prevY = p.y;
    const depth = Math.sin(p.theta);
    p.x = cx + Math.cos(p.theta) * funnel;
    p.y = baseY - p.height * columnHeight + depth * funnel * 0.22;
    p.vx = (p.x - prevX) / Math.max(dt, 0.001);
    p.vy = (p.y - prevY) / Math.max(dt, 0.001);
    p.alpha = 0.22 + 0.42 * (depth * 0.5 + 0.5); // 前面亮、後面暗，看起來是立體的旋轉
    p.stretch = 2.8;
    // 頂端甩出星點
    if (p.height > 0.72 && !p.flung && Math.random() < 0.05) {
      p.flung = true;
      const tangent = [-Math.sin(p.theta), Math.cos(p.theta) * 0.22];
      emit({ kind: 'star', x: p.x, y: p.y, vx: tangent[0] * radius * rand(0.9, 1.6) * env.spin, vy: tangent[1] * radius - radius * rand(0.1, 0.35), life: rand(1.1, 1.8), size: rand(0.02, 0.035) * radius, twinkle: Math.random() * TAU });
    }
    return true;
  }

  function stepStar(p, dt) {
    p.age += dt;
    if (p.age >= p.life) return false;
    const damping = Math.exp(-1.8 * dt);
    p.vx *= damping;
    p.vy *= damping;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.twinkle += dt * 14;
    return true;
  }

  function drawStar(ctx, base, p, t) {
    const scale = base.a;
    const alpha = (1 - t) * (0.55 + 0.45 * Math.sin(p.twinkle));
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.setTransform(scale, 0, 0, scale, base.e + scale * p.x, base.f + scale * p.y);
    const size = p.size * 2.4;
    ctx.drawImage(sprites[0], -size, -size, size * 2, size * 2);
    ctx.globalAlpha = Math.max(0, alpha * 0.35);
    ctx.drawImage(sprites[1], -size * 2.4, -size * 0.35, size * 4.8, size * 0.7);
    ctx.drawImage(sprites[1], -size * 0.35, -size * 2.4, size * 0.7, size * 4.8);
  }

  // ---------- 極光火 ----------
  // 真實的極光：下緣最亮、清楚；往上是一條條細細的垂直光芒，顏色由薄荷綠 → 青 → 紫逐漸淡去；
  // 光幕的摺痕左右起伏，亮帶沿著光幕橫向流動，偶爾整片突然亮起來一陣（極光爆發）。
  // 火的特性：光幕下緣有小火舌往上竄，頂端像火尖一樣閃動。
  let auroraStripKey = '';
  let auroraStrips = [];

  /** 一條垂直的光芒貼圖（由下而上：亮色 → 主色 → 次色 → 透明）。 */
  function makeAuroraStrip(bottom, middle, upper, top) {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 160;
    const c = canvas.getContext('2d');
    const gradient = c.createLinearGradient(0, 0, 0, 160);
    gradient.addColorStop(0, rgba(top, 0));
    gradient.addColorStop(0.16, rgba(top, 0.5));
    gradient.addColorStop(0.4, rgba(upper, 0.62));
    gradient.addColorStop(0.68, rgba(middle, 0.78));
    gradient.addColorStop(0.9, rgba(bottom, 1));
    gradient.addColorStop(0.95, rgba(mix(bottom, [255, 255, 255], 0.3), 0.95));
    gradient.addColorStop(1, rgba(bottom, 0));
    c.fillStyle = gradient;
    c.fillRect(0, 0, 4, 160);
    return canvas;
  }

  function ensureAuroraStrips(colors) {
    if (auroraStripKey === spriteKey) return;
    auroraStripKey = spriteKey;
    // 由下而上：亮綠 → 主色 → 次色 → 暗色（極光頂端的紫）
    const topViolet = mix(colors.dark, [255, 110, 210], 0.4);
    // 極光最具代表性的綠：把主色往飽和的綠推一點
    const vividGreen = mix(colors.primary, [60, 255, 150], 0.35);
    auroraStrips = [
      makeAuroraStrip(mix(colors.light, colors.primary, 0.6), vividGreen, mix(colors.secondary, colors.dark, 0.45), topViolet),
      makeAuroraStrip(colors.primary, mix(colors.primary, colors.secondary, 0.5), colors.dark, topViolet),
      makeAuroraStrip(mix(colors.light, colors.primary, 0.5), vividGreen, mix(colors.secondary, colors.dark, 0.4), topViolet)
    ];
  }

  function aurora(ctx, base, env, dt) {
    const { cx, cy, baseY, radius } = env;
    const t = env.seconds;
    ensureAuroraStrips(env.colors);
    // 每隔一陣子，一道爆發的亮光從一側掃到另一側
    const surgeCycle = (t / 11) % 1;
    const surgeX = cx - radius * 0.9 + surgeCycle * radius * 3.2;
    let breathing = 0.82 + 0.18 * Math.sin(t * 0.9);
    // 變體「幻光」：整片光幕忽明忽暗
    if (B('phantom', 0)) breathing *= 0.55 + 0.45 * Math.abs(Math.sin(t * 1.7) * Math.sin(t * 0.63 + 1));
    const fold = B('fold', 1);

    const curtains = [
      { strip: 1, baseY: cy - radius * 0.02, height: 0.6, amp: 0.06, fold: 0.08, k: 4.1, speed: 0.35, alpha: 0.4, phase: 1.7 },
      { strip: 2, baseY: cy + radius * 0.14, height: 0.7, amp: 0.07, fold: 0.1, k: 3.3, speed: -0.28, alpha: 0.46, phase: 4.2 },
      { strip: 0, baseY: baseY - radius * 0.14, height: 0.82, amp: 0.08, fold: 0.12, k: 2.7, speed: 0.42, alpha: 0.62, phase: 0 }
    ];
    const edges = curtains.map(() => []);
    const strips = 96;
    const span = radius * 0.95;

    return {
      before: (c) => {
        curtains.forEach((curtain, index) => {
          const sprite = auroraStrips[curtain.strip];
          const width = ((span * 2) / strips) * 2.7;
          for (let i = 0; i <= strips; i += 1) {
            const u = i / strips;
            const x0 = cx - span + u * span * 2;
            // 摺痕：光幕在水平方向前後摺疊，摺在一起的地方自然比較亮
            const x = x0 + Math.sin(u * curtain.k * 2.1 + t * curtain.speed * 1.3 + curtain.phase) * radius * curtain.fold * fold;
            const edgeY = curtain.baseY
              + Math.sin(u * curtain.k + t * curtain.speed + curtain.phase) * radius * curtain.amp * fold
              + Math.sin(u * curtain.k * 2.7 - t * curtain.speed * 1.9) * radius * curtain.amp * 0.35;
            // 一條條光芒的亮度：細紋 × 沿光幕流動的亮帶
            const rays = 0.7 + 0.3 * Math.sin(u * 61 + t * 3.1 + curtain.phase) * Math.sin(u * 23 - t * 1.7);
            const band = 0.5 + 0.5 * Math.sin(u * 7.5 - t * (1.1 + index * 0.3) + curtain.phase);
            const surge = Math.exp(-(((x - surgeX) / (radius * 0.28)) ** 2));
            const brightness = (0.3 + 0.7 * band ** 1.6) * (0.55 + 0.45 * rays) * breathing + surge * 0.55;
            // 頂端像火尖一樣快速閃動
            const flicker = 0.62 + 0.38 * Math.sin(u * 37 + t * 6.3 + index) * Math.sin(u * 13 - t * 4.1);
            const height = radius * curtain.height * (0.55 + 0.45 * flicker) * (0.85 + 0.3 * band);
            const edgeFade = Math.sin(u * Math.PI) ** 0.8;
            c.globalAlpha = Math.min(1, curtain.alpha * brightness * edgeFade);
            c.drawImage(sprite, x - width / 2, edgeY - height, width, height * 1.06);
            edges[index].push([x, edgeY, brightness * edgeFade]);
          }
        });
        // 光幕下緣那條最亮、最清楚的光邊
        c.lineCap = 'round';
        curtains.forEach((curtain, index) => {
          const points = edges[index];
          for (let i = 1; i < points.length; i += 1) {
            const [x1, y1, b1] = points[i - 1];
            const [x2, y2] = points[i];
            c.globalAlpha = Math.min(0.6, 0.2 * b1 * curtain.alpha * 1.6);
            c.strokeStyle = rgba(mix(env.colors.light, [255, 255, 255], 0.3), 1);
            c.lineWidth = radius * 0.02;
            c.beginPath();
            c.moveTo(x1, y1);
            c.lineTo(x2, y2);
            c.stroke();
          }
        });
        c.globalAlpha = 1;
        // 下緣竄起的小火舌
        const front = edges[2];
        const count = spawnCount(110, dt, 'aurora-tongue');
        for (let i = 0; i < count && front.length; i += 1) {
          const [x, y, b] = front[Math.floor(Math.random() * front.length)];
          if (Math.random() > 0.25 + 0.75 * Math.min(1, b)) continue;
          emit({ x: x + rand(-0.01, 0.01) * radius, y, vx: 0, vy: -rand(0.15, 0.32) * radius, life: rand(0.3, 0.5), size: rand(0.03, 0.05) * radius, stretch: 2.6, alpha: 0.45, heatBias: 0.05, buoyancy: 0.6, turbulence: 0.2 });
        }
      }
    };
  }

  // =====================================================================
  // 常見火
  // =====================================================================

  /** 恆星火：像燭火一樣穩定，底部的核心像恆星表面般緩慢脈動，偶爾飄起一粒餘燼。 */
  function ember(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    flameBody(env, dt, { rate: 160, spread: 0.09, rise: [0.42, 0.62], life: [0.7, 1.05], size: [0.07, 0.11] });
    if (Math.random() < dt * 2) burstSparks(env, cx + rand(-0.05, 0.05) * radius, baseY - radius * 0.35, 1, { speed: [0.12, 0.22], spreadAngle: 0.12, life: [1.4, 2.1], gravity: -0.05, size: [0.012, 0.02] });
    const pulse = 1 + Math.sin(env.seconds * 1.4) * 0.06;
    return {
      buoyancy: 1.1,
      turbulence: 0.45,
      before: (c) => coreGlow(c, cx, baseY - radius * 0.2, radius * 0.32 * pulse, env.colors.light, 0.3)
    };
  }

  /** 疾風火：火舌被一陣陣強風抽長、甩動，燒得又快又急，火星像流線一樣竄上去。 */
  function azure(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    env.gust = (Math.sin(env.seconds * 3.1) * 0.8 + Math.sin(env.seconds * 7.3 + 1) * 0.35) * B('gust', 1);
    flameBody(env, dt, { rate: 240, spread: 0.07, rise: [0.85, 1.25], life: [0.35, 0.55], size: [0.05, 0.08], stretch: 3.2, alpha: 0.36 });
    const count = spawnCount(10, dt, 'streak');
    for (let i = 0; i < count; i += 1) burstSparks(env, cx + rand(-0.06, 0.06) * radius, baseY - radius * 0.2, 1, { speed: [0.9, 1.4], spreadAngle: 0.08, life: [0.3, 0.5], gravity: 0.2 });
    return {
      buoyancy: 2.1,
      turbulence: 1.2,
      wind: (p, e) => e.gust * e.radius * 2.2 * Math.max(0, (e.baseY - p.y) / e.radius)
    };
  }

  /** 夢燼：慢動作般柔軟的大火團緩緩飄升，幾粒餘燼像在夢裡一樣四處遊走。 */
  function dream(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    flameBody(env, dt, { rate: 60, spread: 0.12, rise: [0.12, 0.28], life: [1.7, 2.5], size: [0.12, 0.19], stretch: 1.2, alpha: 0.2, heatBias: 0.1, core: 0.6 });
    if (particles.filter((q) => q.kind === 'mote').length < 24 && spawnCount(3, dt, 'mote')) {
      emitMote(env, cx + rand(-0.25, 0.25) * radius, baseY - rand(0.1, 0.5) * radius, { life: [3, 5], lift: 0.02, alpha: 0.85 });
    }
    return { buoyancy: 0.32, turbulence: 0.55, noiseSpeed: 0.35, damping: 1.2 };
  }

  /** 森靈火：火像植物一樣生長，火枝從底部長出、彎曲、分岔；「螢火」會飄出螢火蟲般的餘燼，「維達」長得更茂盛。 */
  function forest(ctx, base, env, dt) {
    const { cx, cy, baseY, radius } = env;
    const vida = env.variant === 'forest-vida';
    flameBody(env, dt, { rate: 90, spread: 0.08, rise: [0.35, 0.55], life: [0.6, 0.9], size: [0.065, 0.1] });
    const sproutRate = B('sprouts', vida ? 1.45 : 1);
    const maxSprouts = Math.round(5 * Math.max(1, sproutRate));
    const newSprouts = spawnCount(1.8 * sproutRate, dt, 'sprout');
    for (let i = 0; i < newSprouts && sprouts.length < maxSprouts; i += 1) {
      const x = cx + rand(-0.08, 0.08) * radius;
      const y = baseY - radius * 0.12;
      sprouts.push({ x, y, path: [[x, y]], angle: -Math.PI / 2 + rand(-0.4, 0.4), speed: rand(0.36, 0.5) * radius, age: 0, life: rand(1.1, 1.6), gen: 0, seed: Math.random() * TAU, fade: 0 });
    }
    for (let i = sprouts.length - 1; i >= 0; i -= 1) {
      const sprout = sprouts[i];
      if (sprout.fade > 0) {
        // 長完的枝條慢慢熄掉
        sprout.fade += dt;
        if (sprout.fade > 0.7) sprouts.splice(i, 1);
        continue;
      }
      sprout.age += dt;
      sprout.angle += Math.sin(sprout.age * 6 + sprout.seed) * 0.6 * dt;
      sprout.x += Math.cos(sprout.angle) * sprout.speed * dt;
      sprout.y += Math.sin(sprout.angle) * sprout.speed * dt;
      sprout.path.push([sprout.x, sprout.y]);
      const tipCount = spawnCount(vida ? 85 : 70, dt, `tip${i % 8}`);
      for (let k = 0; k < tipCount; k += 1) {
        // 沿著火枝走過的路徑留下連續的火，看起來像一根根長出來的枝條
        const back = Math.random() * 0.06 * radius;
        emit({ x: sprout.x - Math.cos(sprout.angle) * back + rand(-0.01, 0.01) * radius, y: sprout.y - Math.sin(sprout.angle) * back, vx: Math.cos(sprout.angle) * radius * 0.04, vy: -radius * rand(0.04, 0.1), life: rand(0.5, 0.75), size: rand(0.05, 0.07) * radius * (1 - sprout.gen * 0.15), stretch: 1.4, alpha: 0.45, heatBias: 0.08, buoyancy: 0.2, turbulence: 0.15 });
      }
      if (sprout.gen < 2 && sprouts.length < maxSprouts && Math.random() < dt * 0.8 * sproutRate) {
        sprouts.push({ ...sprout, path: [[sprout.x, sprout.y]], angle: sprout.angle + (Math.random() < 0.5 ? -1 : 1) * rand(0.35, 0.6), speed: sprout.speed * 0.85, age: 0, life: sprout.life * 0.7, gen: sprout.gen + 1, seed: Math.random() * TAU, fade: 0 });
      }
      if (sprout.age > sprout.life || sprout.y < cy - radius * 0.62) sprout.fade = 0.001;
    }
    if ((B('fireflies', 0) || env.variant === 'forest-firefly') && particles.filter((q) => q.kind === 'mote').length < 18 && spawnCount(3, dt, 'firefly')) {
      emitMote(env, cx + rand(-0.4, 0.4) * radius, cy + rand(-0.3, 0.3) * radius, { blink: true, life: [2.5, 4], lift: 0.01, alpha: 1, heatBias: 0 });
    }
    return {
      buoyancy: 0.9,
      turbulence: 0.55,
      // 火枝本身：沿著長出來的路徑連續發光，越細的分枝越細
      before: (c) => {
        c.lineCap = 'round';
        c.lineJoin = 'round';
        for (const sprout of sprouts) {
          if (sprout.path.length < 2) continue;
          const life = sprout.fade > 0 ? 1 - sprout.fade / 0.7 : 1;
          const width = radius * (0.05 - sprout.gen * 0.012) * B('branchWidth', 1);
          c.beginPath();
          sprout.path.forEach(([x, y], index) => (index ? c.lineTo(x, y) : c.moveTo(x, y)));
          c.globalAlpha = 0.22 * life;
          c.strokeStyle = rgba(env.colors.primary, 1);
          c.lineWidth = width * 2.4;
          c.stroke();
          c.globalAlpha = 0.55 * life;
          c.strokeStyle = rgba(env.colors.light, 1);
          c.lineWidth = width;
          c.stroke();
        }
        c.globalAlpha = 1;
      }
    };
  }

  /** 星火：一小簇火劈啪作響，不時「啪」地迸出一把火星，迸裂處閃一下。 */
  function spark(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    flameBody(env, dt, { rate: 120, spread: 0.08, rise: [0.38, 0.58], life: [0.5, 0.8], size: [0.055, 0.085] });
    if (!typeState.nextPop || env.seconds >= typeState.nextPop) {
      const power = B('popPower', 1);
      const twin = B('twin', 0);
      typeState.popSide = -(typeState.popSide || 1);
      const x = cx + (twin ? typeState.popSide * twin : 0) * radius + rand(-0.1, 0.1) * radius;
      const y = baseY - rand(0.1, 0.35) * radius;
      burstSparks(env, x, y, Math.floor(rand(6, 15) * power), { speed: [0.5, 1.2 * Math.sqrt(power)], spreadAngle: 0.45, gravity: 1.4, life: [0.45, 0.85] });
      for (let i = 0; i < 6 * Math.min(2, power); i += 1) emit({ x, y, vx: rand(-0.1, 0.1) * radius, vy: -rand(0.1, 0.3) * radius, life: rand(0.25, 0.4), size: rand(0.09, 0.13) * radius, alpha: 0.5 });
      typeState.nextPop = env.seconds + rand(0.15, 0.45) / B('pops', 1);
      cue('pop', { power: B('popPower', 1) });
    }
    return { buoyancy: 1.05, turbulence: 0.7 };
  }

  // =====================================================================
  // 稀有火
  // =====================================================================

  /** 虹焰：火焰本身帶著光譜，色帶沿著火焰一層層往上爬。 */
  function rainbow(ctx, base, env, dt) {
    ensureRainbow();
    flameBody(env, dt, { rate: 180, spread: 0.09, rise: [0.45, 0.65], life: [0.75, 1.05], size: [0.07, 0.105], alpha: 0.4, kind: 'prism' });
    return { buoyancy: 1.1, turbulence: 0.5 };
  }

  /** 霜晶火：安靜的冷火，火舌又細又直；冷卻的餘燼凝結成冰晶慢慢飄落，火底冒出貼地的寒氣。 */
  function frost(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    flameBody(env, dt, { rate: 130, spread: 0.09, rise: [0.3, 0.5], life: [0.75, 1.05], size: [0.06, 0.09], stretch: 2.4 });
    for (const p of particles) {
      if (p.kind !== 'fire' || p.crystalChecked || p.age / p.life < 0.6) continue;
      p.crystalChecked = true;
      if (Math.random() < 0.05 * B('crystals', 1) && particles.filter((q) => q.kind === 'crystal').length < 26 * Math.max(1, B('crystals', 1))) {
        emit({ kind: 'crystal', x: p.x, y: p.y, vx: p.vx * 0.3, vy: 0, life: rand(2, 3), size: rand(0.028, 0.045) * radius, rotation: Math.random() * TAU, spin: rand(-1, 1), phase: Math.random() * TAU });
      }
    }
    const mist = spawnCount(18 * B('mist', 1), dt, 'mist');
    for (let i = 0; i < mist; i += 1) {
      emit({ x: cx + rand(-0.12, 0.12) * radius, y: baseY, vx: rand(-0.25, 0.25) * radius, vy: -0.03 * radius, life: rand(1.6, 2.4), size: rand(0.14, 0.22) * radius, stretch: 0.8, alpha: 0.14, heatBias: 0.55, buoyancy: 0.05, damping: 0.8, turbulence: 0.2 });
    }
    return { buoyancy: 0.8, turbulence: 0.3 };
  }

  function stepCrystal(p, dt, env) {
    p.age += dt;
    if (p.age >= p.life) return false;
    p.vy += (env.radius * 0.06 - p.vy) * dt * 0.8;
    p.vx *= Math.exp(-1.5 * dt);
    p.x += p.vx * dt + Math.sin(p.age * 2 + p.phase) * env.radius * 0.01 * dt;
    p.y += p.vy * dt;
    p.rotation += p.spin * dt;
    return true;
  }

  function drawCrystal(ctx, base, p, t) {
    const alpha = Math.min(1, t / 0.1) * (1 - t) ** 0.8 * (0.7 + 0.3 * Math.sin(p.age * 8 + p.phase));
    const scale = base.a;
    const c = Math.cos(p.rotation);
    const s = Math.sin(p.rotation);
    ctx.setTransform(scale * c, scale * s, -scale * s, scale * c, base.e + scale * p.x, base.f + scale * p.y);
    ctx.globalAlpha = alpha * 0.5;
    ctx.drawImage(sprites[1], -p.size * 2, -p.size * 2, p.size * 4, p.size * 4);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = rgba(mix(lastColors.light, [255, 255, 255], 0.5), 1);
    ctx.lineWidth = p.size * 0.16;
    ctx.beginPath();
    for (let k = 0; k < 3; k += 1) {
      const a = (k / 3) * Math.PI;
      const dx = Math.cos(a) * p.size;
      const dy = Math.sin(a) * p.size;
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
      for (const sign of [-1, 1]) {
        const bx = dx * 0.55 * sign;
        const by = dy * 0.55 * sign;
        const ba = a + Math.PI / 4;
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + Math.cos(ba) * p.size * 0.3 * sign, by + Math.sin(ba) * p.size * 0.3 * sign);
      }
    }
    ctx.stroke();
  }

  /** 雷脈火：電弧在火焰上竄動；每隔一陣子火焰放電，一道閃電從火尖往上劈出。 */
  function makeBolt(x1, y1, x2, y2, roughness, depth) {
    let points = [[x1, y1], [x2, y2]];
    let offset = roughness;
    for (let level = 0; level < depth; level += 1) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i += 1) {
        const [ax, ay] = points[i - 1];
        const [bx, by] = points[i];
        const length = Math.hypot(bx - ax, by - ay) || 1;
        const shift = rand(-offset, offset);
        next.push([(ax + bx) / 2 + (-(by - ay) / length) * shift, (ay + by) / 2 + ((bx - ax) / length) * shift], [bx, by]);
      }
      points = next;
      offset *= 0.55;
    }
    return points;
  }

  function thunder(ctx, base, env, dt) {
    const { cx, cy, baseY, radius } = env;
    flameBody(env, dt, { rate: 160, spread: 0.1, rise: [0.45, 0.7], life: [0.55, 0.85], size: [0.065, 0.1] });
    const fire = particles.filter((q) => q.kind === 'fire' && q.age / q.life > 0.25 && q.age / q.life < 0.75);
    const arcCount = spawnCount(9 * B('arcs', 1), dt, 'arc');
    for (let i = 0; i < arcCount && fire.length > 4; i += 1) {
      // 電弧從火焰表面竄出去，再落回火上
      const a = fire[Math.floor(Math.random() * fire.length)];
      const side = a.x < cx ? -1 : 1;
      const length = rand(0.14, 0.3) * radius;
      const angle = -Math.PI / 2 + side * rand(0.4, 1.3);
      const bx = a.x + Math.cos(angle) * length;
      const by = a.y + Math.sin(angle) * length;
      arcs.push({ points: makeBolt(a.x, a.y, bx, by, radius * 0.05, 4), age: 0, life: rand(0.12, 0.22), width: radius * 0.018 });
    }
    if (!typeState.nextStrike) typeState.nextStrike = env.seconds + 1.2;
    let flash = 0;
    const boltSize = B('boltSize', 1);
    if (env.seconds >= typeState.nextStrike) {
      const fromX = cx + rand(-0.05, 0.05) * radius;
      const fromY = baseY - radius * 0.55;
      const toX = cx + rand(-0.35, 0.35) * radius * boltSize;
      const toY = cy - radius * (0.95 + 0.2 * (boltSize - 1));
      arcs.push({ points: makeBolt(fromX, fromY, toX, toY, radius * 0.16 * boltSize, 5), age: 0, life: 0.28 * Math.sqrt(boltSize), width: radius * 0.022 * boltSize });
      if (boltSize > 1.2) {
        // 巨雷：從主幹再分出幾道往下、往旁邊劈的支雷
        for (let k = 0; k < 3; k += 1) {
          const from = [fromX + (toX - fromX) * rand(0.3, 0.8), fromY + (toY - fromY) * rand(0.3, 0.8)];
          arcs.push({ points: makeBolt(from[0], from[1], from[0] + rand(-0.45, 0.45) * radius, from[1] + rand(-0.1, 0.25) * radius, radius * 0.07, 4), age: 0, life: 0.3, width: radius * 0.013 });
        }
      }
      const mid = [(fromX + toX) / 2, (fromY + toY) / 2];
      arcs.push({ points: makeBolt(mid[0], mid[1], mid[0] + rand(-0.3, 0.3) * radius, mid[1] - rand(0.05, 0.2) * radius, radius * 0.06, 3), age: 0, life: 0.22, width: radius * 0.012 });
      for (let i = 0; i < 30; i += 1) emit({ x: cx + rand(-0.12, 0.12) * radius, y: baseY - rand(0, 0.3) * radius, vx: rand(-0.1, 0.1) * radius, vy: -rand(0.5, 0.9) * radius, life: rand(0.3, 0.5), size: rand(0.08, 0.12) * radius, alpha: 0.55, heatBias: 0 });
      typeState.strikeAt = env.seconds;
      typeState.nextStrike = env.seconds + rand(2, 2.8) / B('strikes', 1);
      cue('thunder', { size: boltSize });
    }
    if (typeState.strikeAt) flash = Math.min(1.6, boltSize) * Math.max(0, 1 - (env.seconds - typeState.strikeAt) / (0.35 * Math.sqrt(boltSize)));
    return {
      buoyancy: 1.2,
      turbulence: 1,
      before: (c) => { if (flash > 0) coreGlow(c, cx, baseY - radius * 0.35, radius * 0.75, env.colors.light, 0.45 * flash); }
    };
  }

  function drawArcs(ctx, base, dt) {
    ctx.setTransform(base);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (let i = arcs.length - 1; i >= 0; i -= 1) {
      const arc = arcs[i];
      arc.age += dt;
      if (arc.age >= arc.life) {
        arcs.splice(i, 1);
        continue;
      }
      const flicker = Math.random() < 0.25 ? 0.35 : 1;
      const alpha = (1 - arc.age / arc.life) * flicker;
      ctx.beginPath();
      arc.points.forEach(([x, y], index) => (index ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = rgba(mix(lastColors.secondary, [255, 255, 255], 0.25), 1);
      ctx.lineWidth = arc.width * 4.5;
      ctx.stroke();
      ctx.globalAlpha = alpha * 0.8;
      ctx.strokeStyle = rgba(mix(lastColors.secondary, [255, 255, 255], 0.6), 1);
      ctx.lineWidth = arc.width * 1.8;
      ctx.stroke();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = 'rgba(255, 255, 255, 1)';
      ctx.lineWidth = arc.width * 0.7;
      ctx.stroke();
    }
  }

  /**
   * 潮汐火：「懂得湧向前方，也懂得退回內心休息」。從側面看的一片火海：
   * - 漲潮時浪變快變高、火舌竄高、浪頭碎成浪花；退潮時海面平靜下來，只剩溫柔的火光在休息。
   * - 海本身就是火：浪面下是一層發光的火帶，浪裡有緩緩流動的火流，越深越暗、越透明。
   * - 好幾道不同波長的浪疊在一起，浪峰有大有小、一組一組地湧來。
   * - 牽動潮汐的月亮在天上發著微光，海面映出一道閃爍的月光火路。
   */
  function tide(ctx, base, env, dt) {
    const { cx, cy, baseY, radius } = env;
    const t = env.seconds;
    const swing = Math.sin((t / 10) * TAU); // -1 退潮（休息）→ 1 漲潮（湧向前方）
    const flood = Math.max(0, swing);
    const calm = Math.max(0, -swing);
    const level = baseY - radius * (0.36 + 0.13 * swing);
    const pace = 0.55 + 0.75 * (0.5 + 0.5 * swing); // 浪的速度：退潮慢、漲潮快

    // 每一層由幾道不同波長的浪疊成（波長、振幅都以半徑為單位）
    const layers = [
      { offset: -0.17, color: env.colors.secondary, alpha: 0.26, waves: [[1.3, 0.028, 0.14], [0.62, 0.014, 0.21]] },
      { offset: -0.085, color: env.colors.primary, alpha: 0.32, waves: [[0.95, 0.038, 0.22], [0.47, 0.016, 0.31]] },
      { offset: 0, color: env.colors.light, alpha: 0.42, waves: [[0.78, 0.05 * (0.75 + 0.6 * flood), 0.3], [0.41, 0.022 * (0.8 + 0.5 * flood), 0.42], [0.23, 0.009, 0.55]] }
    ];
    // 變體：浪的高低
    const waveScale = B('waves', 1);
    if (waveScale !== 1) layers.forEach((layer) => layer.waves.forEach((wave) => { wave[1] *= waveScale; }));
    if (!typeState.shift) typeState.shift = layers.map((layer) => layer.waves.map(() => 0));
    layers.forEach((layer, li) => layer.waves.forEach((wave, wi) => { typeState.shift[li][wi] += wave[2] * pace * dt; }));

    // 擺線（Gerstner）海浪疊加：浪峰尖、浪谷平
    function surface(li, x0) {
      const layer = layers[li];
      let x = x0;
      let y = level + layer.offset * radius;
      let crest = 0;
      let weight = 0;
      layer.waves.forEach(([length, amp, , steep = 0.55], wi) => {
        const k = TAU / (length * radius);
        const phase = k * (x0 - typeState.shift[li][wi] * radius);
        const amplitude = amp * radius;
        x -= (steep / k) * Math.sin(phase) * Math.min(1, amplitude * k * 1.6);
        y -= amplitude * Math.cos(phase);
        crest += ((1 + Math.cos(phase)) / 2) * amp;
        weight += amp;
      });
      return { x, y, crest: crest / weight };
    }

    const left = cx - radius * 1.1;
    const right = cx + radius * 1.1;
    const samples = layers.map((layer, li) => {
      const points = [];
      for (let x0 = left; x0 <= right; x0 += radius * 0.016) points.push(surface(li, x0));
      return points;
    });

    // 海面上燃起的火舌：漲潮旺、退潮弱，浪峰多、浪谷少
    [1, 2].forEach((li) => {
      const count = spawnCount((li === 2 ? 110 : 50) + (li === 2 ? 220 : 80) * flood, dt, `tide-tongue${li}`);
      for (let i = 0; i < count; i += 1) {
        const point = surface(li, cx + rand(-1, 1) * radius);
        if (Math.random() > 0.15 + 0.85 * point.crest ** 1.6) continue;
        emit({ x: point.x, y: point.y + radius * 0.015, vx: radius * rand(0.02, 0.1) * pace, vy: -(0.1 + (0.22 + 0.4 * flood) * point.crest) * radius, life: rand(0.35, 0.65), size: rand(0.045, 0.08) * radius * (li === 2 ? 1 : 0.8), stretch: 2.1, alpha: li === 2 ? 0.5 : 0.32, heatBias: li === 2 ? 0.02 : 0.2, buoyancy: 0.9, turbulence: 0.4 });
      }
    });

    // 漲潮時，近處最高的浪頭碎成浪花往前濺
    if (flood > 0.15) {
      const front = samples[2];
      for (let i = 2; i < front.length - 2; i += 1) {
        const point = front[i];
        const isPeak = point.y < front[i - 1].y && point.y <= front[i + 1].y && point.crest > 0.82;
        if (!isPeak || Math.abs(point.x - cx) > radius * 0.85) continue;
        const sprays = spawnCount(20 * flood * B('spray', 1), dt, `spray${i % 12}`);
        for (let j = 0; j < sprays; j += 1) {
          emit({ kind: 'spark', x: point.x + rand(-0.02, 0.03) * radius, y: point.y - radius * 0.01, vx: rand(0.2, 0.5) * radius * pace, vy: -rand(0.2, 0.45) * radius * (0.6 + flood), life: rand(0.5, 0.85), size: rand(0.011, 0.02) * radius, gravity: 1.5, alpha: 0.9, heatBias: 0 });
        }
      }
    }

    // 月光火路：月亮正下方的海面上閃爍的小火光
    const moonX = cx + radius * 0.28;
    const moonlight = B('moonlight', 1);
    const glitter = spawnCount((26 + 20 * calm) * moonlight, dt, 'glitter');
    for (let i = 0; i < glitter; i += 1) {
      const x0 = moonX + rand(-0.12, 0.12) * radius * (1 + Math.random());
      const point = surface(2, x0);
      const depth = rand(0, 0.22) * radius;
      emit({ kind: 'spark', x: point.x + rand(-0.03, 0.03) * radius, y: point.y + depth, vx: rand(-0.02, 0.02) * radius, vy: 0, life: rand(0.18, 0.45), size: rand(0.012, 0.022) * radius * (1 - depth / (radius * 0.3)), gravity: 0, alpha: 1, heatBias: 0 });
    }

    return {
      buoyancy: 0.9,
      turbulence: 0.4,
      before: (c) => {
        // 天上牽動潮汐的月亮：一團柔和的光
        coreGlow(c, moonX, cy - radius * 0.48, radius * 0.32, env.colors.light, (0.12 + 0.08 * calm) * moonlight);
        coreGlow(c, moonX, cy - radius * 0.48, radius * 0.1, mix(env.colors.light, [255, 255, 255], 0.6), Math.min(0.7, (0.32 + 0.1 * calm) * moonlight));

        samples.forEach((points, li) => {
          const layer = layers[li];
          const top = level + layer.offset * radius - radius * 0.06;
          const surface = new Path2D();
          points.forEach((point, i) => (i ? surface.lineTo(point.x, point.y) : surface.moveTo(point.x, point.y)));
          const sea = new Path2D(surface);
          sea.lineTo(right, cy + radius * 1.1);
          sea.lineTo(left, cy + radius * 1.1);
          sea.closePath();

          // 海的本體：浪面最亮，往深處漸暗、透明
          const gradient = c.createLinearGradient(0, top, 0, top + radius * 0.85);
          gradient.addColorStop(0, rgba(mix(layer.color, [255, 255, 255], 0.1), layer.alpha * 0.85));
          gradient.addColorStop(0.08, rgba(layer.color, layer.alpha * 0.5));
          gradient.addColorStop(0.3, rgba(mix(layer.color, env.colors.dark, 0.55), layer.alpha * 0.2));
          gradient.addColorStop(1, rgba(env.colors.dark, 0));
          c.fillStyle = gradient;
          c.fill(sea);

          // 浪裡緩緩流動的火流（只畫在海的範圍內）
          c.save();
          c.clip(sea);
          c.lineCap = 'round';
          const bands = li === 2 ? 3 : 1;
          for (let band = 0; band < bands; band += 1) {
            const depth = radius * (0.07 + band * 0.09);
            const drift = t * (0.12 + band * 0.05) * pace;
            for (let i = 1; i < points.length; i += 1) {
              const a = points[i - 1];
              const b = points[i];
              // 火流斷斷續續、往前漂，像海裡的暗流而不是一條條橫線
              const presence = Math.max(0, Math.sin(a.x / radius * (2.2 + band * 0.7) - drift * TAU + band * 2.1)) ** 2;
              if (presence < 0.05) continue;
              const wobble = (x) => Math.sin(x / radius * (5 + band * 2) - t * (0.8 + band * 0.35) * pace + band * 1.7) * radius * 0.025;
              c.globalAlpha = (li === 2 ? 0.16 : 0.1) * presence * (1 - band * 0.2);
              c.strokeStyle = rgba(li === 2 ? env.colors.primary : env.colors.secondary, 1);
              c.lineWidth = radius * (0.05 - band * 0.008);
              c.beginPath();
              c.moveTo(a.x, a.y + depth + wobble(a.x));
              c.lineTo(b.x, b.y + depth + wobble(b.x));
              c.stroke();
            }
          }
          c.restore();

          // 浪面發光的火帶：寬而柔的光，加上浪峰處最亮的細亮線
          c.lineCap = 'round';
          c.lineJoin = 'round';
          c.globalAlpha = li === 2 ? 0.22 : 0.12;
          c.strokeStyle = rgba(layer.color, 1);
          c.lineWidth = radius * (li === 2 ? 0.09 : 0.06);
          c.stroke(surface);
          for (let i = 1; i < points.length; i += 1) {
            const a = points[i - 1];
            const b = points[i];
            const glow = a.crest ** 2.2;
            if (glow < 0.08) continue;
            c.globalAlpha = glow * (li === 2 ? 0.85 : 0.4);
            c.strokeStyle = rgba(mix(env.colors.light, [255, 255, 255], li === 2 ? 0.5 : 0.15), 1);
            c.lineWidth = radius * (li === 2 ? 0.014 : 0.008) * (0.5 + glow);
            c.beginPath();
            c.moveTo(a.x, a.y);
            c.lineTo(b.x, b.y);
            c.stroke();
          }
          c.globalAlpha = 1;
        });
      }
    };
  }

  // =====================================================================
  // 罕見火
  // =====================================================================

  /** 心願火：一圈心形的火緣，隨著「撲通、撲通」的心跳一起搏動，火舌從心形邊緣往上燒。 */
  function heartPoint(t) {
    const x = 16 * Math.sin(t) ** 3;
    const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
    return [x / 17, y / 17];
  }

  function heart(ctx, base, env, dt) {
    const { cx, cy, radius } = env;
    const beat = (env.seconds / 1.1) % 1;
    const beatIndex = Math.floor(env.seconds / 1.1);
    if (typeState.heartBeat !== beatIndex) {
      typeState.heartBeat = beatIndex;
      cue('heartbeat', { strength: B('beat', 1) });
    }
    const pulse = (Math.exp(-((beat / 0.06) ** 2)) + 0.7 * Math.exp(-(((beat - 0.22) / 0.06) ** 2))) * B('beat', 1);
    const size = radius * 0.31 * (1 + 0.08 * pulse);
    const center = [cx, cy - radius * 0.02];
    glowOutline(ctx, base, env, (c) => {
      for (let i = 0; i <= 64; i += 1) {
        const [x, y] = heartPoint((i / 64) * TAU);
        if (i) c.lineTo(center[0] + x * size, center[1] + y * size);
        else c.moveTo(center[0] + x * size, center[1] + y * size);
      }
      c.closePath();
    }, { width: radius * 0.07, blur: radius * 0.16, alpha: 0.5 + 0.3 * pulse });
    const count = spawnCount(150 + 300 * pulse, dt, 'heart');
    for (let i = 0; i < count; i += 1) {
      const [x, y] = heartPoint(Math.random() * TAU);
      emit({ x: center[0] + x * size + rand(-0.02, 0.02) * radius, y: center[1] + y * size, vx: rand(-0.04, 0.04) * radius, vy: -rand(0.15, 0.32) * radius, life: rand(0.45, 0.7), size: rand(0.045, 0.075) * radius, stretch: 1.8, alpha: 0.55 });
    }
    return { buoyancy: 0.8, turbulence: 0.45 };
  }

  /** 回聲火：中心的火每隔一拍送出一圈向外擴散的火環，接著兩次越來越弱的回聲。 */
  function echo(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    flameBody(env, dt, { rate: 120, spread: 0.07, rise: [0.4, 0.6], life: [0.6, 0.9], size: [0.06, 0.095] });
    const period = 1.8;
    const cycle = env.seconds % period;
    const ringCount = B('rings', 3);
    const echoes = Array.from({ length: ringCount }, (_, k) => [k * (0.96 / ringCount) * (ringCount > 3 ? 1.6 : 1), (ringCount > 3 ? 0.76 : 0.6) ** k]).filter(([offset]) => offset < period - 0.2);
    echoes.forEach(([offset, strength], index) => {
      const key = `echo${index}`;
      const due = cycle >= offset && cycle < offset + 0.2;
      const cycleIndex = Math.floor(env.seconds / period);
      if (due && typeState[key] !== cycleIndex) {
        typeState[key] = cycleIndex;
        cue('echo', { strength, index });
        const count = Math.round(56 * strength);
        const origin = [cx, baseY - radius * 0.3];
        for (let i = 0; i < count; i += 1) {
          const angle = (i / count) * TAU + rand(-0.04, 0.04);
          const speed = radius * 0.7 * B('ringSpeed', 1);
          emit({ x: origin[0] + Math.cos(angle) * radius * 0.12, y: origin[1] + Math.sin(angle) * radius * 0.11, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed * 0.9, life: B('ringLife', 1), size: 0.07 * radius * Math.sqrt(strength), stretch: 2.2, alpha: 0.85 * strength, buoyancy: 0.15, damping: 0.35, turbulence: 0.1, heatBias: 0.18 });
        }
      }
    });
    return { buoyancy: 1.1, turbulence: 0.5 };
  }

  /** 歸藍趴火：四簇小火跟著 120 BPM 的節拍輪流跳起來，每一拍灑出一把彩屑般的火花。 */
  function blueParty(ctx, base, env, dt) {
    env.floor = { x: env.cx, y: env.baseY, width: 0.3 };
    const { cx, baseY, radius } = env;
    const beatLength = 0.5;
    const beatPhase = (env.seconds / beatLength) % 1;
    const beatIndex = Math.floor(env.seconds / beatLength);
    [-0.27, -0.09, 0.09, 0.27].forEach((offset, index) => {
      const onBeat = (beatIndex + index) % 2 === 0;
      const hop = onBeat ? Math.sin(Math.PI * Math.min(1, beatPhase * 1.6)) : 0.15;
      const lift = 0.7 + 0.9 * hop;
      flameBody(env, dt, {
        rate: 55 * (0.5 + hop), x: cx + offset * radius, spread: 0.028, rise: [0.27 * lift, 0.42 * lift],
        life: [0.43, 0.65], size: [0.05, 0.075], stretch: 1.9, alpha: 0.5, key: `dancer${index}`
      });
    });
    if (typeState.beat !== beatIndex) {
      typeState.beat = beatIndex;
      cue('beat', { index: beatIndex });
      const offset = [-0.27, -0.09, 0.09, 0.27][beatIndex % 4];
      burstSparks(env, cx + offset * radius, baseY - radius * 0.4, Math.round(7 * B('confetti', 1)), { speed: [0.45, 0.85], spreadAngle: 0.35, gravity: 1.1, life: [0.6, 1], size: [0.016, 0.026] });
    }
    return { buoyancy: 1.3, turbulence: 0.7 };
  }

  /** 破曉火：火焰化成的太陽從地平線慢慢升起，地平線先燒紅，太陽升起後向上放出火的光芒；入夜後再重來。 */
  function dawn(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    const cycle = (env.seconds / 12) % 1;
    const rise = (1 - Math.cos(Math.PI * Math.min(1, cycle / 0.6))) / 2;
    const intensity = cycle > 0.88 ? 1 - (cycle - 0.88) / 0.12 : 1;
    const horizonY = baseY - radius * 0.02;
    const sunY = baseY + radius * 0.18 - rise * radius * 0.52;
    const sunRadius = radius * 0.2 * B('sunSize', 1);

    const horizon = spawnCount(60 * (0.3 + 0.7 * rise) * intensity * B('horizon', 1), dt, 'horizon');
    for (let i = 0; i < horizon; i += 1) {
      emit({ x: cx + rand(-0.55, 0.55) * radius, y: horizonY, vx: 0, vy: -rand(0.08, 0.18) * radius, life: rand(0.6, 0.9), size: rand(0.05, 0.08) * radius, stretch: 1.3, alpha: 0.35, heatBias: 0.25 });
    }
    const disc = spawnCount(160 * intensity * B('sunSize', 1) ** 1.5, dt, 'sun');
    for (let i = 0; i < disc; i += 1) {
      const angle = Math.random() * TAU;
      const distance = Math.sqrt(Math.random()) * sunRadius;
      const x = cx + Math.cos(angle) * distance;
      const y = sunY + Math.sin(angle) * distance;
      if (y > horizonY) continue;
      emit({ x, y, vx: 0, vy: -rand(0.05, 0.12) * radius, life: rand(0.35, 0.6), size: rand(0.06, 0.09) * radius, alpha: 0.45, heatBias: 0 });
    }
    const rays = spawnCount(70 * rise * intensity, dt, 'ray');
    for (let i = 0; i < rays; i += 1) {
      const angle = -Math.PI + Math.random() * Math.PI;
      const x = cx + Math.cos(angle) * sunRadius;
      const y = sunY + Math.sin(angle) * sunRadius;
      if (y > horizonY) continue;
      const speed = rand(0.5, 0.8) * radius;
      emit({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life: rand(0.35, 0.55), size: rand(0.035, 0.055) * radius, stretch: 3, alpha: 0.4, buoyancy: 0, damping: 0.5, turbulence: 0.1, heatBias: 0.05 });
    }
    return { buoyancy: 0.9, turbulence: 0.35 };
  }

  // =====================================================================
  // 特殊火
  // =====================================================================

  /** 黯火：黑色的火。暗色的火焰緩緩捲曲上升，邊緣透出紫光，偶爾飄出紫色餘燼。 */
  function dark(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    flameBody(env, dt, { rate: 120, spread: 0.1, rise: [0.3, 0.5], life: [0.9, 1.3], size: [0.085, 0.125], alpha: 0.38, heatBias: 0.1, key: 'rim', layered: false });
    flameBody(env, dt, { rate: 110 * B('shadow', 1), spread: 0.08, rise: [0.28, 0.45], life: [0.9, 1.3], size: [0.07, 0.11], alpha: Math.min(0.95, 0.75 * Math.sqrt(B('shadow', 1))), kind: 'shadow', key: 'shadow' });
    if (particles.filter((q) => q.kind === 'mote').length < 10 && spawnCount(1.5, dt, 'mote')) {
      emitMote(env, cx + rand(-0.15, 0.15) * radius, baseY - rand(0.3, 0.6) * radius, { life: [2, 3.5], lift: 0.06, alpha: 0.8, heatBias: 0.15 });
    }
    return { buoyancy: 0.7, turbulence: 0.9, noiseSpeed: 0.6 };
  }

  /** 純正星火：完全對稱、幾乎不受擾動的金色火焰；火心有一顆緩緩脈動的星芒，火星筆直地往上升。 */
  function pureSpark(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    flameBody(env, dt, { rate: 170, spread: 0.065, rise: [0.55, 0.75], life: [0.7, 1], size: [0.06, 0.095], alpha: 0.42, heatBias: 0 });
    const straight = spawnCount(4, dt, 'straight');
    for (let i = 0; i < straight; i += 1) emit({ kind: 'spark', x: cx + rand(-0.05, 0.05) * radius, y: baseY - radius * 0.3, vx: 0, vy: -0.9 * radius, life: rand(1.2, 1.6), size: 0.015 * radius, gravity: 0, alpha: 0.9, heatBias: 0 });
    const pulse = (0.75 + 0.25 * Math.sin(env.seconds * 1.8)) * B('star', 1);
    const turn = env.seconds * 0.15;
    return {
      buoyancy: 1.2,
      turbulence: 0.15,
      damping: 2.4,
      after: (c) => {
        const x = cx;
        const y = baseY - radius * 0.3;
        const scale = base.a;
        const glint = (angle, length, width, alpha) => {
          const ca = Math.cos(angle);
          const sa = Math.sin(angle);
          c.setTransform(scale * ca, scale * sa, -scale * sa, scale * ca, base.e + scale * x, base.f + scale * y);
          c.globalAlpha = alpha;
          c.drawImage(sprites[0], -length, -width, length * 2, width * 2);
        };
        glint(turn, radius * 0.48 * pulse, radius * 0.035, 0.6 * pulse);
        glint(turn + Math.PI / 2, radius * 0.55 * pulse, radius * 0.035, 0.6 * pulse);
        glint(turn + Math.PI / 4, radius * 0.22 * pulse, radius * 0.02, 0.4 * pulse);
        glint(turn - Math.PI / 4, radius * 0.22 * pulse, radius * 0.02, 0.4 * pulse);
        c.setTransform(base);
        coreGlow(c, x, y, radius * 0.14 * pulse, [255, 255, 255], 0.5);
      }
    };
  }

  // ---------- 燧火 ----------
  /**
   * 燧火：一股完整的火。白熱的火心包在溫暖的外焰裡，火根透著燃料剛點著時的藍光，火尖輕輕搖曳。
   * 兩側不時像敲燧石一樣互擊，火星朝火飛去；火星落進火裡，火會猛地竄高、變亮，再慢慢回穩。
   */
  function flint(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    const power = B('strikePower', 1);
    if (!typeState.nextStrike) typeState.nextStrike = env.seconds + 0.5;
    if (env.seconds >= typeState.nextStrike) {
      typeState.strikeAt = env.seconds;
      typeState.nextStrike = env.seconds + 2.4 * B('strikeEvery', 1) * rand(0.85, 1.15);
      cue('flint', { power });
      typeState.strikeY = baseY - radius * rand(0.3, 0.42);
      for (const side of [-1, 1]) {
        const sx = cx + side * radius * 0.5;
        const sy = typeState.strikeY + rand(-0.03, 0.03) * radius;
        const n = Math.round(rand(10, 15) * power);
        for (let i = 0; i < n; i += 1) {
          // 火星朝火的根部飛去，劃出一道往下彎的弧
          emit({ kind: 'spark', x: sx, y: sy, vx: -side * rand(0.7, 1.25) * radius * Math.sqrt(power), vy: -rand(0.05, 0.4) * radius, life: rand(0.38, 0.62), size: rand(0.012, 0.022) * radius, gravity: 1.9, alpha: 1, heatBias: 0 });
        }
      }
    }
    const since = typeState.strikeAt ? env.seconds - typeState.strikeAt : 9;
    const flash = Math.max(0, 1 - since / 0.14);
    const kindle = since < 0.22 ? 0 : Math.min(1, (since - 0.22) / 0.1) * Math.max(0, 1 - (since - 0.32) / 1.2);
    const boost = kindle * power;
    // 火尖輕輕地搖：越往上擺得越多，火根不動
    const sway = Math.sin(env.seconds * 1.25) * 0.55 + Math.sin(env.seconds * 2.7 + 1.1) * 0.25;
    // 外焰：寬、暖、半透明，給火整體的形狀
    flameBody(env, dt, { rate: 92 * (1 + 0.8 * boost), spread: 0.085, y: baseY - radius * 0.02, rise: [0.45, 0.7 + 0.24 * boost], life: [0.72, 1.02], size: [0.08, 0.12], stretch: 2.1, alpha: 0.27, heatBias: 0.26, key: 'flint-outer', layered: false, extra: () => ({ fadeIn: 0.24 }) });
    // 火心：窄而白熱，在外焰裡面
    // 火心從火根上方一點開始燒，下面留給藍色的火根
    flameBody(env, dt, { rate: 58 * (1 + 0.9 * boost), spread: 0.026, y: baseY - radius * 0.08, rise: [0.4, 0.56 + 0.2 * boost], life: [0.4, 0.6], size: [0.045, 0.068], stretch: 2.3, alpha: 0.42, heatBias: 0.03, key: 'flint-core', layered: false, extra: () => ({ fadeIn: 0.3 }) });
    // 火尖偶爾飄起一粒餘燼；剛點著時更多
    if (Math.random() < dt * (1 + 4 * kindle)) {
      burstSparks(env, cx + rand(-0.03, 0.03) * radius, baseY - radius * (0.72 + 0.25 * boost), 1, { speed: [0.14, 0.3], spreadAngle: 0.14, gravity: -0.06, life: [1.1, 1.7], size: [0.01, 0.016] });
    }
    return {
      buoyancy: 1.2,
      turbulence: 0.42,
      wind: (p, e) => sway * e.radius * 0.6 * Math.max(0, (e.baseY - p.y) / e.radius) ** 1.6,
      before: (c) => {
        // 火的暖光暈
        coreGlow(c, cx, baseY - radius * 0.38, radius * (0.55 + 0.12 * boost), env.colors.primary, 0.1 + 0.08 * boost);
        // 火根的藍光：燃料剛點著、燒得最完全的地方
        // 用火本身的暗色往藍色帶，異界等變色時一起變
        const blue = mix(env.colors.dark, [40, 110, 255], 0.75);
        const flick = 0.85 + 0.15 * Math.sin(env.seconds * 7.3);
        coreGlow(c, cx, baseY + radius * 0.03, radius * 0.2, blue, 0.6 * flick);
        // 碗狀的藍色火根：橫向拉寬的柔光，包住火的底部
        c.save();
        c.translate(cx, baseY - radius * 0.005);
        c.scale(1.9, 0.62);
        coreGlow(c, 0, 0, radius * 0.085, mix(blue, [90, 170, 255], 0.45), 0.95 * flick);
        c.restore();
        if (flash > 0) {
          for (const side of [-1, 1]) {
            coreGlow(c, cx + side * radius * 0.5, typeState.strikeY, radius * 0.12, [255, 250, 225], 0.8 * flash);
            coreGlow(c, cx + side * radius * 0.5, typeState.strikeY, radius * 0.035, [255, 255, 255], flash);
          }
        }
        if (kindle > 0) coreGlow(c, cx, baseY - radius * 0.22, radius * 0.34, env.colors.light, 0.26 * Math.min(1.6, boost));
      }
    };
  }

  // ---------- 主流程 ----------
  const TYPES = {
    ember, azure, dream, forest, spark,
    rainbow, frost, thunder, tide,
    heart, echo, 'blue-party': blueParty, dawn,
    dark, 'pure-spark': pureSpark,
    moon, phoenix, sakura, galaxy, aurora, flint
  };
  let lastColors = null;

  /** 變體共用的燒法：從正在燒的火上迸出火星、飄出餘燼、滴下熔滴或露珠、冒出煙。 */
  function variantExtras(env, dt) {
    const { radius } = env;
    const burning = [];
    for (const p of particles) {
      if (FIRE_KINDS.has(p.kind) && p.age / p.life > 0.15 && p.age / p.life < 0.75) burning.push(p);
    }
    if (burning.length < 4) return;
    const pick = () => burning[Math.floor(Math.random() * burning.length)];
    const sparks = spawnCount(B('sparks', 0), dt, 'v-sparks');
    for (let i = 0; i < sparks; i += 1) {
      const p = pick();
      burstSparks(env, p.x, p.y, 1, { speed: [0.5, 1.05], spreadAngle: 0.3, gravity: 1.1, life: [0.5, 0.95] });
    }
    const meteors = spawnCount(B('meteors', 0), dt, 'v-meteors');
    for (let i = 0; i < meteors; i += 1) {
      const p = pick();
      const side = Math.random() < 0.5 ? -1 : 1;
      emit({ kind: 'spark', x: p.x, y: p.y, vx: side * rand(0.7, 1.1) * radius, vy: -rand(0.5, 0.8) * radius, life: rand(0.9, 1.3), size: rand(0.02, 0.03) * radius, gravity: 0.9, alpha: 1, heatBias: 0 });
    }
    const emberCap = B('embers', 0);
    if (emberCap && particles.filter((q) => q.kind === 'mote').length < emberCap + 6 && spawnCount(emberCap * 0.45, dt, 'v-embers')) {
      const p = pick();
      emitMote(env, p.x, p.y, { life: [2.2, 3.6], lift: 0.08, alpha: 0.9, heatBias: 0.12, blink: B('emberBlink', false) });
    }
    const drips = spawnCount(B('drips', 0), dt, 'v-drips');
    for (let i = 0; i < drips; i += 1) {
      const p = pick();
      emit({ kind: 'spark', x: p.x, y: p.y, vx: rand(-0.05, 0.05) * radius, vy: rand(-0.12, 0.02) * radius, life: rand(0.9, 1.3), size: rand(0.022, 0.032) * radius, gravity: 0.95, alpha: 0.95, heatBias: 0.05 });
    }
    const smoke = spawnCount(B('smoke', 0), dt, 'v-smoke');
    for (let i = 0; i < smoke; i += 1) {
      const p = burning.reduce((top, q) => (q.y < top.y ? q : top), pick());
      emit({ kind: 'shadow', x: p.x + rand(-0.04, 0.04) * radius, y: p.y - radius * 0.05, vx: rand(-0.03, 0.03) * radius, vy: -rand(0.18, 0.3) * radius, life: rand(1.4, 2.1), size: rand(0.1, 0.15) * radius, stretch: 1, alpha: 0.32, buoyancy: 0.25, turbulence: 0.7, damping: 1.1 });
    }
  }

  function draw(type, ctx, env) {
    const realNow = env.time;
    if (type !== currentType) {
      particles.length = 0;
      currentType = type;
      lastTime = 0;
      clock = realNow / 1000;
      carries.clear();
      arcs.length = 0;
      sprouts.length = 0;
      typeState = {};
    }
    burn = (env.variant && window.firePassVariantBurn?.(env.variant)) || NEUTRAL;
    // 變體的快慢：時間本身跑得快或慢，火的動作與各種循環一起變
    const tempo = B('tempo', 1);
    const realDt = Math.min(0.08, Math.max(0.001, lastTime ? (realNow - lastTime) / 1000 : 1 / 30));
    lastTime = realNow;
    const dt = realDt * tempo;
    clock += dt;
    env.time = clock * 1000;
    env.seconds = clock;
    env.sway = B('sway', 0) ? B('sway', 0) * Math.sin((clock / B('swayPeriod', 3)) * TAU) : 0;
    lastColors = env.colors;
    ensureSprites(env.colors);

    const base = ctx.getTransform();
    const config = TYPES[type](ctx, base, env, dt) || {};
    if (burn !== NEUTRAL) variantExtras(env, dt);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.setTransform(base);
    config.before?.(ctx, base);

    // 火焰底部的熱光：亮度跟著火一起微微閃動
    const flicker = 0.86 + 0.14 * (0.6 * Math.sin(env.seconds * 9.1) * Math.sin(env.seconds * 3.7 + 1.3) + 0.4 * Math.sin(env.seconds * 14.3 + 0.7));
    const glow = ctx.createRadialGradient(env.cx, env.baseY - env.radius * 0.2, 0, env.cx, env.baseY - env.radius * 0.2, env.radius * 0.6);
    glow.addColorStop(0, rgba(env.colors.primary, 0.22 * flicker));
    glow.addColorStop(1, rgba(env.colors.primary, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(env.cx - env.radius, env.cy - env.radius, env.radius * 2, env.radius * 2);
    if (env.floor) {
      // 地面火光：火照亮它腳下的那一小片地方（橫向拉寬的柔光）
      const { x, y, width } = env.floor;
      ctx.save();
      ctx.translate(x, y + env.radius * 0.015);
      ctx.scale(1, 0.24);
      const reach = env.radius * Math.max(0.3, Math.min(0.55, 0.26 + width * 1.6));
      coreGlow(ctx, 0, 0, reach, env.colors.primary, 0.2 * flicker);
      coreGlow(ctx, 0, 0, reach * 0.45, env.colors.light, 0.16 * flicker);
      ctx.restore();
    }

    for (let index = particles.length - 1; index >= 0; index -= 1) {
      const p = particles[index];
      let alive;
      if (p.kind === 'petal') alive = stepPetal(p, dt, env);
      else if (p.kind === 'vortex') alive = stepVortex(p, dt, env);
      else if (p.kind === 'star') alive = stepStar(p, dt);
      else if (p.kind === 'spark') alive = stepSpark(p, dt, env);
      else if (p.kind === 'mote') alive = stepMote(p, dt, env);
      else if (p.kind === 'crystal') alive = stepCrystal(p, dt, env);
      else alive = stepFire(p, dt, env, config);
      if (!alive) particles.splice(index, 1);
    }

    // 1. 發光的火（疊加）
    for (const p of particles) {
      const t = p.age / p.life;
      if (p.kind === 'fire' || p.kind === 'vortex' || p.kind === 'spark') drawSpriteParticle(ctx, base, p, t);
      else if (p.kind === 'prism') {
        const hue = ((((env.baseY - p.y) / (env.radius * 1.3)) * 0.85 + env.seconds * 0.12 * B('spectrum', 1)) % 1 + 1) % 1;
        drawSpriteParticle(ctx, base, p, t, rainbowSprites[Math.floor(hue * rainbowSprites.length) % rainbowSprites.length]);
      } else if (p.kind === 'mote') drawMote(ctx, base, p, t);
    }
    // 2. 黯火的暗色火焰（一般疊色，才能真的變暗）
    if (particles.some((p) => p.kind === 'shadow')) {
      ctx.globalCompositeOperation = 'source-over';
      for (const p of particles) {
        if (p.kind === 'shadow') drawSpriteParticle(ctx, base, p, p.age / p.life, shadowSprite);
      }
      ctx.globalCompositeOperation = 'lighter';
    }
    // 3. 浮在火上的花瓣、星點、冰晶與電弧
    for (const p of particles) {
      const t = p.age / p.life;
      if (p.kind === 'petal') drawPetalEmber(ctx, base, p, t);
      else if (p.kind === 'star') drawStar(ctx, base, p, t);
      else if (p.kind === 'crystal') drawCrystal(ctx, base, p, t);
    }
    if (arcs.length) drawArcs(ctx, base, dt);
    ctx.setTransform(base);
    config.after?.(ctx, base);
    ctx.setTransform(base);
    ctx.restore();
  }

  window.firePassThemedFire = {
    has: (type) => Object.prototype.hasOwnProperty.call(TYPES, type),
    stats() {
      const kinds = {};
      for (const p of particles) kinds[p.kind] = (kinds[p.kind] || 0) + 1;
      return { type: currentType, total: particles.length, kinds, arcs: arcs.length, sprouts: sprouts.length, state: { ...typeState } };
    },
    draw,
    reset() {
      particles.length = 0;
      currentType = '';
    }
  };
})();

window.__deployMarker = 'A';

window.__deployMarker = 'A';

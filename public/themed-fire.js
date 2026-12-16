'use strict';

// 新火焰的「燃燒方式」：不是在火上加裝飾，而是火本身用不同的方式燃燒。
// 以粒子模擬真實火焰：熱氣上升（浮力）、亂流、由白熱逐漸冷卻成暗色再消散。
//   月輪火：火沿著月牙狀的火緣燃燒，慢慢盈滿成滿月再虧缺回餘燼。
//   鳳翼火：中央火柱加上兩片會拍動的火翼；每隔一段時間燒成餘燼再猛然復燃（涅槃）。
//   櫻吹雪火：火被一陣陣的風吹彎，火尖剝落成花瓣形狀的餘燼，邊飄邊冷卻。
//   星河火：火旋風，火焰繞著中心越轉越快，從頂端甩出星點般的火花。
//   極光火：火向上燒成一片片垂直的火幕，摺痕左右流動、顏色橫向漸變。
// 由 persistent-flame.js 在同一個畫布上呼叫，因此變體濾鏡、融合火顏色與 App 圖示都保持一致。

(() => {
  if (window.firePassThemedFire) return;

  const TAU = Math.PI * 2;
  const MAX_PARTICLES = 420;
  const SPRITE_SIZE = 64;
  const RAMP_STEPS = 10;

  const particles = [];
  let currentType = '';
  let lastTime = 0;
  let spriteKey = '';
  let sprites = [];
  let carry = 0; // 小數的粒子生成量累積到下一幀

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

  function makeSprite(rgb) {
    const canvas = document.createElement('canvas');
    canvas.width = SPRITE_SIZE;
    canvas.height = SPRITE_SIZE;
    const context = canvas.getContext('2d');
    const half = SPRITE_SIZE / 2;
    const gradient = context.createRadialGradient(half, half, 0, half, half, half);
    gradient.addColorStop(0, rgba(rgb, 0.9));
    gradient.addColorStop(0.28, rgba(rgb, 0.48));
    gradient.addColorStop(0.62, rgba(rgb, 0.11));
    gradient.addColorStop(1, rgba(rgb, 0));
    context.fillStyle = gradient;
    context.fillRect(0, 0, SPRITE_SIZE, SPRITE_SIZE);
    return canvas;
  }

  function ensureSprites(colors) {
    const key = [colors.light, colors.primary, colors.secondary, colors.dark].map((rgb) => rgb.map((v) => v | 0).join(',')).join('|');
    if (key === spriteKey) return;
    spriteKey = key;
    sprites = buildRamp(colors).map(makeSprite);
  }

  // ---------- 粒子系統 ----------
  function noise(x, y, t) {
    return Math.sin(x * 0.061 + t * 1.7) * Math.cos(y * 0.047 - t * 1.1) + 0.5 * Math.sin((x + y) * 0.093 + t * 2.6);
  }

  function emit(particle) {
    if (particles.length >= MAX_PARTICLES) return;
    particles.push({ age: 0, stretch: 1, heatBias: 0, alpha: 0.5, kind: 'fire', ...particle });
  }

  /** 本幀要生成幾顆（依每秒數量換算，保留小數到下一幀）。 */
  function spawnCount(perSecond, dt) {
    carry += perSecond * dt;
    const count = Math.floor(carry);
    carry -= count;
    return count;
  }

  const rand = (min, max) => min + Math.random() * (max - min);

  function drawSpriteParticle(ctx, base, p, t) {
    const heat = Math.min(1, 0.1 + t * 0.95 + p.heatBias);
    const sprite = sprites[Math.min(RAMP_STEPS - 1, Math.floor(heat * (RAMP_STEPS - 1)))];
    const fadeIn = Math.min(1, t / 0.08);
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
    const wind = config.wind ? config.wind(p, env) : 0;
    const turbulence = noise(p.x, p.y, env.seconds) * (config.turbulence ?? 0.9) * env.radius;
    p.vx += (turbulence + wind) * dt;
    p.vy -= (config.buoyancy ?? 1.2) * env.radius * dt;
    const damping = Math.exp(-(config.damping ?? 1.6) * dt);
    p.vx *= damping;
    p.vy *= Math.exp(-0.4 * dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    return true;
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
    const reach = phase < 0.5 ? ease(phase * 2) : 1 - ease((phase - 0.5) * 2);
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
      intensity = 0.15 + 2.2 * burst;
    }
    const flap = Math.sin((env.time / 1500) * TAU);

    // 中央火柱
    const bodyCount = spawnCount(135 * intensity, dt);
    for (let i = 0; i < bodyCount; i += 1) {
      emit({ x: cx + rand(-0.11, 0.11) * radius, y: baseY - rand(0, 0.06) * radius, vx: rand(-0.05, 0.05) * radius, vy: -rand(0.4, 0.7) * radius, life: rand(0.55, 0.95), size: rand(0.065, 0.11) * radius * (1 + burst * 0.5), stretch: 1.8, heatBias: intensity < 0.5 ? 0.35 : 0.05, alpha: 0.42 });
    }
    // 兩片火翼：沿著翼骨生成，向外上方燒出羽毛般的長火舌；下拍時火最旺。
    const wingLift = 0.35 + 0.45 * flap;
    const wingPower = (0.55 + 0.45 * Math.max(0, -Math.cos((env.time / 1500) * TAU))) * Math.min(1.6, intensity);
    for (const side of [-1, 1]) {
      const wingCount = spawnCount(110 * wingPower, dt);
      for (let i = 0; i < wingCount; i += 1) {
        const u = Math.random() ** 0.8;
        const rootX = cx + side * radius * 0.06;
        const rootY = baseY - radius * 0.42;
        const x = rootX + side * u * radius * 0.66;
        const y = rootY - u * radius * (0.18 + wingLift * 0.34) + u * u * radius * 0.22;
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
    const gust = Math.sin(env.time * 0.00072) * 0.6 + Math.sin(env.time * 0.0019 + 1.3) * 0.32;
    env.gust = gust;
    const count = spawnCount(150, dt);
    for (let i = 0; i < count; i += 1) {
      emit({ x: cx + rand(-0.11, 0.11) * radius, y: baseY - rand(0, 0.05) * radius, vx: rand(-0.04, 0.04) * radius, vy: -rand(0.45, 0.75) * radius, life: rand(0.8, 1.2), size: rand(0.075, 0.12) * radius, stretch: 2, alpha: 0.22, heatBias: 0.42 });
    }
    // 火尖剝落成花瓣狀的餘燼
    for (const p of particles) {
      if (p.kind !== 'fire' || p.petalChecked) continue;
      const t = p.age / p.life;
      if (t > 0.5) {
        p.petalChecked = true;
        if (Math.random() < 0.12 && particles.filter((q) => q.kind === 'petal').length < 40) {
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
    env.spin = spin;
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
    const funnel = radius * 0.34 * p.radial * (1 - Math.min(1, p.height) * 0.5) * (1 + 0.15 * Math.sin(p.height * 9 + env.seconds * 3));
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
  function aurora(ctx, base, env, dt) {
    const { cx, baseY, radius } = env;
    const span = radius * 0.62;
    const count = spawnCount(230, dt);
    for (let i = 0; i < count; i += 1) {
      const u = Math.random();
      const x0 = cx - span + u * span * 2;
      // 一道道亮帶沿著火幕橫向移動
      const ray = 0.5 + 0.5 * Math.sin(u * 17 - env.seconds * 2.2) * Math.sin(u * 5.3 + env.seconds * 0.7);
      if (Math.random() > 0.25 + ray * 0.75) continue;
      const edge = Math.sin(u * Math.PI) ** 0.6;
      emit({ kind: 'curtain', u, x: x0, y: baseY - rand(0, 0.06) * radius, x0, vx: 0, vy: -radius * rand(0.75, 1.05) * (0.7 + edge * 0.5), life: rand(0.75, 1.15) * (0.6 + edge * 0.5), size: rand(0.06, 0.09) * radius, stretch: 3.2, heatBias: 0, hueU: u });
    }
    return null;
  }

  function stepCurtain(p, dt, env) {
    p.age += dt;
    const t = p.age / p.life;
    if (t >= 1) return false;
    const { radius } = env;
    p.vy -= radius * 0.25 * dt;
    p.y += p.vy * dt;
    const height = Math.max(0, (env.baseY - p.y) / radius);
    // 火幕的摺痕：隨高度與時間左右擺動
    const fold = Math.sin(p.x0 * 0.045 + env.seconds * 1.1) * radius * 0.07 + Math.sin(height * 3.2 + env.seconds * 1.7 + p.u * 6) * radius * 0.055 * height;
    const prevX = p.x;
    p.x = p.x0 + fold;
    p.vx = (p.x - prevX) / Math.max(dt, 0.001);
    return true;
  }

  function drawCurtain(ctx, base, p, t) {
    // 顏色依火幕橫向位置漸變（兩端偏次色、中間偏亮色），越往上越淡
    const across = Math.abs(p.hueU - 0.5) * 2;
    const heat = Math.min(1, 0.12 + across * 0.55 + t * 0.35);
    const sprite = sprites[Math.min(RAMP_STEPS - 1, Math.floor(heat * (RAMP_STEPS - 1)))];
    const alpha = Math.min(1, t / 0.1) * (1 - t) ** 1.4 * 0.85;
    const scale = base.a;
    const k = p.stretch;
    ctx.globalAlpha = alpha;
    ctx.setTransform(scale, 0, 0, scale * k, base.e + scale * p.x, base.f + scale * p.y);
    ctx.drawImage(sprite, -p.size, -p.size, p.size * 2, p.size * 2);
  }

  // ---------- 主流程 ----------
  const TYPES = { moon, phoenix, sakura, galaxy, aurora };
  let lastColors = null;

  function draw(type, ctx, env) {
    if (type !== currentType) {
      particles.length = 0;
      currentType = type;
      lastTime = 0;
      carry = 0;
    }
    const now = env.time;
    const dt = Math.min(0.08, Math.max(0.001, lastTime ? (now - lastTime) / 1000 : 1 / 30));
    lastTime = now;
    env.seconds = now / 1000;
    lastColors = env.colors;
    ensureSprites(env.colors);

    const base = ctx.getTransform();
    const config = TYPES[type](ctx, base, env, dt);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 火焰底部的熱光
    const glow = ctx.createRadialGradient(env.cx, env.baseY - env.radius * 0.2, 0, env.cx, env.baseY - env.radius * 0.2, env.radius * 0.6);
    glow.addColorStop(0, rgba(env.colors.primary, 0.22));
    glow.addColorStop(1, rgba(env.colors.primary, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(env.cx - env.radius, env.cy - env.radius, env.radius * 2, env.radius * 2);

    for (let index = particles.length - 1; index >= 0; index -= 1) {
      const p = particles[index];
      let alive;
      if (p.kind === 'petal') alive = stepPetal(p, dt, env);
      else if (p.kind === 'vortex') alive = stepVortex(p, dt, env);
      else if (p.kind === 'star') alive = stepStar(p, dt);
      else if (p.kind === 'curtain') alive = stepCurtain(p, dt, env);
      else alive = stepFire(p, dt, env, config || {});
      if (!alive) particles.splice(index, 1);
    }

    // 先畫火焰，再畫花瓣與星點，讓它們浮在火的上層
    for (const p of particles) {
      const t = p.age / p.life;
      if (p.kind === 'curtain') drawCurtain(ctx, base, p, t);
      else if (p.kind === 'fire' || p.kind === 'vortex') drawSpriteParticle(ctx, base, p, t);
    }
    for (const p of particles) {
      const t = p.age / p.life;
      if (p.kind === 'petal') drawPetalEmber(ctx, base, p, t);
      else if (p.kind === 'star') drawStar(ctx, base, p, t);
    }
    ctx.setTransform(base);
    ctx.restore();
  }

  window.firePassThemedFire = {
    has: (type) => Object.prototype.hasOwnProperty.call(TYPES, type),
    draw,
    reset() {
      particles.length = 0;
      currentType = '';
    }
  };
})();

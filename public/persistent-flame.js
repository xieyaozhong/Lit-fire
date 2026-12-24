'use strict';

// 火環裡的畫布：把火畫進環裡，並讓火光照在鐵環上。
//
//   火由 fluid-fire.js（流體引擎）來燒；不支援 WebGL2、或真的跑不動的裝置，退回 themed-fire.js 的畫法。
//   沒有火的時候畫一盆暗紅的炭；敲擊、凝火、熄滅時的樣子，由 fire-ring.js 與 fire-rite.js 透過 firePassHearth 控制。
//   手機傾斜時火仍然往上燒；手指劃過火，火會被撥開。
//   畫質會跟著每一格花的時間自動調整；環不在畫面上、或切到背景時就停下來。
(() => {
  const button = document.getElementById('ignitionButton');
  const stage = document.getElementById('ignitionStage');
  if (!button || !stage) return;

  const canvas = document.createElement('canvas');
  canvas.id = 'persistentFlameCanvas';
  canvas.setAttribute('aria-hidden', 'true');
  button.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const ringLight = button.querySelector('.ignition-core');

  const frames = window.firePassFrames || { request: window.requestAnimationFrame.bind(window) };
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  // iPhone、iPad 回報的重力方向和規格相反。不能用「有沒有 requestPermission」來分：新版 Chrome 也有
  const isIos = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const fluid = () => window.firePassFluidFire;
  let forced = '';
  try {
    forced = localStorage.getItem('firePassEngine') || ''; // 測試用：fluid 或 classic
  } catch {
    forced = '';
  }

  // 其他模組用來指揮這盆火
  const hearth = {
    gather: 0, // 凝火：0–1
    gain: 1, // 火勢（按住熄滅時往下掉）
    marks: [], // 火印的角度（弧度，十二點鐘方向起、順時針）
    engine: '',
    /** 敲一下炭。 */
    tap(strength = 1) {
      flash = Math.min(1, flash + 0.5 * strength);
      stoke = Math.min(1, stoke + 0.55 * strength);
      wake = performance.now() + 3000;
      if (hearth.engine === 'fluid') fluid().tap(strength);
    },
    /** 儀式：ignite 點著、arrive 接到、leave 傳出、fuse 交融；ringIn、ringOut、ringFuse、ringSpark 是火環疊著火環。 */
    play(name, detail) {
      flash = 1;
      wake = performance.now() + 3000;
      if (name.startsWith('ring')) ringing = performance.now() + 1250; // 火在鐵環上跑：整圈鐵燒得通紅
      if (hearth.engine === 'fluid') fluid().event(name, detail);
    },
    get fps() { return pace.average ? 1000 / pace.average : 0; },
    get quality() { return fluid()?.quality ?? 1; }
  };
  window.firePassHearth = hearth;

  let flash = 0;
  let ringing = 0;
  let stoke = 0;
  let wake = 0;
  let glow = 0;

  // ---------- 尺寸 ----------
  let size = 1;
  let dpr = 1;
  function resize() {
    size = Math.max(40, button.clientWidth * 1.04);
    dpr = Math.min(window.devicePixelRatio || 1, hearth.engine === 'classic' ? 2 : 2.5); // 原本的畫法吃 CPU，不必那麼細
    const pixels = Math.round(size * dpr);
    if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(button);
  window.addEventListener('resize', resize, { passive: true });
  resize();

  let onScreen = true;
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver((entries) => {
      onScreen = entries[entries.length - 1].isIntersecting;
    }, { rootMargin: '40px' }).observe(button);
  }

  // ---------- 顏色 ----------
  function parseColor(value, fallback) {
    const match = String(value || '').trim().match(/^#([0-9a-f]{6})$/i);
    if (!match) return fallback;
    const n = Number.parseInt(match[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const shades = (primary, secondary) => ({
    primary, secondary,
    light: primary.map((value) => Math.min(255, value + 80)),
    dark: secondary.map((value) => Math.max(0, value - 45))
  });
  const EMBER = shades([255, 154, 72], [255, 78, 53]);
  let colors = EMBER;
  let pair = null; // 融合火的兩把火
  let colorsAt = 0;
  function readColors() {
    // --flame-* 直接寫在按鈕的 style 上，不必重算整頁的樣式
    const primary = parseColor(button.style.getPropertyValue('--flame-primary'), null);
    const secondary = parseColor(button.style.getPropertyValue('--flame-secondary'), null);
    colors = primary && secondary ? shades(primary, secondary) : EMBER;
  }
  window.addEventListener('firepass:flame', (event) => {
    const materials = event.detail?.flame?.fusion?.materials;
    pair = null;
    if (Array.isArray(materials) && materials.length === 2) {
      const [a, b] = materials.map((item) => {
        const primary = parseColor(item?.colors?.[1] || item?.colors?.[0], null);
        const secondary = parseColor(item?.colors?.[2] || item?.colors?.[1], null);
        return primary && secondary ? shades(primary, secondary) : null;
      });
      if (a && b) pair = [a, b];
    }
  });

  // 融合火：鐵環一半映著一把火、一半映著另一把；兩把火互換位置時，光跟著慢慢轉過去
  let turned = '';
  let shownPair = null;
  function lightPair(time, on) {
    if (!on) {
      if (!shownPair) return;
      shownPair = null;
      ringLight.classList.remove('paired');
      return;
    }
    if (shownPair !== pair) {
      shownPair = pair;
      ringLight.style.setProperty('--lit-a', pair[0].primary.join(', '));
      ringLight.style.setProperty('--lit-b', pair[1].primary.join(', '));
      ringLight.classList.add('paired');
    }
    const turn = `${Math.round((reduceMotion ? 0 : window.firePassFusionCycle?.phase(time) ?? 0) * 36) * 5}deg`; // 五度一格就夠順，不必每一格重畫鐵環
    if (turn !== turned) ringLight.style.setProperty('--turn', (turned = turn));
  }

  // ---------- 傾斜：火往真正的上方燒 ----------
  const up = [0, 1];
  let lean = 0;
  window.addEventListener('devicemotion', (event) => {
    const g = event.accelerationIncludingGravity;
    if (!g || g.x == null || g.y == null) return;
    const sign = isIos ? -1 : 1;
    const flat = clamp(Math.hypot(g.x, g.y) / 9.8, 0, 1); // 平放在桌上時不傾
    const angle = clamp(Math.atan2(g.x * sign, Math.max(0.5, g.y * sign)) * flat, -0.8, 0.8);
    lean += (angle - lean) * 0.18;
  }, { passive: true });

  // ---------- 手指撥火 ----------
  let pokes = [];
  let finger = null;
  stage.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width;
    const y = 1 - (event.clientY - rect.top) / rect.height;
    const now = performance.now();
    if (finger && finger.id === event.pointerId && now - finger.at < 120 && now > finger.at) {
      const dt = Math.max(0.008, (now - finger.at) / 1000);
      const vx = clamp((x - finger.x) / dt, -3, 3);
      const vy = clamp((y - finger.y) / dt, -3, 3);
      if (Math.hypot(vx, vy) > 0.05) pokes.push({ x, y, vx: vx * 0.22, vy: vy * 0.22, r: 0.085 });
      if (pokes.length > 3) pokes.shift();
    }
    finger = { id: event.pointerId, x, y, at: now };
  }, { passive: true });

  // ---------- 畫質跟著速度調整 ----------
  const pace = { average: 0, until: 0, trial: null, slow: 0, heldUntil: 0, misses: 0 };
  function adapt(now, gap) {
    if (gap > 260) return; // 剛切回來
    pace.average = pace.average ? pace.average * 0.93 + gap * 0.07 : gap;
    if (now < pace.until || forced) return;
    const engine = fluid();
    if (pace.trial) {
      // 調低畫質卻沒有變快：是螢幕更新率（例如省電模式的 30 格）的限制，把畫質還回去
      if (pace.average > pace.trial.before * 0.92) {
        engine.quality = pace.trial.quality;
        pace.misses += 1;
        pace.heldUntil = pace.misses > 1 ? Infinity : now + 45000;
      }
      pace.trial = null;
      pace.until = now + 1500;
      return;
    }
    if (pace.average > 22 && engine.quality > 0.45 && now > pace.heldUntil) {
      pace.trial = { before: pace.average, quality: engine.quality };
      engine.quality -= 0.2;
      pace.until = now + 1600;
    } else if (pace.average < 17.6 && engine.quality < 1 && now > pace.heldUntil) {
      engine.quality += 0.1;
      pace.until = now + 5000;
    }
    // 每秒不到 14 格，而且一直這樣：這支裝置沒有能用的 GPU，改用原本的畫法
    pace.slow = pace.average > 72 ? pace.slow + gap : 0;
    if (pace.slow > 4000) {
      hearth.engine = 'classic';
      fluid().reset();
      resize();
    }
  }

  // ---------- 每一格 ----------
  function noise(t) {
    return 0.5 * Math.sin(t * 8.3) * Math.sin(t * 3.1 + 1.3) + 0.3 * Math.sin(t * 13.7 + 0.7) + 0.2 * Math.sin(t * 21.3 + 2.1);
  }
  // 原本的畫法沒有的火，用燒法最像的那一種代替（顏色還是自己的）
  const LIKE = { wildfire: 'azure', wisp: 'dream', whirl: 'phoenix', iron: 'spark', sparkler: 'spark', lotus: 'heart', lantern: 'moon' };
  function classicCoals(cx, cy, r, t) {
    const heat = 0.3 + 0.08 * Math.sin(t * 1.3) + 0.5 * Math.max(stoke, hearth.gather);
    const g = ctx.createRadialGradient(cx, cy + r * 0.92, 0, cx, cy + r * 0.92, r * 0.95);
    g.addColorStop(0, `rgba(255,150,70,${0.75 * heat})`);
    g.addColorStop(0.35, `rgba(200,58,24,${0.4 * heat})`);
    g.addColorStop(1, 'rgba(90,14,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }

  let last = 0;
  let lastLit = false;
  function frame(time) {
    frames.request(frame);
    if (document.hidden || !onScreen || !hearth.engine) {
      last = 0;
      return;
    }
    const asleep = document.body.classList.contains('asleep') || document.body.classList.contains('waking');
    const lit = button.classList.contains('lit') && !asleep; // 還沒醒的火只是一盆有顏色的炭
    if (lit !== lastLit) {
      lastLit = lit;
      wake = time + 5200;
      colorsAt = 0;
    }
    const busy = lit || time < wake || hearth.gather > 0 || stoke > 0.02;
    const gap = last ? time - last : 0;
    // 冷的炭不需要每秒 60 格；原本的畫法吃 CPU，維持 30 格
    if (gap && gap < (busy ? (reduceMotion ? 40 : hearth.engine === 'classic' ? 30 : 7) : 44)) return;
    last = time;
    if (gap && busy && !reduceMotion && hearth.engine === 'fluid') adapt(time, gap);
    const dt = Math.min(0.05, (gap || 16) / 1000);
    const t = time / 1000;

    if (time - colorsAt > 120) {
      readColors();
      colorsAt = time;
    }
    flash = time < ringing ? Math.max(0.9, flash) : flash * Math.exp(-dt * 5);
    stoke *= Math.exp(-dt * 2.2);
    // 照在鐵環上的火光
    glow += ((lit ? 0.35 + 0.65 * hearth.gain : 0.5 + 0.12 * Math.sin(t * 1.25) + 0.4 * hearth.gather) - glow) * (1 - Math.exp(-dt * (lit ? 3.2 : 1.6)));
    const flicker = reduceMotion ? 0.9 : 0.86 + 0.14 * noise(t);
    lightPair(time, lit && Boolean(pair));
    ringLight.style.opacity = String(clamp(glow * flicker + flash * 0.5 + stoke * 0.12, 0, 1).toFixed(3));

    up[0] = Math.sin(lean);
    up[1] = Math.cos(lean);
    const radius = size / 2.6;
    const cx = size / 2;
    const cy = size / 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    const env = {
      cx, cy, radius, baseY: cy + radius * 0.6, width: size, height: size, dpr, time, up,
      variant: button.dataset.flameVariant || '', pokes
    };
    const type = button.dataset.flameType;
    const engine = fluid();
    if (hearth.engine === 'fluid' && engine.supported) {
      if (lit) {
        const swap = pair ? window.firePassFusionCycle?.phase(time) ?? 0 : 0;
        engine.draw(engine.has(type) ? type : 'spark', ctx, {
          ...env, gain: hearth.gain, colors: pair ? pair[0] : colors, colorsB: pair ? pair[1] : null, duoFlip: swap > 0.5, duoTurn: swap * Math.PI
        });
      } else {
        engine.idle(ctx, { ...env, gather: hearth.gather, marks: hearth.marks, stoke, colors: asleep ? colors : null });
      }
      pokes = [];
      return;
    }
    // 原本的畫法（不支援流體引擎，或 WebGL 暫時被系統收走）
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();
    if (lit && window.firePassThemedFire) {
      ctx.globalAlpha = 0.3 + 0.7 * hearth.gain;
      window.firePassThemedFire.draw(window.firePassThemedFire.has(type) ? type : LIKE[type] || 'spark', ctx, { ...env, colors });
    } else {
      classicCoals(cx, cy, radius, t);
    }
    ctx.restore();
  }

  new MutationObserver(() => {
    if (!button.classList.contains('lit')) window.firePassThemedFire?.reset();
    colorsAt = 0;
  }).observe(button, { attributes: true, attributeFilter: ['class', 'data-flame-type', 'data-flame-variant'] });

  // 畫面先出來，再準備引擎（編譯著色器要一點時間）；場景用的著色器趁空檔一個一個編
  window.setTimeout(() => {
    const engine = fluid();
    hearth.engine = forced !== 'classic' && engine?.supported ? 'fluid' : 'classic';
    document.documentElement.dataset.fire = hearth.engine;
    resize();
    if (hearth.engine !== 'fluid') return;
    const idle = window.requestIdleCallback || ((run) => window.setTimeout(run, 300));
    const warm = () => {
      if (hearth.engine === 'fluid' && engine.prepare()) window.setTimeout(() => idle(warm), 260);
    };
    window.setTimeout(() => idle(warm), 1800);
  }, 60);
  frames.request(frame);
})();

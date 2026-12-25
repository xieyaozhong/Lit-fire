// 二十一種火怎麼燒（流體版）。
//
// 每種火只決定三件事：火種放在哪裡、往哪裡推、那陣空氣有什麼脾氣（浮力、渦流、冷卻…）；
// 真正的火舌、捲曲、斷開、冒煙，都是 fire-sim.js 算出來的。變體（flame-variant-system.js 的 burn）改的也是這些。
//
// 座標：火環半徑＝1，原點在火根，y 向上；火環中心在 (0, 0.6)。
(() => {
  const SPAN = 2.6; // 畫布寬度是火環半徑的幾倍
  const CENTER = 0.6;
  const TAU = Math.PI * 2;
  const rand = (min, max) => min + Math.random() * (max - min);
  const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
  const mix = (a, b, t) => a.map((channel, i) => channel + (b[i] - channel) * t);
  const rgba = (rgb, alpha) => `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${alpha})`;
  const toU = (x) => 0.5 + x / SPAN;
  const toV = (y) => 0.5 + (y - CENTER) / SPAN;

  // 平滑的一維雜訊（0–1）：火的明暗、強弱都用它，不會規律
  const chance = (i) => {
    const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const wave = (x) => {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return chance(i) * (1 - u) + chance(i + 1) * u;
  };

  // 心形：沿著邊等距取點（直接用角度取，尖端會擠成一團）
  const HEART = (() => {
    const raw = Array.from({ length: 721 }, (_, i) => {
      const a = (i / 720) * TAU;
      return [Math.sin(a) ** 3, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 17];
    });
    const lengths = [0];
    for (let i = 1; i < raw.length; i += 1) lengths.push(lengths[i - 1] + Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]));
    const total = lengths[lengths.length - 1];
    let at = 0;
    return Array.from({ length: 128 }, (_, i) => {
      while (lengths[at] < (i / 128) * total) at += 1;
      return raw[at];
    });
  })();

  // ---------- 狀態 ----------
  let sim = null;
  let tried = false;
  let type = '';
  let state = {};
  let burn = {};
  const B = (key, fallback) => burn[key] ?? fallback;
  let T = 0; // 依變體快慢調整過的時間
  let DT = 0;
  let REAL = 1 / 60; // 真正過了多久（不管火燒得快慢）
  let last = 0;
  let power = 1; // 點著、傳火時整把火的旺盛程度
  let vigor = 1; // 同一件事，但是慢慢跟上：決定大小、水位這些形狀，才不會一瞬間跳出來
  let tilt = [0, 1]; // 真正的上方在畫面的哪個方向
  let duo = 0; // 融合火：兩種顏色在火裡繞
  let paired = false; // 上一格是不是融合火
  let alone = null; // 還沒融合時的顏色
  let pokes = [];
  let puffs = []; // 一陣一陣的小爆燃
  let ember = 0.85; // 炭有多紅
  let cold = 1; // 炭上的灰
  let bedShow = 1;
  let warmUntil = 0; // 還有餘火要算到什麼時候
  let smoulder = 0; // 剛熄：還會冒一會兒煙（秒）
  const carries = new Map();
  const events = [];

  let lostAt = 0;
  let rebuilds = 0;
  function getSim() {
    // 手機在背景太久，系統會把 WebGL 收走，有時不會還。等兩秒還沒回來就重新開一個
    if (sim && !sim.ok) {
      const now = performance.now();
      lostAt ||= now;
      if (now - lostAt > 2000 && rebuilds < 4 && !document.hidden) {
        rebuilds += 1;
        tried = false;
        lostAt = 0;
      }
    } else {
      lostAt = 0;
    }
    if (!tried) {
      tried = true;
      try {
        sim = window.firePassFireSim?.create() || null;
      } catch {
        sim = null;
      }
    }
    return sim && sim.ok ? sim : null;
  }

  const cue = (name, detail) => {
    try {
      window.firePassSound?.cue(name, detail);
    } catch {
      // 音效失敗不影響火焰
    }
  };

  /** 每秒幾次 → 這一格幾次（小數留到下一格）。 */
  function count(perSecond, key) {
    const value = (carries.get(key) || 0) + Math.max(0, perSecond) * DT;
    const n = Math.floor(value);
    carries.set(key, value - n);
    return Math.min(n, 60);
  }

  // ---------- 火種與火星 ----------
  // 融合火：從火根燒起來的火，兩種顏色並排、慢慢互換位置，任何時候都看得到兩把火；
  // 有形狀的火（心、月、鳳…）則是一條分界線繞著它轉
  const NARROW = new Set(['flint', 'pure-spark', 'frost', 'echo']);
  const SHAPED = new Set(['tide', 'aurora', 'moon', 'galaxy', 'dawn', 'heart', 'phoenix']);
  const EDGED = new Set(['heart', 'moon']); // 最前面一圈穩穩的邊是一把火，往上竄的火舌是另一把
  function blend(x, y) {
    const stray = (wave(T * 0.9 + x * 4) - 0.5) * 0.7;
    if (SHAPED.has(type)) return clamp(0.5 + x * Math.cos(T * 1.15) * 3.4 + (y - 0.25) * Math.sin(T * 1.15) * 2.2 + stray);
    return clamp(0.5 + 1.3 * Math.sin(x * (NARROW.has(type) ? 17 : 6.8) - T * 1.1) + stray);
  }
  /**
   * 灑一顆火種。layer 是放在前後四層的哪一層（0 最後面、3 最前面）；
   * 不指定的話依位置分給相鄰的兩層，沿著形狀慢慢換手，像幾股火互相編在一起。
   */
  function put(x, y, size, heat, vx = 0, vy = 0, tint = null, layer = -1) {
    const amount = heat * power;
    const color = (t) => (duo ? (duo === 2 ? 1 - t : t) : 0);
    const add = (part, to, t) => sim.add(toU(x), toV(y), (size * B('size', 1)) / SPAN, part, vx / SPAN, vy / SPAN, color(t), to);
    if (layer >= 0) {
      add(amount, layer, tint ?? layer & 1); // 融合火：一層一種顏色，前後交錯
      return;
    }
    const a = x * 3.6 + y * 2.4 + T * 0.7;
    const [c, d] = [Math.cos(a), Math.sin(a)];
    const t = duo ? tint ?? (EDGED.has(type) ? 0 : blend(x, y)) : 0;
    add(amount * c * c, c > 0 ? 0 : 2, t);
    add(amount * d * d, d > 0 ? 1 : 3, t);
  }
  /** 火星。kind：0 火星、1 餘燼、2 會閃的餘燼。 */
  function fly(x, y, vx, vy, life, size, kind = 0, cool = 0) {
    sim.spark(toU(x), toV(y), vx / SPAN, vy / SPAN, life, size / SPAN, kind, cool);
  }
  function burst(x, y, n, { speed = [0.7, 1.7], fan = 0.5, aim = Math.PI / 2, life = [0.5, 1], size = [0.012, 0.022], kind = 0, cool = 0 } = {}) {
    for (let i = 0; i < n; i += 1) {
      const angle = aim + rand(-1, 1) * fan * Math.PI;
      const v = rand(speed[0], speed[1]);
      fly(x, y, Math.cos(angle) * v, Math.sin(angle) * v, rand(life[0], life[1]), rand(size[0], size[1]), kind, cool);
    }
  }
  /** 餘燼從火裡浮起來，跟著熱氣流走。 */
  function embers(rate, { w = 0.2, y = [0.1, 0.5], life = [1.8, 3.4], kind = 1, size = [0.009, 0.017], up = 0.5 } = {}) {
    for (let i = count(rate, `embers${kind}`); i > 0; i -= 1) {
      fly(rand(-w, w), rand(y[0], y[1]), rand(-0.12, 0.12), up * rand(0.5, 1.2), rand(life[0], life[1]), rand(size[0], size[1]), kind, 0.1);
    }
  }
  function puff(x, y, size, heat, life = 0.16, vx = 0, vy = 0.8, layer = 2, tint = 0) {
    puffs.push({ x, y, size, heat, life, age: 0, vx, vy, layer, tint });
  }
  /** 推一把空氣（strength 是火環半徑／秒）。 */
  function push(x, y, vx, vy, r = 0.3) {
    pokes.push({ x: toU(x), y: toV(y), vx: vx / SPAN, vy: vy / SPAN, r: r / SPAN });
  }

  const breath = () => 1 + B('pulse', 0) * Math.sin((T / B('pulsePeriod', 2)) * TAU);

  const ALL = [0, 1, 2, 3];
  const SEAT = [0.035, 0.018, 0.002, -0.014]; // 越後面的火舌，根的位置越高：炭床是有深度的
  const LANE = [0.06, -0.52, 0.5, -0.04]; // 四層的大火舌各站在哪裡：後面、左、右、前面

  /**
   * 一般的火都從這裡燒起：一口一口的火舌，各自在不同的地方竄起、燒完、再換個地方，火就不會規律。
   * on 是用前後四層裡的哪幾層。
   */
  function hearth({ x = 0, y = 0, w = 0.3, heat = 1, rise = 1, size = 0.15, n = 8, seed = 0, lick = 1, lean = 0, on = ALL } = {}) {
    const half = w * B('width', 1);
    const tall = B('height', 1);
    const twin = B('twin', 0) * 2.3;
    const strong = heat * breath() * Math.sqrt(B('density', 1));
    for (const off of twin ? [-twin, twin] : [0]) {
      for (let i = 0; i < n; i += 1) {
        const layer = on[(i + seed) % on.length];
        const id = i * 7.7 + seed * 31 + off * 50;
        const turn = (T * B('flicker', 1)) / (0.42 + 0.42 * chance(id)) + chance(id + 3) * 10;
        const k = Math.floor(turn);
        const u = turn - k;
        const at = chance(k * 1.37 + id) * 2 - 1;
        const place = at * Math.sqrt(Math.abs(at)) * half; // 中間多、兩旁少
        const strength = 1 - lick * 0.75 + lick * (0.45 + 1.05 * chance(k * 2.11 + id + 9));
        const dome = 1 - 0.5 * (place / half) ** 2;
        put(
          x + off + place * (1 - 0.3 * u), y + SEAT[layer] + 0.07 * u - 0.03 * (place / half) ** 2,
          size * (0.72 + 0.5 * chance(k * 3.3 + id + 5)) * dome, strong * strength * Math.sin(Math.PI * u) ** 0.8 * dome,
          lean + (chance(k * 5.1 + id) - 0.5) * 0.5, rise * tall * (0.5 + 0.9 * u) * dome, null, layer
        );
      }
      on.forEach((layer) => put(x + off + [0.1, -0.5, 0.5, -0.1][layer] * half, y + SEAT[layer], size * 0.8, strong * 0.3, lean, rise * tall * 0.4, null, layer));
    }
  }

  /**
   * 四股大火舌，一層一股：各自慢慢換位置、一強一弱輪著竄高，前後交錯，火堆才有厚度。
   */
  function tongues({ x = 0, w = 0.3, heat = 1, rise = 1.4, size = 0.15, pace = 1, seed = 0, level = [0.95, 0.9, 0.9, 0.8], on = ALL } = {}) {
    const half = w * B('width', 1);
    const tall = B('height', 1);
    const twin = B('twin', 0) * 2.3;
    const strong = heat * breath() * Math.sqrt(B('density', 1));
    for (const off of twin ? [-twin, twin] : [0]) {
      for (const layer of on) {
        const id = seed * 17 + layer * 31.7 + off * 41;
        const at = LANE[layer] * 0.9 + (wave(T * 0.8 * pace + id) - 0.5) * 0.9;
        const beat = (0.4 + 0.85 * wave(T * 1.9 * pace * B('flicker', 1) + id + 7)) * level[layer];
        const dome = 1 - 0.3 * at * at;
        put(x + off + at * half, 0.05 + SEAT[layer], size * (0.8 + 0.35 * beat), strong * beat * dome, 0, rise * tall * (0.6 + 0.6 * beat), null, layer);
        put(x + off + at * half * 0.86, 0.17 + SEAT[layer], size * 0.72, strong * beat * beat * 0.62 * dome, 0, rise * tall * (0.8 + 0.7 * beat), null, layer);
      }
    }
  }

  /**
   * 柴堆的空氣：火堆自己抽風、衝得快、也冷得快。
   * 火舌還來不及捲成一團就燒完了，所以是一條條往上竄、尖端扯碎的火，不是一朵香菇雲。
   */
  const CAMP = { lift: 9, cool: 1.25, coolHot: 0.1, draft: [0.85, 0.45], stretch: 3, stiff: 7, swirl: 7, wild: 5, mottle: 1.4 };

  // ---------- 一般火 ----------
  /** 恆星火：穩穩的一大團暖火，火心一直亮著，偶爾飄起一粒餘燼。 */
  function ember_() {
    hearth({ w: 0.56, heat: 0.72, rise: 1.3, size: 0.135, n: 12 });
    tongues({ w: 0.4, heat: 1, rise: 1.5, size: 0.165 });
    embers(3);
    return { ...CAMP };
  }

  /** 疾風火：像瓦斯火一樣透明的藍，被一陣陣強風扯長、甩動，扯斷的火舌飛出去。 */
  function azure() {
    const g = (Math.sin(T * 2.3) * 0.75 + Math.sin(T * 5.1 + 1) * 0.35 + (wave(T * 1.3) - 0.5) * 0.9) * B('gust', 1);
    hearth({ w: 0.36, heat: 0.7, rise: 2.1, size: 0.135, lean: g * 0.5, n: 10 });
    tongues({ w: 0.24, heat: 1, rise: 2.2, size: 0.148, pace: 1.5 });
    for (let i = count(9, 'streak'); i > 0; i -= 1) fly(rand(-0.15, 0.15), rand(0.1, 0.5), g * 1.2 + rand(-0.2, 0.2), rand(1.4, 2.6), rand(0.35, 0.7), rand(0.008, 0.015));
    return { ...CAMP, lift: 11, swirl: 8, wild: 7, stiff: 2.4, cool: 1.2, fill: 0.72, skin: 0.7, wind: [clamp(g * 7, -8, 8), 0], bed: 0.8, hair: [0.75, 3.8, 0.7, 0.34] };
  }

  /** 夢燼：慢動作的大火，像在水裡一樣緩緩翻捲，餘燼在四周遊走。 */
  function dream() {
    hearth({ w: 0.42, heat: 0.46, rise: 0.45, size: 0.19, n: 8, lick: 0.9 });
    tongues({ w: 0.3, heat: 0.62, rise: 0.6, size: 0.18, pace: 0.42 });
    embers(3.2, { w: 0.6, y: [0.1, 1.2], life: [2.6, 4.6], up: 0.1, size: [0.012, 0.022] });
    return { lift: 4.4, swirl: 9, wild: 2.4, stiff: 2.4, cool: 0.46, coolHot: 0.12, draft: [0.36, 0.5], stretch: 2.6, mottle: 1.3, damp: 0.7, soot: 0.5, smoke: 0.3, smokeFade: 0.7, silk: 0.045, glow: 0.9, shade: [0.32, 1.6], veil: 0.42, bed: 0.55, hair: [0.85, 2.6, 1.2, 0.3] };
  }

  /**
   * 森靈火：火像新芽一樣長。一片一片葉子似的火從同一個根抽出來，先是短短一截，慢慢長高、往外彎、把腰身撐開，
   * 火絲順著葉脈往尖端走；長滿了輕輕搖一會兒，再從根部燒上去，把位置讓給下一片。
   */
  function forest() {
    const rate = B('sprouts', 1);
    const wide = B('branchWidth', 1);
    const many = Math.round(clamp(9 * rate, 5, 15));
    state.blades ??= [];
    const sow = (slot, born) => {
      const at = many > 1 ? (slot / (many - 1)) * 2 - 1 : 0; // -1 最左、1 最右
      return { slot, born, at: at + rand(-0.07, 0.07), high: rand(0.86, 1.14) * (1.3 - 0.62 * Math.abs(at) ** 1.3), bend: at * rand(0.75, 1.15) + rand(-0.12, 0.12), belly: rand(0.85, 1.2), grow: rand(1.3, 2), life: rand(3.4, 5.8), seed: rand(0, 90), layer: (slot * 3) % 4 };
    };
    while (state.blades.length < many) state.blades.push(sow(state.blades.length, T - 0.2 - ((state.blades.length * 0.618) % 1) * 3));
    const tall = B('height', 1) * Math.min(1.1, 0.3 + 0.7 * vigor);
    const spread = B('width', 1);
    const strong = Math.sqrt(B('density', 1));
    state.blades.forEach((v, k) => {
      const age = T - v.born;
      if (age > v.life + 1.2) {
        state.blades[k] = sow(v.slot, T);
        return;
      }
      const g = 1 - (1 - clamp(age / v.grow)) ** 2.4; // 長到多高
      const gone = clamp((age - v.life) / 1.2); // 從根部燒掉到哪裡
      const n = Math.max(6, Math.round(46 * v.high * g));
      const sway = 0.06 * Math.sin(T * 1.1 + v.seed) + 0.025 * Math.sin(T * 2.7 + v.seed * 2);
      let x = v.at * 0.17 * spread;
      let y = -0.012 * v.at * v.at;
      const step = (v.high * tall * g) / n;
      for (let i = 0; i <= n; i += 1) {
        const u = i / n;
        const angle = Math.PI / 2 - v.at * 0.2 - (v.bend * 1.05 * spread + sway * 2) * u ** 1.25; // 越往上彎得越多
        const [c, d] = [Math.cos(angle), Math.sin(angle)];
        x += c * step;
        y += d * step;
        const alive = gone > 0 ? clamp((u - gone * 1.1) / 0.14) : 1;
        if (alive <= 0) continue;
        const body = Math.sin(Math.PI * (0.1 + 0.9 * u) ** 0.8) ** 0.9; // 根細、腰寬、尖端收成一點
        const size = (0.011 + 0.062 * body * v.belly * wide) * (0.45 + 0.55 * g);
        const heat = strong * alive * (0.2 + 0.36 * wave(T * 1.6 + u * 5 + v.seed) + 0.22 * u + 0.5 * Math.exp(-(((1 - u) / 0.12) ** 2)) * (1 - g * 0.7));
        put(x, y, size, heat, c * 0.7, d * 0.7, null, v.layer);
      }
    });
    hearth({ w: 0.42, heat: 0.42, rise: 0.8, size: 0.095, n: 12 });
    if (B('fireflies', 0)) embers(5, { w: 0.75, y: [0.1, 1.3], kind: 2, life: [2.5, 4.5], up: 0.05, size: [0.016, 0.026] });
    embers(1.4, { w: 0.4 });
    return { lift: 2, swirl: 4, wild: 1.6, stiff: 1.4, drive: 16, cool: 2, coolHot: 0.24, draft: [0.06, 0.6], stretch: 1.2, mottle: 1, fiber: 0.5, thick: [0.98, 1.4], tone: [2.4, 1.4, 1.05], lean: [0, 0, 0, 0], hair: [0.9, 3, 1.5, 0.12] };
  }

  /** 星火：一小簇劈啪作響的火，不時「啪」地迸開一把火星，迸裂的地方火會炸一下。 */
  function spark() {
    hearth({ w: 0.4, heat: 0.68, rise: 1.4, size: 0.136, n: 10 });
    tongues({ w: 0.24, heat: 1, rise: 1.5, size: 0.15, pace: 1.3 });
    if (!state.pop || T >= state.pop) {
      const strong = B('popPower', 1);
      const twin = B('twin', 0) * 2.3;
      state.side = -(state.side || 1);
      const x = twin * state.side + rand(-0.16, 0.16);
      const y = rand(0.08, 0.42);
      burst(x, y, Math.round(rand(9, 20) * strong), { speed: [0.8, 2.1 * Math.sqrt(strong)], fan: 0.46, life: [0.5, 1.1] });
      puff(x, y, 0.13, 0.9 * strong, 0.12, 0, 0.6);
      push(x, y, rand(-0.9, 0.9), 0.7, 0.2);
      state.pop = T + rand(0.18, 0.6) / B('pops', 1);
      cue('pop', { power: strong });
    }
    return { ...CAMP, wild: 6, cool: 1.25 };
  }

  // ---------- 稀有火 ----------
  /** 虹焰：火本身帶著光譜，從紅的火根一路燒到紫的火尖，色帶慢慢往上爬。 */
  function rainbow() {
    hearth({ w: 0.48, heat: 0.66, rise: 1.4, size: 0.135, n: 12 });
    tongues({ w: 0.32, heat: 0.92, rise: 1.5, size: 0.15 });
    embers(2.2, { w: 0.3, y: [0.3, 1] });
    return { ...CAMP, mode: 2, cool: 1.2, hueSpeed: 0.1 * B('spectrum', 1), hueScale: 1.35, glow: 0.5, tone: [2.2, 1.12, 1.04], hair: [0.75, 3.2, 1, 0.34] };
  }

  /**
   * 霜晶火：凍住的火。火長成一叢又細又直的尖刺，像冰針一樣一根一根往上刺；
   * 每隔一陣，整把火會突然慢下來、幾乎凝住，邊緣結成亮亮的稜線，然後才化開、繼續往上流。
   */
  function frost() {
    state.clock = (state.clock || 0) + REAL;
    const sharp = B('crystals', 1);
    const cycle = (state.clock % 7.4) / 7.4;
    const still = clamp((cycle - 0.52) / 0.07) * clamp((0.9 - cycle) / 0.05); // 凍住的程度
    state.slow = 1 - 0.93 * still;
    if (still > 0.5 !== Boolean(state.frozen)) {
      state.frozen = still > 0.5;
      if (state.frozen) cue('freeze');
      else for (const layer of [0, 1, 2, 3]) puff((layer - 1.5) * 0.12, 0.08, 0.1, 0.9, 0.2, 0, 1.6, layer); // 化開的那一下，火往上一湧
    }
    const SPIKES = [[-0.2, 0.5, -0.78], [-0.15, 0.86, -0.42], [-0.1, 0.62, -0.24], [-0.05, 1.1, -0.13], [0.01, 1.36, 0.02], [0.06, 0.74, 0.12], [0.1, 1.02, 0.27], [0.15, 0.66, 0.5], [0.21, 0.44, 0.88]];
    SPIKES.forEach(([home, high, slant], k) => {
      const x = home * B('width', 1);
      const long = high * B('height', 1) * (0.8 + 0.3 * wave(T * 0.5 + k * 7.7)) * Math.min(1.1, 0.25 + 0.75 * vigor);
      const n = Math.max(10, Math.round(long * 44));
      const beat = 0.72 + 0.5 * wave(T * 1.2 + k * 3.9);
      for (let i = 0; i <= n; i += 1) {
        const u = i / n;
        const up = 0.02 + u * long;
        put(x + slant * up, up, 0.07 * (1 - u) + 0.0085, (0.42 + 0.3 * u) * beat, slant * 0.8, 0.8, null, k % 4);
      }
    });
    hearth({ w: 0.34, heat: 0.42, rise: 1.2, size: 0.1, n: 8, lick: 0.6 });
    embers(1.2 + 2.4 * (sharp - 1), { w: 0.4, y: [0.2, 1], kind: 2, up: 0.25, size: [0.008, 0.015] });
    return {
      lift: 2.4, swirl: 1, wild: 0.5 + 0.8 * (sharp < 1 ? 1 : 0), stiff: 2.4, drive: 18, cool: 2.2, coolHot: 0.2, draft: [0.2, 0.6], stretch: 1, mottle: 0.6, fill: 0.72 + 0.16 * still, skin: 0.95 + 0.9 * still, soot: 0.1, smoke: 0.1, glow: 0.5 + 0.3 * still, bed: 0.5, fiber: 0.5, lean: [0, 0, 0, 0],
      exposure: 1.02 + 0.16 * still, tone: [2.4, 1.3, 1.06], hair: [(0.9 + 0.5 * still) * Math.sqrt(sharp), 5.4, 0.42, 0.07]
    };
  }

  /**
   * 雷脈火：火自己像雷一樣竄。火脈順著曲曲折折的路一瞬間從炭裡劈到火尖，沿路燒起來，再化成一縷一縷的火飄散；
   * 兩道雷之間，火身上不斷有細小的火脈竄出去。
   */
  function thunder() {
    hearth({ w: 0.44, heat: 0.56, rise: 1.4, size: 0.12, n: 12 });
    tongues({ w: 0.28, heat: 0.76, rise: 1.5, size: 0.13, pace: 1.4 });
    state.veins ??= [];
    for (let i = count(5 * B('arcs', 1), 'arc'); i > 0; i -= 1) {
      const x = rand(-0.2, 0.2);
      const y = rand(0.12, 0.8);
      const side = x < 0 ? -1 : 1;
      state.veins.push({ ...bolt(x, y, x + side * rand(0.16, 0.42), y + rand(0, 0.36), 0.09), age: 0, life: rand(0.12, 0.22), size: 0.015, heat: 1.5, layer: Math.floor(rand(0, 4)) });
    }
    state.strike ??= T + 0.9;
    if (T >= state.strike) {
      const big = B('boltSize', 1);
      const foot = rand(-0.1, 0.1);
      const top = [rand(-0.45, 0.45) * Math.min(1.3, big), 1.4];
      const main = bolt(foot, 0.03, top[0], top[1], 0.3);
      state.veins.push({ ...main, age: 0, life: 0.13, size: 0.026 * Math.sqrt(big), heat: 3.4, layer: 3 }, { ...main, age: 0, life: 0.13, size: 0.026 * Math.sqrt(big), heat: 2, layer: 2 });
      for (let k = 0; k < (big > 1.2 ? 6 : 4); k += 1) {
        const from = main.points[Math.floor(rand(0.25, 0.85) * (main.points.length - 1))];
        const side = Math.random() < 0.5 ? -1 : 1;
        state.veins.push({ ...bolt(from[0], from[1], from[0] + side * rand(0.2, 0.55), from[1] + rand(0.08, 0.36), 0.14), age: 0, life: 0.1, size: 0.017, heat: 2.6, layer: k % 3 });
      }
      state.since = 0;
      state.hit = T;
      state.strike = T + rand(1.9, 2.9) / B('strikes', 1);
      puff(foot, 0.08, 0.22 * Math.sqrt(big), 1.4, 0.14, 0, 1.8);
      push(foot, 0.1, 0, 1.4 * big, 0.36);
      burst(foot, 0.06, Math.round(22 * big), { speed: [0.9, 2.4], fan: 0.46, life: [0.4, 0.9], size: [0.009, 0.017] });
      cue('thunder', { size: big });
    }
    // 劈下去的那一瞬間，火的時間幾乎停住：看得清楚那條火脈，然後才化開
    state.since = (state.since ?? 9) + REAL;
    state.slow = state.since > 0.06 && state.since < 0.6 ? 0.07 + 0.93 * clamp((state.since - 0.3) / 0.3) ** 2 : 1;
    for (const v of state.veins) {
      v.age += DT;
      const k = 1 - v.age / v.life;
      if (k <= 0) continue;
      const blink = 0.62 + 0.38 * Math.sin(v.age * 95); // 雷不是一直亮著，是抖著亮
      for (let i = 1; i < v.points.length; i += 1) {
        const [a, b] = [v.points[i - 1], v.points[i]];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.02));
        for (let j = 0; j < n; j += 1) put(a[0] + ((b[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * j) / n, v.size, v.heat * k * blink, 0, 0.1, null, v.layer);
      }
    }
    state.veins = state.veins.filter((v) => v.age < v.life);
    const flash = state.hit === undefined ? 0 : Math.max(0, 1 - (T - state.hit) / 0.3);
    return { ...CAMP, lift: 9.5, swirl: 9, wild: 6, cool: 1.35, glow: 0.55 + flash * 0.9, exposure: 1.02 + flash * 0.25, flash: flash * 0.7, tone: [2.4, 1.45, 1.04], hair: [0.6, 3.4, 1, 0.34] };
  }

  /**
   * 潮汐火：火自己就是潮水。漲潮時一道一道火浪從左邊湧過來，越湧越高、往前捲、碎開；
   * 退潮時整片伏下來，貼著炭輕輕晃。手機一傾，火就往低的那一邊湧。
   */
  function tide() {
    const swing = 0.5 - 0.5 * Math.cos((T / 11) * TAU + 1.75); // 點著的時候正在漲潮
    const flood = swing * swing * (3 - 2 * swing);
    const tall = B('waves', 1);
    const slosh = state.slosh ??= { a: 0, v: 0 };
    const want = clamp(-tilt[0] / Math.max(0.3, tilt[1]), -0.8, 0.8);
    for (const p of pokes) slosh.v += clamp(p.vx * SPAN, -2, 2) * 0.3;
    slosh.v += (-15 * (slosh.a - want) - 1.6 * slosh.v) * DT;
    slosh.a = clamp(slosh.a + slosh.v * DT, -0.9, 0.9);
    const full = Math.min(1.1, vigor);
    const base = (0.12 + 0.13 * flood + B('depth', 0) * 0.6) * full;
    state.next ??= 0.1;
    state.waves ??= [];
    if (T > state.next && flood > 0.05) {
      state.waves.push({ x: state.waves.length ? -1.5 : -1.2, high: rand(0.88, 1.12), far: (state.turn = 1 - (state.turn || 0)) });
      state.next = T + rand(1.2, 1.6);
    }
    for (const w of state.waves) {
      w.x += DT * (0.5 + 0.26 * flood) * (w.far ? 0.86 : 1);
      const grow = clamp((w.x + 1.3) / 1.1) ** 1.1;
      const fall = clamp((w.x - 0.3) / 0.55);
      w.amp = 0.6 * tall * w.high * (0.34 + 0.66 * flood) * grow * (1 - fall) ** 1.2 * full * (w.far ? 0.8 : 1);
      w.curl = clamp((w.x + 0.5) / 0.75) * (1 - clamp((w.x - 0.42) / 0.25)); // 浪頭捲到多少
      if (w.x > 0.32 && !w.broke) {
        w.broke = true;
        if (!w.far) cue('surf', { size: clamp(w.amp / 0.36, 0.3, 1.2) });
        burst(w.x + 0.24, 0.12 + w.amp * 0.4, Math.round(24 * B('spray', 1) * clamp(w.amp / 0.3)), { speed: [0.5, 1.7], fan: 0.3, aim: 1.05, life: [0.5, 1.2], size: [0.008, 0.016] });
      }
    }
    state.waves = state.waves.filter((w) => w.x < 0.95);
    const chop = (0.01 + 0.014 * flood) * Math.sqrt(tall);
    /** 這個位置的火有多高、其中多少是往前進的浪、浪頭往前傾多少。 */
    const surface = (x, far) => {
      const flat = base * (far ? 1.15 : 1) + slosh.a * x * 0.42 + chop * (Math.sin(x * 6.1 - T * 2.3 + far * 2) + 0.6 * Math.sin(x * 10.7 - T * 3.4 + 1));
      let swell = 0;
      let lean = 0;
      for (const w of state.waves) {
        if (w.far !== far) continue;
        const u = x - w.x;
        const k = u < 0 ? Math.exp(-((u / 0.44) ** 2)) : Math.exp(-((u / 0.14) ** 2));
        swell += w.amp * k;
        lean += 0.42 * w.amp * w.curl * k * k * k;
      }
      return [Math.max(0.03, flat) + swell, swell, lean];
    };
    const inside = (x, y) => x * x + (y - CENTER) ** 2 < 0.9;
    for (let far = 0; far < 2; far += 1) {
      const dim = far ? 0.75 : 1; // 融合火：前面的浪是一把火，後面的浪是另一把
      const layer = far ? 0 : 2;
      // 浪的身體：鋪滿一層流動的火絲（浪前往上、浪裡往前）
      for (let j = 0; j < 20; j += 1) {
        const x = -0.95 + (j + 0.25 + far * 0.5) * 0.1;
        const [top, swell, lean] = surface(x, far);
        const bed = -0.13 * x * x - 0.04;
        for (let y = top - 0.07; y > bed; y -= 0.095) {
          const u = clamp((y - bed) / Math.max(0.1, top - bed));
          const px = x + lean * u * u * u;
          if (!inside(px, y)) continue;
          put(px, y, 0.125, (0.1 + 0.2 * wave(T * 0.7 + j * 0.9 + y * 7 + far * 9) + 0.22 * swell * u) * dim * (0.6 + 0.4 * flood), 0.1 + 0.35 * flood + 1.9 * swell * u, 0.04 + 0.5 * swell * u, far, layer + (j % 2));
        }
      }
      // 浪面：一道亮亮的火沿著浪的形狀燒，浪尖最旺
      for (let j = 0; j <= 84; j += 1) {
        const x = -0.95 + (j / 84) * 1.9;
        const [y, swell, lean] = surface(x, far);
        const [y2, , lean2] = surface(x + 0.02, far);
        const [dx, dy] = [0.02 + lean2 - lean, y2 - y];
        const d = Math.hypot(dx, dy) || 1;
        if (!inside(x + lean, y)) continue;
        const lick = wave(T * 2.2 + j * 0.5 + far * 40);
        const crest = clamp(swell / 0.16);
        const low = 0.1 + 1.15 * lick * lick * wave(T * 1.3 + j * 0.21 + far * 11); // 平的地方：一小簇一小簇，有高有低
        put(x + lean, y - 0.012 - 0.05 * (1 - crest) * (1 - lick), 0.03 + 0.014 * lick, (low * (1 - crest) + (0.42 + 0.4 * lick + 1.2 * swell) * crest) * dim, (dx / d) * (0.4 + 2 * swell), (dy / d) * (0.4 + 2 * swell) + (0.3 + 0.35 * (1 - crest)) * lick, far, layer + (crest > 0.3 ? 1 : j % 2));
      }
      // 浪頭：從浪尖往前捲下來的那一道
      for (const w of state.waves) {
        if (w.far !== far || w.curl < 0.08 || w.amp < 0.1) continue;
        const [top, , lean] = surface(w.x, far);
        const r = 0.04 + 0.34 * w.amp;
        const [cx, cy] = [w.x + lean + 0.02, top - r - 0.01];
        const n = 26;
        for (let i = 0; i <= n * w.curl; i += 1) {
          const u = i / n;
          const a = Math.PI / 2 - u * 4.1;
          const q = r * (1 - 0.5 * u);
          put(cx + Math.cos(a) * q * 1.12, cy + Math.sin(a) * q, 0.034 * (1 - 0.45 * u), (1.2 - 0.75 * u) * dim, Math.sin(a) * 1.3 + 0.25, -Math.cos(a) * 1.3, far, layer + 1);
        }
        for (let i = count(22 * B('spray', 1) * w.curl * w.amp, 'lip'); i > 0; i -= 1) fly(cx + r + rand(-0.06, 0.04), top - rand(0, 0.08), rand(0.4, 1.3), rand(0.1, 0.9), rand(0.5, 1.1), rand(0.007, 0.014));
      }
    }
    return {
      lift: 2.1, draft: [0.03, 0.9], stretch: 1, swirl: 4, wild: 1.5, stiff: 0.6, drive: 17, wind: [0, 0], cool: 1.9, coolHot: 0.26, fiber: 0.3, soot: 0.1, smoke: 0.1, bed: 0.75, root: 0.03, glow: 0.55, aura: 1, mottle: 0.9, lean: [0, 0, 0, 0],
      thick: [1, 1.45], tone: [2.3, 1.4, 1.04], depth: [0.5, 0.62, 0.95, 1.05], veil: 0.5, hair: [1, 2.6, 1.7, 0.2]
    };
  }

  /** 月輪火：火自己燒成一輪月亮。亮的那一側是滿滿流動的火絲，暗的那一側只剩一圈細細的火；慢慢地盈，慢慢地虧。 */
  function moon() {
    const phase = (T / 16 + 0.16) % 1;
    const ease = (x) => (1 - Math.cos(Math.PI * x)) / 2;
    const fullness = B('fullness', 1);
    let reach = phase < 0.5 ? ease(phase * 2) : 1 - ease((phase - 0.5) * 2);
    reach = fullness >= 1 ? 1 - (1 - reach) ** fullness : reach * fullness;
    const r = 0.5 * Math.min(1.08, 0.35 + 0.65 * vigor);
    const cy = CENTER + 0.03;
    const shadow = (phase < 0.5 ? -1 : 1) * (0.2 + reach * 1.95) * r; // 影子圓的圓心：移開多少，就露出多少
    const litAt = (x, y) => clamp((Math.hypot(x - shadow, y) - r * 0.97) / (r * 0.12));
    let litPart = 0;
    // 月面：鋪滿一層火，繞著月亮慢慢流
    for (let ring = 0; ring < 5; ring += 1) {
      const q = r * (0.05 + ring * 0.2);
      const n = ring ? ring * 7 : 1;
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * TAU + ring * 0.7 + T * 0.1;
        const [c, d] = [Math.cos(a), Math.sin(a)];
        const lit = litAt(c * q, d * q);
        litPart += lit / 71;
        if (lit <= 0.01) continue;
        const beat = wave(T * 0.6 + i * 1.7 + ring * 5);
        const go = 0.2 + 0.6 * (ring / 4);
        put(c * q, cy + d * q, 0.15, lit * (0.12 + 0.34 * beat * beat), -d * go, c * go, null, (i + ring) % 3);
      }
    }
    // 月緣：一圈穩穩的細火；亮的那一側旺，火舌貼著弧線往上舔
    const n = 132;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * TAU;
      const [c, d] = [Math.cos(a), Math.sin(a)];
      const lit = litAt(c * r, d * r);
      const flick = wave(T * 2 + i * 0.6);
      put(c * r, cy + d * r, 0.022 + 0.012 * lit, 0.1 + lit * (0.5 + 0.6 * flick ** 1.4), -d * 0.5 + c * 0.12, c * 0.5 + d * 0.12 + 0.12 * lit, null, 3);
      if (lit > 0.4 && d > -0.2) put(c * r, cy + d * r, 0.03, lit * 0.55 * flick * flick * (0.5 + 0.5 * d), c * 0.25, 0.4, null, i % 2);
    }
    embers(1 + 1.6 * litPart, { w: 0.5, y: [0.5, 1.1], kind: 2, up: 0.2 });
    return {
      lift: 2.4, draft: [0.08, 0.6], stretch: 1, swirl: 6, wild: 1.5, stiff: 1.6, drive: 14, cool: 1.8, coolHot: 0.24, fiber: 0.3, soot: 0.15, bed: 0.6, root: 0, glow: 0.62, aura: 1.2, mottle: 0.9, lean: [0, 0, 0, 0],
      thick: [0.95, 1.45], tone: [2.3, 1.3, 1.05], hair: [1.1, 2.6, 1.6, 0.16]
    };
  }

  /**
   * 鳳翼火：火燒成一隻展翅的鳳。翅膀的前緣是最旺的火，一片一片火羽從那裡順著氣流往外燒，越往外越紅、越細，尖端散成火絲；
   * 長長的尾羽拖到炭上，再往兩旁揚起來。每隔一陣收起翅膀，燒成炭上的一小簇火，再從那簇火裡猛然展開。
   */
  function phoenix() {
    const PERIOD = 13;
    const cycle = (T / PERIOD) % 1;
    const BORN = 0.915; // 一輪裡的這個時候重生
    const fold = clamp((cycle - 0.8) / 0.085);
    const ash = cycle < BORN ? fold * fold * (3 - 2 * fold) : 0; // 收翅、燒成一小簇火
    const since = cycle >= BORN ? (cycle - BORN) * PERIOD : T < PERIOD ? T + 0.3 : (cycle + 1 - BORN) * PERIOD; // 展翅之後過了多久
    if (cycle >= BORN) {
      const at = Math.floor(T / PERIOD);
      if (state.rebirth !== at) {
        state.rebirth = at;
        puff(0, 0.1, 0.3, 1.6, 0.3, 0, 2.2);
        push(0, 0.2, 0, 1.6, 0.45);
        burst(0, 0.2, 46, { speed: [0.8, 2.6], fan: 0.5, life: [0.7, 1.6] });
        cue('rebirth');
      }
    }
    const pop = clamp(since / 1.25) - 1;
    const open = (1 + 2.1 * pop ** 3 + 1.1 * pop ** 2) * (1 - ash); // 翅膀張開多少：張過頭一點再收回來
    const alive = (0.1 + 0.9 * clamp(since / 0.5)) * (1 - ash) ** 1.5;
    if (ash > 0.02) hearth({ w: 0.2, heat: 0.75 * ash, rise: 0.9, size: 0.1 });
    const wings = B('wings', 1);
    const strong = Math.min(1.3, wings);
    const beat = (T / 2.6) * TAU;
    const flap = Math.sin(beat + 0.35 * Math.sin(beat)) * strong; // 1 舉到最高、-1 壓到最低；往下拍得比較快
    const drag = -Math.cos(beat + 0.35 * Math.sin(beat)) * strong; // 羽尖慢半拍：往下拍的時候羽尖往上翹
    const big = (0.74 + 0.22 * Math.min(1.6, wings)) * (0.3 + 0.7 * open);
    const y0 = 0.74 - 0.022 * flap + 0.012 * Math.sin(T * 0.9) - 0.34 * (1 - Math.min(1, open)); // 往下拍時身體往上浮
    const face = Math.floor(T / PERIOD + 1 - BORN) % 2 ? -1 : 1; // 每重生一次，換一邊看
    const lively = (x) => alive * (0.74 + 0.4 * wave(T * 1.7 + x));

    /** 三次曲線上的一點。 */
    const curve = ([a, b, c, d], u) => {
      const v = 1 - u;
      const [i, j, k, l] = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
      return [i * a[0] + j * b[0] + k * c[0] + l * d[0], i * a[1] + j * b[1] + k * c[1] + l * d[1]];
    };
    /** 一片火羽：從羽根沿著弧線往外燒，越往尖端流得越快，火就被拉細、收尖。 */
    const plume = (x, y, angle, long, bend, root, heat, seed, layer, speed = 0.8) => {
      const n = Math.max(6, Math.round(long / Math.min(0.026, root * 0.82)));
      let a = angle;
      for (let i = 0; i <= n; i += 1) {
        const u = i / n;
        const belly = 0.62 + 0.62 * Math.sin(Math.PI * Math.min(1, u * 0.85 + 0.1));
        put(x, y, Math.max(0.0095, root * belly * (1 - u) ** 0.6), heat * (0.24 + 0.76 * (1 - u) ** 1.1) * lively(seed + u * 2.4), Math.cos(a) * speed * (0.75 + u), Math.sin(a) * speed * (0.75 + u), null, layer);
        a += (bend * (0.4 + 1.2 * u)) / n;
        x += (Math.cos(a) * long) / n;
        y += (Math.sin(a) * long) / n;
      }
    };
    /** 沿著曲線的一道火。 */
    const line = (points, n, size, heat, speed, layer) => {
      for (let i = 0; i <= n; i += 1) {
        const u = i / n;
        const [x, y] = curve(points, u);
        const [x2, y2] = curve(points, u + 0.02);
        const d = Math.hypot(x2 - x, y2 - y) || 1;
        put(x, y, size(u), heat(u), ((x2 - x) / d) * speed(u), ((y2 - y) / d) * speed(u), null, layer);
      }
    };

    // （火種一格有上限：先畫身體和頭，儀式的時候寧可少幾根羽毛）
    // 身體：胸口飽滿、往下收成尾巴的根；一層一層短短的羽
    for (let i = 0; i <= 12; i += 1) {
      const u = i / 12;
      put(0, y0 + 0.09 - 0.23 * u, 0.024 + 0.042 * Math.cos((Math.PI / 2) * Math.min(1, Math.abs(u - 0.2) / 0.8)), 0.6 * lively(50 + u * 2), 0, -0.35 - 0.3 * u, null, 3);
    }
    for (let row = 0; row < 3; row += 1) {
      for (let j = -1; j <= 1; j += 1) plume(j * (0.04 - 0.008 * row), y0 + 0.08 - row * 0.075, -Math.PI / 2 + j * (0.16 + 0.12 * row), 0.13 + 0.03 * row, -j * 0.3, 0.021, 0.5, 80 + row * 3 + j, 2, 0.5);
    }
    // 頸：彎成一個 S，越往上越細；頭轉向一側，喙尖微微往下勾，冠羽往後飄
    const neck = [[0, y0 + 0.07], [face * 0.07, y0 + 0.2], [face * -0.115, y0 + 0.27], [face * 0.012, y0 + 0.4]];
    line(neck, 22, (u) => 0.02 + 0.03 * (1 - u) ** 2, (u) => 0.8 * lively(52 + u * 2), (u) => 0.45 * (1 - u), 3);
    const [hx, hy] = [face * 0.022, y0 + 0.405];
    put(hx, hy, 0.041, 0.95 * alive, 0, 0, null, 3);
    for (let i = 0; i <= 7; i += 1) put(hx + face * (0.014 + i * 0.0125), hy + 0.004 - 0.0008 * i * i, 0.021 - 0.0017 * i, (0.95 - 0.09 * i) * alive, face * 0.08, -0.02, null, 3);
    [[0.45, 0.2], [0.85, 0.18], [1.25, 0.14]].forEach(([from, long], i) => plume(hx - face * 0.014, hy + 0.016 - 0.012 * i, Math.PI / 2 + face * (from + 0.1 * Math.sin(T * 1.8 - i * 0.6)), long, face * -0.55, 0.0165, 0.9, 70 + i * 2, 2, 0.55));

    for (const side of [-1, 1]) {
      const at = (dx, dy) => [side * (0.04 + dx * big), y0 + 0.1 + dy * big];
      const turn = (a) => (side > 0 ? a : Math.PI - a);
      // 翅膀前緣：從肩膀往上拱起來，到腕部再往外伸；收翅的時候貼著身體
      const shut = 1 - open;
      const edge = [at(0, 0), at(0.1 - 0.03 * flap, 0.13 + 0.08 * flap + 0.2 * shut), at(0.24 - 0.03 * flap, 0.27 + 0.14 * flap + 0.3 * shut), at(0.48 - 0.03 * flap - 0.3 * shut, 0.24 + 0.17 * flap + 0.2 * shut)];
      // 飛羽：從翅尖一路排到腋下，方向慢慢從往外轉成往下
      const N = 15;
      for (let k = 0; k < N; k += 1) {
        const v = k / (N - 1); // 0 翅尖、1 腋下
        const [x, y] = curve(edge, 1 - 0.93 * v ** 0.9);
        const angle = 0.5 + 0.3 * flap - 2.05 * v ** 0.92 - 0.9 * shut;
        const long = (0.37 + 0.15 * Math.sin(Math.PI * Math.min(1, v * 1.2 + 0.12)) - 0.12 * v) * big;
        plume(x, y, turn(angle), long, side * (0.35 + 0.5 * drag * (1 - v) + 0.25 * v), 0.034, 0.62, side * 11 + k * 3.7, k % 2);
      }
      // 覆羽：前緣底下一排短短的、比較亮的小羽，蓋住飛羽的根
      const M = 12;
      for (let k = 0; k < M; k += 1) {
        const v = (k + 0.5) / M;
        const [x, y] = curve(edge, 0.98 - 0.93 * v);
        plume(x, y, turn(0.3 + 0.28 * flap - 1.75 * v), (0.19 - 0.05 * v) * big, side * 0.4, 0.03, 0.55, side * 23 + k * 2.3, 2, 0.7);
      }
      // 前緣：一道最旺的火，沿著翅膀往翅尖流
      line(edge, 28, (u) => 0.03 - 0.013 * u, (u) => 0.8 * lively(side * 3 + u * 3) * (1 - 0.3 * u), (u) => 0.6 + 0.7 * u, 3);
    }

    // 尾羽：往下拖到炭上，再往兩旁揚起來，一波一波地擺。每一根中間是亮的羽軸，兩旁是薄薄的羽片
    const spread = 0.35 + 0.65 * open;
    [0, -0.36, 0.36, -0.7, 0.7, -1, 1].forEach((lane, k) => {
      const far = Math.abs(lane);
      const sway = (u) => 0.055 * u * u * Math.sin(T * 1.5 - u * 3.6 + k * 1.9) + 0.03 * u * Math.sin(T * 0.8 + lane * 2);
      const root = y0 - 0.1;
      const points = [
        [lane * 0.022, root], [lane * 0.05, root * 0.52],
        [lane * 0.3 * spread, 0.02 + 0.03 * far], [lane * 0.7 * spread, (0.01 + 0.4 * far ** 1.7) * spread]
      ];
      const path = (u) => {
        const [x, y] = curve(points, u);
        return [x + sway(u) * (far ? 1 : 1.3), y + 0.4 * sway(u) * lane];
      };
      const n = 31;
      let [x, y] = path(0);
      for (let i = 0; i <= n; i += 1) {
        const u = i / n;
        const [x2, y2] = path((i + 1) / n);
        const d = Math.hypot(x2 - x, y2 - y) || 1;
        const [c, e] = [(x2 - x) / d, (y2 - y) / d];
        const speed = 0.55 + 0.75 * u;
        const pulse = 0.3 * Math.max(0, Math.sin(u * 6 - T * 2.7 + k * 1.3)); // 一波一波的火往尾端流
        const burn = lively(k * 9 - u * 4) * (1 - 0.25 * far);
        put(x, y, Math.max(0.0095, 0.025 * (1 - u) ** 0.6), (1.35 - 0.95 * u + pulse) * burn, c * speed, e * speed, null, 2);
        const vane = 0.05 * Math.sin(Math.PI * u ** 1.6) ** 0.9;
        if (i % 2 === 0 && vane > 0.012) put(x, y, vane, 0.42 * burn, c * speed, e * speed, null, Math.ceil(k / 2) % 2);
        // 尾端散成幾縷細細的火
        if (i === n - 8) for (const way of [-1, 1]) plume(x, y, Math.atan2(e, c) + way * 0.2, 0.26, way * 0.45 + 0.35 * lane, 0.016, 0.62 * (1 - 0.2 * far), k * 5 + way, way < 0 ? 0 : 1, 0.85);
        [x, y] = [x2, y2];
      }
    });

    if (alive > 0.5) embers(3.4, { w: 0.6, y: [0.5, 1.2] });
    const low = clamp(ash * 1.6 - 0.6); // 剩下炭上那一小簇火的時候，就照一般的火燒
    const mix = (a, b) => a + (b - a) * low;
    return {
      lift: mix(1.9, 9), draft: [mix(0.02, 0.5), mix(0.6, 0.26)], stretch: 2 * low, swirl: mix(3, 14), wild: mix(1, 4), stiff: mix(0.9, 4), cool: mix(1.8, 1.2), coolHot: mix(0.3, 0.6), drive: mix(60, 10), soot: 0.15, smoke: 0.12, root: 0, bed: 0.75, mottle: 0.6, fiber: mix(0.2, 0.7), silk: 0.012, glow: 0.85, aura: 2, lean: [0, 0, 0, 0],
      thick: [0.88, 1.16], tone: [1.95, 1.5, 1.08], depth: [0.82, 0.92, 1, 1], round: [0.5, toV(y0 + 0.06), low > 0.5 ? 0 : 4], hair: [1, 3.4, mix(1.7, 1), 0.1], halo: [255, 132, 78]
    };
  }

  /** 櫻吹雪火：粉色的火被風一陣陣吹斜，火尖剝落成一小片一小片的火，像花瓣一樣翻著、飄著，燒完就散了。 */
  function sakura() {
    const g = (Math.sin(T * 0.72) * 0.6 + Math.sin(T * 1.9 + 1.3) * 0.32 + (wave(T * 0.7) - 0.5) * 0.5) * B('gust', 1);
    hearth({ w: 0.5, heat: 0.66, rise: 1.5, size: 0.125, lean: g * 0.3, n: 13, on: [0, 1, 2] });
    tongues({ w: 0.34, heat: 0.84, rise: 1.7, size: 0.145, pace: 0.8, on: [0, 1, 2] });
    const many = B('petals', 1);
    state.petals ??= [];
    for (let i = count(11 * many, 'petal'); i > 0 && state.petals.length < 38 * Math.max(0.6, many); i -= 1) {
      state.petals.push({ x: rand(-0.24, 0.24) + g * 0.16, y: rand(0.42, 1.25), vx: g * 0.4 + rand(-0.45, 0.45), vy: rand(0.15, 0.5), age: 0, life: rand(2.4, 4.4), size: rand(0.03, 0.05), turn: rand(0, TAU), spin: rand(-1.8, 1.8), seed: rand(0, 9) });
    }
    for (const f of state.petals) {
      f.age += DT;
      f.turn += (f.spin + 1.2 * Math.sin(f.seed + f.age * 2)) * DT;
      f.vx += (g * 0.55 + 0.3 * Math.sin(f.seed + f.age * 2.3) - f.vx) * DT * 1.6;
      f.vy += (-0.1 + 0.2 * Math.cos(f.seed * 2 + f.age * 1.9) - f.vy) * DT * 1.1;
      f.x += f.vx * DT;
      f.y += f.vy * DT;
      const k = f.age / f.life;
      const fade = clamp(k / 0.1) * clamp((1 - k) / 0.4);
      // 一小片彎彎的火：中間寬、兩頭尖；翻面的時候變窄
      const wide = 0.4 + 0.6 * Math.abs(Math.cos(f.turn * 0.7 + f.seed));
      for (let j = -2; j <= 2; j += 1) {
        const u = j / 2;
        const a = f.turn + u * 0.7;
        put(f.x + Math.cos(a) * u * f.size * 0.95, f.y + Math.sin(a) * u * f.size * 0.95, f.size * (0.72 - 0.42 * u * u) * wide, 1.3 * fade * (1 - 0.3 * u * u), f.vx, f.vy, null, 3);
      }
    }
    state.petals = state.petals.filter((f) => f.age < f.life && f.y > 0 && Math.abs(f.x) < 1.05 && f.x * f.x + (f.y - CENTER) ** 2 < 1.1);
    return { ...CAMP, air: [1, 1, 1, 0.06], chill: [1, 1, 1, 2.4], lift: 8, stiff: 3.2, wild: 4.4, cool: 1.25, coolHot: 0.2, draft: [0.68, 0.44], wind: [g * 3.6, 0], soot: 0.15, glow: 0.7, thick: [0.82, 1.25], tone: [2.4, 1.7, 1.06], hair: [0.75, 3, 1.1, 0.26] };
  }

  /** 星河火：火捲成一座斜斜旋轉的星系。兩條旋臂是被轉動拉長的火絲，越往外越細，散成點點火星。 */
  function galaxy() {
    const spin = B('spin', 1);
    const size = 0.86 * Math.min(1.06, B('funnel', 1) ** 0.4) * Math.min(1.08, 0.4 + 0.6 * vigor);
    const flat = 0.56; // 斜著看，壓扁多少
    state.angle = (state.angle ?? 0) + DT * 0.95 * spin;
    const [ca, sa] = [Math.cos(-0.3), Math.sin(-0.3)];
    const place = (r, a) => {
      const qx = Math.cos(a) * r * size;
      const qy = Math.sin(a) * r * size * flat;
      return [ca * qx - sa * qy, sa * qx + ca * qy];
    };
    const cy = CENTER + 0.04;
    for (let arm = 0; arm < 4; arm += 1) {
      const main = arm < 2; // 兩條主臂，中間各夾一條淡淡的
      const steps = main ? 92 : 54;
      for (let i = 0; i < steps; i += 1) {
        const u = i / (steps - 1);
        const r = 0.06 + u ** 1.15 * (main ? 0.94 : 0.74);
        const a = state.angle - 2.6 * Math.log(r + 0.1) + (main ? arm : arm - 1.5) * Math.PI;
        const off = (chance(i * 3.7 + arm * 91) - 0.5) * 0.09 * (0.3 + r); // 旋臂是一大片散開的火，不是一條管子
        const [x, y] = place(r + off, a);
        const [nx, ny] = place(r + off, a + 0.02);
        const v = (1.7 * spin * (0.4 + 0.75 * r)) / 0.02;
        const heat = (main ? 0.66 - 0.36 * r : 0.26 - 0.12 * r) * Math.min(1, 0.35 + r * 2) * (0.5 + 0.75 * wave(T * 0.9 + i * 0.22 + arm * 40));
        put(x, cy + y, (main ? 0.062 : 0.045) * (1.15 - 0.45 * r), heat * 0.8, (nx - x) * v, (ny - y) * v, arm % 2, Math.sin(a) < 0 ? 2 + (i % 2) : i % 2); // 近的這一半在前面
        if (r > 0.45 && Math.random() < DT * 0.5 * spin * (main ? 1 : 0.4)) fly(x, cy + y, (nx - x) * v * 1.2, (ny - y) * v * 1.2, rand(1, 2.4), rand(0.008, 0.018), Math.random() < 0.5 ? 2 : 1);
      }
    }
    // 星系的中心：一團最亮的火
    for (let i = 0; i < 6; i += 1) {
      const a = state.angle * 1.6 + (i / 6) * TAU;
      const [x, y] = place(0.075, a);
      put(x, cy + y, 0.05, 0.62, -Math.sin(a) * 0.6 * spin, Math.cos(a) * 0.4 * spin, i % 2, 1 + (i % 3));
    }
    put(0, cy, 0.052, 1.15, 0, 0, null, 2);
    return {
      lift: 0.2, draft: [0, 0.4], stretch: 0, swirl: 4, wild: 1.2, stiff: 0, cool: 0.95, coolHot: 0.3, damp: 1.2, drive: 20, soot: 0.15, bed: 0.55, root: 0, glow: 0.6, aura: 1.2, mottle: 1.5, fiber: 0.5, lean: [0, 0, 0, 0],
      thick: [1, 1.5], hair: [1.1, 2.4, 3, 0.22]
    };
  }

  // ---------- 史詩與特殊火 ----------
  /** 心願火：一顆燃燒的心，每一次心跳都往外推一圈火。 */
  function heart() {
    const beat = (T / 1.1) % 1;
    const at = Math.floor(T / 1.1);
    if (state.beat !== at) {
      state.beat = at;
      cue('heartbeat', { strength: B('beat', 1) });
    }
    const pulse = (Math.exp(-((beat / 0.07) ** 2)) + 0.7 * Math.exp(-(((beat - 0.22) / 0.07) ** 2))) * B('beat', 1);
    const size = 0.52 * (1 + 0.07 * pulse);
    HEART.forEach(([hx, hy], i) => {
      const x = hx * size;
      const y = hy * size;
      const flick = wave(T * 2.4 + i * 0.55);
      const top = clamp(0.35 + hy); // 上緣的火舌竄得高，下半部貼著邊燒
      const heat = (0.24 + 0.72 * flick ** 1.6) * (0.7 + 0.5 * top) * (hy < -0.8 ? 0.5 : 1) * (0.8 + 0.8 * pulse) * Math.sqrt(B('density', 1));
      put(x, y + CENTER - 0.06, 0.04 + 0.014 * flick * top, heat, x * (0.2 + 2.4 * pulse), 0.2 + 0.5 * top * flick + y * 2 * pulse);
      put(x, y + CENTER - 0.06, 0.03, 0.55 + 0.35 * pulse + 0.15 * flick, x * 2.2 * pulse, 0.05 + y * 2 * pulse, null, 3); // 最前面一圈穩穩的邊：火再怎麼竄都看得出是一顆心
    });
    embers(2, { w: 0.4, y: [0.5, 1.1] });
    return { lift: 8, draft: [0.34, 0.6], stretch: 3.5, swirl: 6, wild: 4.8, stiff: 4.5, cool: 1.6, coolHot: 0.2, mottle: 1.3, fiber: 0.5, root: 0, bed: 0.7, soot: 0.25, glow: 0.62 + 0.4 * pulse, inner: pulse, hair: [0.75, 3, 1, 0.24] };
  }

  /** 回聲火：中央的火每隔一拍送出一圈火環，一圈比一圈弱，像聲音散開。 */
  function echo() {
    hearth({ w: 0.26, heat: 0.6, rise: 1.4, size: 0.115, n: 9, on: [1, 2] });
    tongues({ w: 0.16, heat: 0.84, rise: 1.5, size: 0.125, on: [1, 2] });
    const period = 1.8;
    const rings = B('rings', 3);
    const speed = 0.72 * B('ringSpeed', 1);
    const life = B('ringLife', 1) * 1.15;
    state.rings ??= [];
    const cycle = Math.floor(T / period);
    for (let k = 0; k < rings; k += 1) {
      const due = k * (rings > 3 ? 0.3 : 0.32);
      if (T % period >= due && state[`r${k}`] !== cycle && T % period < due + 0.25) {
        state[`r${k}`] = cycle;
        const strength = (rings > 3 ? 0.8 : 0.62) ** k;
        state.rings.push({ age: 0, strength });
        cue('echo', { strength, index: k });
      }
    }
    state.rings = state.rings.filter((ring) => ring.age < life);
    for (const ring of state.rings) {
      ring.age += DT;
      const u = ring.age / life;
      const r = 0.25 + ring.age * speed; // 從火的外圍開始散，不然會在火身上留下一道道橫紋
      const n = Math.round(56 + 150 * r);
      ring.turn = ((ring.turn || 0) + 0.618) % 1;
      for (let i = 0; i < n; i += 1) {
        const a = ((i + ring.turn) / n) * TAU;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (y < 0.1 && Math.abs(x) < 0.13) continue; // 從火的後面經過
        const heat = Math.min(1, ring.age * 9) * ring.strength * 1.5 * (1 - u) ** 1.1 * (0.72 + 0.5 * wave((i / n) * 22 + ring.age * 4));
        const behind = clamp(0.5 + 1.6 * Math.sin(a));
        for (const [layer, part] of [[0, behind], [3, 1 - behind]]) put(x, y + CENTER, 0.03 + 0.012 * r, heat * 0.9 * part, Math.cos(a) * speed, Math.sin(a) * speed, null, layer);
      }
    }
    return { ...CAMP, air: [0.08, 1, 1, 0.08], chill: [1.7, 1, 1, 1.7], lift: 9, swirl: 5, wild: 2, cool: 1.5, coolHot: 0.16, draft: [0.6, 0.2], mottle: 0.7, fiber: 0.3, drive: 16, bed: 0.8, soot: 0.3, depth: [0.95, 0.9, 1, 1], hair: [0.8, 2.6, 3, 0.1] };
  }

  /** 歸藍趴火：四簇小火跟著 120 BPM 跳舞。前四拍輪流跳，後四拍手牽手一起往左、往右甩，第八拍一起蹦上去。 */
  function party() {
    const beat = 0.5;
    const phase = (T / beat) % 1;
    const index = Math.floor(T / beat);
    const step = index % 8;
    const together = step >= 4;
    const jump = Math.sin(Math.PI * Math.min(1, phase * 1.5)) ** 0.7;
    const side = together ? (step % 2 ? -1 : 1) : 0;
    state.sway = (state.sway || 0) + (side * (step === 7 ? 0 : 1) - (state.sway || 0)) * (1 - Math.exp(-DT * 9));
    [-0.51, -0.17, 0.17, 0.51].forEach((home, i) => {
      const mine = together ? step === 7 || step === 5 : (index + i) % 2 === 0;
      const hop = mine ? jump : 0.12;
      const x = home + state.sway * 0.075;
      const y = -Math.abs(home) * 0.07;
      hearth({ x, y, w: 0.12, heat: 0.56 + 0.35 * hop, rise: 0.9 + 1.7 * hop, size: 0.088, n: 9, seed: i + 1, lean: state.sway * 0.7 });
      put(x - 0.02, y + 0.05, 0.095, 0.56 + 0.6 * hop, state.sway * 0.9, 1 + 2 * hop, null, i);
      put(x + 0.02, y + 0.03, 0.08, 0.48 + 0.4 * hop, state.sway * 0.9, 0.8 + 1.6 * hop, null, (i + 2) % 4);
      if (state.beat !== index && mine) {
        burst(x, 0.34, Math.round((step === 7 ? 9 : 6) * B('confetti', 1)), { speed: [0.6, 1.5], fan: 0.26, life: [0.5, 1.1], size: [0.008, 0.015] });
        push(x, 0.1, state.sway * 0.5, 0.9, 0.16);
      }
    });
    if (state.beat !== index) {
      state.beat = index;
      cue('beat', { index });
    }
    return { ...CAMP, lift: 10, swirl: 6, stiff: 7, wild: 3, cool: 1.5, draft: [0.62, 0.9], lean: [0, 0, 0, 0], stretch: 2.8, mottle: 1.3, wind: [state.sway * 3, 0], hair: [0.6, 3.6, 1, 0.3] };
  }

  /**
   * 破曉火：天邊先是一線暗紅的火，中央亮起來，一顆熔化的太陽從炭裡慢慢鼓出來、拉長，拖著一截越來越細的頸子離開地面，
   * 像一滴液態的火。斷開之後它微微晃盪，長長短短的火舌從它身上往四面流出去；最後它越升越高、越縮越小，天邊又亮起一線紅。
   */
  function dawn() {
    const PERIOD = 16;
    const round = T / PERIOD + 0.11; // 剛點起來就看得到太陽冒出頭
    const p = round % 1;
    const ease = (v) => clamp(v) ** 2 * (3 - 2 * clamp(v));
    const LOOSE = 0.42; // 一輪裡的這個時候，太陽和地面斷開
    const gone = ease((p - 0.82) / 0.15); // 越升越高、越縮越小
    const first = p > 0.9 ? 0.75 * ease((p - 0.93) / 0.05) : 0.75 + 0.25 * ease(p / 0.12) - 0.75 * ease((p - 0.8) / 0.1); // 天邊那一線：上一顆太陽走遠了，它又亮起來
    const rise = ease(p / LOOSE);
    const sky = p > 0.88 ? ease((p - 0.88) / 0.1) : 1 - ease(p / 0.3); // 太陽還沒出來，天先亮了
    const full = Math.min(1.1, vigor);
    const since = (p - LOOSE) * PERIOD;
    const free = since > 0 ? Math.exp(-since / 1.8) : 0;
    if (since > 0 && state.loose !== Math.floor(round)) {
      state.loose = Math.floor(round);
      burst(0, 0.14, 14, { speed: [0.3, 1.1], fan: 0.5, life: [0.6, 1.3] });
    }
    // 拉長：越往上被頸子拉得越長；斷開以後彈回去，晃幾下才停
    const pull = since > 0 ? 0.17 * free * Math.cos(since * 4.2) : 0.17 * ease((rise - 0.35) / 0.6);
    const wobble = pull + 0.018 * Math.sin(T * 1.7);
    const r = (0.17 + 0.12 * rise) * (1 - 0.8 * gone) * B('sunSize', 1) * full;
    const [rx, ry] = [r * (1 - 0.75 * wobble), r * (1 + wobble)];
    const cy = -0.18 + 0.68 * rise + 0.02 * Math.sin(T * 0.8) + 0.5 * gone ** 1.4;
    const heat = (0.3 + 0.7 * rise) * (1 - gone ** 5);
    const land = (x) => -0.13 * x * x; // 炭堆的高低
    const above = (x, y) => y > land(x) - 0.02;

    // 天邊那一線：火貼著炭往兩旁流開，一波一波；太陽離開的時候盪出一圈
    const glow = B('horizon', 1);
    for (let j = 0; j < 100; j += 1) {
      const x = (j / 99) * 1.36 - 0.68;
      const out = Math.abs(x);
      const thin = 1 - (out / 0.72) ** 4; // 到火環邊淡掉
      const near = Math.exp(-((x / (0.1 + 0.42 * first)) ** 2));
      const wash = Math.max(0, Math.sin(out * 9 - T * 1.8 + 2 * wave(T * 0.4 + x * 2))) ** 2;
      const ring = free * Math.exp(-(((out - 0.1 - since * 0.34) / 0.09) ** 2));
      put(
        x, land(x) + 0.012 + 0.012 * wash, 0.024 + 0.014 * near + 0.018 * ring,
        (0.27 + (0.36 + 0.14 * sky) * near * first + 0.2 * wash + 0.6 * ring) * glow ** 0.8 * (0.6 + 0.7 * wave(T * 0.9 + x * 6)) * (0.72 + 0.28 * first) * thin, Math.sign(x) * (0.35 + 0.3 * wash) * thin, 0.05 + 0.4 * ring + 0.22 * sky * near, null, 2 + (j & 1)
      );
    }
    // 從那一線上竄起來的小火舌，往外斜斜地飄
    for (let k = 0; k < 20; k += 1) {
      const turn = T / (1 + 0.8 * chance(k * 3.3)) + k * 0.37;
      const age = turn % 1;
      const id = Math.floor(turn) * 7.1 + k * 13;
      const x0 = (chance(id) * 2 - 1) * 0.64;
      const near = Math.exp(-((x0 / 0.42) ** 2)) * first;
      const tall = (0.03 + 0.1 * chance(id + 3) ** 2) * (0.8 + 0.6 * near + 0.7 * sky) * glow * Math.sin(Math.PI * age) ** 0.6;
      const lean = Math.sign(x0) * (0.5 + 0.8 * chance(id + 5));
      for (let i = 0; i <= 6; i += 1) {
        const u = i / 6;
        put(x0 + lean * tall * u * u, land(x0) + 0.01 + tall * u, 0.02 * (1 - u) ** 0.9 + 0.007, (0.5 - 0.36 * u) * Math.sin(Math.PI * age), lean * 0.6 * u, 0.3 + 0.6 * u, null, k & 1);
      }
    }
    // 頸：太陽和地面之間那一截熔化的火，兩頭寬、中間細，越拉越細
    const neck = rx * 0.92 * (1 - ease((p - 0.22) / (LOOSE - 0.22)));
    const low = cy - ry * 0.8;
    if (since < 0 && low > 0) {
      const rows = Math.max(2, Math.ceil(low / 0.03));
      for (let i = 0; i <= rows; i += 1) {
        const y = (i / rows) * low;
        const wide = neck + 0.16 * r * (Math.exp(-y / 0.04) * 1.6 + Math.exp(-(low - y) / 0.05));
        const n = Math.max(1, Math.ceil(wide / 0.032));
        for (let j = -n; j <= n; j += 1) put((j / n) * wide, y, Math.max(0.02, Math.min(0.045, wide)), 0.62 * heat * (0.7 + 0.5 * wave(T * 1.4 + i + j * 2)), -(j / n) * 0.25, 0.65, null, 2 + ((i + j) & 1));
      }
    }
    // 太陽：一滴熔化的火。裡面的火繞著中央慢慢地旋，越靠近中央轉得越快、越亮
    const N = Math.round(60 + 900 * rx * ry);
    for (let i = 0; i < N; i += 1) {
      const q = Math.sqrt((i + 0.5) / N) * 0.95;
      const a = i * 2.39996 + T * 0.3;
      const [x, y] = [Math.cos(a) * q, Math.sin(a) * q];
      if (!above(x * rx, cy + y * ry)) continue;
      const spin = (0.75 - 0.45 * q) * rise;
      const [vx, vy] = [-y * spin, x * spin + 0.3 * (1 - rise)];
      put(x * rx, cy + y * ry, 0.05 + 0.05 * r, (0.17 + 0.4 * (1 - q * q) ** 1.9 + 0.12 * wave(T * 0.9 + x * 4 + y * 3 + 30)) * heat, vx, vy, null, 3);
      const vein = wave(T * 0.8 + q * 9 - a + 60) * wave(T * 0.6 - y * 6 + 90);
      if (vein > 0.36) put(x * rx, cy + y * ry, 0.026, 1.1 * (vein - 0.32) * heat * (1.1 - q), vx, vy, null, 2);
    }
    // 日冕：太陽外面薄薄的一圈火，慢慢往外流，把光芒的根連在一起
    for (let i = 0; i < 40; i += 1) {
      const a = (i / 40) * TAU + T * 0.1;
      for (let k = 0; k < 3; k += 1) {
        const q = 0.94 + k * 0.13;
        const [x, y] = [Math.cos(a) * q * rx, cy + Math.sin(a) * q * ry];
        if (above(x, y)) put(x, y, 0.045, (0.24 - 0.075 * k) * heat * (0.6 + 0.8 * wave(T * 0.8 + i * 0.9 - k)), Math.cos(a) * 0.35 - Math.sin(a) * 0.2, Math.sin(a) * 0.35 + Math.cos(a) * 0.2, null, i & 1);
      }
    }
    // 光芒：一道一道又細又長的火舌，長短相間，全都往同一邊微微地彎；朝上的比較長
    const RAYS = 27;
    for (let i = 0; i < RAYS; i += 1) {
      const a = ((i + 0.4 * chance(i * 3.1)) / RAYS) * TAU + 0.06 * Math.sin(T * 0.5 + i * 1.7) + Math.PI / 2;
      const d = Math.sin(a);
      const big = i % 3 ? 0.4 : 1;
      const long = (0.05 + 0.46 * big * (0.6 + 0.7 * wave(T * 0.55 + i * 7.3))) * rise ** 1.5 * (0.7 + 0.42 * d) * Math.sqrt(full) * (1 - 0.72 * gone);
      if (long < 0.03) continue;
      const curl = 0.28 + (wave(T * 0.45 + i * 3.7) - 0.5) * 0.5;
      const n = Math.round(8 + long * 42);
      for (let k = 0; k <= n; k += 1) {
        const u = k / n;
        const q = 0.86 + (u * (long + 0.14 * r)) / r;
        const w = a + curl * u * u * Math.min(1, long * 2.4);
        const [x, y] = [Math.cos(w) * q * rx, cy + Math.sin(w) * q * ry];
        if (!above(x, y)) break;
        put(x, y, Math.max(0.0095, Math.min(0.046, 0.016 + 0.11 * long) * (1 - u) ** 1.1 + 0.004), (0.66 - 0.52 * u) * heat ** 0.7 * (0.75 + 0.45 * wave(T * 1.5 + i * 5 - u * 3)), Math.cos(w) * (0.4 + 1.2 * u), Math.sin(w) * (0.4 + 1.2 * u), null, (i >> 1) % 2 ? 1 : 0);
      }
    }
    // 日珥：一道細細的火從太陽身上拱起來，再彎回去
    for (let k = 0; k < 4; k += 1) {
      const turn = T / 3.8 + k / 4;
      const age = turn % 1;
      const id = Math.floor(turn) * 5.3 + k * 17;
      const a0 = (0.02 + 0.96 * chance(id)) * Math.PI;
      const way = chance(id + 2) < 0.5 ? -1 : 1;
      const [wide, tall] = [0.2 + 0.25 * chance(id + 4), (0.1 + 0.12 * chance(id + 6)) * Math.sin(Math.PI * age) ** 0.7 * rise];
      let last = null;
      for (let i = 0; i <= 18; i += 1) {
        const u = i / 18;
        const w = a0 + way * (u - 0.5) * wide * (1 + 0.8 * Math.sin(Math.PI * u) * (u - 0.5));
        const q = 0.94 * r + tall * Math.sin(Math.PI * u) ** 0.8;
        const [x, y] = [Math.cos(w) * q * (rx / r), cy + Math.sin(w) * q * (ry / r)];
        if (last && above(x, y)) {
          const m = Math.hypot(x - last[0], y - last[1]) || 1;
          put(x, y, 0.013, 0.95 * Math.sin(Math.PI * age) * heat, ((x - last[0]) / m) * 0.7, ((y - last[1]) / m) * 0.7, null, 2);
        }
        last = [x, y];
      }
    }
    if (rise > 0.5) for (let i = count(5 * rise * (1 + 3 * gone * (1 - gone) * 4) * B('spray', 1), 'ray'); i > 0; i -= 1) {
      const a = rand(-0.1, 1.1) * Math.PI;
      fly(Math.cos(a) * r, cy + Math.sin(a) * r, Math.cos(a) * rand(0.4, 1.2), Math.sin(a) * rand(0.4, 1.2), rand(0.7, 1.7), rand(0.007, 0.015), Math.random() < 0.5 ? 0 : 1);
    }
    const light = Math.max(rise * (1 - 0.7 * gone), 0.9 * sky);
    return {
      lift: 1.3, draft: [0.03, 0.7], stretch: 0, swirl: 4, wild: 1.3, stiff: 0.6, drive: 30, cool: 1.7, coolHot: 0.24, fiber: 0.3, soot: 0.1, smoke: 0.08, bed: 0.75, root: 0.03, glow: 0.6 + 0.35 * light, aura: 1.4 + 1.8 * light, mottle: 0.7, lean: [0, 0, 0, 0],
      thick: [0.86, 1.12], tone: [1.9, 1.5, 1.08], round: [toU(0), toV(cy), 4], hair: [0.95, 3.4, 1.8, 0.12], halo: [255, 128, 74]
    };
  }

  /** 黯火：黑色的火，把光吞掉，只有燃燒面透出紫光。 */
  function dark() {
    const deep = B('shadow', 1);
    hearth({ w: 0.46, heat: 0.8 * Math.sqrt(deep), rise: 1.2, size: 0.16, lick: 0.85, n: 10 });
    tongues({ w: 0.3, heat: Math.sqrt(deep), rise: 1.3, size: 0.17, pace: 0.8 });
    embers(2.4, { w: 0.35, y: [0.3, 1], size: [0.011, 0.02] });
    return { ...CAMP, mode: 1, lift: 9, swirl: 9, wild: 6, cool: 1, draft: [0.6, 0.42], soot: 0.4, smoke: 0.14, silk: 0.014, glow: 1.2, depth: [0.75, 0.9, 1.1, 1.25], bed: 0.9, hair: [0.22, 2, 0.8, 0.12] };
  }

  /**
   * 純正星火：一縷細細的火從炭裡升上來，在空中開成一顆星。火從星心流出去，一絲一絲彎向離它最近的尖端，越流越快、越收越細，
   * 所以星的邊是往裡凹的、薄得像紗。它慢慢地呼吸，每隔幾秒從星心亮起來，那道亮光沿著尖端流出去——星星就是這樣眨眼的。
   */
  function pure() {
    const body = state.body ??= { x: 0, v: 0, grown: 0 };
    for (const p of pokes) body.v += clamp(p.vx * SPAN * 0.5, -1.2, 1.2) * Math.exp(-(((p.y - 0.5) * SPAN) ** 2) * 1.2);
    const want = clamp(tilt[0] / Math.max(0.3, tilt[1]), -0.8, 0.8) * 0.4 + 0.012 * Math.sin(T * 0.7);
    body.v += (-26 * (body.x - want) - 2.4 * body.v) * DT;
    body.x = clamp(body.x + body.v * DT, -0.5, 0.5);
    body.grown += (1 - body.grown) * (1 - Math.exp(-DT * 1.9));
    const alive = body.grown * Math.min(1.2, 0.1 + 0.9 * vigor);
    const star = B('star', 1) ** 0.5;
    const cy = 0.56;
    const strong = breath() * Math.sqrt(B('density', 1));
    const blink = ((T / 4.6) % 1) * 2.1 - 0.15; // 眨眼：一道亮光從星心流到尖端
    const calm = 1 + 0.03 * Math.sin(T * 1.3) + 0.05 * Math.exp(-(((blink - 1) / 0.3) ** 2));
    const M = 0.5; // 星形的邊凹得多深
    const reach = (long) => long * alive * star * calm;
    const [up, down, wide] = [reach(0.94) * B('height', 1), Math.min(reach(0.58), cy + 0.03), reach(0.67) * B('width', 1)];
    const lean = (y) => body.x * (y > 0 ? (y / up) ** 2 : 0.12 * (-y / down)); // 往上的那一道最會晃
    const shine = (u, seed) => 0.8 + 0.3 * wave(T * 1.2 + seed - u * 3) + 0.8 * Math.exp(-(((u - blink) / 0.16) ** 2));
    // 星的身體：鋪滿一顆往裡凹的星。每一處的火都流向離它最近的尖端，同時往中線收攏；越靠近邊越薄。
    // （上下的火和左右的火各在一層空氣裡，才不會互相推擠；融合火就是一道一種顏色）
    const fill = (gap, size, swell, strength, layer) => {
      const rows = Math.ceil((up * swell) / (gap * 0.866));
      const cols = Math.ceil((wide * swell) / gap);
      for (let row = -rows; row <= rows; row += 1) {
        const y = row * gap * 0.866;
        const b = Math.abs(y) / ((y >= 0 ? up : down) * swell);
        if (b >= 1) continue;
        for (let col = -cols; col <= cols; col += 1) {
          const x = (col + (row & 1) * 0.5) * gap;
          const a = Math.abs(x) / (wide * swell);
          const deep = 1 - (a ** M + b ** M) ** (1 / M); // 0 是邊、1 是星心
          if (deep <= 0) continue;
          const share = (b * b) / (a * a + b * b + 1e-6); // 1 流向上下、0 流向左右
          const vx = Math.sign(x) * (0.15 + 1.1 * a) * (1 - share) - x * 1.6 * share;
          const vy = Math.sign(y) * (0.15 + 1.1 * b) * share * (y < 0 ? -0.6 : 1) - y * 1.6 * (1 - share);
          put(x + lean(y), cy + y, size, strong * strength * (0.12 + 0.88 * deep ** 0.9) * shine(Math.max(a, b), layer * 5 + Math.atan2(y, x)), vx, vy, null, layer < 2 ? layer : share > 0.5 ? 3 : 2);
        }
      }
    };
    fill(0.037, 0.046, 0.92, 0.62, 3);
    fill(0.055, 0.075, 1.12, 0.24, 0);
    // 四道光：從星心直直地伸到尖端，越來越細、越來越淡。往下的那一道是它的根，火從炭裡往上流
    [[0, up, 1, 3], [wide, 0, 1, 2], [0, -down, -0.7, 3], [-wide, 0, 1, 2]].forEach(([tx, ty, way, layer], k) => {
      const long = Math.hypot(tx, ty);
      const m = Math.round(10 + long * 46);
      for (let i = 1; i <= m; i += 1) {
        const u = i / m;
        const flow = ((0.35 + 1.05 * u) * way) / long;
        put(tx * u + lean(ty * u), cy + ty * u, 0.0095 + 0.02 * (1 - u) ** 2, strong * (0.8 - 0.35 * u) * (1 - u ** 5) * shine(u, k * 9), tx * flow, ty * flow, null, layer);
      }
    });
    // 四道尖端之間，淡淡的短光：各自一明一滅
    for (let k = 0; k < 4; k += 1) {
      const a = Math.PI / 4 + (k * Math.PI) / 2;
      const long = reach(0.38) * (0.85 + 0.3 * wave(T * 0.8 + k * 5));
      const lit = 0.4 + 0.8 * wave(T * 0.9 + k * 7);
      for (let i = 4; i <= 24; i += 1) {
        const u = i / 24;
        put(Math.cos(a) * u * long + 0.2 * body.x * u, cy + Math.sin(a) * u * long, 0.0095 + 0.034 * (1 - u) ** 1.3, 0.8 * strong * (1 - 0.72 * u) * lit, Math.cos(a) * (0.3 + 0.6 * u), Math.sin(a) * (0.3 + 0.6 * u), null, k % 2);
      }
    }
    for (let i = count(3.2 * alive * (B('sparks', 0) ? 1.6 : 1), 'dust'); i > 0; i -= 1) {
      const a = rand(0, TAU);
      fly(Math.cos(a) * 0.1, cy + Math.sin(a) * 0.1, Math.cos(a) * rand(0.1, 0.3), Math.sin(a) * rand(0.1, 0.3) + 0.12, rand(1.8, 3.4), rand(0.007, 0.014), 2);
    }
    return {
      lift: 0.7, draft: [0.02, 0.4], lean: [0, 0, 0, 0], swirl: 0, wild: 0, stiff: 0.6, drive: 40, cool: 1.7, coolHot: 0.3, damp: 0.6, stretch: 0, fiber: 0.15, silk: 0.014, veil: 0.2, glow: 0.8, soot: 0, smoke: 0, mottle: 0.25, bed: 0.75, root: 0, aura: 1.8,
      thick: [0.9, 1.15], tone: [1.8, 1.5, 1.04], round: [toU(0), toV(cy), 4], hair: [1, 3.4, 1.9, 0.04], halo: [255, 184, 104]
    };
  }

  /** 極光火：火拉成一整片又薄又高的簾子。成千上百道細細的火從炭上直直往上抽，根是綠的，越往上越藍、越紫；整片簾子慢慢地擺、慢慢地摺。 */
  function aurora() {
    const fold = Math.min(1.5, B('fold', 1));
    let gain = 0.9 + 0.12 * Math.sin(T * 0.9);
    if (B('phantom', 0)) gain *= 0.55 + 0.6 * Math.abs(Math.sin(T * 1.7) * Math.sin(T * 0.63 + 1));
    for (let l = 0; l < 3; l += 1) {
      const wide = 0.62 - 0.07 * l;
      const across = (q) => (q * 2 - 1) * wide + fold * (0.1 * Math.sin(q * TAU * 1.15 + T * 0.42 + l * 2.1) + 0.05 * Math.sin(q * TAU * 2.7 - T * 0.6 + l * 1.3));
      const n = 58;
      for (let i = 0; i < n; i += 1) {
        const q = (i + 0.5) / n;
        const x = across(q);
        const dense = clamp(1.35 - Math.abs(across(q + 1 / n) - x) / 0.034, 0.25, 1.35); // 摺起來的地方疊得最厚、最亮
        const y = 0.02 - 0.15 * x * x + 0.05 * l + 0.03 * Math.sin(q * TAU * 1.7 + T * 0.3 + l);
        const ray = 0.6 * wave(T * 0.7 + q * 17 + l * 50) + 0.4 * wave(T * 0.4 + q * 7 + l * 17); // 一道一道，有高有低
        const heat = gain * dense * (0.5 + 0.6 * ray) * (0.8 - 0.1 * l) * vigor;
        const vx = 0.12 * fold * Math.cos(q * TAU * 1.15 + T * 0.42 + l * 2.1);
        put(x, y, 0.05, heat, vx, 1.1 + 1.5 * ray, null, 3 - l);
        put(x, y + 0.1, 0.044, heat * 0.7, vx, 1.3 + 1.5 * ray, null, 3 - l);
      }
    }
    embers(1.4, { w: 0.6, y: [0.3, 1.2], kind: 2, up: 0.3 });
    return {
      lift: 2.4, draft: [0.8, 1.6], stretch: 0.5, swirl: 1.4, wild: 1, stiff: 26, expand: 0.4, cool: 0.4, coolHot: 0.7, fiber: 0.8, bed: 0.8, root: 0.05, soot: 0, glow: 0.5, aura: 1.2, mottle: 0.8, lean: [0, 0, 0, 0],
      tip: [0.05, 0.86], thick: [1.1, 1.5], tone: [2.2, 1.5, 1.06], hair: [0.95, 5.2, 0.5, 0.2]
    };
  }

  /** 燧火：一股細長的火，火根透藍。火根裡不時「嚓」地一亮，像敲燧石一樣從底下迸出一把火星，火猛地竄高，再慢慢收回來。 */
  function flint() {
    const strong = B('strikePower', 1);
    state.strike ??= T + 0.6;
    if (T >= state.strike) {
      state.hit = T;
      state.strike = T + 2.4 * B('strikeEvery', 1) * rand(0.85, 1.15);
      burst(0, 0.07, Math.round(30 * strong), { speed: [0.9, 2.5 * Math.sqrt(strong)], fan: 0.4, life: [0.4, 0.95], size: [0.009, 0.018] });
      for (const layer of [1, 2, 3]) puff((layer - 2) * 0.05, 0.05, 0.12, 1.5 * Math.sqrt(strong), 0.13, (layer - 2) * 0.4, 1.8, layer);
      push(0, 0.08, 0, 1.1, 0.24);
      cue('flint', { power: strong });
    }
    const since = state.hit === undefined ? 9 : T - state.hit;
    const boost = clamp(since / 0.12) * clamp(1 - (since - 0.12) / 1.3) * strong;
    hearth({ w: 0.2, heat: 0.62 + 0.7 * boost, rise: 1.6 + 1.1 * boost, size: 0.12 + 0.02 * boost, n: 8, lick: 0.6 });
    tongues({ w: 0.12, heat: 0.7 + 0.5 * boost, rise: 1.8 + 1.1 * boost, size: 0.136 + 0.02 * boost });
    embers(1.4 + 5 * boost, { w: 0.12, y: [0.4, 0.9] });
    return { ...CAMP, lift: 13 + 3 * boost, swirl: 14, wild: 2.8, stiff: 9, cool: 1.12, draft: [0.5, 0.2], rootGain: 0.85 + 1.6 * Math.exp(-since * 5), hair: [0.6, 3.8, 0.9, 0.28] };
  }

  const TYPES = {
    ember: ember_, azure, dream, forest, spark, rainbow, frost, thunder, tide, heart, echo, 'blue-party': party, dawn, dark, 'pure-spark': pure,
    moon, phoenix, sakura, galaxy, aurora, flint
  };

  /** 一條曲曲折折的路（雷）。 */
  function bolt(x1, y1, x2, y2, rough) {
    let points = [[x1, y1], [x2, y2]];
    for (let depth = 0, r = rough; depth < 5; depth += 1, r *= 0.52) {
      const next = [points[0]];
      for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1];
        const b = points[i];
        next.push([(a[0] + b[0]) / 2 + rand(-1, 1) * r, (a[1] + b[1]) / 2 + rand(-1, 1) * r * 0.6], b);
      }
      points = next;
    }
    return { points };
  }

  function glowDot(c, x, y, r, rgb, alpha) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(rgb, alpha));
    g.addColorStop(0.35, rgba(rgb, alpha * 0.35));
    g.addColorStop(1, rgba(rgb, 0));
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // ---------- 變體共用的燒法 ----------
  function variantExtras() {
    for (let i = count(B('sparks', 0), 'v-sparks'); i > 0; i -= 1) burst(rand(-0.2, 0.2), rand(0.2, 0.9), 1, { speed: [0.8, 1.8], fan: 0.32, life: [0.6, 1.2] });
    for (let i = count(B('meteors', 0), 'v-meteors'); i > 0; i -= 1) {
      const side = Math.random() < 0.5 ? -1 : 1;
      fly(rand(-0.15, 0.15), rand(0.3, 0.8), side * rand(1.2, 2), rand(1, 1.6), rand(1.1, 1.7), rand(0.02, 0.03));
    }
    if (B('embers', 0)) embers(B('embers', 0) * 0.75, { w: 0.55, y: [0.1, 1.1], kind: B('emberBlink', false) ? 2 : 1, life: [2.2, 4.2], size: [0.012, 0.022], up: 0.25 });
    for (let i = count(B('drips', 0), 'v-drips'); i > 0; i -= 1) fly(rand(-0.25, 0.25), rand(0.15, 0.5), rand(-0.15, 0.15), rand(-0.5, -0.1), rand(0.8, 1.3), rand(0.02, 0.032), 0, 0.1);
  }

  // ---------- 儀式事件：點著、接到、傳出、交融、熄滅 ----------
  /**
   * 沿著鐵環燒的一圈火。arc 是燒到多滿（0～1，從 from 往兩邊跑）、size 是圈有多大（1 是貼著鐵環），
   * 圈縮小時，圓心同時從環中央落到炭上。
   */
  function hoop(arc, size, { spin = 1, pull = 0, heat = 1, two = false, from = Math.PI / 2 }) {
    const r = 0.05 + 0.92 * size;
    const cy = 0.14 + (CENTER - 0.14) * size;
    const n = Math.max(14, Math.round(86 * (0.22 + 0.78 * size)));
    for (let i = 0; i < n; i += 1) {
      const f = ((i + 0.5) / n) * 2 - 1; // -1～1，0 是起火的地方
      if (Math.abs(f) > arc) continue;
      const a = from + f * Math.PI + T * spin * 0.6;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      // 火沿著環有粗有細，慢慢繞著走
      const lick = 0.72 + 0.34 * Math.sin(a * 3 - T * 5.2) * Math.sin(a * 5 + T * 3.1) + 0.3 * wave(T * 9 + a * 11);
      const tip = Math.abs(f) > arc - 0.09 && arc < 1 ? 1.45 : 1; // 跑在最前面的火頭最亮
      const inward = pull + (s > 0 ? 0.35 + 1.5 * s : 0.3); // 上半圈的火往環裡面燒，不要一下子就飄出去
      const [x, y, big, hot] = [c * r, cy + s * r, (0.062 + 0.022 * lick) * (0.8 + 0.2 * size), heat * lick * tip];
      const [vx, vy, side] = [-s * spin - c * inward, c * spin - s * inward + 0.2, two ? (f < 0 ? 0 : 1) : null];
      put(x, y, big, hot, vx, vy, side);
      put(x, y, big * 0.62, hot * 0.8, vx, vy, side, 3);
      if (Math.random() < DT * 1.1 * tip) fly(x, y, vx * 0.6 + rand(-0.3, 0.3), vy * 0.6 + rand(0, 0.8), rand(0.5, 1.2), rand(0.009, 0.016));
    }
  }

  function runEvents() {
    let boost = 1;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const e = events[i];
      e.age += DT;
      const u = e.age / e.life;
      if (u >= 1) {
        events.splice(i, 1);
        continue;
      }
      if (e.name === 'ignite') {
        boost = Math.max(boost, 1 + 1.1 * Math.exp(-e.age * 3.6) * (e.strength || 1));
        if (!e.done) {
          e.done = true;
          for (const layer of [0, 1, 2]) puff((layer - 1) * 0.12, 0.1, 0.26, 1.5, 0.2, (layer - 1) * 0.7, 2.2, layer);
          push(0, 0.05, 0, 1.7, 0.5);
          burst(0, 0.08, Math.round(54 * (e.strength || 1)), { speed: [0.8, 3], fan: 0.42, life: [0.7, 1.7] });
        }
      } else if (e.name === 'arrive') {
        // 火從上方落進來：一道火流往下鑽進炭裡
        boost = e.age < 0.55 ? 0.02 : Math.max(boost, 1 + 0.8 * Math.exp(-(e.age - 0.55) * 3.4));
        const y = 1.85 - Math.min(1, e.age / 0.5) ** 1.4 * 1.8;
        if (e.age < 0.55) {
          for (let k = 0; k < 6; k += 1) put(Math.sin(e.age * 16 + k * 0.4) * 0.13 * (y / 1.8), y + k * 0.09, 0.11 - k * 0.011, 1.5 - k * 0.2, 0, -3.2);
          for (let k = count(60, 'arrive'); k > 0; k -= 1) fly(rand(-0.12, 0.12), y + rand(0, 0.4), rand(-0.5, 0.5), rand(-1.6, -0.2), rand(0.4, 1), rand(0.01, 0.018));
        } else if (!e.done) {
          e.done = true;
          push(0, 0.05, 0, 1.5, 0.5);
          burst(0, 0.06, 40, { speed: [0.8, 2.6], fan: 0.44, life: [0.6, 1.4] });
        }
      } else if (e.name === 'leave') {
        // 分出一道火往上飛走，自己的火不會變少
        boost = Math.max(boost, 1 + 0.7 * Math.exp(-e.age * 2.4));
        if (e.age < 0.6) {
          const y = 0.2 + (e.age / 0.6) ** 1.3 * 1.75;
          for (let k = 0; k < 5; k += 1) put(Math.sin(e.age * 14 + k * 0.5) * 0.1, y - k * 0.1, 0.1 - k * 0.01, 1.2 - k * 0.18, 0, 3.6);
          for (let k = count(70, 'leave'); k > 0; k -= 1) fly(rand(-0.1, 0.1), y - rand(0, 0.4), rand(-0.4, 0.4), rand(1.4, 3), rand(0.5, 1.1), rand(0.01, 0.018));
        }
      } else if (e.name === 'ringIn' || e.name === 'ringFuse') {
        // 火環疊著火環：火先沿著鐵環跑滿一圈，再打著轉往中間收，落進炭裡
        const two = e.name === 'ringFuse'; // 一人半圈，兩種顏色
        const close = clamp((e.age - 0.62) / 0.62);
        if (close < 1) {
          boost = two ? 0.3 * (1 - close) : 0.02;
          hoop(clamp(e.age / 0.46), 1 - close ** 1.7, { spin: 0.5 + 3 * close, pull: close * 2.6, heat: 1.35 + 0.35 * close, two, from: e.from ?? Math.PI / 2 });
        } else {
          boost = Math.max(boost, 1 + 0.85 * Math.exp(-(e.age - 1.24) * 3.4));
          if (!e.done) {
            e.done = true;
            push(0, 0.05, 0, 1.6, 0.5);
            if (two) for (const side of [-1, 1]) puff(side * 0.12, 0.24, 0.27, 1.3, 0.2, side * 0.8, 1.4, side < 0 ? 0 : 3, side < 0 ? 0 : 1);
            else for (const layer of [0, 1, 2]) puff((layer - 1) * 0.12, 0.1, 0.24, 1.3, 0.18, (layer - 1) * 0.7, 2, layer);
            burst(0, 0.12, 52, { speed: [0.8, 2.8], fan: two ? 0.8 : 0.46, life: [0.7, 1.6] });
          }
        }
      } else if (e.name === 'ringOut') {
        // 火從炭裡漫開、爬滿整圈鐵環，再從接觸的地方被接走；自己的火不會變少
        boost = Math.max(boost, 1 + 0.6 * Math.exp(-e.age * 2.2));
        const open = clamp(e.age / 0.5);
        const gone = clamp((e.age - 0.72) / 0.6);
        if (gone < 1) hoop(1 - gone, 0.12 + 0.88 * (1 - (1 - open) ** 2.2), { spin: 1.2, pull: -1.7 * (1 - open), heat: 1.3 * (1 - 0.3 * gone), from: e.from ?? Math.PI / 2 });
      } else if (e.name === 'ringSpark') {
        // 兩圈沒有火的鐵環擦過去：火星繞著環跑一圈，在炭上點著
        if (e.age < 0.55) {
          boost = 0.02;
          const a = Math.PI / 2 + (e.age / 0.55) * TAU;
          for (const side of [1, -1]) {
            const [x, y] = [Math.cos(a * side + (side < 0 ? Math.PI : 0)), Math.sin(a * side + (side < 0 ? Math.PI : 0))];
            for (let k = 0; k < 5; k += 1) put(Math.cos(a * side - side * k * 0.09 + (side < 0 ? Math.PI : 0)) * 0.96, CENTER + Math.sin(a * side - side * k * 0.09 + (side < 0 ? Math.PI : 0)) * 0.96, 0.066 - k * 0.007, 1.7 - k * 0.25, -y * side * 2 - x, x * side * 2 - y);
            for (let k = count(90, `ring${side}`); k > 0; k -= 1) fly(x * 0.97, CENTER + y * 0.97, -x * rand(0.2, 1.4) + rand(-0.5, 0.5), -y * rand(0.2, 1.4) + rand(-0.4, 0.6), rand(0.4, 1), rand(0.01, 0.018));
          }
        } else {
          boost = Math.max(boost, 1 + 1.1 * Math.exp(-(e.age - 0.55) * 3.6));
          if (!e.done) {
            e.done = true;
            for (const layer of [0, 1, 2]) puff((layer - 1) * 0.12, 0.1, 0.26, 1.5, 0.2, (layer - 1) * 0.7, 2.2, layer);
            push(0, 0.05, 0, 1.7, 0.5);
            burst(0, 0.08, 60, { speed: [0.8, 3], fan: 0.42, life: [0.7, 1.7] });
          }
        }
      } else if (e.name === 'fuse') {
        // 兩道火從左右繞進來，撞在一起
        if (e.age < 0.8) {
          boost = 0.35;
          const near = 1 - (e.age / 0.8) ** 1.6;
          for (const side of [-1, 1]) {
            const a = e.age * 5.2 + (side < 0 ? Math.PI : 0);
            for (let k = 0; k < 6; k += 1) {
              const b = a - k * 0.16;
              const r = near * 0.85 + 0.03;
              put(Math.cos(b) * r, 0.42 + Math.sin(b) * r * 0.62, 0.1 - k * 0.01, 1.4 - k * 0.18, -Math.sin(b) * 2.6, Math.cos(b) * 1.6, side < 0 ? 0 : 1);
            }
          }
        } else {
          boost = Math.max(boost, 1 + 0.6 * Math.exp(-(e.age - 0.8) * 3.6)); // 不要一片死白：撞在一起的時候，兩種顏色都要看得到
          if (!e.done) {
            e.done = true;
            for (const side of [-1, 1]) puff(side * 0.12, 0.3, 0.27, 1.3, 0.2, side * 0.8, 1.3, side < 0 ? 0 : 3, side < 0 ? 0 : 1);
            burst(0, 0.4, 60, { speed: [0.7, 2.8], fan: 1, life: [0.7, 1.6] });
          }
        }
      }
    }
    return boost;
  }

  function runPuffs() {
    for (let i = puffs.length - 1; i >= 0; i -= 1) {
      const p = puffs[i];
      p.age += DT;
      if (p.age > p.life) {
        puffs.splice(i, 1);
        continue;
      }
      sim.add(toU(p.x), toV(p.y), p.size / SPAN, p.heat * (1 - p.age / p.life), p.vx / SPAN, p.vy / SPAN, duo ? (duo === 2 ? 1 - p.tint : p.tint) : 0, p.layer);
    }
  }

  // ---------- 主流程 ----------
  const SIM = {
    lift: 9, // 浮力：越大火越高越急
    damp: 0.35, // 空氣阻力
    stiff: 4.5, // 橫向阻力：讓火站得直
    drive: 9, // 空氣跟著火種走的程度
    swirl: 15, // 渦流：越大火舌越捲
    wild: 4.2, // 周圍空氣的亂流：越大火越碎
    expand: 1.3, // 燃燒膨脹：火腹鼓起來
    draft: [0, 0.2], // 火堆自己抽上來的風：強度（畫布／秒）、寬度
    stretch: 2, // 越往上抽得越快：火舌被拉長的程度
    mottle: 1, // 冷熱不均：火裡的紋理與破洞
    crisp: 0.65, // 火舌的邊有多銳利
    cool: 0.85, // 冷卻（外焰）
    coolHot: 0.7, // 冷卻（火心）
    catch: 24, // 點著的速度
    soot: 0.32, // 煙
    smokeFade: 1.1,
    smokeLift: 0.4,
    fall: [0, 0], // 寒氣往兩旁流、往下沉的速度（畫布／秒）
    floor: 0,
    hair: [0.6, 3.4, 1, 0.32], // 跟著氣流走的細絲：多明顯、橫的多細、直的多細、邊緣散開多少
    round: [0, 0, 0], // 細絲從哪裡往外放射（畫布座標）、繞一圈排幾張紋理；0 是一般由下往上的火
    fiber: 0.7, // 火根冒得均不均勻：越大，火裡一絲一絲的紋理越明顯
    silk: 0.02, // 順著氣流抹開多久（秒）
    veil: 0.35, // 前面的火舌擋住後面多少
    depth: [0.72, 0.88, 1, 1], // 四層的亮度，由後往前
    lean: [0.01, -0.05, 0.05, -0.01], // 四層抽風的中心偏多少（畫布）
    air: [1, 1, 1, 1], // 四層各要多少浮力與抽風（0 是飄在原地的火）
    chill: [1, 1, 1, 1], // 四層各冷得多快
    thick: [1, 1.55], // 單獨一層有多熱、被別層包著時多熱
    shade: [0.4, 1.8], // 底光、熱光
    tone: [2.6, 1.35, 1.06], // 曝光、飽和、總亮度
    mist: 0,
    tip: [0.2, 0], // 越往上顏色越往外焰靠：從多高開始、多少
    glow: 0.72, // 光暈（貼著火的一圈）
    halo: null, // 光暈的顏色（沒寫就是火本身的顏色）
    aura: 2, // 照亮整個火環裡面的餘光
    smoke: 0.28,
    exposure: 1.05,
    fill: 1, // 火身有多實（低＝像瓦斯火一樣透）
    skin: 0.42, // 燃燒面（邊緣）有多亮
    root: 0.1, // 火根從炭裡冒出來的漸層
    rootGain: 0.16,
    rootColor: [0.2, 0.42, 1],
    mode: 0,
    hueSpeed: 0.12,
    hueScale: 1.5
  };
  // 燒得多快：比真的火慢一點點，像慢動作，火舌的樣子才看得清楚。跟著節拍的火（心願、回聲、趴）照原本的速度
  const PACE = { ember: 0.8, azure: 0.92, forest: 0.9, spark: 0.86, rainbow: 0.8, frost: 0.8, thunder: 0.92, sakura: 0.84, dark: 0.8, flint: 0.9 };
  const EMBER_COLORS = { light: [255, 226, 150], primary: [255, 146, 58], secondary: [232, 66, 30], dark: [92, 16, 14] };
  const dress = (colors) => ({
    white: mix(colors.light, [255, 255, 255], 0.62), light: colors.light, primary: colors.primary, secondary: colors.secondary, dark: mix(colors.dark, [0, 0, 0], 0.3)
  });

  function variantParams(p) {
    const tall = Math.max(0.68, B('height', 1) * breath());
    const cool = B('cool', 0);
    const wild = B('turbulence', 1);
    p.lift *= tall;
    p.draft = [p.draft[0] * tall ** 0.8, p.draft[1] * Math.max(1, B('width', 1)) ** 0.5];
    p.cool *= tall ** -0.9 * (1 + Math.max(-0.4, cool) * 0.5);
    p.swirl *= wild ** 0.5;
    p.wild = Math.min(6.4, p.wild * wild);
    p.exposure *= 1 - cool * 0.9;
    p.soot += B('smoke', 0) * 0.11;
    p.smoke += B('smoke', 0) * 0.035;
    if (B('sway', 0)) p.wind = [(p.wind?.[0] || 0) + B('sway', 0) * Math.sin((T / B('swayPeriod', 3)) * TAU) * 4.2, 0];
    return p;
  }

  function view(env) {
    return { X: (x) => env.cx + x * env.radius, Y: (y) => env.cy - (y - CENTER) * env.radius, R: env.radius };
  }

  function clockTick(env, tempo) {
    const real = clamp(last ? (env.time - last) / 1000 : 1 / 60, 0.001, 0.05);
    last = env.time;
    DT = real * tempo;
    T += DT;
    return real;
  }

  /** 前後層錯開多少：手機往一邊傾，前面的火舌移得比後面多，看得出深度；放著不動也有一點點呼吸。 */
  function depthShift(env) {
    return [(env.up?.[0] || 0) * -0.026 + Math.sin(T * 0.43) * 0.0022, 0];
  }

  function lerpTo(value, target, speed, dt) {
    return value + (target - value) * (1 - Math.exp(-speed * dt));
  }

  /** 燒著的時候，每一格呼叫一次。回傳 false 表示這支手機不支援（改用原本的畫法）。 */
  function draw(name, ctx, env) {
    if (!getSim() || !TYPES[name]) return false;
    if (name !== type) {
      type = name;
      state = {};
      carries.clear();
    }
    burn = (env.variant && window.firePassVariantBurn?.(env.variant)) || {};
    const real = clockTick(env, B('tempo', 1) * (PACE[name] || 1) * (state.slow ?? 1));
    REAL = real;
    duo = env.colorsB ? (env.duoFlip ? 2 : 1) : 0;
    if (duo && !paired) {
      // 剛融合：原本那把火還是原本的顏色，新的顏色從火根燒上來
      const away = alone ? alone.reduce((sum, value, i) => sum + Math.abs(value - env.colorsB.primary[i]), 0) : 999;
      sim.paint(away < 40 ? 1 : 0);
    }
    paired = duo > 0;
    if (!paired) alone = env.colors.primary;
    pokes = [...(env.pokes || [])];
    sim.begin();
    power = 1;
    tilt = env.up || [0, 1];
    power = runEvents() * (env.gain || 1);
    vigor = Object.keys(state).length ? vigor + (power - vigor) * (1 - Math.exp(-real * 5)) : power;
    const result = TYPES[name]();
    variantExtras();
    power = 1;
    runPuffs();
    const p = variantParams({ ...SIM, ...result, ...(env.sim || {}) });
    const low = 1 - Math.min(1, env.gain ?? 1); // 按住熄滅：火越來越矮、煙越來越多
    if (low > 0) {
      p.cool *= 1 + 3.2 * low;
      p.coolHot *= 1 + 2.4 * low;
      p.lift *= 1 - 0.45 * low;
      p.soot += 1.4 * low;
      p.smoke += 0.25 * low;
    }
    p.baseY = toV(0);
    if (!p.floor) p.floor = toV(-0.18); // 炭床是實心的，氣流不會往下穿過去

    const coals = result.bed ?? 1;
    ember = lerpTo(ember, 0.3 + 0.46 * coals, 1.6, real); // 火燒著的時候，炭的亮度讓給火
    cold = lerpTo(cold, 0.25, 0.8, real);
    bedShow = lerpTo(bedShow, 1, 3, real);
    warmUntil = env.time + 4200;

    const colors = dress(env.colors);
    if (name === 'aurora') colors.dark = [104, 58, 232]; // 火尖不是暗掉，是變紫
    if (name === 'phoenix') Object.assign(colors, { secondary: [255, 98, 76], dark: [172, 22, 72] }); // 金色往外先燒成朱紅，羽尖是深深的洋紅
    if (name === 'dawn') Object.assign(colors, { primary: [255, 212, 114], secondary: [255, 134, 60], dark: [196, 40, 34] }); // 熔金往外燒成橘，外圍是朝霞的緋紅
    if (name === 'pure-spark') Object.assign(colors, { primary: [255, 226, 158], secondary: [255, 166, 62], dark: [206, 74, 20] }); // 很淡的黃，暗下去會發綠；往暖的金色走，邊緣是琥珀
    const drawn = sim.frame({
      size: env.width * (env.dpr || 1), dt: DT, time: T, span: SPAN, params: p, colors,
      second: env.colorsB ? dress(env.colorsB) : null,
      up: env.up || [0, 1], wind: p.wind || [0, 0], shift: depthShift(env), pokes,
      bed: { show: bedShow, ember, fire: 0.9 * (0.85 + 0.15 * wave(T * 6)), cold, turn: env.duoTurn || 0 },
      render: !env.skipRender
    });
    if (!drawn) return false;
    if (env.skipRender) return true;
    ctx.save();
    ctx.drawImage(sim.canvas, 0, 0, env.width, env.height);
    ctx.globalCompositeOperation = 'lighter';
    const v = view(env);
    if (result.flash > 0) glowDot(ctx, v.X(0), v.Y(0.7), v.R * 1.15, env.colors.light, 0.4 * result.flash);
    if (result.inner !== undefined) glowDot(ctx, v.X(0), v.Y(CENTER), v.R * (0.52 + 0.08 * result.inner), env.colors.primary, 0.2 + 0.22 * result.inner);
    ctx.restore();
    return true;
  }

  /** 還沒點著（或剛熄）的時候：炭床、敲出來的小火、散去的煙。 */
  function idle(ctx, env) {
    if (!getSim()) return false;
    const wasBurning = type !== '';
    if (wasBurning) {
      smoulder = 3.4;
      type = '';
      state = {};
      events.length = 0;
    }
    burn = {};
    duo = 0;
    paired = false;
    const real = clockTick(env, 1);
    pokes = [...(env.pokes || [])];
    sim.begin();
    runPuffs();
    if (puffs.length) warmUntil = Math.max(warmUntil, env.time + 2600);
    if (smoulder > 0) {
      // 一縷細細的白煙，從炭裡直直往上，越高越散
      smoulder -= real;
      const k = clamp(smoulder / 3.4);
      if (3.4 - smoulder > 0.35) put(0.03 * Math.sin(T * 1.7), 0.05, 0.052, 0.2 * Math.min(1, k * 2.4), 0.12 * Math.sin(T * 1.1), 0.7);
      warmUntil = Math.max(warmUntil, env.time + 2600);
    }
    const gather = env.gather || 0; // 凝火：敲完停下來，熱往中間收
    if (gather > 0) {
      // 散在炭上的火星往中間飛，聚成一粒越來越亮的火種
      for (const layer of [1, 2, 3]) {
        const a = T * 3.1 + layer * 2.1;
        put(Math.sin(a) * 0.05 * (1 - gather * 0.4), 0.04 + 0.04 * gather, 0.06 + 0.06 * gather, 0.3 + 0.8 * gather, Math.cos(a) * 0.2, 0.2 + 0.5 * gather, null, layer);
      }
      for (let i = count(46 * gather, 'gather'); i > 0; i -= 1) {
        // 從環上的火印飛進炭裡（env.marks 是角度，十二點鐘方向起順時針）；沒有火印就從四周來
        const mark = env.marks?.length ? env.marks[Math.floor(Math.random() * env.marks.length)] + rand(-0.05, 0.05) : rand(-1.7, 1.7);
        const from = [Math.sin(mark) * 1.05, CENTER + Math.cos(mark) * 1.05];
        const to = [rand(-0.06, 0.06), 0.1];
        const time = rand(0.34, 0.5);
        fly(from[0], from[1], (to[0] - from[0]) / time, (to[1] - from[1]) / time, time * 1.05, rand(0.012, 0.022));
      }
      warmUntil = Math.max(warmUntil, env.time + 1800);
    }
    // 沒有火的時候，炭底下還有一點餘溫，慢慢地一明一暗
    ember = lerpTo(ember, 0.92 + 0.14 * Math.sin(T * 1.25) + 0.35 * gather + (env.stoke || 0) * 0.5, gather || env.stoke ? 6 : 0.7, real);
    cold = lerpTo(cold, 1 - 0.6 * gather, 0.35, real);
    bedShow = lerpTo(bedShow, 1, 1.6, real);
    const warm = env.time < warmUntil;
    if (env.skipRender && !warm) return true;
    const drawn = sim.frame({
      size: env.width * (env.dpr || 1), dt: warm ? DT : 0.0001, time: T, span: SPAN, coarse: !(smoulder > 0), // 敲炭的小火不必算那麼細，敲擊才跟手
      params: smoulder > 0
        ? { ...SIM, soot: smoulder > 2.9 ? 9 : 44, smoke: 2.1, smokeFade: 0.45, smokeLift: 1.6, lift: 6, cool: 1.5, coolHot: 2, wild: 1.1, swirl: 10, stiff: 5, fill: smoulder > 2.9 ? 1 : 0, skin: 0, glow: 0.15, mottle: 0.5, crisp: 0.4, baseY: toV(0) }
        : { ...SIM, soot: 0.9, smoke: 0.5, smokeFade: 0.7, cool: 2.3, coolHot: 0.5, lift: 11, draft: [0.3, 0.3], stretch: 3, stiff: 6, swirl: 6, wild: 5, mottle: 1.3, exposure: 1.15, baseY: toV(0) },
      colors: dress(env.colors || EMBER_COLORS), up: env.up || [0, 1], pokes,
      bed: { show: bedShow * (env.dim ?? 1), ember, fire: 0.12 + 0.5 * gather + 0.4 * (env.stoke || 0), cold, colors: dress(env.colors || EMBER_COLORS) },
      render: !env.skipRender
    });
    if (!drawn) return false;
    if (!env.skipRender) ctx.drawImage(sim.canvas, 0, 0, env.width, env.height);
    return true;
  }

  window.firePassFluidFire = {
    SPAN,
    CENTER,
    get supported() { return Boolean(getSim()); },
    has: (name) => Boolean(TYPES[name]),
    draw,
    idle,
    /** 儀式事件：ignite 點著、arrive 接到、leave 傳出、fuse 交融；ring 開頭的是兩個火環疊在一起時的版本。 */
    event(name, detail = {}) {
      const life = { ignite: 1.8, arrive: 2.2, leave: 1.6, fuse: 2.4, ringIn: 2.9, ringOut: 1.9, ringFuse: 3, ringSpark: 2.4 }[name];
      if (life) events.push({ name, age: 0, life, ...detail });
    },
    /** 敲一下炭：迸一小簇火和幾顆火星。 */
    tap(strength = 1) {
      if (!getSim()) return;
      const x = rand(-0.2, 0.2);
      [[1, -0.05, 0.8], [2, 0.045, 0.9], [3, 0, 1.15]].forEach(([layer, off, k]) => puff(x + off * rand(0.6, 1.5), 0.02, 0.1 * k + 0.03 * strength, 2 * strength * k, 0.14 * k, -x * 0.5 + off * 5, 2.1 * k, layer));
      push(x, 0.02, 0, 0.8 * strength, 0.22);
      burst(x, 0.04, Math.round(12 * strength), { speed: [0.7, 2.1], fan: 0.36, life: [0.5, 1.2] });
    },
    set quality(value) { if (sim) sim.quality = value; },
    get quality() { return sim?.quality ?? 1; },
    reset() {
      type = '';
      state = {};
      puffs = [];
      smoulder = 0;
      events.length = 0;
      carries.clear();
      last = 0;
      T = 0;
      sim?.reset();
    }
  };
})();

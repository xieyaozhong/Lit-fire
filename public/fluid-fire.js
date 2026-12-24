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
  let last = 0;
  let power = 1; // 點著、傳火時整把火的旺盛程度
  let tilt = [0, 1]; // 真正的上方在畫面的哪個方向
  let duo = 0; // 融合火：兩種顏色在火裡繞
  let paired = false; // 上一格是不是融合火
  let alone = null; // 還沒融合時的顏色
  let pokes = [];
  let puffs = []; // 一陣一陣的小爆燃
  let flakes = []; // 冰晶、花瓣
  let arcs = [];
  let ember = 0.85; // 炭有多紅
  let cold = 1; // 炭上的灰
  let sceneShow = 0;
  let sceneLast = null;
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
  /** 火星。kind：0 火星、1 餘燼、2 會閃的餘燼、3 星點、4 彩屑。 */
  function fly(x, y, vx, vy, life, size, kind = 0, cool = 0) {
    sim.spark(toU(x), toV(y), vx / SPAN, vy / SPAN, life, size / SPAN, kind, cool);
  }
  function burst(x, y, n, { speed = [0.7, 1.7], fan = 0.5, aim = Math.PI / 2, life = [0.5, 1], size = [0.012, 0.022], kind = 0, cool = 0 } = {}) {
    for (let i = 0; i < n; i += 1) {
      const angle = aim + rand(-1, 1) * fan * Math.PI;
      const v = rand(speed[0], speed[1]);
      fly(x, y, Math.cos(angle) * v, Math.sin(angle) * v, rand(life[0], life[1]), rand(size[0], size[1]), kind, kind === 4 ? Math.random() : cool);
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

  const SEAT = [0.035, 0.018, 0.002, -0.014]; // 越後面的火舌，根的位置越高：炭床是有深度的
  const LANE = [0.06, -0.52, 0.5, -0.04]; // 四層的大火舌各站在哪裡：後面、左、右、前面

  /**
   * 一般的火都從這裡燒起：一口一口的火舌，各自在不同的地方竄起、燒完、再換個地方，火就不會規律。
   * even 是左右對稱、不受擾動的火（純正星火）。
   */
  function hearth({ x = 0, y = 0, w = 0.3, heat = 1, rise = 1, size = 0.15, n = 8, seed = 0, lick = 1, lean = 0, even = false } = {}) {
    const half = w * B('width', 1);
    const tall = B('height', 1);
    const twin = B('twin', 0) * 2.3;
    const strong = heat * breath() * Math.sqrt(B('density', 1));
    for (const off of twin ? [-twin, twin] : [0]) {
      if (!even) {
        for (let i = 0; i < n; i += 1) {
          const layer = (i + seed) % 4;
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
        [0.1, -0.5, 0.5, -0.1].forEach((u, layer) => put(x + off + u * half, y + SEAT[layer], size * 0.8, strong * 0.3, lean, rise * tall * 0.4, null, layer));
        continue;
      }
      for (let i = 0; i < n; i += 1) {
        const u = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
        const k = Math.abs(i - (n - 1) / 2);
        const flick = wave(T * 2.7 * B('flicker', 1) + seed * 13 + k * 5.3 + off * 9);
        const slow = wave(T * 0.8 + seed * 7 + k * 3.1 + 40 + off * 5);
        const dome = 1 - 0.6 * u * u;
        const amount = strong * dome * (1 - 0.5 * lick + lick * flick * (0.5 + slow));
        put(
          x + off + u * half, y + 0.015 - u * u * 0.03,
          size * (0.75 + 0.4 * dome), amount,
          lean, rise * tall * dome * (0.6 + 0.8 * flick)
        );
      }
    }
  }

  /**
   * 四股大火舌，一層一股：各自慢慢換位置、一強一弱輪著竄高，前後交錯，火堆才有厚度。
   */
  function tongues({ x = 0, w = 0.3, heat = 1, rise = 1.4, size = 0.15, pace = 1, seed = 0, level = [0.95, 0.9, 0.9, 0.8] } = {}) {
    const half = w * B('width', 1);
    const tall = B('height', 1);
    const twin = B('twin', 0) * 2.3;
    const strong = heat * breath() * Math.sqrt(B('density', 1));
    for (const off of twin ? [-twin, twin] : [0]) {
      for (let layer = 0; layer < 4; layer += 1) {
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
    return { ...CAMP, lift: 11, swirl: 8, wild: 7, stiff: 2.4, cool: 1.2, fill: 0.72, skin: 0.7, detail: 0.012, wind: [clamp(g * 7, -8, 8), 0], bed: 0.8 };
  }

  /** 夢燼：慢動作的大火，像在水裡一樣緩緩翻捲，餘燼在四周遊走。 */
  function dream() {
    hearth({ w: 0.42, heat: 0.46, rise: 0.45, size: 0.19, n: 8, lick: 0.9 });
    tongues({ w: 0.3, heat: 0.62, rise: 0.6, size: 0.18, pace: 0.42 });
    embers(3.2, { w: 0.6, y: [0.1, 1.2], life: [2.6, 4.6], up: 0.1, size: [0.012, 0.022] });
    return { lift: 4.4, swirl: 9, wild: 2.4, stiff: 2.4, cool: 0.46, coolHot: 0.12, draft: [0.36, 0.5], stretch: 2.6, mottle: 1.3, damp: 0.7, soot: 0.5, smoke: 0.3, smokeFade: 0.7, detail: 0.014, silk: 0.045, glow: 0.9, strand: 0.25, shade: [0.32, 1.6], veil: 0.42, bed: 0.55 };
  }

  /** 森靈火：火像植物一樣生長，火枝從根部長出、彎曲、分岔，火沿著枝條燒起來。 */
  function forest() {
    const rate = B('sprouts', 1);
    const limit = Math.round(6 * Math.max(1, rate));
    const wide = B('branchWidth', 1);
    state.vines ??= [];
    const vines = state.vines;
    const standing = vines.filter((v) => v.fade === 0).length;
    if (standing < 3 || (vines.length < limit && count(2.2 * rate, 'vine'))) { // 至少有三枝還站著
      state.side = -(state.side || 1); // 左右輪流長，才看得出枝形
      vines.push({ path: [[state.side * rand(0.02, 0.2), 0.02]], angle: Math.PI / 2 - state.side * rand(0.2, 0.8), speed: rand(0.7, 0.95), age: 0, life: rand(1.1, 1.7), hold: rand(0.7, 1.7), gen: 0, seed: rand(0, 9), fade: 0, layer: Math.floor(rand(0, 4)) });
    }
    for (let i = vines.length - 1; i >= 0; i -= 1) {
      const v = vines[i];
      const tip = v.path[v.path.length - 1];
      if (v.fade > 0) {
        v.fade += DT / 1.1;
        if (v.fade > 1) {
          vines.splice(i, 1);
          continue;
        }
      } else if (v.age > v.life) {
        v.age += DT; // 長好了，站著燒一會兒
        if (v.age > v.life + v.hold) v.fade = 0.001;
      } else {
        v.age += DT;
        v.angle += (Math.sin(v.age * 5 + v.seed) * 1.2 + (Math.PI / 2 - v.angle) * 0.5) * DT;
        const next = [tip[0] + Math.cos(v.angle) * v.speed * DT, tip[1] + Math.sin(v.angle) * v.speed * DT];
        if (Math.hypot(next[0] - tip[0], next[1] - tip[1]) > 0) v.path.push(next);
        if (v.path.length > 130) v.path.shift();
        if (v.gen < 2 && vines.length < limit + 2 && Math.random() < DT * 0.9 * rate) {
          vines.push({ path: [next], angle: v.angle + (Math.random() < 0.5 ? -1 : 1) * rand(0.45, 0.8), speed: v.speed * 0.85, age: 0, life: v.life * 0.7, hold: v.hold * 0.8, gen: v.gen + 1, seed: rand(0, 9), fade: 0, layer: Math.floor(rand(0, 4)) });
        }
        if (next[1] > 1.35 || Math.abs(next[0]) > 0.76) v.age = v.life + 0.001;
      }
      const alive = 1 - v.fade;
      const step = Math.max(1, Math.floor(v.path.length / 36));
      for (let k = 0; k < v.path.length; k += step) {
        const u = k / v.path.length; // 越靠近枝頭越旺
        put(v.path[k][0], v.path[k][1], (0.054 - 0.014 * u) * wide * (1 - v.gen * 0.14), ((0.36 + 0.3 * u) * alive * (0.55 + 0.75 * wave(T * 2.6 + k * 0.35 + v.seed * 9))) / wide ** 0.8, 0, 0.75, null, v.layer); // 枝上的火一段旺一段弱，像真的沿著樹枝燒
      }
      if (v.fade === 0 && v.age < v.life) put(tip[0], tip[1], 0.058 * wide, 0.8, Math.cos(v.angle) * 0.4, Math.sin(v.angle) * 0.5, null, v.layer);
    }
    hearth({ w: 0.42, heat: 0.62, rise: 1.1, size: 0.12, n: 10 });
    tongues({ w: 0.2, heat: 0.78, rise: 1.2, size: 0.13, pace: 0.8 });
    if (B('fireflies', 0)) embers(5, { w: 0.75, y: [0.1, 1.3], kind: 2, life: [2.5, 4.5], up: 0.05, size: [0.016, 0.026] });
    embers(1.6, { w: 0.4 });
    return { lift: 7, swirl: 8, wild: 4, stiff: 5, cool: 1.75, coolHot: 0.3, draft: [0.22, 0.5], stretch: 2.4, mottle: 1.6, drive: 9, thick: [0.95, 1.4] };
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
    hearth({ w: 0.48, heat: 0.7, rise: 1.4, size: 0.145, n: 11 });
    tongues({ w: 0.3, heat: 0.95, rise: 1.5, size: 0.155 });
    for (let i = count(2.4, 'chip'); i > 0; i -= 1) burst(rand(-0.15, 0.15), rand(0.3, 0.9), 1, { speed: [0.4, 1], fan: 0.3, kind: 4, life: [0.7, 1.3], size: [0.012, 0.02] });
    return { ...CAMP, mode: 2, cool: 1.3, hueSpeed: 0.1 * B('spectrum', 1), hueScale: 1.35, glow: 0.5 };
  }

  /** 霜晶火：又細又直的冷火；煙比空氣重，像乾冰一樣往下沉、在地上散開，火尖凝出冰晶。 */
  function frost() {
    hearth({ w: 0.24, heat: 0.7, rise: 1.6, size: 0.12, n: 8, lick: 0.6 });
    tongues({ w: 0.15, heat: 0.85, rise: 1.7, size: 0.115, pace: 0.8 });
    // 貼著地面往兩旁流的寒氣
    for (const side of [-1, 1]) for (const u of [0.34, 0.6]) put(side * u, 0.06, 0.12, 0.1 * B('mist', 1) * (0.5 + wave(T * 1.1 + u * 9 + side * 4)), side * 0.4, 0, null, side < 0 ? 0 : 3);
    const many = B('crystals', 1);
    if (flakes.length < 15 * Math.max(1, many) && count(3.2 * many, 'crystal')) {
      flakes.push({ kind: 'crystal', x: rand(-0.7, 0.7), y: rand(0.75, 1.55), vx: rand(-0.06, 0.06), vy: rand(0.05, 0.2), age: 0, life: rand(2.6, 4.2), size: rand(0.022, 0.03) + Math.random() ** 3 * 0.055, turn: rand(0, TAU), spin: rand(-0.8, 0.8), phase: rand(0, TAU) });
    }
    return {
      lift: 8, swirl: 4, wild: 2.2, stiff: 11, cool: 1.15, coolHot: 0.1, draft: [0.75, 0.26], stretch: 3.4, mottle: 1, fill: 0.72, skin: 0.9, soot: 1.7 * Math.min(1.4, B('mist', 1)), smoke: 0.6 + 0.2 * B('mist', 1), mist: 0.95, smokeLift: 0, fall: [0.26, 0.42], smokeFade: 0.6 / Math.max(1, B('mist', 1) * 0.7),
      floor: toV(-0.16), glow: 0.5, bed: 0.3, detail: 0.01
    };
  }

  /** 雷脈火：火裡帶電，電弧在火面上亂竄，每隔一會兒劈下一道雷，火被劈得炸開。 */
  function thunder() {
    hearth({ w: 0.44, heat: 0.66, rise: 1.6, size: 0.138, n: 10 });
    tongues({ w: 0.27, heat: 0.92, rise: 1.7, size: 0.145, pace: 1.4 });
    for (let i = count(7 * B('arcs', 1), 'arc'); i > 0; i -= 1) {
      const x = rand(-0.26, 0.26);
      const y = rand(0.1, 0.85);
      const side = x < 0 ? -1 : 1;
      arcs.push(bolt(x, y, x + side * rand(0.14, 0.42), y + rand(-0.12, 0.34), 0.09, rand(0.09, 0.2), 0.011));
    }
    state.strike ??= T + 1;
    if (T >= state.strike) {
      const big = B('boltSize', 1);
      const x = rand(-0.12, 0.12);
      const top = [rand(-0.5, 0.5) * big, 1.62];
      arcs.push(bolt(top[0], top[1], x, 0.05, 0.2 * big, 0.3 * Math.sqrt(big), 0.02 * big));
      for (let k = 0; k < (big > 1.2 ? 4 : 2); k += 1) {
        const u = rand(0.25, 0.7);
        const from = [top[0] + (x - top[0]) * u, top[1] + (0.05 - top[1]) * u];
        arcs.push(bolt(from[0], from[1], from[0] + rand(-0.55, 0.55), from[1] - rand(0.1, 0.4), 0.1, 0.24, 0.01));
      }
      state.hit = T;
      state.strike = T + rand(2, 3) / B('strikes', 1);
      puff(x, 0.1, 0.3 * Math.sqrt(big), 1.6, 0.14, 0, 1.6);
      push(x, 0.1, 0, 1.6 * big, 0.36);
      burst(x, 0.06, Math.round(26 * big), { speed: [0.9, 2.4], fan: 0.5, life: [0.4, 0.9] });
      cue('thunder', { size: big });
    }
    const flash = state.hit === undefined ? 0 : Math.max(0, 1 - (T - state.hit) / 0.3);
    return { ...CAMP, lift: 10, swirl: 9, wild: 6, cool: 1.25, glow: 0.62 + flash * 1.1, exposure: 1.05 + flash * 0.4, flash };
  }

  // ---------- 液態的火 ----------
  const COLS = 96;
  const colX = (i) => i / 45.238 - 1.05;
  /**
   * 一盆液體：手機一傾，液面跟著斜，來回晃幾下才平；東西掉進去會起漣漪，漣漪碰到鐵環會彈回來。
   * 液面用「液體自己的座標」算（y 永遠朝真正的上方），world() 再轉回畫面上。
   */
  function pool() {
    const now = state.pool ??= { rip: new Float32Array(COLS), vel: new Float32Array(COLS), high: new Float32Array(COLS), drops: [], angle: 0, spin: 0, fill: 0, drift: 0 };
    const want = Math.atan2(tilt[0], Math.max(0.2, tilt[1]));
    now.spin += (-34 * (now.angle - want) - 2.1 * now.spin) * DT;
    now.angle = clamp(now.angle + now.spin * DT, -0.75, 0.75);
    now.fill += (1 - now.fill) * (1 - Math.exp(-DT * 2.2));
    for (let step = 0; step < 2; step += 1) {
      const dt = DT / 2;
      for (let i = 0; i < COLS; i += 1) {
        const a = now.rip[Math.max(0, i - 1)];
        const b = now.rip[Math.min(COLS - 1, i + 1)];
        now.vel[i] = (now.vel[i] + (a + b - 2 * now.rip[i]) * 1900 * dt) * (1 - 1.5 * dt);
      }
      for (let i = 0; i < COLS; i += 1) now.rip[i] = clamp(now.rip[i] + now.vel[i] * dt, -0.12, 0.12);
    }
    now.world = (x, y) => [x * Math.cos(now.angle) + y * Math.sin(now.angle), y * Math.cos(now.angle) - x * Math.sin(now.angle)];
    now.height = (x) => {
      const f = clamp((x + 1.05) * 45.238, 0, COLS - 1.001);
      const k = Math.floor(f);
      return now.high[k] + (now.high[k + 1] - now.high[k]) * (f - k);
    };
    /** 在 x 的地方往下壓一把（或往上頂）。 */
    now.dent = (x, power, wide = 0.05) => {
      for (let i = 0; i < COLS; i += 1) now.vel[i] -= power * Math.exp(-(((colX(i) - x) / wide) ** 2));
    };
    /** 火珠：被拋出去，掉回來時融進液面、濺起漣漪。 */
    now.throw = (x, y, vx, vy, r) => {
      if (now.drops.length < 14) now.drops.push({ x, y, vx, vy, r, age: 0 });
    };
    now.stepDrops = (sag = 0) => {
      for (const d of now.drops) {
        d.age += DT;
        d.vy -= 3.1 * DT;
        d.x += d.vx * DT;
        d.y += d.vy * DT;
        const [wx, wy] = now.world(d.x, d.y);
        put(wx, wy + CENTER, d.r * 1.15, 0.5, ...now.world(d.vx, d.vy));
        if (d.vy < 0 && d.y < now.height(d.x) - d.r * (0.4 + sag)) {
          d.gone = true;
          now.dent(d.x, 0.35 + d.r * 9 * Math.min(1.6, -d.vy), 0.03 + d.r);
          if (type === 'dawn') cue('drip', { size: 0.6 + d.r * 14 });
          if (d.r > 0.02) burst(...now.world(d.x, now.height(d.x) + 0.02).map((v, i) => v + (i ? CENTER : 0)), 3, { speed: [0.4, 0.9], fan: 0.3, life: [0.35, 0.7] });
        }
      }
      now.drops = now.drops.filter((d) => !d.gone && d.age < 3 && d.x * d.x + d.y * d.y < 1.3);
    };
    now.dropValues = () => {
      const values = new Float32Array(56);
      now.drops.slice(0, 14).forEach((d, i) => values.set([d.x, d.y, d.r * clamp(d.age / 0.08)], i * 4));
      return values;
    };
    return now;
  }

  /**
   * 潮汐火：鐵環裡是一整盆液態的火。漲潮時一道一道火浪湧過來，浪頭往前捲、摔碎成火珠；
   * 退潮時液面沉下去、慢慢晃。手機一傾，火跟著倒向一邊。
   */
  function tide() {
    const sea = pool();
    const swing = 0.5 - 0.5 * Math.cos((T / 11) * TAU + 0.9);
    const flood = swing * swing * (3 - 2 * swing);
    const tall = B('waves', 1);
    const level = -0.98 + sea.fill * Math.min(1, power + 0.1) * (0.56 + 0.32 * flood + B('depth', 0));
    sea.drift += DT * (0.2 + 0.5 * flood);
    // 一道一道的大浪：從左邊起、越來越高、往前傾，過了中間就捲下來摔碎
    state.next ??= 0.2;
    state.waves ??= [];
    if (T > state.next && flood > 0.22) {
      state.waves.push({ x: -1.5, high: rand(0.8, 1.1), broke: false });
      state.next = T + rand(2.1, 2.9);
    }
    let lean = 0;
    for (const w of state.waves) {
      w.x += DT * (0.62 + 0.3 * flood);
      const grow = clamp((w.x + 1.2) / 0.9) ** 1.3;
      const fall = clamp((w.x - 0.3) / 0.5);
      w.amp = 0.36 * tall * w.high * (0.35 + 0.65 * flood) * grow * (1 - fall) ** 1.4;
      w.ripe = clamp((w.x + 0.55) / 0.7) * (1 - fall);
      lean = Math.max(lean, w.ripe * clamp(w.amp / 0.2));
      if (w.x > 0.12 && !w.broke) {
        w.broke = true;
        state.spill = 0.75;
        state.spillFrom = w;
        cue('surf', { size: clamp(w.amp / 0.3, 0.3, 1.2) });
      }
    }
    state.waves = state.waves.filter((w) => w.x < 0.85);
    const chop = 0.014 + 0.02 * flood * tall;
    for (let i = 0; i < COLS; i += 1) {
      const x = colX(i);
      let y = level + sea.rip[i] + chop * (Math.sin(x * 6.1 - T * 2.3) + 0.6 * Math.sin(x * 10.7 - T * 3.4 + 1) + 0.35 * Math.sin(x * 17 + T * 1.9));
      for (const w of state.waves) {
        const u = x - w.x;
        y += w.amp * (u < 0 ? Math.exp(-((u / 0.46) ** 2)) : Math.exp(-((u / 0.17) ** 2))) - w.amp * 0.24 * Math.exp(-(((u - 0.42) / 0.2) ** 2));
      }
      sea.high[i] = y;
    }
    const hook = 4.4 * lean;
    const over = (y) => { // 浪頭往前傾多少（和 fire-sim.js 的 sea 一致）
      const q = Math.max(0, y - level - 0.05);
      return 0.3 * (1 - Math.exp((-hook * q * q * (1 + 1.6 * q)) / 0.3));
    };
    // 浪頭摔碎：沿著浪尖甩出火珠
    if (state.spill > 0) {
      state.spill -= DT;
      const w = state.spillFrom;
      for (let k = count(20 * B('spray', 1), 'spill'); k > 0; k -= 1) {
        const x = w.x + rand(-0.12, 0.05);
        const y = sea.height(x);
        sea.throw(x + over(y) + 0.02, y - 0.01, rand(0.3, 1.5), rand(0.2, 1.35), 0.01 + 0.026 * Math.random() ** 1.6);
        burst(...sea.world(x + over(y), y).map((v, i) => v + (i ? CENTER : 0)), 2, { speed: [0.5, 1.4], fan: 0.28, aim: 0.9, life: [0.5, 1] });
      }
      if (Math.random() < DT * 9) sea.dent(w.x + 0.3, 0.5, 0.06);
    }
    sea.stepDrops();
    // 整片液面都在燒：平的地方是矮矮一排火，浪尖的火最旺、被風往後拉
    const points = 92;
    for (let j = 0; j <= points; j += 1) {
      const u = (j / points) * 1.86 - 0.93;
      const far = j % 3 === 0; // 後面那一道液面上的火
      const y = far ? level + 0.07 + (sea.height(u * 0.8 + 0.16) - level) * 0.5 : sea.height(u);
      const x = far ? u : u + over(y);
      if (x * x + y * y > 0.84) continue;
      const front = !far && sea.height(u + 0.05) < y - 0.012 ? 0.45 : 1; // 浪頭捲下來的那一面火小一點，看得到浪捲的樣子
      const crest = clamp((y - level) / 0.24) * front;
      const lick = wave(T * 2.3 + j * 0.83) * wave(T * 1.1 + j * 0.31 + 20);
      const heat = (0.32 + 0.36 * flood + 1.25 * crest) * (0.34 + 2 * lick) * (far ? 0.8 : front);
      const at = sea.world(x, y + 0.012);
      const go = sea.world(0.3 * flood + 0.3 * crest, 0.7 + 0.7 * crest);
      put(at[0], at[1] + CENTER, 0.044 + 0.018 * crest, heat, go[0], go[1], null, far ? (j % 2) : 2 + (j % 2));
      if (crest > 0.3) put(at[0], at[1] + CENTER, 0.034, heat * crest * 1.1, go[0], go[1] * 1.1, null, far ? 1 - (j % 2) : 3 - (j % 2)); // 火心
    }
    if (flood > 0.4 && Math.random() < DT * 2.2 * B('spray', 1)) {
      const x = rand(-0.7, 0.7);
      burst(...sea.world(x, sea.height(x)).map((v, i) => v + (i ? CENTER : 0)), 2, { speed: [0.4, 1], fan: 0.3, life: [0.5, 1] });
    }
    return {
      lift: 9, draft: [0.3, 0.8], stretch: 2.6, swirl: 8, wild: 5.4, stiff: 2.6, wind: [-1.8 * flood, 0], cool: 1.7, thick: [1, 1.5], tone: [2.5, 1.3, 1.08], coolHot: 0.2, fiber: 0.6, soot: 0.1, smoke: 0.1, bed: 0, root: 0, glow: 0.6, depth: [0.8, 0.9, 1, 1],
      aura: 0.7, scene: ['sea', { uSurf: sea.high.slice(), uDrop: sea.dropValues(), uFlow: [level, sea.angle, sea.drift, hook], uFlood: flood }]
    };
  }

  /** 月輪火：火沿著月亮被照亮的那一側燒，隨著盈虧慢慢繞一圈。 */
  function moon() {
    const phase = (T / 14) % 1;
    const ease = (x) => (1 - Math.cos(Math.PI * x)) / 2;
    let reach = phase < 0.5 ? ease(phase * 2) : 1 - ease((phase - 0.5) * 2);
    const fullness = B('fullness', 1);
    reach = fullness >= 1 ? 1 - (1 - reach) ** fullness : reach * fullness;
    const r = 0.5;
    const at = [0, -0.04];
    const shadow = (phase < 0.5 ? -1 : 1) * reach * r * 2.25;
    const n = 124;
    let litPart = 0;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * TAU;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      const lit = clamp((Math.hypot(x - shadow, y) - r * 0.94) / (r * 0.16));
      litPart += lit / n;
      const flick = wave(T * 2.2 + i * 0.6);
      const heat = lit * (0.34 + 0.7 * flick ** 1.4) * (0.72 + 0.28 * Math.sin(a));
      put(at[0] + x, at[1] + y + CENTER, 0.034 + 0.016 * flick, heat, Math.cos(a) * 0.3, Math.sin(a) * 0.2 + 0.3);
      put(at[0] + x, at[1] + y + CENTER, 0.024, lit * 0.6, Math.cos(a) * 0.1, Math.sin(a) * 0.1, null, 3);
    }
    embers(1.5 + 2 * litPart, { w: 0.55, y: [0.2, 1.1] });
    return {
      lift: 6.5, draft: [0.3, 0.6], stretch: 3.2, swirl: 6, wild: 4, stiff: 4, cool: 1.75, coolHot: 0.2, fiber: 0.5, soot: 0.3, bed: 0, root: 0, glow: 0.5,
      aura: 0.7, scene: ['moon', { uMoonAt: [at[0], at[1], r, shadow], uLit: litPart }]
    };
  }

  /** 鳳翼火：火長成一隻展翅的鳳：翅膀一下一下拍，尾羽往下拖曳；每隔一陣燒成灰，再猛然復燃。 */
  function phoenix() {
    const cycle = (T / 11) % 1;
    let alive = 1;
    let reborn = 0;
    if (cycle > 0.82 && cycle <= 0.92) alive = 1 - ((cycle - 0.82) / 0.1) * 0.94;
    else if (cycle > 0.92) {
      reborn = 1 - (cycle - 0.92) / 0.08;
      alive = 0.4 + 0.6 * (1 - reborn) + reborn * 0.9;
      const at = Math.floor(T / 11);
      if (state.rebirth !== at) {
        state.rebirth = at;
        puff(0, 0.25, 0.42, 2, 0.3, 0, 2);
        push(0, 0.2, 0, 1.8, 0.5);
        burst(0, 0.2, 46, { speed: [0.8, 2.6], fan: 0.5, life: [0.7, 1.6] });
        cue('rebirth');
      }
    }
    const beat = (T / 1.9) * TAU;
    const wings = B('wings', 1);
    const flap = Math.sin(beat); // 1 舉到最高、-1 壓到最低
    const spread = 0.5 + 0.5 * Math.sin(beat - 0.9); // 羽毛慢半拍才張開
    const body = 0.64 - 0.045 * flap; // 往下拍時身體往上浮
    const fire = (x) => alive * (0.62 + 0.5 * wave(T * 2.3 + x));
    /** 一根羽毛：從根部沿著一條弧線往外，越來越細，火順著羽毛流向尖端。 */
    const feather = (x, y, angle, long, bend, root, heat, seed, layer = 1) => {
      const n = Math.max(6, Math.round(long * 44));
      let px = x;
      let py = y;
      let a = angle;
      for (let i = 0; i < n; i += 1) {
        const u = i / (n - 1);
        const size = Math.max(0.021, root * (1 - 0.5 * u ** 1.6));
        put(px, py, size, heat * (1 - 0.42 * u) * fire(seed + u * 2.2), Math.cos(a) * 0.55, Math.sin(a) * 0.55 + 0.05, null, layer);
        a += bend / n;
        px += Math.cos(a) * (long / n);
        py += Math.sin(a) * (long / n);
      }
    };
    for (const side of [-1, 1]) {
      const turn = (angle) => (side > 0 ? angle : Math.PI - angle);
      // 翅膀：肩 → 腕 → 掌。掌上一根根飛羽張開，肩到腕之間垂著一排短羽，一起疊成翼面
      const lift = 0.58 + 0.52 * flap * Math.min(1.2, wings);
      const reach = Math.min(1.1, 0.75 + 0.25 * wings);
      const shoulder = [side * 0.05, body + 0.12];
      const wrist = [shoulder[0] + side * Math.cos(lift) * 0.34 * reach, shoulder[1] + Math.sin(lift) * 0.34 * reach];
      const hand = lift * 0.42 - 0.05;
      const palm = [wrist[0] + side * Math.cos(hand) * 0.2 * reach, wrist[1] + Math.sin(hand) * 0.2 * reach];
      const on = (from, to, u) => [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u];
      for (let i = 0; i <= 12; i += 1) {
        const u = i / 12;
        const [x, y] = u < 0.62 ? on(shoulder, wrist, u / 0.62) : on(wrist, palm, (u - 0.62) / 0.38);
        put(x, y + Math.sin(Math.PI * Math.min(1, u * 1.4)) * 0.035, 0.046 - 0.014 * u, 0.78 * fire(side * 3 + u * 2), side * 0.3, 0.1 + flap * 0.4 * u, null, 2);
      }
      const FEATHERS = 9;
      for (let k = 0; k < FEATHERS; k += 1) {
        const v = k / (FEATHERS - 1); // 0 最外面那根，1 最靠近腕的那根
        const [x, y] = on(palm, wrist, v);
        const angle = hand + 0.2 - v * (0.95 + 0.5 * spread);
        feather(x, y, turn(angle), (0.36 + 0.07 * Math.sin(Math.PI * v)) * reach, side * (0.55 - 0.3 * v), 0.034, 0.62, side * 11 + k * 3.7, k % 2);
      }
      for (let k = 0; k < 6; k += 1) {
        const u = 0.1 + k * 0.155;
        const [x, y] = on(shoulder, wrist, u);
        feather(x, y, turn(-0.78 - 0.42 * (1 - u) - 0.2 * spread + lift * 0.18), (0.24 + 0.14 * u) * reach, side * 0.42, 0.034, 0.58, side * 17 + k * 2.9, 1 - (k % 2));
      }
    }
    // 身體、彎彎的頸、頭與冠羽（微微側著臉）
    const look = Math.sin(T * 0.6);
    for (let i = 0; i < 10; i += 1) {
      const u = i / 9;
      put(Math.sin(u * 2.9) * 0.05 * look, body - 0.1 + u * 0.42, 0.084 * (1 - 0.56 * u ** 1.3), alive * (0.95 - 0.15 * u), 0, 0.2, null, 3);
    }
    const head = [0.055 * look, body + 0.35];
    put(head[0], head[1], 0.05, alive * 1.3, look * 0.3, 0.1, null, 3);
    put(head[0] + 0.065 * look, head[1] - 0.004, 0.024, alive, look * 0.8, 0, null, 3); // 喙
    for (const k of [-1, 0, 1]) feather(head[0] - 0.02 * look, head[1] + 0.03, Math.PI / 2 - look * 0.35 + k * 0.42, 0.13, -look * 0.5, 0.019, 0.8, 40 + k, 2);
    // 五條長長的尾羽：往下散開、尾端各有一枚亮著的翎眼
    for (const lane of [-1, -0.5, 0, 0.5, 1]) {
      const reach = 0.78 - 0.14 * Math.abs(lane);
      for (let i = 0; i <= 26; i += 1) {
        const u = i / 26;
        const x = lane * (0.03 + 0.5 * u ** 1.25) + Math.sin(T * 1.5 - u * 3.8 + lane * 2.2) * 0.085 * u;
        const y = body - 0.12 - reach * u + 0.34 * Math.abs(lane) * u ** 2.4; // 尾端往上捲
        const near = Math.min(1, 0.35 + u * 4); // 五條尾羽擠在一起的地方不要太亮
        const eye = Math.exp(-(((u - 0.88) / 0.07) ** 2)); // 翎眼：快到尾端時鼓起來、亮起來，再收成一點
        put(x, y, 0.038 * (1 - 0.55 * u) + 0.03 * eye, (0.68 - 0.24 * u + 0.45 * eye) * near * 1.25 * fire(lane * 9 - u * 5), lane * 0.4, -0.55, null, lane === 0 ? 2 : Math.abs(lane) === 1 ? 0 : 1);
      }
    }
    if (alive > 0.5) embers(4, { w: 0.7, y: [0.4, 1.2] });
    return { lift: 2.6, stretch: 0, swirl: 7, wild: 1.8, stiff: 2, cool: 2.1, coolHot: 0.3, drive: 15, soot: 0.25, root: 0, bed: 0.7, mottle: 0.8, fiber: 0.35, silk: 0.014, glow: 0.8, thick: [1.05, 1.4] };
  }

  /** 櫻吹雪火：粉色的火被風一陣陣吹斜，火尖剝落成花瓣狀的餘燼，滿場飄。 */
  function sakura() {
    const g = (Math.sin(T * 0.72) * 0.6 + Math.sin(T * 1.9 + 1.3) * 0.32 + (wave(T * 0.7) - 0.5) * 0.5) * B('gust', 1);
    state.gust = g;
    hearth({ w: 0.48, heat: 0.68, rise: 1.2, size: 0.14, lean: g * 0.3, n: 12 });
    tongues({ w: 0.32, heat: 0.86, rise: 1.3, size: 0.155, pace: 0.8 });
    const many = B('petals', 1);
    if (flakes.length < 34 * Math.max(1, many)) {
      for (let i = count(7 * many, 'petal'); i > 0; i -= 1) {
        flakes.push({ kind: 'petal', x: rand(-0.25, 0.25) + g * 0.2, y: rand(0.5, 1.35), vx: g * 0.6 + rand(-0.2, 0.2), vy: rand(0.1, 0.4), age: 0, life: rand(3, 5), size: rand(0.045, 0.078), turn: rand(0, TAU), spin: rand(-1.6, 1.6), phase: rand(0, TAU), flip: rand(1.5, 3.2) });
      }
    }
    return { ...CAMP, lift: 9, stiff: 3.4, wild: 5, cool: 1.15, draft: [0.66, 0.46], wind: [g * 4.2, 0], soot: 0.2, glow: 0.8, thick: [0.86, 1.4], tone: [2.7, 1.7, 1.12] };
  }

  /** 星河火：一座斜斜旋轉的火星系，火沿著兩條旋臂燒，邊緣甩出星點。 */
  function galaxy() {
    const spin = B('spin', 1);
    const size = 0.92 * Math.min(1.1, B('funnel', 1) ** 0.4);
    const tilt = 0.52;
    state.angle = (state.angle ?? 0) + DT * 0.85 * spin;
    const [ca, sa] = [Math.cos(-0.32), Math.sin(-0.32)];
    const place = (r, a) => {
      const qx = Math.cos(a) * r * size;
      const qy = Math.sin(a) * r * size * tilt;
      return [ca * qx - sa * qy, sa * qx + ca * qy];
    };
    for (let arm = 0; arm < 2; arm += 1) {
      for (let i = 0; i < 84; i += 1) {
        const r = 0.05 + (i / 83) ** 1.2 * 0.88;
        const a = state.angle - 2.7 * Math.log(r + 0.09) + arm * Math.PI;
        const [x, y] = place(r, a);
        const [nx, ny] = place(r, a + 0.02);
        const v = (1.5 * spin * (0.35 + r)) / 0.02;
        const heat = (0.46 - 0.24 * r) * Math.min(1, 0.3 + r * 2) * (0.1 + 1.2 * wave(T * 1.3 + i * 0.42 + arm * 40) ** 1.6);
        const off = (chance(i * 3.7 + arm * 91) - 0.5) * 0.1 * (0.4 + r); // 旋臂是一大片散開的火，不是一條管子
        put(x + off * Math.sin(a), y + CENTER - off * Math.cos(a) * tilt, 0.045 * (1.25 - 0.35 * r), heat, (nx - x) * v, (ny - y) * v, arm); // 融合火：兩條旋臂各是一把火
        if (r > 0.6 && Math.random() < DT * 0.5 * spin) fly(x, y + CENTER, (nx - x) * v * 1.4, (ny - y) * v * 1.4, rand(1, 2.2), rand(0.018, 0.034), 3);
      }
    }
    put(0, CENTER, 0.085, 0.6, 0, 0, null, 1);
    put(0, CENTER, 0.05, 0.9, 0, 0, null, 2);
    return {
      lift: 0, stretch: 0, swirl: 3, wild: 1.4, stiff: 0, cool: 0.8, damp: 1.4, drive: 20, soot: 0.2, bed: 0, root: 0, glow: 0.6, detail: 0.012, mottle: 1.9, fiber: 0.9,
      aura: 0.7, scene: ['galaxy', { uSpin: state.angle % TAU, uTilt: tilt, uSize: size }]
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
    return { lift: 8, draft: [0.34, 0.6], stretch: 3.5, swirl: 6, wild: 4.8, stiff: 4.5, cool: 1.6, coolHot: 0.2, mottle: 1.3, fiber: 0.5, root: 0, bed: 0, soot: 0.25, glow: 0.62 + 0.4 * pulse, inner: pulse };
  }

  /** 回聲火：中央的火每隔一拍送出一圈火環，一圈比一圈弱，像聲音散開。 */
  function echo() {
    hearth({ w: 0.24, heat: 0.7, rise: 1.4, size: 0.125, n: 7 });
    tongues({ w: 0.14, heat: 0.95, rise: 1.5, size: 0.135 });
    const period = 1.8;
    const rings = B('rings', 3);
    const speed = 0.72 * B('ringSpeed', 1);
    const life = B('ringLife', 1) * 1.05;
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
        for (const [layer, part] of [[0, behind], [3, 1 - behind]]) put(x, y + CENTER, 0.036 + 0.014 * r, heat * 0.85 * part, Math.cos(a) * speed, Math.sin(a) * speed, null, layer);
      }
    }
    return { ...CAMP, lift: 9, swirl: 6, wild: 2.6, cool: 1.7, draft: [0.5, 0.16], mottle: 1.2, drive: 14, bed: 0.8, soot: 0.3, depth: [0.95, 0.9, 1, 1] };
  }

  /** 歸藍趴火：四簇小火跟著 120 BPM 輪流跳起來，每一拍灑一把彩屑。 */
  function party() {
    const beat = 0.5;
    const phase = (T / beat) % 1;
    const index = Math.floor(T / beat);
    [-0.51, -0.17, 0.17, 0.51].forEach((x, i) => {
      const mine = (index + i) % 2 === 0;
      const hop = mine ? Math.sin(Math.PI * Math.min(1, phase * 1.5)) ** 0.7 : 0.1;
      hearth({ x, y: -Math.abs(x) * 0.07, w: 0.12, heat: 0.75 + 0.35 * hop, rise: 0.9 + 1.7 * hop, size: 0.11, n: 8, seed: i + 1 });
      put(x, -Math.abs(x) * 0.07 + 0.05, 0.12, 0.8 + 0.6 * hop, 0, 1 + 2 * hop, null, i);
      put(x, -Math.abs(x) * 0.07 + 0.03, 0.1, 0.7 + 0.4 * hop, 0, 0.8 + 1.6 * hop, null, (i + 2) % 4);
    });
    if (state.beat !== index) {
      state.beat = index;
      cue('beat', { index });
      const x = [-0.51, 0.17, -0.17, 0.51][index % 4];
      burst(x, 0.45, Math.round(9 * B('confetti', 1)), { speed: [0.7, 1.6], fan: 0.3, kind: 4, life: [0.9, 1.7], size: [0.014, 0.024] });
      push(x, 0.1, 0, 0.9, 0.16);
    }
    return { ...CAMP, lift: 10, swirl: 6, stiff: 9, wild: 3.4, cool: 1.45, draft: [0.62, 0.9], lean: [0, 0, 0, 0], stretch: 2.8, mottle: 1.3 };
  }

  /**
   * 破曉火：鐵環裡是一片熔化的火海，太陽是從裡面慢慢浮起來的一大滴火。
   * 液面先鼓起來、拉出一條頸子、斷開，太陽抖幾下才圓；亮到頂點之後慢慢垂下來，再融回海裡。
   */
  function dawn() {
    const sea = pool();
    const cycle = (T / 16 + 0.02) % 1;
    const ease = (v) => (1 - Math.cos(Math.PI * clamp(v))) / 2;
    const r = 0.27 * B('sunSize', 1) * (0.55 + 0.45 * sea.fill) * Math.min(1, 0.45 + 0.55 * power);
    const level = -0.98 + sea.fill * Math.min(1, power + 0.1) * 0.5;
    const up = ease((cycle - 0.03) / 0.36);
    const melt = ease((cycle - 0.8) / 0.17);
    const low = level - r * 1.15;
    const top = 0.13;
    const sunY = low + (top - low) * up * (1 - melt) + 0.02 * Math.sin(T * 0.8) * up * (1 - melt);
    const rise = up * (1 - melt);
    sea.drift += DT * 0.1;
    // 還黏在液面上的時候會被拉長；一斷開就抖起來
    const away = sunY - r - level;
    const stuck = clamp(1 - away / 0.2) * (away > -r * 2.2 ? 1 : 0);
    if (state.stuck && !stuck) {
      state.free = T;
      sea.dent(0, 1.7, 0.1);
      cue('drip', { size: 1.5 });
      for (let k = 0; k < 4; k += 1) sea.throw(rand(-0.05, 0.05), sunY - r - rand(0.02, 0.1), rand(-0.12, 0.12), rand(-0.3, 0.1), rand(0.014, 0.03));
    }
    state.stuck = stuck > 0;
    const loose = state.free === undefined ? 99 : T - state.free;
    const shake = 0.13 * Math.exp(-loose * 1.1) * Math.cos(loose * 7.5);
    const breathe = 0.012 * Math.sin(T * 1.7);
    const long = 0.16 * stuck * clamp(away / 0.1) + 0.3 * melt * (1 - melt) * 2;
    if (melt > 0.92 && !state.sunk) {
      state.sunk = true;
      sea.dent(0, 2.2, 0.16);
      cue('surf', { size: 0.7 });
      burst(...sea.world(0, level + CENTER + 0.03), 16, { speed: [0.5, 1.5], fan: 0.4, life: [0.5, 1.1] });
    }
    if (melt < 0.1) state.sunk = false;
    // 太陽底下偶爾滴下一滴火，掉進海裡
    state.drip ??= T + 1.6;
    if (T > state.drip && rise > 0.8 && !stuck) {
      sea.throw(rand(-0.06, 0.06), sunY - r * 1.02, 0, -0.05, rand(0.014, 0.026));
      state.drip = T + rand(0.8, 1.9) / B('spray', 1);
    }
    const swell = 0.016 * B('waves', 1);
    const push_ = Math.exp(-(((cycle - 0.05) / 0.07) ** 2)) * 0.05; // 太陽還在底下，液面先鼓起來
    for (let i = 0; i < COLS; i += 1) {
      const x = colX(i);
      sea.high[i] = level + sea.rip[i] + swell * (Math.sin(x * 5.3 - T * 1.1) + 0.6 * Math.sin(x * 9.1 + T * 1.5 + 1) + 0.3 * Math.sin(x * 15 - T * 2.2)) + push_ * Math.exp(-((x / 0.3) ** 2));
    }
    sea.stepDrops();
    // 火海上一層矮矮的火，太陽照著的地方旺一點
    const glow = B('horizon', 1);
    for (let j = 0; j <= 84; j += 1) {
      const u = (j / 84) * 1.7 - 0.85;
      const far = j % 3 === 0;
      const y = sea.height(u) + (far ? 0.055 : 0);
      if (u * u + y * y > 0.84 || (stuck && Math.abs(u) < 0.16)) continue;
      const near = Math.exp(-((u / 0.5) ** 2));
      const lick = wave(T * 1.7 + j * 0.83) * wave(T * 0.9 + j * 0.31 + 20);
      const at = sea.world(u, y + 0.01);
      put(at[0], at[1] + CENTER, 0.036, (0.22 + 0.3 * near * rise) * glow * (0.3 + 1.9 * lick), 0, 0.5, null, far ? (j % 2) : 2 + (j % 2));
    }
    // 太陽的火：從邊緣流出來，順著弧線往上，在頂端匯成一束
    const n = 70;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * TAU;
      const y = sunY + Math.sin(a) * r * (1 + long);
      const x = Math.cos(a) * r * (1 - long * 0.4);
      if (y < sea.height(x) + 0.02) continue;
      const flare = wave(T * 0.9 + i * 0.62) ** 2.2;
      const topside = 0.35 + 0.65 * clamp(0.5 + 0.7 * Math.sin(a));
      const at = sea.world(x, y);
      const go = sea.world(Math.cos(a) * (0.25 + 0.9 * flare) - Math.sin(a) * 0.3 * Math.sign(Math.cos(a)), 0.45 + Math.sin(a) * (0.2 + 0.9 * flare));
      const heat = (0.26 + 1.35 * flare) * topside * (0.35 + 0.65 * rise);
      put(at[0], at[1] + CENTER, 0.04 + 0.022 * flare, heat, go[0], go[1]);
      if (flare > 0.3) put(at[0], at[1] + CENTER, 0.03, heat * 0.9, go[0], go[1], null, i % 4); // 火心
    }
    if (rise > 0.5) embers(2.2, { w: 0.5, y: [0.3, 1] });
    return {
      lift: 6, draft: [0.22, 0.5], stretch: 2.8, swirl: 7, wild: 3.6, stiff: 1.6, cool: 1.6, coolHot: 0.16, thick: [1, 1.55], tone: [2.6, 1.35, 1.08], fiber: 0.55, bed: 0, root: 0, soot: 0.1, smoke: 0.1, glow: 0.62, depth: [0.8, 0.9, 1, 1],
      aura: 0.7, scene: ['sun', { uSurf: sea.high.slice(), uDrop: sea.dropValues(), uFlow: [level, sea.angle, sea.drift, 0], uSun: [0, sunY, r, long], uShake: [shake + breathe, shake * 0.4 + 0.008 * Math.sin(T * 1.1), T * 0.16, stuck], uRise: rise }]
    };
  }

  /** 黯火：黑色的火，把光吞掉，只有燃燒面透出紫光。 */
  function dark() {
    const deep = B('shadow', 1);
    hearth({ w: 0.46, heat: 0.8 * Math.sqrt(deep), rise: 1.2, size: 0.16, lick: 0.85, n: 10 });
    tongues({ w: 0.3, heat: Math.sqrt(deep), rise: 1.3, size: 0.17, pace: 0.8 });
    embers(2.4, { w: 0.35, y: [0.3, 1], size: [0.011, 0.02] });
    return { ...CAMP, mode: 1, lift: 9, swirl: 9, wild: 6, cool: 1, draft: [0.6, 0.42], soot: 0.4, smoke: 0.14, silk: 0.014, glow: 1.2, detail: 0.014, depth: [0.75, 0.9, 1.1, 1.25], bed: 0.9 };
  }

  /**
   * 純正星火：一盞安靜的火，映在一片靜水上。火身是一層薄薄的、慢慢轉的火絲（畫在 fire-sim.js 的 star），
   * 火心有一顆星；星塵繞著火尖打轉往上飄，散成夜空裡的星。
   */
  function pure() {
    const body = state.body ??= { x: 0, v: 0, grown: 0 };
    // 火像一根軟軟的草：手機一傾、手指一撥就彎過去，再慢慢晃回來
    for (const p of pokes) body.v += clamp(p.vx * SPAN * 0.5, -1.2, 1.2) * Math.exp(-(((p.y - 0.5) * SPAN) ** 2) * 1.2);
    const want = clamp(tilt[0] / Math.max(0.3, tilt[1]), -0.8, 0.8) * 0.55 + 0.02 * Math.sin(T * 0.7) + 0.012 * Math.sin(T * 1.9 + 1);
    body.v += (-26 * (body.x - want) - 2.4 * body.v) * DT;
    body.x = clamp(body.x + body.v * DT, -0.6, 0.6);
    body.grown += (1 - body.grown) * (1 - Math.exp(-DT * 1.9));
    const alive = body.grown * Math.min(1.25, 0.25 + 0.75 * power);
    const tall = 1.14 * B('height', 1) * alive ** 0.8 * (1 + 0.022 * Math.sin(T * 1.7) + 0.012 * Math.sin(T * 4.3));
    const wide = 0.2 * B('width', 1) * alive ** 0.5 * (1 + 0.03 * Math.sin(T * 1.7 + 2.4));
    const low = -0.52;
    const twinkle = 0.72 + 0.2 * Math.sin(T * 1.3) + 0.14 * Math.sin(T * 3.7 + 1) * Math.sin(T * 0.9);
    const star = B('star', 1);
    const tip = [body.x, low + tall + CENTER];
    // 星塵：繞著火尖打轉往上，越高散得越開
    for (let i = count(4.5 * alive * (B('sparks', 0) ? 1.6 : 1), 'dust'); i > 0; i -= 1) {
      const a = T * 2.4 + rand(-0.5, 0.5);
      fly(tip[0] + Math.cos(a) * 0.05, tip[1] - rand(0.05, 0.3), Math.cos(a) * 0.16, rand(0.24, 0.46), rand(2.2, 4), rand(0.008, 0.02), Math.random() < 0.45 ? 3 : 2);
    }
    return {
      lift: 3.4, draft: [0.12, 0.3], lean: [0, 0, 0, 0], swirl: 13, wild: 1.7, stiff: 1.2, cool: 0.95, coolHot: 0.4, damp: 0.5, stretch: 0.8, detail: 0, fiber: 0, silk: 0.03, veil: 0.15, strand: 0, glow: 0.34, soot: 0, smoke: 0, mottle: 0.2, bed: 0, root: 0, aura: 0.4,
      thick: [0.7, 1.1], tone: [1.5, 1.3, 1],
      scene: ['star', { uBody: [low, tall, wide, body.x], uStar: [0.37, star, twinkle * Math.sqrt(star) * clamp(alive * 1.2), -0.6], uVeil: [0.42 + 0.06 * Math.sin(T * 0.8), 1, breath() * Math.sqrt(B('density', 1)) * clamp(alive * 1.3), 1] }]
    };
  }

  /** 極光火：火向上燒成一整片會摺的光幕，下緣像火舌一樣舔著夜空。 */
  function aurora() {
    const fold = Math.min(1.5, B('fold', 1));
    let gain = 0.86 + 0.16 * Math.sin(T * 0.9);
    if (B('phantom', 0)) gain *= 0.55 + 0.6 * Math.abs(Math.sin(T * 1.7) * Math.sin(T * 0.63 + 1));
    // 光幕摺起來的地方疊得最厚，火就從那裡燒起來；拉開的地方只有光
    for (let l = 0; l < 3; l += 1) {
      const across = (q) => (q * 2 - 1) * 1.55 + fold * (0.25 * Math.sin(q * TAU * 1.25 + T * 0.31 + l * 2.1) + 0.12 * Math.sin(q * TAU * 2.9 - T * 0.46 + l * 1.3));
      for (let i = 0; i < 90; i += 1) {
        const s = (i + 0.5) / 90;
        const a = s * TAU;
        const x = across(s);
        const y = -0.42 + l * 0.27 + 0.15 * Math.sin(a * 0.85 + T * 0.2 + l * 1.7) + 0.06 * Math.sin(a * 2.3 - T * 0.34);
        if (x * x + y * y > 0.68) continue;
        const dense = clamp(1.25 - Math.abs(across(s + 1 / 90) - x) / 0.026);
        if (dense > 0) put(x, y + CENTER + 0.012, 0.042, (0.55 - 0.1 * l) * gain * dense * (0.35 + 0.9 * wave(T * 1.4 + s * 21 + l * 50)), 0, 0.9);
      }
    }
    if (count(1.2, 'star')) fly(rand(-0.7, 0.7), rand(0.7, 1.4), 0, 0.02, rand(1.4, 2.6), rand(0.014, 0.026), 3);
    return { lift: 10, draft: [0.4, 0.8], stretch: 3, swirl: 2, wild: 3, stiff: 18, cool: 1.4, coolHot: 0.2, fiber: 0.8, bed: 0, root: 0, soot: 0, glow: 0.35, aura: 0.7, scene: ['aurora', { uFold: fold, uGain: gain }] };
  }

  /** 燧火：一股細長的火，火根透藍；兩側不時像敲燧石一樣擦出火星，火星飛進火裡，火猛地竄高。 */
  function flint() {
    const strong = B('strikePower', 1);
    state.strike ??= T + 0.6;
    if (T >= state.strike) {
      state.hit = T;
      state.hitY = rand(0.24, 0.4);
      state.strike = T + 2.4 * B('strikeEvery', 1) * rand(0.85, 1.15);
      for (const side of [-1, 1]) {
        burst(side * 0.56, state.hitY, Math.round(16 * strong), { speed: [0.9, 2.1 * Math.sqrt(strong)], fan: 0.17, aim: side < 0 ? 0.24 : Math.PI - 0.24, life: [0.35, 0.75] });
        push(side * 0.5, state.hitY, -side * 0.7, 0.15, 0.16);
      }
      cue('flint', { power: strong });
    }
    const since = state.hit === undefined ? 9 : T - state.hit;
    const boost = (since < 0.2 ? 0 : clamp((since - 0.2) / 0.1) * clamp(1 - (since - 0.3) / 1.3)) * strong;
    hearth({ w: 0.2, heat: 0.74 + 0.7 * boost, rise: 1.6 + 1.1 * boost, size: 0.132 + 0.02 * boost, n: 7, lick: 0.6 });
    tongues({ w: 0.1, heat: 0.86 + 0.5 * boost, rise: 1.8 + 1.1 * boost, size: 0.14 + 0.02 * boost });
    embers(1.4 + 5 * boost, { w: 0.12, y: [0.4, 0.9] });
    return { ...CAMP, lift: 13 + 3 * boost, swirl: 14, wild: 2.8, stiff: 9, cool: 1.12, draft: [0.5, 0.2], rootGain: 0.85, flints: Math.max(0, 1 - since / 0.16) };
  }

  const TYPES = {
    ember: ember_, azure, dream, forest, spark, rainbow, frost, thunder, tide, heart, echo, 'blue-party': party, dawn, dark, 'pure-spark': pure,
    moon, phoenix, sakura, galaxy, aurora, flint
  };

  // ---------- 浮在火上的東西（冰晶、花瓣、電弧、星芒） ----------
  function bolt(x1, y1, x2, y2, rough, life, width) {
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
    return { points, age: 0, life, width };
  }

  /** 電弧、花瓣、冰晶往前走一格。 */
  function stepOverlays() {
    for (const arc of arcs) arc.age += DT;
    arcs = arcs.filter((arc) => arc.age < arc.life);
    for (const f of flakes) {
      f.age += DT;
      f.turn += f.spin * DT;
      if (f.kind === 'petal') {
        // 花瓣：被風推、左右飄
        f.vx += ((state.gust || 0) * 0.85 - f.vx) * DT * 1.1;
        f.vy += (-0.2 - f.vy) * DT * 0.8;
        f.x += (f.vx + Math.sin(f.phase + f.age * 2.6) * 0.14) * DT;
        f.y += (f.vy + Math.cos(f.phase + f.age * 1.9) * 0.07) * DT;
      } else {
        f.vy += (-0.16 - f.vy) * DT * 0.7;
        f.x += (f.vx + Math.sin(f.phase + f.age * 1.3) * 0.05) * DT;
        f.y += f.vy * DT;
      }
    }
    flakes = flakes.filter((f) => f.age < f.life);
  }

  function drawArcs(c, v, colors) {
    for (const arc of arcs) {
      const k = 1 - arc.age / arc.life;
      const light = k * (0.65 + 0.35 * Math.random());
      c.beginPath();
      arc.points.forEach(([x, y], j) => (j ? c.lineTo(v.X(x), v.Y(y)) : c.moveTo(v.X(x), v.Y(y))));
      c.lineJoin = 'round';
      c.lineCap = 'round';
      for (const [scale, rgb, alpha] of [[9, colors.secondary, 0.1], [4.2, mix(colors.secondary, [170, 120, 255], 0.5), 0.28], [1.5, colors.light, 0.75], [0.6, [255, 255, 255], 1]]) {
        c.strokeStyle = rgba(rgb, alpha * light);
        c.lineWidth = Math.max(0.6, arc.width * scale * v.R);
        c.stroke();
      }
    }
  }

  function drawFlakes(c, v, colors) {
    for (const f of flakes) {
      const k = f.age / f.life;
      const fade = clamp(k / 0.12) * clamp((1 - k) / 0.3);
      if (f.kind === 'petal') {
        // 翻面時變窄
        const face = Math.cos(f.phase + f.age * f.flip);
        const s = f.size * v.R;
        c.save();
        c.translate(v.X(f.x), v.Y(f.y));
        c.rotate(f.turn);
        c.scale(0.25 + 0.75 * Math.abs(face), 1);
        const g = c.createRadialGradient(0, s * 0.5, 0, 0, 0, s * 1.25);
        g.addColorStop(0, rgba(mix(colors.light, [255, 255, 255], 0.35), 0.95 * fade));
        g.addColorStop(0.55, rgba(mix(colors.primary, [255, 255, 255], face > 0 ? 0.3 : 0.05), 0.82 * fade));
        g.addColorStop(1, rgba(colors.secondary, 0.35 * fade));
        c.fillStyle = g;
        c.beginPath();
        c.moveTo(0, s);
        c.bezierCurveTo(-s * 0.95, s * 0.35, -s * 0.72, -s * 0.85, -s * 0.16, -s * 0.92);
        c.lineTo(0, -s * 0.66);
        c.lineTo(s * 0.16, -s * 0.92);
        c.bezierCurveTo(s * 0.72, -s * 0.85, s * 0.95, s * 0.35, 0, s);
        c.fill();
        c.restore();
      } else {
        // 冰晶：六角的雪花，轉到某個角度會閃一下
        const glint = Math.max(0, Math.sin(f.phase + f.age * 2.4)) ** 6;
        const s = f.size * v.R;
        c.save();
        c.translate(v.X(f.x), v.Y(f.y));
        c.rotate(f.turn);
        c.strokeStyle = rgba(mix(colors.light, [255, 255, 255], 0.5), (0.42 + 0.58 * glint) * fade);
        c.lineWidth = Math.max(0.8, s * 0.1);
        c.beginPath();
        for (let a = 0; a < 6; a += 1) {
          const cos = Math.cos((a * Math.PI) / 3);
          const sin = Math.sin((a * Math.PI) / 3);
          c.moveTo(0, 0);
          c.lineTo(cos * s, sin * s);
          for (const side of [-1, 1]) {
            const b = (a * Math.PI) / 3 + side * 0.9;
            c.moveTo(cos * s * 0.55, sin * s * 0.55);
            c.lineTo(cos * s * 0.55 + Math.cos(b) * s * 0.3, sin * s * 0.55 + Math.sin(b) * s * 0.3);
          }
        }
        c.stroke();
        if (glint > 0.35) glowDot(c, 0, 0, s * 1.8, [255, 255, 255], 0.5 * glint * fade);
        c.restore();
      }
    }
  }

  function glowDot(c, x, y, r, rgb, alpha) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(rgb, alpha));
    g.addColorStop(0.35, rgba(rgb, alpha * 0.35));
    g.addColorStop(1, rgba(rgb, 0));
    c.fillStyle = g;
    c.fillRect(x - r, y - r, r * 2, r * 2);
  }

  /** 純正星火的星芒：四長四短、緩緩轉動。 */
  function drawStar(c, v, colors, strength) {
    const x = v.X(0);
    const y = v.Y(0.34);
    glowDot(c, x, y, v.R * 0.34 * strength, colors.light, 0.55);
    for (let i = 0; i < 8; i += 1) {
      const long = i % 2 === 0;
      const length = v.R * (long ? 0.62 : 0.26) * strength;
      const width = v.R * (long ? 0.017 : 0.012);
      c.save();
      c.translate(x, y);
      c.rotate(T * 0.14 + (i * Math.PI) / 4);
      const g = c.createLinearGradient(0, 0, length, 0);
      g.addColorStop(0, rgba([255, 255, 255], 0.9));
      g.addColorStop(0.3, rgba(colors.light, 0.45));
      g.addColorStop(1, rgba(colors.primary, 0));
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, -width);
      c.lineTo(length, 0);
      c.lineTo(0, width);
      c.fill();
      c.restore();
    }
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
    detail: 0.01, // 細紋
    strand: 0.4, // 一絲一絲的明暗
    fiber: 0.7, // 火根冒得均不均勻：越大，火裡一絲一絲的紋理越明顯
    silk: 0.02, // 順著氣流抹開多久（秒）
    veil: 0.35, // 前面的火舌擋住後面多少
    depth: [0.72, 0.88, 1, 1], // 四層的亮度，由後往前
    lean: [0.01, -0.05, 0.05, -0.01], // 四層抽風的中心偏多少（畫布）
    thick: [1, 1.55], // 單獨一層有多熱、被別層包著時多熱
    shade: [0.4, 1.8], // 底光、熱光
    tone: [2.6, 1.35, 1.06], // 曝光、飽和、總亮度
    mist: 0,
    glow: 0.72, // 光暈（貼著火的一圈）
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
  const NO_COALS = new Set(['tide', 'aurora', 'moon', 'galaxy', 'dawn', 'heart', 'pure-spark']);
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
    p.detail *= Math.sqrt(wild);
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
      flakes = [];
      arcs = [];
      carries.clear();
    }
    burn = (env.variant && window.firePassVariantBurn?.(env.variant)) || {};
    const real = clockTick(env, B('tempo', 1) * (PACE[name] || 1));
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
    const result = TYPES[name]();
    variantExtras();
    power = 1;
    runPuffs();
    stepOverlays();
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
    if (!p.floor && !NO_COALS.has(name)) p.floor = toV(-0.18); // 炭床是實心的，氣流不會往下穿過去

    const coals = NO_COALS.has(name) ? 0 : result.bed ?? 1;
    ember = lerpTo(ember, 0.3 + 0.46 * coals, 1.6, real); // 火燒著的時候，炭的亮度讓給火
    cold = lerpTo(cold, 0.25, 0.8, real);
    bedShow = lerpTo(bedShow, NO_COALS.has(name) ? 0 : 1, 3, real);
    if (result.scene) {
      sceneLast = result.scene;
      sceneShow = lerpTo(sceneShow, 1, 1.8, real);
    } else {
      sceneShow = lerpTo(sceneShow, 0, 4, real);
    }
    warmUntil = env.time + 4200;

    const colors = dress(env.colors);
    const drawn = sim.frame({
      size: env.width * (env.dpr || 1), dt: DT, time: T, span: SPAN, params: p, colors,
      second: env.colorsB ? dress(env.colorsB) : null,
      up: env.up || [0, 1], wind: p.wind || [0, 0], shift: depthShift(env), pokes,
      bed: { show: bedShow, ember, fire: 0.9 * (0.85 + 0.15 * wave(T * 6)), cold, turn: env.duoTurn || 0 },
      scene: sceneLast ? { name: sceneLast[0], show: sceneShow, values: sceneLast[1] } : null,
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
    if (result.flints > 0) for (const side of [-1, 1]) glowDot(ctx, v.X(side * 0.56), v.Y(state.hitY), v.R * 0.2, [255, 250, 225], result.flints);
    if (arcs.length) drawArcs(ctx, v, env.colors);
    if (flakes.length) drawFlakes(ctx, v, env.colors);
    if (result.star) drawStar(ctx, v, env.colors, result.star);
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
      arcs = [];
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
    sceneShow = lerpTo(sceneShow, 0, 1.6, real);
    const warm = env.time < warmUntil;
    if (env.skipRender && !warm) return true;
    const drawn = sim.frame({
      size: env.width * (env.dpr || 1), dt: warm ? DT : 0.0001, time: T, span: SPAN, coarse: !(smoulder > 0), // 敲炭的小火不必算那麼細，敲擊才跟手
      params: smoulder > 0
        ? { ...SIM, soot: smoulder > 2.9 ? 9 : 44, smoke: 2.1, smokeFade: 0.45, smokeLift: 1.6, lift: 6, cool: 1.5, coolHot: 2, wild: 1.1, swirl: 10, stiff: 5, fill: smoulder > 2.9 ? 1 : 0, skin: 0, glow: 0.15, mottle: 0.5, crisp: 0.4, baseY: toV(0) }
        : { ...SIM, soot: 0.9, smoke: 0.5, smokeFade: 0.7, cool: 2.3, coolHot: 0.5, lift: 11, draft: [0.3, 0.3], stretch: 3, stiff: 6, swirl: 6, wild: 5, mottle: 1.3, exposure: 1.15, baseY: toV(0) },
      colors: dress(env.colors || EMBER_COLORS), up: env.up || [0, 1], pokes,
      bed: { show: bedShow * (env.dim ?? 1), ember, fire: 0.12 + 0.5 * gather + 0.4 * (env.stoke || 0), cold, colors: dress(env.colors || EMBER_COLORS) },
      scene: sceneLast && sceneShow > 0.01 ? { name: sceneLast[0], show: sceneShow, values: sceneLast[1] } : null,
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
    prepare: () => Boolean(getSim()?.prepare()),
    set quality(value) { if (sim) sim.quality = value; },
    get quality() { return sim?.quality ?? 1; },
    reset() {
      type = '';
      state = {};
      flakes = [];
      arcs = [];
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

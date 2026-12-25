'use strict';

// 手機和平板怎麼知道自己碰到了對方。
//
// 火環重疊：兩台疊在一起、火環對著火環，停一下就傳火，不用敲。
// 網頁量不到兩台的距離，只能從動作感測推：
//   1. 靠上的那一瞬間，兩台會同時輕輕一頓。比敲的輕很多，但是又短又急，和手在移動不一樣；
//   2. 疊著的時候，兩個螢幕是平行的（朝同一邊，或面對面）；
//   3. 疊著的時候，兩台一起晃，轉動的快慢一模一樣。
// 這裡抓出「輕輕一頓」，把當下的姿勢和前後的轉動整理成一份報告。
//
// 輕輕一震：敲在一起時，兩台受的力一樣大，可是平板比手機重兩三倍，放在桌上的還有桌子撐著，
// 只會輕輕一震，到不了「敲」的力道（app.js 的靈敏度）。這種也送出去，讓對方那一下「敲」來對。
//
// 是不是真的碰在一起，由伺服器拿兩份報告比對（touch-match.js）。
(() => {
  const KEEP = 2400; // 留最近幾毫秒的感測
  const AFTER = 800; // 靠上之後再看多久才送出報告
  const FELT = 110; // 輕輕一震之後等多久才送出：要先知道是不是手指點的
  const STEP = 25; // 轉動的取樣間隔
  const COUNT = 40; // 取幾個（一秒，包含靠上之前一點點）
  const GAP = 1500; // 兩份報告至少隔多久

  const median = (list) => {
    if (!list.length) return 0;
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[sorted.length >> 1];
  };
  const rms = (list) => (list.length ? Math.sqrt(list.reduce((sum, v) => sum + v * v, 0) / list.length) : 0);
  // 轉動的快慢縮成一個字：0-9A-Za-z，每 7 格快一倍
  const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const letter = (w) => LETTERS[Math.min(61, Math.round(Math.log2(1 + w / 10) * 7))];
  const unit = (v) => {
    const n = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  const round = (v) => Math.round(v * 100) / 100;

  /**
   * 感應器。push() 餵一筆 devicemotion，抓到一次輕輕靠上（或輕輕一震，knock: true）時回傳報告，否則回傳 null。
   * flip：iPhone 和 iPad 回報的重力方向和規格相反。heavy：平板比較重，同樣的碰觸只感覺到一半。
   */
  function createSense({ flip = false, heavy = false } = {}) {
    const samples = [];
    let gravity = null; // 沒有陀螺儀的手機，自己濾出重力
    let caught = null; // 剛抓到、還在等後續的那一頓
    let sentAt = -1e9;
    let felt = null; // 剛感覺到的輕輕一震
    let told = { t: -1e9, j: 0 }; // 上一次送出去的
    let hints = []; // 不太確定的一頓：只跟著輪詢送出時間，等對方的報告來對
    const sense = {};

    const between = (from, to, key) => {
      const list = [];
      for (let i = samples.length - 1; i >= 0 && samples[i].t >= from; i -= 1) if (samples[i].t <= to) list.push(samples[i][key]);
      return list;
    };
    const facingOf = (from, to) => {
      const sum = [0, 0, 0];
      for (let i = samples.length - 1; i >= 0 && samples[i].t >= from; i -= 1) {
        if (samples[i].t <= to) for (let k = 0; k < 3; k += 1) sum[k] += samples[i].up[k];
      }
      return unit(sum);
    };

    sense.push = ({ t, lin, incl, rot }) => {
      const last = samples[samples.length - 1];
      if (last && t <= last.t) return null;
      if (last && t - last.t > 250) {
        // 中間斷過（切到別的 App），前面的不算數
        samples.length = 0;
        caught = null;
        felt = null;
        gravity = null;
      }
      let g;
      if (lin) g = [incl[0] - lin[0], incl[1] - lin[1], incl[2] - lin[2]];
      else {
        gravity = gravity ? gravity.map((v, k) => v + (incl[k] - v) * 0.12) : [...incl];
        g = gravity;
      }
      if (Math.hypot(g[0], g[1], g[2]) < 2) return null;
      const up = unit(flip ? [-g[0], -g[1], -g[2]] : g);
      const move = (lin || [incl[0] - g[0], incl[1] - g[1], incl[2] - g[2]]).map((v) => (flip ? -v : v));
      const before = samples[samples.length - 1];
      const dt = before ? t - before.t : 0;
      const j = before && dt < 70 ? Math.hypot(move[0] - before.move[0], move[1] - before.move[1], move[2] - before.move[2]) : 0;
      let w = 0;
      if (rot) w = Math.hypot(rot[0], rot[1], rot[2]);
      else if (before && dt > 0) w = (Math.acos(Math.min(1, up[0] * before.up[0] + up[1] * before.up[1] + up[2] * before.up[2])) * 57.3 * 1000) / dt;
      samples.push({ t, move, up, j, a: Math.hypot(move[0], move[1], move[2]), w });
      while (samples.length && t - samples[0].t > KEEP) samples.shift();

      look();
      if (felt && t - felt.t >= FELT) {
        const it = felt;
        felt = null;
        const found = t - it.t < 500 && knocked(it, t); // 太久以前的（感測還沒打開時點的）不算
        if (found) return found;
      }
      if (caught && t - caught.t >= AFTER) {
        const it = caught;
        caught = null;
        return report(it, t);
      }
      return null;
    };

    /** 最新這幾筆裡，有沒有一個特別突出的頓點。 */
    function look() {
      const at = samples.length - 4;
      if (at < 12) return;
      const c = samples[at];
      for (let k = -3; k <= 3; k += 1) if (k && samples[at + k].j > c.j) return;
      const near = between(c.t - 230, c.t - 28, 'j');
      if (near.length < 5) return;
      const usual = median(near);
      const still = rms(between(c.t - 700, c.t - 60, 'j')) < 0.06;
      const base = (still ? 0.12 : 0.21) * (heavy ? 0.6 : 1);
      if (c.j < base * 0.6 + usual * 1.9) return;
      const kick = kickAt(at);
      hints = [...hints.filter((it) => c.t - it.t < 1700), { t: c.t, push: kick.push }].slice(-3);
      if (c.j < base + usual * 2.7) return;
      const loud = base + usual * 2.1;
      feel(c, kick, loud, usual);
      // 一下接一下的是走路、敲火環、或拿著手機在晃
      if (between(c.t - 1300, c.t - 130, 'j').some((v) => v > loud && v > c.j * 0.45)) return;
      if (bumps(c.t - 2350, c.t - 130, Math.max(loud * 0.6, c.j * 0.3)) > 1) return;
      if (caught && c.t - caught.t < 260) {
        // 同一次靠上的彈跳：以比較重的那一下為準
        if (c.j > caught.j * 1.5) caught = { t: c.t, j: c.j, loud, ...kick };
        return;
      }
      if (c.t - sentAt < GAP) return;
      caught = { t: c.t, j: c.j, loud, ...kick };
    }

    /** 清楚的一震，可能是別人敲過來。連敲兩下可以；一下接一下的是走路、或是手指在敲火環。 */
    function feel(c, kick, loud, usual) {
      if (c.j < (heavy ? 0.28 : 0.4) || c.j < usual * 4) return;
      if (felt) {
        if (c.j > felt.j * 1.4) felt = { t: felt.t < c.t - 80 ? c.t : Math.min(felt.t, c.t), j: c.j, ...kick }; // 還在彈：以重的那一下為準
        return;
      }
      if (c.t - told.t < 380 && c.j < told.j * 1.5) return; // 同一下的餘震；揮過去再碰到的，碰到那下會重得多
      if (bumps(c.t - 1350, c.t - 130, Math.max(loud * 0.6, c.j * 0.45)) > 1 || bumps(c.t - 2350, c.t - 130, Math.max(loud * 0.6, c.j * 0.2)) > 2) return;
      felt = { t: c.t, j: c.j, ...kick };
    }

    /**
     * 輕輕一震的報告。手指點螢幕也會這樣，手機上不算。
     * 平板很大一片，手機常常就敲在螢幕上，會被當成手指：只點了單獨一下的，照樣送出去並且註明，讓伺服器從嚴比對。
     */
    function knocked(it, now) {
      told = { t: it.t, j: it.j };
      const touching = fingers.some((f) => f.down > it.t - 90 && f.down < it.t + 150);
      if (touching && !(heavy && alone(it.t - 90))) return null;
      return { knock: true, tap: touching, age: Math.round(now - it.t), jolt: round(it.j), push: round(it.push), lift: round(it.lift), up: facingOf(it.t - 420, it.t - 60).map((v) => Math.round(v * 1000) / 1000) };
    }

    /** 這段時間裡有幾下明顯的頓點（相隔 0.2 秒內算同一下）。 */
    function bumps(from, to, over) {
      let n = 0;
      let last = -1e9;
      for (const it of samples) {
        if (it.t < from || it.t > to || it.j < over) continue;
        if (it.t - last > 200) n += 1;
        last = it.t;
      }
      return n;
    }

    /**
     * 被推了哪一邊。push：螢幕被碰到的那支往背面退（負），背面被碰到的那支往螢幕那面彈（正）；
     * lift：往天上（正）還是往地上（負）。取頓點前後最突出的那一刻，減掉之前的平均。-1～1，越接近兩端越確定。
     */
    function kickAt(at) {
      const base = [0, 0, 0];
      let n = 0;
      for (let i = at - 2; i >= 0 && i >= at - 7; i -= 1) {
        for (let k = 0; k < 3; k += 1) base[k] += samples[i].move[k];
        n += 1;
      }
      let best = [0, 0, 0];
      let size = 0;
      for (let i = at - 1; i <= Math.min(samples.length - 1, at + 1); i += 1) {
        const v = samples[i].move.map((x, k) => x - base[k] / (n || 1));
        const d = Math.hypot(v[0], v[1], v[2]);
        if (d > size * 1.25) {
          size = d;
          best = v;
        }
      }
      if (!size) return { push: 0, lift: 0 };
      const sure = Math.min(1, size / (heavy ? 0.35 : 0.55)); // 太輕的看不準方向
      const { up } = samples[Math.max(0, at - 2)];
      return { push: (best[2] / size) * sure, lift: ((best[0] * up[0] + best[1] * up[1] + best[2] * up[2]) / size) * sure };
    }

    function report(it, now) {
      if (between(it.t + 260, now, 'j').filter((v) => v > it.loud && v > it.j * 0.55).length > 1) return null; // 後面還有一樣重的：走路或在晃
      if (rms(between(it.t + 260, now, 'a')) > 1.25) return null; // 疊著的時候兩隻手都停住了；還在走動就不是
      if (tapped(it.t)) return null; // 是手指敲的
      const settled = facingOf(it.t + 160, now);
      const start = facingOf(it.t + 60, it.t + 200);
      if (settled[0] * start[0] + settled[1] * start[1] + settled[2] * start[2] < 0.86) return null; // 靠上之後還在大轉，不是疊著
      sentAt = it.t;
      return { age: Math.round(now - it.t), jolt: round(it.j), push: round(it.push), lift: round(it.lift), ...shape(now, settled) };
    }

    // 手指點螢幕也會讓手機輕輕一頓。只認「一根手指、很快離開」的點；
    // 被另一支手機蓋住時，螢幕也可能收到觸控，但不會這麼乾淨。
    let fingers = [];
    const tapped = (time) => {
      const near = fingers.filter((f) => f.down > time - 90 && f.down < time + 150);
      return near.length === 1 && near[0].up - near[0].down < 320;
    };
    const alone = (time) => !fingers.some((f) => f.down > time - 1500 && f.down < time);
    sense.finger = (down, up = Infinity) => {
      const open = up < Infinity && fingers.find((f) => f.up === Infinity);
      if (open) {
        open.up = up;
        return;
      }
      // 平板穩穩放在桌上時，手機的角敲在螢幕上可能連一點震動都沒有，但是螢幕知道
      if (heavy && !felt && alone(down) && down - told.t > 380) felt = { t: down, j: 0, push: 0, lift: 0 };
      fingers = [...fingers.slice(-7), { down, up }];
    };

    /** 姿勢與最近這段時間的轉動（每 25 毫秒一個，最後一個是現在）。 */
    function shape(now, up) {
      const w = [];
      let i = samples.length - 1;
      for (let k = 0; k < COUNT; k += 1) {
        const time = now - k * STEP;
        while (i > 0 && samples[i - 1].t >= time) i -= 1;
        const b = samples[i];
        const a = samples[Math.max(0, i - 1)];
        const mix = b.t > a.t ? Math.min(1, Math.max(0, (time - a.t) / (b.t - a.t))) : 1;
        w.unshift(Math.round((a.w + (b.w - a.w) * mix) * 10));
      }
      return { up: (up || facingOf(now - 400, now)).map((v) => Math.round(v * 1000) / 1000), w };
    }

    /** 跟著輪詢送出的線索：最近有沒有輕輕一頓、現在的姿勢。沒有就回傳空字串。 */
    sense.hint = (now) => {
      const list = hints.filter((it) => now - it.t < 1700 && !tapped(it.t)).map((it) => `${Math.round(now - it.t)}.${Math.round(it.push * 9) + 9}`);
      if (!list.length || !samples.length) return '';
      const { up, w } = shape(now, facingOf(now - 300, now));
      return `${up.map((v) => Math.round(v * 100)).join(',')};${list.join(',')};${w.map(letter).join('')}`;
    };
    /** 現在的姿勢（指向天空的方向，以手機自己的座標表示；z 是 1 螢幕朝上、-1 朝下）。 */
    sense.up = () => (samples.length ? samples[samples.length - 1].up : null);
    /** 最近這一筆：{ t, a 移動、j 頓、w 轉動 }。 */
    sense.latest = () => samples[samples.length - 1] || null;
    /** 正在被敲的這一刻：姿勢和被推的方向（跟著「敲」一起送出，對方可能只覺得輕輕一頓）。 */
    sense.strike = () => {
      const at = samples.length - 1;
      if (at < 8) return null;
      const t = samples[at].t;
      const kick = kickAt(at);
      const { j } = samples[at];
      // 到了敲的力道，而且是突然的一下，就是真的敲到；慢慢加快的只是在揮（碰到的那一刻會另外送「輕輕一震」）
      return { up: facingOf(t - 420, t - 60).map((v) => Math.round(v * 1000) / 1000), age: 0, jolt: round(j < 2.5 ? j : Math.max(7, j)), push: round(kick.push), lift: round(kick.lift) };
    };
    /** 剛剛（ms 毫秒內）有沒有被什麼東西靠上來，而且不是手指。 */
    sense.touched = (now, ms) => Boolean(caught && now - caught.t < ms && !tapped(caught.t));
    return sense;
  }

  if (typeof module !== 'undefined') {
    module.exports = { createSense, STEP };
    return;
  }

  // ---------- 接上手機或平板 ----------
  const sense = createSense({ flip: window.firePassDevice.apple, heavy: window.firePassDevice.tablet });
  const vector = (v) => [Number(v.x) || 0, Number(v.y) || 0, Number(v.z) || 0];
  /** 事件真正發生的時刻；畫面忙的時候處理會晚一點。 */
  const timeOf = (event) => {
    const now = performance.now();
    const at = event.timeStamp;
    return at > 0 && at <= now && now - at < 1500 ? at : now;
  };

  /** 每一筆 devicemotion 都餵進來；抓到「輕輕靠上」時回傳要送給伺服器的報告。 */
  function feed(event) {
    const g = event.accelerationIncludingGravity;
    if (!g || g.x == null) return null;
    const a = event.acceleration;
    const r = event.rotationRate;
    const t = timeOf(event);
    const found = sense.push({
      t, incl: vector(g), lin: a && a.x != null ? vector(a) : null,
      rot: r && r.alpha != null ? [Number(r.alpha) || 0, Number(r.beta) || 0, Number(r.gamma) || 0] : null
    });
    if (hold.on) watch(performance.now());
    if (!found || hold.on) return null;
    return { ...found, ...stamp(t) };
  }

  // 手指碰螢幕的時刻：手指敲出來的輕頓不算
  window.addEventListener('pointerdown', (event) => {
    if (covered() && event.isTrusted) {
      // 螢幕被另一支手機蓋著：貼上來的不是手指，不要讓它按到任何東西
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    sense.finger(timeOf(event));
  }, true);
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, (event) => sense.finger(0, timeOf(event)), true);
  }

  // 和伺服器對時：兩台要比「是不是同一瞬間」，得先用同一個時鐘。
  // 每次輪詢都知道伺服器那時是幾點、來回花了多久；時差不會超出來回的一半，所以來回最快的那次最準。
  let clocks = []; // { at, trip, skew }：伺服器的時間 = performance.now() + skew
  function timed(ms, serverTime) {
    const at = performance.now();
    const trip = ms / 2;
    const fresh = { at, trip, skew: Number.isFinite(serverTime) ? serverTime - (at - trip) : NaN };
    // 手機睡著時自己的時鐘會停：和新的對不起來的，都不能用了
    clocks = [...clocks.filter((it) => at - it.at < 20000 && !(Math.abs(it.skew - fresh.skew) > it.trip + trip + 25)).slice(-15), fresh];
  }
  const best = () => clocks.reduce((a, b) => (a && a.trip <= b.trip ? a : b), null);
  const trip = () => best()?.trip ?? 60;
  /** 這份報告是什麼時候的事（t 是最後一筆感測的時刻）。還沒對過時的，讓伺服器用收到的時間回推。 */
  function stamp(t) {
    const skew = best()?.skew;
    return { trip: Math.round(trip()), late: Math.max(0, Math.round(performance.now() - t)), ...(Number.isFinite(skew) ? { sent: Math.round(t + skew) } : {}) };
  }

  // ---------- 螢幕被蓋住時，儀式先等著 ----------
  const hold = { on: false, id: '', since: 0, down: false, up: null, moving: 0, timer: 0, release: null };
  const covered = () => hold.on || Boolean(sense.up()?.[2] < -0.5 && sense.touched(performance.now(), 1100));

  /** 這次傳火要不要等拿開再演？要等的話回傳 true，拿開時呼叫 release。 */
  function waits(transfer, me, release) {
    if (transfer?.way !== 'ring' || !transfer.covered?.includes(me)) return false;
    if (hold.id === transfer.id) return hold.on;
    const up = sense.up();
    Object.assign(hold, { on: true, id: transfer.id, since: performance.now(), up, down: Boolean(up && up[2] < -0.25), moving: 0, release });
    document.body.classList.add('covered');
    window.dispatchEvent(new CustomEvent('firepass:covered', { detail: { transfer } }));
    window.clearInterval(hold.timer);
    hold.timer = window.setInterval(() => watch(performance.now()), 150);
    return true;
  }
  function watch(now) {
    const waited = now - hold.since;
    const it = sense.latest();
    const turned = it && hold.up ? it.up[0] * hold.up[0] + it.up[1] * hold.up[1] + it.up[2] * hold.up[2] : 1;
    if (it && waited > 450) hold.moving = it.w > 55 ? hold.moving + 1 : 0;
    // 螢幕朝下的：翻回來（或轉了四十度以上）才看得到。朝上的：上面那支一拿開，手通常會動一下；不然最多等兩秒多
    const open = hold.down ? waited > 6000 || (it && it.up[2] > 0) || turned < 0.77 : waited > 2400 || turned < 0.9 || hold.moving > 2 || (waited > 450 && it && it.j > 1.4);
    if (!open) return;
    hold.on = false;
    window.clearInterval(hold.timer);
    document.body.classList.remove('covered');
    hold.release?.();
  }

  window.firePassOverlap = {
    feed,
    waits,
    /** 正在敲的這一下（跟著「敲」一起送出）。 */
    strike() {
      const it = sense.strike();
      return it && { ...it, ...stamp(sense.latest().t) };
    },
    /** 這次輪詢花了多久（毫秒）、伺服器說現在幾點。 */
    timed,
    /** 跟著輪詢送出的線索。 */
    query() {
      const now = performance.now();
      const hint = hold.on ? '' : sense.hint(now);
      const { sent = '' } = stamp(now);
      return hint ? `&h=${encodeURIComponent(hint)}&p=${Math.round(trip())}&t=${sent}` : '';
    },
    get covered() { return covered(); }
  };
})();

'use strict';

// 兩支手機是不是疊在一起：拿兩份「輕輕靠上」的報告來比（報告的內容見 public/fire-overlap.js）。
//   靠上的時刻對得上、兩個螢幕平行、之後一起晃——證據夠多才算數。
// 只是剛好同時放下手機、各走各的人，不會被當成疊在一起。

const DEG = 180 / Math.PI;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** 整理手機送來的報告；格式不對就當作沒有。received 是伺服器收到的時間，trip 是單程的網路時間，late 是手機忙著畫火、晚了多久才處理。 */
function readTouch(body, received) {
  const up = Array.isArray(body?.up) ? body.up.slice(0, 3).map(Number) : [];
  const size = Math.hypot(...up);
  if (up.length !== 3 || !(size > 0.5)) return null;
  const trip = clamp(Number(body.trip) || 0, 0, 400);
  const sent = received - trip - clamp(Number(body.late) || 0, 0, 2000);
  const jolts = (Array.isArray(body.jolts) ? body.jolts : [[body.age, body.push]]).slice(0, 4).map(([age, push]) => ({ age: Number(age), push: clamp(Number(push) || 0, -1, 1) })).filter((it) => it.age >= 0 && it.age < 4000);
  return {
    up: up.map((v) => v / size),
    contacts: jolts.map((it) => ({ at: sent - it.age, push: it.push })),
    end: sent,
    w: Array.isArray(body.w) ? body.w.slice(-60).map((v) => clamp(Number(v) || 0, 0, 9000) / 10) : [],
    firm: Array.isArray(body.w)
  };
}

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** 輪詢帶來的線索：「x,y,z;幾毫秒前.推向哪邊,…;轉動」（推向哪邊是 0～18，9 是看不出來；轉動每 25 毫秒一個字）。 */
function readHint(text, trip, received) {
  const match = /^(-?\d{1,3}),(-?\d{1,3}),(-?\d{1,3});(\d{1,4}\.\d{1,2}(?:,\d{1,4}\.\d{1,2}){0,3});([0-9A-Za-z]{0,60})$/.exec(String(text || ''));
  if (!match) return null;
  const jolts = match[4].split(',').map((it) => it.split('.').map(Number)).map(([age, push]) => [age, (push - 9) / 9]);
  const w = [...match[5]].map((c) => (2 ** (LETTERS.indexOf(c) / 7) - 1) * 10);
  const touch = readTouch({ up: match.slice(1, 4).map(Number).map((v) => v / 100), jolts, w, trip }, received);
  return touch && { ...touch, firm: false };
}

const STEP = 25;
/** 靠上之後（since 起）兩段轉動有多像：-1～1。兩邊的時間最多差 0.12 秒，取最像的對齊方式。 */
function together(a, b, since) {
  const after = (s) => s.w.slice(-Math.max(0, Math.floor((s.end - since) / STEP)) || s.w.length);
  const count = Math.min(30, Math.floor((Math.min(a.end, b.end) - since) / STEP));
  if (count < 14 || a.w.length < 14 || b.w.length < 14) return null;
  const speed = (list) => Math.sqrt(list.reduce((sum, v) => sum + v * v, 0) / list.length);
  const [sa, sb] = [speed(after(a)), speed(after(b))];
  if (Math.max(sa, sb) < 1.6) return { still: true, like: 0, ratio: 1 };
  const read = (s, time) => {
    const at = s.w.length - 1 - (s.end - time) / STEP;
    if (at < 0 || at > s.w.length - 1) return NaN;
    const i = Math.min(s.w.length - 2, Math.floor(at));
    return s.w[i] + (s.w[i + 1] - s.w[i]) * (at - i);
  };
  const soft = (v) => Math.log1p(v);
  let like = -1;
  for (let lag = -120; lag <= 120; lag += 15) {
    const xs = [];
    const ys = [];
    for (let k = 0; k < count; k += 1) {
      const time = Math.min(a.end, b.end) - k * STEP;
      const [x, y] = [read(a, time), read(b, time + lag)];
      if (Number.isFinite(x) && Number.isFinite(y)) {
        xs.push(soft(x));
        ys.push(soft(y));
      }
    }
    if (xs.length < 12) continue;
    const mean = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;
    const [mx, my] = [mean(xs), mean(ys)];
    let [xy, xx, yy] = [0, 0, 0];
    xs.forEach((x, i) => {
      xy += (x - mx) * (ys[i] - my);
      xx += (x - mx) ** 2;
      yy += (ys[i] - my) ** 2;
    });
    if (xx > 1e-6 && yy > 1e-6) like = Math.max(like, xy / Math.sqrt(xx * yy));
  }
  return { still: false, like, ratio: Math.max(sa, sb) / Math.max(0.3, Math.min(sa, sb)) };
}

/**
 * 兩支被推的方向合不合理。面對面：兩個螢幕都被碰到，都往背面退；
 * 疊在上面：下面那支螢幕被碰到、上面那支背面被碰到，方向相反。
 * 兩個人各敲各的火環（都往背面退）、各自放到桌上（都往上彈）、各走各的，方向都不對。
 */
function pushed(a, b, facing) {
  const sure = Math.min(Math.abs(a), Math.abs(b));
  if (sure < 0.35) return 0;
  const right = facing ? a < 0 && b < 0 : a * b < 0;
  if (right) return sure > 0.6 ? 2 : 1;
  return sure > 0.5 ? -1 : 0;
}

/**
 * 比對兩份報告。near：同一個網路、同一個私人房間，或線上就只有這幾支手機。
 * ok 是疊在一起；sure 是很有把握（會改變兩把火的融合、分開，要很有把握才做）；facing 是面對面。
 */
function compareTouch(a, b, { near = false } = {}) {
  const tilt = (s) => Math.acos(clamp(s.up[2], -1, 1)) * DEG; // 0 螢幕朝上、180 朝下
  const [ta, tb] = [tilt(a), tilt(b)];
  const same = Math.abs(ta - tb);
  const face = Math.abs(ta + tb - 180);
  const off = Math.min(same, face);
  if (off > 22) return { ok: false, why: 'angle' };
  // 直立著靠在一起時，光看姿勢分不出面對面還是前後疊，要看被推的方向：兩個螢幕都被碰到就是面對面
  const upright = Math.abs(same - face) < 24;
  let facing = face < same;

  let gap = Infinity;
  let push = 0;
  let under = '';
  let at = 0;
  for (const x of a.contacts) {
    for (const y of b.contacts) {
      if (Math.abs(x.at - y.at) >= gap) continue;
      gap = Math.abs(x.at - y.at);
      if (upright) facing = x.push < 0 && y.push < 0;
      push = pushed(x.push, y.push, facing);
      under = facing || push <= 0 ? '' : x.push < 0 ? 'a' : 'b'; // 疊在下面、螢幕被蓋住的是哪一支
      at = Math.max(x.at, y.at);
    }
  }
  if (gap > 220) return { ok: false, why: 'time', gap };
  if (push < 0) return { ok: false, why: 'push', gap };

  const move = together(a, b, at + 110);
  if (move && !move.still && (move.ratio > 3.2 || move.like < 0.15)) return { ok: false, why: 'apart', gap, move };
  let score = gap <= 70 ? 3 : gap <= 130 ? 2 : 1;
  if (facing && Math.abs(ta - 90) > 30) score += 2.5; // 一支朝上、一支朝下：平常不會這樣拿
  if (near) score += 1;
  score += push;
  if (move?.still) score += 0.5;
  else if (move) score += move.like > 0.8 ? 2.5 : move.like > 0.6 ? 1.5 : 0;
  if (!a.firm || !b.firm) score -= 0.5;
  const sure = score >= 5.5 || (score >= 4.5 && Boolean(move) && !move.still && move.like > 0.6);
  return { ok: score >= 4, sure, facing, under, at, score, gap, push, move };
}

module.exports = { readTouch, readHint, compareTouch };

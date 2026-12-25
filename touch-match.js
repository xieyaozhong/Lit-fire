'use strict';

// 兩台（手機或平板）是不是碰在一起：拿兩份感測報告來比（報告的內容見 public/fire-overlap.js）。
//   疊在一起（compareTouch）：靠上的時刻對得上、兩個螢幕平行、之後一起晃——證據夠多才算數。
//   敲在一起（compareKnock）：同一瞬間都震了一下，至少一邊夠重。
// 只是剛好同時放下手機、各走各的人，不會被當成碰在一起。

const DEG = 180 / Math.PI;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * 整理手機送來的報告；格式不對就當作沒有。received 是伺服器收到的時間。
 * sent 是手機說的「這是什麼時候的事」（已經和伺服器對過時）；沒有的話，用收到的時間回推：
 * trip 是單程的網路時間，late 是手機忙著畫火、晚了多久才處理。
 */
function readTouch(body, received) {
  const up = Array.isArray(body?.up) ? body.up.slice(0, 3).map(Number) : [];
  const size = Math.hypot(...up);
  if (up.length !== 3 || !(size > 0.5)) return null;
  const trip = clamp(Number(body.trip) || 0, 0, 400);
  const said = Number(body.sent);
  const synced = said > received - 5000 && said < received + 80; // 太離譜的（時鐘停過）不採用
  const sent = synced ? said : received - trip - clamp(Number(body.late) || 0, 0, 2000);
  const jolts = (Array.isArray(body.jolts) ? body.jolts : [[body.age, body.push]]).slice(0, 4).map(([age, push]) => ({ age: Number(age), push: clamp(Number(push) || 0, -1, 1) })).filter((it) => it.age >= 0 && it.age < 4000);
  return {
    up: up.map((v) => v / size),
    contacts: jolts.map((it) => ({ at: sent - it.age, push: it.push })),
    end: sent,
    synced,
    w: Array.isArray(body.w) ? body.w.slice(-60).map((v) => clamp(Number(v) || 0, 0, 9000) / 10) : [],
    firm: Array.isArray(body.w),
    jolt: clamp(Number(body.jolt) || 0, 0, 200), // 震得多重（m/s²）
    lift: clamp(Number(body.lift) || 0, -1, 1), // 往天上還是往地上彈
    knock: body.knock === true, // 輕輕一震：剛碰到就送來的，還不知道之後有沒有一起晃
    tap: body.tap === true // 同時有東西點到螢幕
  };
}

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
/** 輪詢帶來的線索：「x,y,z;幾毫秒前.推向哪邊,…;轉動」（推向哪邊是 0～18，9 是看不出來；轉動每 25 毫秒一個字）。 */
function readHint(text, trip, received, sent) {
  const match = /^(-?\d{1,3}),(-?\d{1,3}),(-?\d{1,3});(\d{1,4}\.\d{1,2}(?:,\d{1,4}\.\d{1,2}){0,3});([0-9A-Za-z]{0,60})$/.exec(String(text || ''));
  if (!match) return null;
  const jolts = match[4].split(',').map((it) => it.split('.').map(Number)).map(([age, push]) => [age, (push - 9) / 9]);
  const w = [...match[5]].map((c) => (2 ** (LETTERS.indexOf(c) / 7) - 1) * 10);
  const touch = readTouch({ up: match.slice(1, 4).map(Number).map((v) => v / 100), jolts, w, trip, sent: sent || undefined }, received);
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
  // 一台穩穩放在桌上（平板常常這樣），另一台拿著貼在上面：手的微微抖動桌上那台感覺不到，比不出來，不算數
  if (Math.min(sa, sb) < 0.7 && Math.max(sa, sb) < 9) return { rest: true, like: 0, ratio: 1 };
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
  if (a.jolt && b.jolt && Math.min(a.jolt, b.jolt) < Math.max(a.jolt, b.jolt) * 0.045) return { ok: false, why: 'faint', gap }; // 同一張桌子傳過來的微微一震

  const move = together(a, b, at + 110);
  const seen = move && !move.still && !move.rest; // 看得出兩台各自怎麼晃
  if (seen && (move.ratio > 3.2 || move.like < 0.15)) return { ok: false, why: 'apart', gap, move };
  let score = gap <= 70 ? 3 : gap <= 130 ? 2 : 1;
  if (facing && Math.abs(ta - 90) > 30) score += 2.5; // 一支朝上、一支朝下：平常不會這樣拿
  if (near) score += 1;
  score += push;
  if (move?.still) score += 0.5;
  else if (seen) score += move.like > 0.8 ? 2.5 : move.like > 0.6 ? 1.5 : 0;
  if (!a.firm || !b.firm) score -= 0.5;
  const sure = score >= 5.5 || (score >= 4.5 && Boolean(seen) && move.like > 0.6);
  return { ok: score >= 4, sure, facing, under, at, score, gap, push, move };
}

/**
 * 是不是敲在一起。兩支手機一樣重，感覺也差不多；平板比手機重兩三倍、放在桌上的又有桌子撐著，只會輕輕一震。
 * 所以只要一邊夠重，另一邊時間對得上就算。兩邊都很輕的不算——放下、換手拿也會那樣——
 * 那要看姿勢和轉動；平平地貼上去的也一樣，都交給 compareTouch。
 */
function compareKnock(a, b, { near = false } = {}) {
  const miss = (why) => ({ ok: false, why, knock: true });
  const force = (s) => (s.jolt >= 7 ? 2 : s.jolt >= 2.5 ? 1 : 0);
  const [hard, soft] = a.jolt >= b.jolt ? [a, b] : [b, a];
  const power = force(hard) + force(soft);
  if (power < (near ? 1 : 2) || hard.tap || !(soft.jolt || soft.tap)) return miss('soft'); // 遠方的陌生人，要更有把握
  const [x, y] = [a.contacts[0], b.contacts[0]];
  if (!x || !y) return miss('time');
  // 兩邊都和伺服器對過時，差幾十毫秒就不是同一下了；沒對過的，網路會抖，放寬一點
  const gap = Math.abs(x.at - y.at) / (a.synced && b.synced ? 1 : 1.5);
  if (gap > (soft.tap ? 75 : 110)) return miss('time');
  if (Math.abs(hard.contacts[0].push) > 0.75 && hard.lift > 0.75) return miss('flat'); // 平平地落在什麼東西上面：放到桌上，或是疊上去
  if (!soft.tap && soft.jolt < hard.jolt * 0.03) return miss('faint'); // 同一張桌子傳過來的微微一震
  const score = (gap <= 45 ? 3 : gap <= 75 ? 2 : 1) + power + (near ? 1 : 0);
  return { ok: score >= 4, sure: near && score >= 5, knock: true, at: Math.max(x.at, y.at), score, gap, why: 'score' };
}

module.exports = { readTouch, readHint, compareTouch, compareKnock };

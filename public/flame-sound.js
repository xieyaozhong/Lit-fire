// 傳火計畫音效：全部用 Web Audio 即時合成，不需要下載任何音檔。
//
//   點火：每一下點擊是一聲輕敲（越點音越高一點），成火時一陣「呼」的燃起聲＋悶響，稀有度越高多一串鈴音。
//   燃燒：火在燒的時候有一層很輕的環境聲，依火的種類不同——木柴劈啪、風聲、浪聲、電流、空靈的閃爍、低沉的暗湧。
//   同步：雷擊、燧石互擊、火星迸裂、心跳、回聲、節拍、涅槃復燃，跟畫面上發生的時候一起響（themed-fire.js 呼叫 cue）。
//   傳火：傳出、接火、融合、分開、擦出燧火、第一下敲擊、碰撞沒成功，各有自己的聲音。
//
// 右上角的喇叭按鈕可以開關（記在這支手機上）。iPhone 的靜音模式也會讓這裡的聲音靜音。
(() => {
  const STORE_KEY = 'firePassSound';
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  const button = document.getElementById('ignitionButton');
  if (!AudioCtor || !button) return;

  let enabled = true;
  try {
    enabled = localStorage.getItem(STORE_KEY) !== 'off';
  } catch {
    enabled = true;
  }

  let ctx = null;
  let master = null;
  let sfxBus = null;
  let ambientBus = null;
  let noiseBuffer = null;

  // ---------- 基本元件 ----------
  function ensure() {
    if (!enabled) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtor();
      } catch {
        return null;
      }
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.25;
      master = ctx.createGain();
      master.gain.value = 0.85;
      master.connect(compressor).connect(ctx.destination);
      sfxBus = ctx.createGain();
      sfxBus.gain.value = 0.9;
      sfxBus.connect(master);
      ambientBus = ctx.createGain();
      ambientBus.gain.value = 0;
      ambientBus.connect(master);
      noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') {
      unlockingUntil = performance.now() + 800;
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  // 剛在點擊中建立、正在啟動的聲音也算（排進去的聲音會在啟動後立刻響）
  let unlockingUntil = 0;
  const ready = () => Boolean(enabled && ctx && (ctx.state === 'running' || (ctx.state === 'suspended' && performance.now() < unlockingUntil)));
  const rand = (min, max) => min + Math.random() * (max - min);

  /** 一個振盪器音：可滑音、可設定起音與衰減。 */
  function tone({ type = 'sine', freq, freqEnd = null, at = 0, dur = 0.3, gain = 0.2, attack = 0.005, bus = sfxBus, detune = 0 }) {
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), start + dur);
    osc.detune.value = detune;
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(amp).connect(bus);
    osc.start(start);
    osc.stop(start + dur + 0.05);
  }

  /** 一段濾波後的雜訊：呼呼聲、劈啪聲、浪聲、電流聲都從這裡來。 */
  function noise({ at = 0, dur = 0.2, gain = 0.2, attack = 0.005, type = 'bandpass', freq = 1200, freqEnd = null, q = 1, bus = sfxBus, release = null }) {
    const start = ctx.currentTime + at;
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, start);
    if (freqEnd) filter.frequency.exponentialRampToValueAtTime(freqEnd, start + dur);
    filter.Q.value = q;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), start + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + (release ?? dur));
    source.connect(filter).connect(amp).connect(bus);
    source.start(start, Math.random() * 1.5);
    source.stop(start + (release ?? dur) + 0.05);
  }

  /** 鈴音：基音＋一點不和諧的泛音，衰減較長，像小鐘。 */
  function chime(notes, { at = 0, gap = 0.09, gain = 0.12, dur = 1.4, bus = sfxBus } = {}) {
    notes.forEach((freq, i) => {
      tone({ freq, at: at + i * gap, dur, gain, attack: 0.008, bus });
      tone({ freq: freq * 2.76, at: at + i * gap, dur: dur * 0.4, gain: gain * 0.18, attack: 0.004, bus });
    });
  }

  /** 木柴裡的一聲劈啪：極短的高頻雜訊。 */
  function pop(at, gain, bus = sfxBus) {
    noise({ at, dur: rand(0.004, 0.012), gain, attack: 0.001, type: 'highpass', freq: rand(1400, 4800), q: 0.7, bus, release: rand(0.01, 0.03) });
  }

  function crackleBurst(at, count, gain, spread = 0.18, bus = sfxBus) {
    for (let i = 0; i < count; i += 1) pop(at + Math.random() * spread, gain * rand(0.4, 1), bus);
  }

  /** 金屬與燧石相擊的「叮」：不和諧的高頻泛音＋一下咔。 */
  function flintTink(at = 0, gain = 0.16, bus = sfxBus) {
    const base = rand(2900, 3400);
    tone({ freq: base, at, dur: 0.16, gain, attack: 0.001, bus });
    tone({ freq: base * 1.51, at, dur: 0.1, gain: gain * 0.6, attack: 0.001, bus });
    tone({ freq: base * 2.23, at, dur: 0.06, gain: gain * 0.35, attack: 0.001, bus });
    noise({ at, dur: 0.012, gain: gain * 1.4, attack: 0.001, type: 'highpass', freq: 3000, q: 0.5, bus, release: 0.03 });
  }

  // ---------- 火的稀有度 ----------
  const RANK = {
    ember: 1, azure: 1, dream: 1, forest: 1, spark: 1,
    rainbow: 2, frost: 2, thunder: 2, tide: 2, moon: 2, phoenix: 2, wildfire: 2, wisp: 2, whirl: 2,
    heart: 3, echo: 3, 'blue-party': 3, dawn: 3, sakura: 3, galaxy: 3, iron: 3, sparkler: 3, lotus: 3,
    dark: 4, 'pure-spark': 4, aurora: 4, lantern: 4, flint: 4
  };
  const CHIMES = {
    2: [784, 988, 1175],
    3: [659, 880, 1109, 1319],
    4: [523, 784, 1047, 1319, 1568]
  };

  // ---------- 事件音效 ----------
  let tapStreak = 0;
  let lastTapAt = 0;
  function playTap() {
    const now = performance.now();
    tapStreak = now - lastTapAt < 1400 ? tapStreak + 1 : 0;
    lastTapAt = now;
    if (!ready()) return;
    const step = Math.min(tapStreak, 10);
    // 像輕敲木頭：短促的中頻咔＋帶一點音高的悶響，越點越高一點
    noise({ dur: 0.02, gain: 0.22, attack: 0.001, type: 'bandpass', freq: 1700 + step * 60, q: 1.3, release: 0.05 });
    tone({ freq: 190 + step * 14, freqEnd: 130 + step * 10, dur: 0.09, gain: 0.22, attack: 0.002 });
  }

  function playIgnite(rank = 1, { soft = false } = {}) {
    if (!ready()) return;
    const level = soft ? 0.6 : 1;
    // 「呼」：雜訊的濾波器打開又收回，像火一下子吸進空氣燃起來
    noise({ dur: 1.1, gain: 0.42 * level, attack: 0.05, type: 'lowpass', freq: 240, freqEnd: 2600, q: 0.8, release: 1.1 });
    noise({ at: 0.32, dur: 0.8, gain: 0.16 * level, attack: 0.06, type: 'lowpass', freq: 1800, freqEnd: 500, q: 0.6, release: 0.8 });
    tone({ freq: 105, freqEnd: 46, dur: 0.42, gain: 0.42 * level, attack: 0.008 });
    crackleBurst(0.12, 8, 0.2 * level, 0.6);
    const notes = CHIMES[Math.min(4, rank)];
    if (notes) chime(notes, { at: 0.22, gain: 0.1 * level, dur: rank >= 4 ? 2.2 : 1.5 });
    if (rank >= 4) noise({ at: 0.25, dur: 1.6, gain: 0.05 * level, attack: 0.3, type: 'highpass', freq: 6500, q: 0.5, release: 1.6 });
  }

  function playSent() {
    if (!ready()) return;
    noise({ dur: 0.7, gain: 0.3, attack: 0.03, type: 'lowpass', freq: 2600, freqEnd: 260, q: 0.9, release: 0.7 });
    chime([880, 1175], { at: 0.08, gap: 0.12, gain: 0.1 });
  }

  function playReceived(rank) {
    if (!ready()) return;
    playIgnite(rank, { soft: true });
    chime([784, 988, 1319], { at: 0.05, gap: 0.08, gain: 0.08, dur: 1.2 });
  }

  function playFusion() {
    if (!ready()) return;
    // 兩個音從兩邊滑向彼此，合成一個和弦
    tone({ freq: 440, freqEnd: 523, dur: 0.5, gain: 0.12, attack: 0.03 });
    tone({ freq: 988, freqEnd: 784, dur: 0.5, gain: 0.1, attack: 0.03 });
    chime([523, 659, 784, 1047], { at: 0.45, gap: 0.02, gain: 0.1, dur: 2 });
    noise({ at: 0.35, dur: 1.2, gain: 0.2, attack: 0.1, type: 'lowpass', freq: 400, freqEnd: 2200, q: 0.7, release: 1.2 });
    crackleBurst(0.5, 6, 0.14, 0.5);
  }

  function playSplit() {
    if (!ready()) return;
    // 一個和弦分成兩個往外滑開的音
    chime([659, 784], { gap: 0, gain: 0.1, dur: 0.5 });
    tone({ freq: 659, freqEnd: 494, at: 0.3, dur: 0.9, gain: 0.11, attack: 0.04 });
    tone({ freq: 784, freqEnd: 1047, at: 0.3, dur: 0.9, gain: 0.1, attack: 0.04 });
    noise({ at: 0.2, dur: 0.8, gain: 0.22, attack: 0.04, type: 'bandpass', freq: 1800, freqEnd: 400, q: 0.8, release: 0.8 });
  }

  function playKindle() {
    if (!ready()) return;
    flintTink(0, 0.2);
    crackleBurst(0.02, 10, 0.18, 0.25);
    setTimeout(() => playIgnite(4), 160);
  }

  function playFirstKnock() {
    if (!ready()) return;
    flintTink(0, 0.18);
    crackleBurst(0.01, 4, 0.12, 0.15);
  }

  function playFail() {
    if (!ready()) return;
    tone({ freq: 330, freqEnd: 247, dur: 0.22, gain: 0.12, attack: 0.01 });
    tone({ freq: 165, freqEnd: 124, dur: 0.22, gain: 0.08, attack: 0.01 });
  }

  // ---------- 燃燒中的環境聲 ----------
  // roar：火的低沉呼呼聲（濾波頻率、音量）；pops：每秒劈啪數；wind：風聲；water：浪聲（11 秒一漲退）；
  // buzz：電流嗡嗡聲；air：高頻空氣聲；twinkle：每秒閃爍音數（音高範圍）；drone：低沉的暗湧。
  const AMBIENT = {
    ember: { roar: [480, 0.05], pops: 8 },
    azure: { wind: 0.07, roar: [700, 0.02], pops: 2 },
    dream: { air: 0.01, twinkle: [0.5, 520, 1320], roar: [360, 0.02] },
    forest: { roar: [420, 0.035], pops: 5, air: 0.006 },
    spark: { roar: [560, 0.035], pops: 15 },
    rainbow: { roar: [500, 0.03], pops: 3, twinkle: [0.9, 880, 2350] },
    frost: { air: 0.016, twinkle: [1.1, 1568, 3520], roar: [900, 0.012] },
    thunder: { roar: [380, 0.035], pops: 6, buzz: 0.018 },
    tide: { water: 0.09, roar: [420, 0.015] },
    heart: { roar: [400, 0.03], pops: 3 },
    echo: { roar: [420, 0.025], air: 0.008 },
    'blue-party': { roar: [480, 0.025], pops: 3 },
    dawn: { roar: [450, 0.04], pops: 5, air: 0.006 },
    dark: { drone: 0.06 },
    'pure-spark': { roar: [520, 0.03], air: 0.01, twinkle: [0.7, 1047, 2637] },
    moon: { air: 0.012, twinkle: [0.5, 784, 1976], roar: [380, 0.015] },
    phoenix: { roar: [520, 0.065], pops: 11 },
    sakura: { wind: 0.035, roar: [420, 0.025], pops: 3 },
    galaxy: { air: 0.012, twinkle: [0.9, 659, 2637], drone: 0.02 },
    aurora: { air: 0.02, twinkle: [0.45, 587, 1760], wind: 0.02 },
    flint: { roar: [520, 0.045], pops: 6 },
    wildfire: { wind: 0.05, roar: [460, 0.05], pops: 14 },
    wisp: { air: 0.014, twinkle: [0.35, 392, 1047], drone: 0.022 },
    whirl: { wind: 0.085, roar: [340, 0.055], pops: 5 },
    iron: { roar: [420, 0.035], pops: 6 },
    sparkler: { air: 0.008, pops: 2 },
    lotus: { roar: [400, 0.03], air: 0.006, twinkle: [0.4, 523, 1568] },
    lantern: { wind: 0.022, roar: [500, 0.03], twinkle: [0.25, 659, 1318] }
  };
  const PENTATONIC = [0, 2, 4, 7, 9];
  const AMBIENT_LEVEL = 1.5; // 手機喇叭小，環境聲整體再大一點

  let ambient = null;
  let currentType = '';
  let lit = button.classList.contains('lit');

  function loopNoise(type, freq, q, gain) {
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const amp = ctx.createGain();
    amp.gain.value = gain;
    source.connect(filter).connect(amp).connect(ambientBus);
    source.start(0, Math.random() * 1.5);
    return { source, filter, amp };
  }

  function lfo(target, rate, depth) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = rate;
    gain.gain.value = depth;
    osc.connect(gain).connect(target);
    osc.start();
    return osc;
  }

  function startAmbient(type) {
    if (!ready()) return;
    const profile = AMBIENT[type] || AMBIENT.ember;
    if (ambient && currentType === type) return;
    stopAmbient(true);
    currentType = type;
    const nodes = [];
    const sources = [];
    if (profile.roar) {
      const roar = loopNoise('lowpass', profile.roar[0], 0.7, profile.roar[1]);
      sources.push(roar.source, lfo(roar.amp.gain, 0.6, profile.roar[1] * 0.35));
    }
    if (profile.wind) {
      const wind = loopNoise('bandpass', 700, 0.8, profile.wind);
      sources.push(wind.source, lfo(wind.filter.frequency, 0.13, 380), lfo(wind.amp.gain, 0.21, profile.wind * 0.6));
    }
    if (profile.water) {
      // 潮汐火 11 秒漲退一次：浪聲也跟著一起起落
      const water = loopNoise('lowpass', 650, 0.6, profile.water * 0.55);
      sources.push(water.source, lfo(water.amp.gain, 1 / 11, profile.water * 0.45), lfo(water.filter.frequency, 1 / 11, 260));
      const fizz = loopNoise('highpass', 3200, 0.5, profile.water * 0.12);
      sources.push(fizz.source, lfo(fizz.amp.gain, 1 / 11, profile.water * 0.1));
    }
    if (profile.air) {
      const air = loopNoise('highpass', 5200, 0.4, profile.air);
      sources.push(air.source, lfo(air.amp.gain, 0.17, profile.air * 0.5));
    }
    if (profile.buzz) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 50;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      const amp = ctx.createGain();
      amp.gain.value = profile.buzz;
      osc.connect(filter).connect(amp).connect(ambientBus);
      osc.start();
      sources.push(osc, lfo(amp.gain, 3.3, profile.buzz * 0.7));
    }
    if (profile.drone) {
      const rumble = loopNoise('lowpass', 150, 0.8, profile.drone);
      const osc = ctx.createOscillator();
      osc.frequency.value = 55;
      const amp = ctx.createGain();
      amp.gain.value = profile.drone * 0.35;
      osc.connect(amp).connect(ambientBus);
      osc.start();
      sources.push(rumble.source, osc, lfo(amp.gain, 0.08, profile.drone * 0.25), lfo(rumble.amp.gain, 0.05, profile.drone * 0.4));
    }
    // 劈啪聲與閃爍音：每 0.1 秒排一次接下來要響的
    const timer = setInterval(() => {
      if (!ready()) return;
      const tick = 0.1;
      if (profile.pops) {
        let expected = profile.pops * tick;
        while (expected > 0) {
          if (Math.random() < Math.min(1, expected)) {
            const at = Math.random() * tick;
            if (Math.random() < 0.18) crackleBurst(at, Math.floor(rand(3, 7)), 0.12, 0.12, ambientBus);
            else pop(at, rand(0.05, 0.16), ambientBus);
          }
          expected -= 1;
        }
      }
      if (profile.twinkle && Math.random() < profile.twinkle[0] * tick) {
        const [, low, high] = profile.twinkle;
        const octave = Math.log2(high / low);
        const semis = Math.floor(Math.random() * octave) * 12 + PENTATONIC[Math.floor(Math.random() * PENTATONIC.length)];
        const freq = Math.min(high, low * 2 ** (semis / 12));
        tone({ freq, at: Math.random() * tick, dur: rand(0.9, 1.6), gain: rand(0.025, 0.05), attack: 0.01, bus: ambientBus });
      }
    }, 100);
    ambient = { sources, nodes, timer };
    const now = ctx.currentTime;
    ambientBus.gain.cancelScheduledValues(now);
    ambientBus.gain.setValueAtTime(ambientBus.gain.value, now);
    ambientBus.gain.linearRampToValueAtTime(AMBIENT_LEVEL, now + 1.2);
  }

  function stopAmbient(immediate = false) {
    if (!ambient || !ctx) return;
    const { sources, timer } = ambient;
    ambient = null;
    currentType = '';
    clearInterval(timer);
    const now = ctx.currentTime;
    const fade = immediate ? 0.05 : 0.6;
    ambientBus.gain.cancelScheduledValues(now);
    ambientBus.gain.setValueAtTime(ambientBus.gain.value, now);
    ambientBus.gain.linearRampToValueAtTime(0, now + fade);
    setTimeout(() => sources.forEach((source) => {
      try {
        source.stop();
      } catch {
        // 已經停了
      }
    }), fade * 1000 + 60);
  }

  function syncAmbient() {
    const type = button.dataset.flameType || '';
    if (enabled && lit && type && !document.hidden) startAmbient(type);
    else stopAmbient();
  }

  // ---------- 跟畫面同步的聲音 ----------
  const lastCue = {};
  /** 儀式的聲音：凝火、按住熄滅、熄滅、新火入譜。不需要有火在燒。 */
  function riteCue(name, detail) {
    if (!ready() || document.hidden) return true;
    if (name === 'gather') {
      // 吸一口氣：風聲由低往高收緊，底下一道慢慢升起的低鳴
      const seconds = Math.max(0.3, detail.seconds || 0.7);
      noise({ dur: seconds, gain: 0.17, attack: seconds * 0.85, type: 'bandpass', freq: 220, freqEnd: 1700, q: 1.1, release: seconds + 0.18 });
      tone({ freq: 49, freqEnd: 82, dur: seconds, gain: 0.16, attack: seconds * 0.8 });
    } else if (name === 'smother') {
      noise({ dur: 1.1, gain: 0.07, attack: 0.5, type: 'highpass', freq: 2600, freqEnd: 1300, q: 0.5, release: 1.3 });
    } else if (name === 'quench') {
      // 滅了：一口白煙，和鐵冷掉的一聲悶響
      noise({ dur: 1.5, gain: 0.2, attack: 0.01, type: 'lowpass', freq: 5200, freqEnd: 420, q: 0.5, release: 1.4 });
      tone({ freq: 92, freqEnd: 44, dur: 0.5, gain: 0.2, attack: 0.004 });
    } else if (name === 'wake') {
      // 醒來：炭裡「呼」地一口氣，帶一點鐵環的餘音
      noise({ dur: 1.3, gain: 0.2, attack: 0.16, type: 'lowpass', freq: 380, freqEnd: 1900, q: 0.6, release: 0.9 });
      tone({ freq: 74, freqEnd: 112, dur: 0.8, gain: 0.16, attack: 0.09 });
      tone({ freq: 523, dur: 1.5, gain: 0.028, attack: 0.02 });
    } else if (name === 'hand') {
      // 火路上每亮起一雙手，輕輕敲一下，越來越高
      const freq = 392 * 1.122 ** Math.min(6, detail.step || 0);
      tone({ freq, dur: 0.9, gain: 0.045, attack: 0.004 });
      tone({ freq: freq * 2.76, dur: 0.35, gain: 0.014, attack: 0.002 });
    } else if (name === 'link') {
      // 兩圈鐵環碰在一起：低低的一聲共鳴，火沿著鐵跑過去
      [[196, 2.6, 0.07], [294, 2.2, 0.05], [521, 1.7, 0.03], [811, 1.1, 0.016]].forEach(([freq, dur, gain]) => tone({ freq, dur, gain, attack: 0.006 }));
      noise({ at: 0.05, dur: 1.1, gain: 0.16, attack: 0.3, type: 'bandpass', freq: 320, freqEnd: 1500, q: 0.8, release: 1.1 });
    } else if (name === 'seal') {
      // 蓋印：一聲沉鼓，鐵環餘音
      tone({ freq: 104, freqEnd: 38, dur: 0.62, gain: 0.36, attack: 0.003 });
      noise({ dur: 0.05, gain: 0.12, attack: 0.001, type: 'lowpass', freq: 900, q: 0.6, release: 0.06 });
      [415, 622, 1109].forEach((freq, i) => tone({ freq, dur: 2.4 - i * 0.5, gain: 0.035 / (1 + i * 0.6), attack: 0.004 }));
    } else {
      return false;
    }
    return true;
  }

  function cue(name, detail = {}) {
    if (riteCue(name, detail)) return;
    if (!ready() || !ambient || document.hidden) return;
    const now = performance.now();
    if (now - (lastCue[name] || 0) < 120) return;
    lastCue[name] = now;
    const bus = ambientBus;
    if (name === 'thunder') {
      // 劈下來的電弧：嘶嘶的高頻＋低沉的雷鳴
      const size = detail.size || 1;
      noise({ dur: 0.22 * Math.sqrt(size), gain: 0.22 * Math.min(1.6, size), attack: 0.002, type: 'highpass', freq: 1500, q: 0.6, bus });
      tone({ type: 'sawtooth', freq: 70, freqEnd: 40, dur: 0.25, gain: 0.06, attack: 0.002, bus });
      noise({ at: 0.06, dur: 1.4 * size, gain: 0.3 * Math.min(1.5, size), attack: 0.05, type: 'lowpass', freq: 220, freqEnd: 90, q: 0.7, bus, release: 1.4 * size });
    } else if (name === 'flint') {
      flintTink(0, 0.12 * Math.min(1.6, detail.power || 1), bus);
      flintTink(0.012, 0.09, bus);
      crackleBurst(0.25, Math.round(5 * (detail.power || 1)), 0.12, 0.25, bus);
      noise({ at: 0.24, dur: 0.6, gain: 0.12, attack: 0.04, type: 'lowpass', freq: 300, freqEnd: 1500, q: 0.7, bus, release: 0.6 });
    } else if (name === 'pop') {
      crackleBurst(0, Math.round(rand(3, 6) * (detail.power || 1)), 0.18, 0.1, bus);
    } else if (name === 'heartbeat') {
      const strength = Math.min(1.7, detail.strength || 1);
      tone({ freq: 72, freqEnd: 48, dur: 0.18, gain: 0.22 * strength, attack: 0.008, bus });
      tone({ freq: 66, freqEnd: 44, at: 0.24, dur: 0.16, gain: 0.15 * strength, attack: 0.008, bus });
    } else if (name === 'echo') {
      const strength = detail.strength ?? 1;
      tone({ freq: 1319, dur: 1.1, gain: 0.05 * strength, attack: 0.005, bus });
      tone({ freq: 1976, dur: 0.6, gain: 0.015 * strength, attack: 0.005, bus });
    } else if (name === 'beat') {
      // 歸藍趴火的節拍：輕輕的大鼓，每兩拍加一下沙沙的鈸
      tone({ freq: 120, freqEnd: 45, dur: 0.16, gain: 0.18, attack: 0.003, bus });
      if ((detail.index || 0) % 2) noise({ dur: 0.04, gain: 0.05, attack: 0.001, type: 'highpass', freq: 7500, q: 0.5, bus, release: 0.06 });
    } else if (name === 'iron') {
      // 打鐵花：「噹」的一聲，鐵水炸開，一大片沙沙的鐵珠灑下來
      const size = detail.size || 1;
      flintTink(0, 0.12 * size, bus);
      tone({ freq: 392, dur: 0.9, gain: 0.05 * size, attack: 0.002, bus });
      noise({ dur: 0.5, gain: 0.24 * size, attack: 0.004, type: 'lowpass', freq: 1400, freqEnd: 260, q: 0.6, bus });
      noise({ at: 0.12, dur: 1.5, gain: 0.05 * size, attack: 0.2, type: 'highpass', freq: 4200, q: 0.4, bus, release: 1.5 });
      crackleBurst(0.55, Math.round(16 * size), 0.1, 1.2, bus);
    } else if (name === 'crackle') {
      // 線香花火：細細的「啪、啪」
      crackleBurst(0, Math.round(rand(1, 3) * (detail.power || 1)), 0.13, 0.07, bus);
    } else if (name === 'surf') {
      // 火浪捲下來、摔碎：一陣由低往高散開的沙沙聲
      const size = detail.size || 1;
      noise({ dur: 1.5, gain: 0.2 * size, attack: 0.16, type: 'lowpass', freq: 420, freqEnd: 1900, q: 0.6, bus, release: 1.5 });
      noise({ at: 0.22, dur: 1.1, gain: 0.07 * size, attack: 0.05, type: 'highpass', freq: 3000, q: 0.5, bus, release: 1.2 });
    } else if (name === 'drip') {
      // 一滴火掉進火裡：圓圓的一聲
      const size = detail.size || 1;
      tone({ freq: 210 / size, freqEnd: 520 / size, dur: 0.16, gain: 0.1 * size, attack: 0.006, bus });
      noise({ at: 0.05, dur: 0.3 * size, gain: 0.06 * size, attack: 0.02, type: 'lowpass', freq: 900, freqEnd: 300, q: 0.7, bus });
    } else if (name === 'rebirth') {
      noise({ dur: 1.2, gain: 0.35, attack: 0.05, type: 'lowpass', freq: 200, freqEnd: 3200, q: 0.8, bus, release: 1.2 });
      tone({ freq: 90, freqEnd: 40, dur: 0.5, gain: 0.3, attack: 0.01, bus });
      crackleBurst(0.1, 10, 0.16, 0.7, bus);
    }
  }

  // ---------- 接上 App 的事件 ----------
  // 用節奏點出火（節奏引擎送出 firepass:ignite）；幸運火多一串上揚的鈴音
  let lastIgniteAt = 0;
  let lastTransferAt = 0;
  window.addEventListener('firepass:ignite', (event) => {
    const { type, rank, lucky } = event.detail || {};
    lastIgniteAt = performance.now();
    ensure();
    playIgnite(rank || RANK[type] || 1);
    if (lucky && ready()) chime([1319, 1568, 1976, 2637], { at: 0.9, gap: 0.07, gain: 0.07, dur: 1.2 });
    lit = true;
    setTimeout(syncAmbient, 120);
  });

  window.addEventListener('firepass:flame', (event) => {
    lit = Boolean(event.detail?.flame);
    // 等畫面把 data-flame-type 換好再換環境聲
    setTimeout(syncAmbient, 60);
  });

  window.addEventListener('firepass:transfer', (event) => {
    const { direction, transfer } = event.detail || {};
    lastTransferAt = performance.now();
    const rank = RANK[button.dataset.flameType] || 1;
    if (direction === 'sent') playSent();
    else if (direction === 'received') setTimeout(() => playReceived(RANK[button.dataset.flameType] || rank), 80);
    else if (direction === 'fusion') playFusion();
    else if (direction === 'split') playSplit();
    else if (direction === 'kindle') playKindle();
    if (transfer) setTimeout(syncAmbient, 200);
  });

  window.addEventListener('firepass:bump', (event) => {
    const reason = event.detail?.reason;
    if (reason === 'first-knock') playFirstKnock();
    else playFail();
  });

  // 點火圈：還沒有火時，每一下點擊都有聲音。
  // 節奏引擎在 document 上攔下點擊並停止傳遞，所以這裡在更外層的 window 先聽到（不攔截）。
  window.addEventListener('pointerdown', (event) => {
    if (!event.target?.closest?.('#ignitionButton')) return;
    ensure();
    if (!button.classList.contains('lit')) playTap();
  }, { capture: true, passive: true });

  // 瀏覽器規定要使用者碰過畫面才能出聲：第一次碰觸時把聲音打開
  const unlock = () => {
    if (!ensure()) return;
    setTimeout(syncAmbient, 50);
  };
  ['pointerdown', 'touchend', 'keydown'].forEach((type) => window.addEventListener(type, unlock, { passive: true, capture: true }));

  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    if (document.hidden) {
      stopAmbient(true);
      ctx.suspend().catch(() => {});
    } else if (enabled) {
      ctx.resume().then(syncAmbient).catch(() => {});
    }
  });

  // 有些特殊火（純正星火、歸藍趴火…）由其他節奏模組點出、不會送 firepass:ignite：
  // 剛點完節奏、點火圈亮起，又不是接到火的話，也補上成火的聲音
  let wasLitClass = button.classList.contains('lit');
  // 火的種類變了（接到別人的火、融合、分開）就換環境聲
  new MutationObserver(() => {
    const nowLit = button.classList.contains('lit');
    if (nowLit && !wasLitClass && performance.now() - lastTapAt < 3000) {
      setTimeout(() => {
        const now = performance.now();
        if (now - lastIgniteAt > 1500 && now - lastTransferAt > 1500) playIgnite(RANK[button.dataset.flameType] || 1);
      }, 180);
    }
    wasLitClass = nowLit;
    lit = nowLit;
    if (ambient && currentType !== button.dataset.flameType) stopAmbient(true);
    syncAmbient();
  }).observe(button, { attributes: true, attributeFilter: ['class', 'data-flame-type'] });

  // ---------- 喇叭按鈕 ----------
  const ICON_ON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.4 9.4h3.4l4.6-3.8v12.8l-4.6-3.8H4.4zM15.6 9.2a4.2 4.2 0 0 1 0 5.6M18.2 6.6a7.8 7.8 0 0 1 0 10.8"/></svg>';
  const ICON_OFF = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4.4 9.4h3.4l4.6-3.8v12.8l-4.6-3.8H4.4zM16 9.6l4.8 4.8M20.8 9.6 16 14.4"/></svg>';
  const soundButton = document.createElement('button');
  soundButton.type = 'button';
  soundButton.id = 'soundButton';
  soundButton.className = 'icon-button sound-button';
  const paint = () => {
    soundButton.innerHTML = enabled ? ICON_ON : ICON_OFF;
    soundButton.setAttribute('aria-label', enabled ? '關閉音效' : '開啟音效');
    soundButton.title = enabled ? '音效：開（點一下關閉）' : '音效：關（點一下開啟）';
    soundButton.setAttribute('aria-pressed', String(enabled));
    soundButton.classList.toggle('muted', !enabled);
  };
  paint();
  soundButton.addEventListener('click', () => {
    enabled = !enabled;
    try {
      localStorage.setItem(STORE_KEY, enabled ? 'on' : 'off');
    } catch {
      // 無法記住也沒關係
    }
    paint();
    if (enabled) {
      ensure();
      setTimeout(() => {
        if (ready()) chime([784, 1175], { gap: 0.07, gain: 0.08, dur: 0.6 });
        syncAmbient();
      }, 60);
    } else {
      stopAmbient();
      // 關掉後才暫停聲音引擎；若這段時間內又打開就不要暫停
      setTimeout(() => {
        if (!enabled) ctx?.suspend().catch(() => {});
      }, 700);
    }
  });
  const placeButton = () => {
    const help = document.getElementById('helpButton');
    const anchor = document.getElementById('updateButton') || help;
    if (!anchor?.parentElement) return false;
    anchor.parentElement.insertBefore(soundButton, anchor);
    return true;
  };
  if (!placeButton()) window.addEventListener('DOMContentLoaded', placeButton, { once: true });

  window.firePassSound = {
    cue,
    get enabled() {
      return enabled;
    },
    get state() {
      return { context: ctx?.state || 'none', ambient: currentType, lit };
    }
  };
})();

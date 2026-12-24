'use strict';

(() => {
  if (window.__flameRarityEngineV3Loaded) return;
  window.__flameRarityEngineV3Loaded = true;

  const baseFetch = window.fetch.bind(window);
  const button = document.getElementById('ignitionButton');
  const card = document.getElementById('flameCard');
  const nameNode = document.getElementById('flameName');
  const descriptionNode = document.getElementById('flameDescription');
  const sigilNode = document.getElementById('flameSigil');
  const resetButton = document.getElementById('resetFlameButton');
  const leaveButton = document.getElementById('leaveRoomButton');
  const rhythmDots = document.getElementById('rhythmDots');
  const tempoLabel = document.getElementById('tempoLabel');
  const ignitionText = document.getElementById('ignitionText');
  const tapRipples = document.getElementById('tapRipples');

  if (!button || !card) return;

  const RARITY = {
    common: ['常見', 1],
    rare: ['稀有', 2],
    epic: ['罕見', 3],
    special: ['特殊', 4]
  };

  const FLAMES = {
    ember: ['恆星火', 'common', ['#fff0a8', '#ff9f43', '#ff4d2e', '#7e1f2b'], '☀', '它不追逐瞬間的耀眼，而是在一次次穩定節拍中持續燃燒。象徵守護、可靠，以及願意長久陪伴的承諾。'],
    azure: ['疾風火', 'common', ['#e9ffff', '#69e7ff', '#168cff', '#3927a8'], '↯', '它像迎面而來的風，催促人跨出停留已久的那一步。象徵行動、突破，以及面對未知仍選擇前進的勇氣。'],
    dream: ['夢燼', 'common', ['#fff0ff', '#ff8bd8', '#9a5cff', '#43206f'], '☾', '它在緩慢的留白裡保存尚未熄滅的願望，讓疲憊的心重新找到想像。象徵療癒、夢想，以及黑暗中仍被珍藏的希望。'],
    forest: ['森靈火', 'common', ['#f2ffd5', '#9cff64', '#1fd69a', '#15665c'], '✤', '它隨著長短交錯的節奏生長，像新芽穿過土壤，重新與世界相連。象徵成長、復甦，以及在變化中保持生命力。'],
    spark: ['星火', 'common', ['#ffffff', '#ffe47d', '#ff9d42', '#e64535'], '✦', '它也許微小，卻足以成為一段故事、一個選擇或一次改變的起點。象徵靈感、開始，以及把光傳往更遠地方的可能。'],
    rainbow: ['虹焰', 'rare', ['#ff5c5c', '#ffd65c', '#48e48d', '#6b71ff'], '◉', '它讓不同色彩在同一簇火中共存，不必被迫成為單一模樣。象徵多元、自由，以及坦然擁抱完整而真實的自己。'],
    frost: ['霜晶火', 'rare', ['#f7ffff', '#b8f4ff', '#4fc3ff', '#5b7cff'], '❄', '它把躁動凝結成清澈的冰光，使人能在安靜中重新看見真正重要的事。象徵沉澱、清醒，以及不被雜音動搖的純粹。'],
    thunder: ['雷脈火', 'rare', ['#fff9b0', '#ffd60a', '#9d4edd', '#3a0ca3'], 'ϟ', '它在停頓與爆發之間劃出雷光，提醒人不再等待完美時機。象徵覺醒、決斷，以及打破停滯的力量。'],
    tide: ['潮汐火', 'rare', ['#d9fff8', '#4ee3c4', '#00a8cc', '#224d8f'], '≋', '它懂得湧向前方，也懂得退回內心休息，如潮水般保有自己的節奏。象徵包容、平衡，以及進退之間的智慧。'],
    heart: ['心願火', 'epic', ['#fff2f8', '#ffadd2', '#ff5ca8', '#9b245f'], '♡', '它把沒有說出口的心意凝成柔亮粉光，等待被重要的人看見。象徵真心、溫柔，以及勇敢表達愛與思念。'],
    echo: ['回聲火', 'epic', ['#f7fbff', '#b9ddff', '#7f76ff', '#30236f'], '◎', '它把曾經說出的心聲送往遠方，再以另一種形式回到身邊。象徵記憶、回應，以及真心終有被聽見的一刻。'],
    'blue-party': ['歸藍趴火', 'epic', ['#effcff', '#6ee7ff', '#147cff', '#2720a8'], '♬', '它一明一滅地召集失散的節拍，讓快樂不再只屬於一個人。象徵重新歸隊、共享歡樂，以及與夥伴再次連結。'],
    dawn: ['破曉火', 'epic', ['#fffdf0', '#ffe08a', '#ff9f5a', '#d84a32'], '☼', '一點微光、兩縷晨色、三道霞光，最後以四束日光完整升起。象徵重啟、希望，以及相信黎明終會抵達。'],
    dark: ['黯火', 'special', ['#e9e4ff', '#7660b8', '#2a1d45', '#050308'], '◈', '它不逃避陰影，而是在最深的黑暗中守住一點不肯消失的核心。象徵直面自己、沉靜蓄力，以及從低谷重新站起。'],
    'pure-spark': ['純正星火', 'special', ['#ffffff', '#fff7c7', '#ffd95e', '#ff8b35'], '✧', '四段近乎無誤的節奏彼此咬合，凝成不受雜質干擾的金白星芒。象徵純粹的初心、堅定的信念，以及把最真實的光傳向遠方。'],
    moon: ['月輪火', 'rare', ['#fbfdff', '#dfe8ff', '#9fb4ff', '#2d3170'], '◐', '它像月亮一樣有盈有缺，卻從不因缺角而停止發光。象徵接納不完美、循環與等待，以及在安靜中慢慢圓滿。'],
    phoenix: ['鳳翼火', 'rare', ['#fff6d6', '#ffcf5c', '#ff5a6e', '#7d1650'], '❧', '它在每一次停頓後重新振翅，把燃盡的灰燼化為新的羽翼。象徵重生、浴火後的堅強，以及跌倒後仍願意再飛一次。'],
    sakura: ['櫻吹雪火', 'epic', ['#fffafc', '#ffd3e6', '#ff8fbf', '#5d7f4e'], '❀', '它在短暫的盛開裡把花瓣送向風中，讓美好在離開時也成為祝福。象徵珍惜當下、溫柔的告別，以及每一次相遇的可貴。'],
    galaxy: ['星河火', 'epic', ['#f8f6ff', '#c3b6ff', '#6f6cff', '#1b1446'], '✶', '它從緩慢的第一顆星開始，越轉越快，最後匯成整條旋轉的銀河。象徵累積、加速成長，以及微小的光終會連成一片。'],
    aurora: ['極光火', 'special', ['#f2fff9', '#86ffcf', '#43c8ff', '#6a3dff'], '∿', '四組三拍的節奏在夜空展開成流動的光帶，只在最專注的時刻出現。象徵奇蹟、靈感的降臨，以及在寒冷中依然閃耀的希望。'],
    wildfire: ['燎原火', 'rare', ['#fff4c4', '#ffc845', '#ef5a1c', '#4a2712'], '⌇', '它從一點火星開始，借著一陣風，就能走過整片草原；燒過的地方，春天又會長出新的草。象徵把心意傳開的力量、一個人也能帶動一群人，以及野火燒不盡的生命力。'],
    wisp: ['幽燐火', 'rare', ['#f4fff6', '#bff5cf', '#4e9f94', '#1a2340'], '◌', '它沒有柴、也沒有根，在夜裡的草叢間忽明忽滅；你靠近一步，它就退後一步。象徵好奇心、陪人走夜路的微光，以及不必抓在手裡的美好。'],
    whirl: ['龍捲火', 'rare', ['#fff0d0', '#ff9a4a', '#e0341a', '#3c0c10'], '↻', '四面的風往中間收攏，散落的小火被捲成同一根柱子，一圈一圈往上爬。象徵凝聚、專注，以及把混亂擰成一股力量的決心。'],
    iron: ['鐵花火', 'epic', ['#ffffff', '#ffd591', '#ff7d1e', '#4e2410'], '✺', '燒熔的鐵水潑向夜空，炸成一整樹的金花，落到地上還要再彈一下。象徵千錘百鍊之後的綻放、豪氣，以及敢把最燙的心意交給眾人看。'],
    sparkler: ['線香花火', 'epic', ['#fffaf0', '#ffd29c', '#ff7748', '#2c1c4a'], '✳', '一根細細的紙撚，含苞、盛開、松葉、垂柳、散菊，在幾次呼吸之間走完一生。象徵夏夜、相聚的時光，以及因為短暫而更想一起看完的美。'],
    lotus: ['紅蓮火', 'epic', ['#fff3e2', '#ff945f', '#e6221c', '#4e0a12'], '✿', '它從燒黑的炭裡開出來，一瓣一瓣把火打開；越是滾燙的地方，開得越乾淨。象徵淬鍊之後的清明、慈悲，以及在艱難裡仍然完整綻放的自己。'],
    lantern: ['天燈火', 'special', ['#fff5de', '#ffbe6a', '#ee6a2c', '#241a3e'], '△', '一團小小的火，把一張薄紙烘得鼓起來，帶著心願離開地面；抬頭一看，遠處還有別人的燈。象徵祈願、放手，以及一群人把光一起送上天。'],
    // 燧火：不能靠節奏點出，只有兩支沒有火的手機連碰兩下才會擦出來
    flint: ['燧火', 'special', ['#fffbe8', '#ffd27a', '#ff7a3d', '#46546e'], '⟡', '它不是從節奏裡點出來的，而是兩個還沒有火的人，像敲擊燧石一樣連碰兩下，一起擦出的第一道火。象徵相遇、從零開始，以及兩個人一起創造的可能。']
  };

  // 火譜與儀式也用同一份火焰資料
  window.firePassFlames = { FLAMES, RARITY };

  const FINALIZE_MS = 1300;
  // 「停頓」最長可以到 1.25 秒（再久就會因為 1.3 秒沒點而直接成火）。
  const PAUSE_MAX = 1250;
  // 「短」最長 0.32 秒（原本 0.28 秒），手機上點得比較慢也能觸發。
  const SHORT_MAX = 320;
  // 幸運火：節奏原本只會點出常見火時，有機會升級成稀有／罕見火（特殊火仍然只能靠節奏）。
  const LUCKY_RARE_CHANCE = 0.12;
  const LUCKY_EPIC_CHANCE = 0.04;
  const LUCKY_RARE_POOL = ['rainbow', 'frost', 'thunder', 'tide', 'moon', 'phoenix', 'wildfire', 'wisp', 'whirl'];
  const LUCKY_EPIC_POOL = ['heart', 'echo', 'blue-party', 'dawn', 'sakura', 'galaxy', 'iron', 'sparkler', 'lotus'];
  const RESET_GAP_MS = 1650;
  const DARK_WAIT_MS = 7000;

  let roomCode = '';
  let deviceId = '';
  let taps = [];
  let finalizeTimer = 0;
  let darkTimer = 0;
  let darkWaiting = false;
  let locked = false;
  let ignoreIncomingUntil = 0;
  let wasLit = button.classList.contains('lit');

  function mean(values) {
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  }

  function spread(values) {
    return values.length ? Math.max(...values) / Math.max(1, Math.min(...values)) : 1;
  }

  function deviation(values) {
    if (values.length < 2) return 0;
    const average = mean(values);
    return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
  }

  function intervals() {
    return taps.slice(1).map((tap, index) => tap.time - taps[index].time);
  }

  function clearTimers() {
    clearTimeout(finalizeTimer);
    clearTimeout(darkTimer);
    finalizeTimer = 0;
    darkTimer = 0;
    darkWaiting = false;
  }

  function resetInput() {
    clearTimers();
    taps = [];
    renderPreview();
  }

  function ensureBadge() {
    let badge = document.getElementById('flameRarityBadge');
    if (badge) return badge;
    badge = document.createElement('span');
    badge.id = 'flameRarityBadge';
    badge.className = 'flame-rarity-badge';
    badge.hidden = true;
    card.querySelector('.mini-label')?.insertAdjacentElement('afterend', badge);
    return badge;
  }

  const badge = ensureBadge();

  function addRipple() {
    if (!tapRipples) return;
    const ripple = document.createElement('span');
    ripple.className = 'tap-ripple';
    tapRipples.appendChild(ripple);
    setTimeout(() => ripple.remove(), 760);
  }

  function renderPreview() {
    const values = intervals();
    if (rhythmDots) {
      rhythmDots.innerHTML = '';
      taps.forEach((_, index) => {
        if (index) {
          const gap = document.createElement('span');
          gap.className = 'rhythm-gap';
          gap.style.width = `${Math.min(42, Math.max(7, values[index - 1] / 22))}px`;
          rhythmDots.appendChild(gap);
        }
        const dot = document.createElement('span');
        dot.className = 'rhythm-dot';
        rhythmDots.appendChild(dot);
      });
    }
    if (tempoLabel) tempoLabel.textContent = values.length ? `${Math.round(60000 / mean(values))} BPM` : '-- BPM';
    if (ignitionText && !locked) {
      ignitionText.innerHTML = ['用你的節奏<br>敲亮炭火', '再敲兩下', '再敲一下'][taps.length] || '停手<br>火就會成形';
    }
  }

  function isShort(values, min, max, ratio) {
    return values.length > 0 && values.every((value) => value >= min && value <= max) && spread(values) <= ratio;
  }

  function isPause(values, min, max, ratio) {
    return values.length > 0 && values.every((value) => value >= min && value <= max) && spread(values) <= ratio;
  }

  function matchRainbow(v) {
    return v.length === 3
      && v[0] >= 350 && v[0] <= PAUSE_MAX
      && v[1] <= v[0] * 0.9
      && v[2] <= v[1] * 0.88
      && v[2] >= 50;
  }

  function matchFrost(v) {
    return v.length === 3
      && v[0] >= 50 && v[0] <= 320
      && v[1] >= v[0] * 1.1
      && v[2] >= v[1] * 1.12
      && v[2] <= PAUSE_MAX;
  }

  function matchThunder(v) {
    return v.length === 4
      && isShort([v[0], v[2]], 50, SHORT_MAX, 2)
      && isPause([v[1], v[3]], 300, PAUSE_MAX, 1.8)
      && mean([v[1], v[3]]) >= mean([v[0], v[2]]) * 1.6;
  }

  function matchTide(v) {
    if (v.length !== 5) return false;
    const [a, b, c, d, e] = v;
    return a >= 350 && a <= PAUSE_MAX
      && a > b * 1.05
      && b > c * 1.15
      && c >= 50 && c <= 320
      && d > c * 1.15
      && e > d * 1.05
      && e <= PAUSE_MAX
      && Math.abs(a - e) / Math.max(a, e) <= 0.42
      && Math.abs(b - d) / Math.max(b, d) <= 0.45;
  }

  function matchHeart(v) {
    return v.length === 6
      && isShort([v[0], v[1], v[4], v[5]], 50, SHORT_MAX, 2)
      && isPause([v[2], v[3]], 300, PAUSE_MAX, 1.8)
      && mean([v[2], v[3]]) >= mean([v[0], v[1], v[4], v[5]]) * 1.5;
  }

  function matchEcho(v) {
    return v.length === 7
      && isShort([v[0], v[2], v[4], v[6]], 50, SHORT_MAX, 2)
      && isPause([v[1], v[3], v[5]], 260, PAUSE_MAX, 1.8)
      && mean([v[1], v[3], v[5]]) >= mean([v[0], v[2], v[4], v[6]]) * 1.5;
  }

  function matchBlue(v) {
    return v.length === 8
      && isShort(v, 40, 210, 2.2)
      && mean(v) <= 165
      && v.reduce((sum, value) => sum + value, 0) <= 1550;
  }

  function matchDawn(v) {
    return v.length === 9
      && isPause([v[0], v[2], v[5]], 360, PAUSE_MAX, 1.9)
      && isShort([v[1], v[3], v[4], v[6], v[7], v[8]], 50, SHORT_MAX, 2.1)
      && mean([v[0], v[2], v[5]]) >= mean([v[1], v[3], v[4], v[6], v[7], v[8]]) * 1.5;
  }

  function matchPure(v) {
    if (v.length !== 11) return false;
    const pauses = [v[1], v[4], v[8]];
    const shortBeats = [v[0], v[2], v[3], v[5], v[6], v[7], v[9], v[10]];
    const total = v.reduce((sum, value) => sum + value, 0);
    return isPause(pauses, 380, 980, 1.8)
      && isShort(shortBeats, 45, 210, 2)
      && mean(shortBeats) <= 160
      && mean(pauses) >= mean(shortBeats) * 2.2
      && total >= 1800
      && total <= 5200;
  }

  // ---------- 新火焰 ----------
  // 月輪火：4 下，長—短—長（像月亮的盈缺）。
  function matchMoon(v) {
    return v.length === 3
      && isPause([v[0], v[2]], 350, PAUSE_MAX, 1.8)
      && v[1] >= 50 && v[1] <= SHORT_MAX
      && v[1] <= Math.min(v[0], v[2]) * 0.5;
  }

  // 鳳翼火：5 下，停—短—停—短（雷脈火的反向，像振翅）。
  function matchPhoenix(v) {
    return v.length === 4
      && isPause([v[0], v[2]], 300, PAUSE_MAX, 1.8)
      && isShort([v[1], v[3]], 50, SHORT_MAX, 2)
      && mean([v[0], v[2]]) >= mean([v[1], v[3]]) * 1.6;
  }

  // 櫻吹雪火：7 下，停—停—短—短—停—停（心願火的反向）。
  function matchSakura(v) {
    return v.length === 6
      && isPause([v[0], v[1], v[4], v[5]], 300, PAUSE_MAX, 2)
      && isShort([v[2], v[3]], 50, SHORT_MAX, 2)
      && mean([v[0], v[1], v[4], v[5]]) >= mean([v[2], v[3]]) * 1.6;
  }

  // 星河火：8 下，一下比一下快（從慢慢的第一顆星越轉越快）。
  function matchGalaxy(v) {
    if (v.length !== 7) return false;
    const steady = v.every((value, index) => index === 0 || value <= v[index - 1] * 1.12);
    return steady
      && v[0] >= 400 && v[0] <= PAUSE_MAX
      && v[6] >= 40 && v[6] <= 230
      && v[0] >= v[6] * 2.4;
  }

  // 極光火：12 下，三下一組 × 4 組（組內快、組間停頓）。
  function matchAurora(v) {
    if (v.length !== 11) return false;
    const pauses = [v[2], v[5], v[8]];
    const shortBeats = [v[0], v[1], v[3], v[4], v[6], v[7], v[9], v[10]];
    return isPause(pauses, 320, PAUSE_MAX, 1.9)
      && isShort(shortBeats, 45, SHORT_MAX, 2.4)
      && mean(pauses) >= mean(shortBeats) * 1.8;
  }

  /** 幾下一組、組和組之間停一下：pauses 是停頓在第幾個間隔，其他都要是短的。 */
  function matchGroups(v, count, pauses, ratio = 1.6) {
    if (v.length !== count - 1) return false;
    const rests = pauses.map((index) => v[index]);
    const beats = v.filter((_, index) => !pauses.includes(index));
    return isPause(rests, 280, PAUSE_MAX, 2)
      && isShort(beats, 45, SHORT_MAX, 2.4)
      && mean(rests) >= mean(beats) * ratio
      && Math.min(...rests) >= Math.max(...beats) * 1.15;
  }

  // 幽燐火：4 下，兩下—停—兩下（像有人在敲門）。
  const matchWisp = (v) => matchGroups(v, 4, [1]);
  // 燎原火：5 下，一下—停—連四下（一點火星，然後整片燒起來）。
  const matchWildfire = (v) => matchGroups(v, 5, [0]);
  // 龍捲火：6 下，三下—停—三下（像轉圈的三拍子）。
  const matchWhirl = (v) => matchGroups(v, 6, [2]);
  // 鐵花火：7 下，一下，再兩下、兩下、兩下（打鐵的大鎚小鎚）。
  const matchIron = (v) => matchGroups(v, 7, [0, 2, 4], 1.5);
  // 紅蓮火：8 下，四下—停—四下（八片花瓣）。
  const matchLotus = (v) => matchGroups(v, 8, [3]);
  // 天燈火：12 下，四下一組 × 3 組（天燈的四面紙）。
  const matchLantern = (v) => matchGroups(v, 12, [3, 7]);

  // 線香花火：8 下，一下比一下慢（星河火的反向，像火花慢慢收尾）。
  function matchSparkler(v) {
    if (v.length !== 7) return false;
    const slowing = v.every((value, index) => index === 0 || value >= v[index - 1] * 0.88);
    return slowing
      && v[0] >= 40 && v[0] <= 260
      && v[6] >= 400 && v[6] <= PAUSE_MAX
      && v[6] >= v[0] * 2.4;
  }

  function classifyCommon(values) {
    const sample = values.length > 2 ? values.slice(-2) : values;
    if (!sample.length) return 'spark';
    const average = mean(sample);
    const variation = average ? deviation(sample) / average : 0;
    const ratio = spread(sample);
    if (sample.every((value) => value >= 380 && value <= 650) && ratio <= 1.18) return 'ember';
    if (sample.every((value) => value >= 65 && value <= 300) && average <= 235) return 'azure';
    if (sample.every((value) => value >= 650 && value <= 1250) && average >= 760) return 'dream';
    if ((ratio >= 2 && Math.min(...sample) <= 330 && Math.max(...sample) >= 520) || variation > 0.36) return 'forest';
    return 'spark';
  }

  function classify() {
    const values = intervals();
    const count = taps.length;
    if (count === 4 && matchRainbow(values)) return 'rainbow';
    if (count === 4 && matchFrost(values)) return 'frost';
    if (count === 4 && matchMoon(values)) return 'moon';
    if (count === 4 && matchWisp(values)) return 'wisp';
    if (count === 5 && matchThunder(values)) return 'thunder';
    if (count === 5 && matchPhoenix(values)) return 'phoenix';
    if (count === 5 && matchWildfire(values)) return 'wildfire';
    if (count === 6 && matchTide(values)) return 'tide';
    if (count === 6 && matchWhirl(values)) return 'whirl';
    if (count === 7 && matchHeart(values)) return 'heart';
    if (count === 7 && matchSakura(values)) return 'sakura';
    if (count === 7 && matchIron(values)) return 'iron';
    if (count === 8 && matchEcho(values)) return 'echo';
    if (count === 8 && matchGalaxy(values)) return 'galaxy';
    if (count === 8 && matchLotus(values)) return 'lotus';
    if (count === 8 && matchSparkler(values)) return 'sparkler';
    if (count === 12 && matchAurora(values)) return 'aurora';
    if (count === 12 && matchLantern(values)) return 'lantern';
    if (count === 9 && matchBlue(values)) return 'blue-party';
    if (count === 10 && matchDawn(values)) return 'dawn';
    if (count === 12 && matchPure(values)) return 'pure-spark';
    return classifyCommon(values);
  }

  function hash(values) {
    let value = 2166136261;
    values.forEach((item) => {
      value ^= Math.round(item * 1000);
      value = Math.imul(value, 16777619);
    });
    return Math.abs(value >>> 0);
  }

  function makeFlame(type) {
    const meta = FLAMES[type] || FLAMES.spark;
    const values = intervals().map(Math.round);
    const rarity = RARITY[meta[1]];
    return {
      id: `rarity-v3-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type,
      name: meta[0],
      description: meta[4],
      colors: meta[2],
      seed: hash([...values, rarity[1]]),
      tempo: values.length ? Math.round(60000 / mean(values)) : 0,
      rhythm: values,
      bornAt: Date.now(),
      origin: document.getElementById('nameInput')?.value?.trim() || '星火旅人',
      rarity: meta[1],
      rarityLabel: rarity[0],
      rarityRank: rarity[1],
      tapCount: taps.length,
      specialFlame: meta[1] !== 'common'
    };
  }

  function showBadge(type) {
    const meta = FLAMES[type];
    if (!badge || !meta) return;
    badge.hidden = false;
    badge.dataset.rarity = meta[1];
    badge.textContent = RARITY[meta[1]][0];
  }

  function hideBadge() {
    if (!badge) return;
    badge.hidden = true;
    badge.removeAttribute('data-rarity');
    badge.textContent = '';
  }

  function renderFlame(flame) {
    const type = FLAMES[flame?.type] ? flame.type : 'spark';
    const meta = FLAMES[type];
    const colors = Array.isArray(flame?.colors) && flame.colors.length >= 2 ? flame.colors : meta[2];
    locked = true;
    button.classList.add('lit');
    button.dataset.flameType = type;
    button.style.setProperty('--flame-primary', colors[1] || colors[0]);
    button.style.setProperty('--flame-secondary', colors[2] || colors[1]);
    card.classList.remove('empty');
    card.dataset.flameType = type;
    card.style.setProperty('--flame-primary', colors[1] || colors[0]);
    card.style.setProperty('--flame-secondary', colors[2] || colors[1]);
    if (nameNode) nameNode.textContent = meta[0];
    if (descriptionNode) descriptionNode.textContent = meta[4];
    if (sigilNode) sigilNode.textContent = meta[3];
    if (resetButton) resetButton.disabled = false;
    if (tempoLabel) tempoLabel.textContent = flame?.tempo ? `${flame.tempo} BPM` : '-- BPM';
    showBadge(type);
  }

  function currentRoom() {
    const label = document.getElementById('roomCodeLabel')?.textContent?.trim();
    return roomCode || (label && label !== '-----' ? label : '');
  }

  async function postFlame(flame) {
    const room = currentRoom();
    if (!room || !deviceId) return;
    try {
      await baseFetch('/api/flame', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ roomCode: room, deviceId, flame })
      });
    } catch {
      // Keep the local flame visible; polling can recover later.
    }
  }

  function showLuckyToast(name) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    // 命名的儀式還在進行，等它結束再說
    if (document.body.classList.contains('rite')) {
      window.setTimeout(() => showLuckyToast(name), 500);
      return;
    }
    toast.textContent = `幸運！這次的節奏意外點燃了「${name}」`;
    toast.classList.add('show');
    window.setTimeout(() => toast.classList.remove('show'), 3200);
  }

  /** 常見火有機會升級：12% 變成隨機稀有火、4% 變成隨機罕見火。 */
  function luckyUpgrade(type) {
    if (FLAMES[type]?.[1] !== 'common') return { type, lucky: false };
    const roll = Math.random();
    const pick = (pool) => pool[Math.floor(Math.random() * pool.length)];
    if (roll < LUCKY_EPIC_CHANCE) return { type: pick(LUCKY_EPIC_POOL), lucky: true };
    if (roll < LUCKY_EPIC_CHANCE + LUCKY_RARE_CHANCE) return { type: pick(LUCKY_RARE_POOL), lucky: true };
    return { type, lucky: false };
  }

  function generate(rhythmType) {
    if (locked) return;
    clearTimers();
    const { type, lucky } = luckyUpgrade(rhythmType);
    const flame = makeFlame(type);
    if (lucky) {
      flame.lucky = true;
      window.setTimeout(() => showLuckyToast(FLAMES[type][0]), 600);
    }
    renderFlame(flame);
    postFlame(flame);
    // 通知其他模組（例如音效）：剛用節奏點出一把火
    window.dispatchEvent(new CustomEvent('firepass:ignite', { detail: { type, rank: RARITY[FLAMES[type][1]][1], lucky } }));
    navigator.vibrate?.(RARITY[FLAMES[type][1]][1] >= 3 ? [24, 32, 52, 36, 88] : [28, 36, 70]);
    taps = [];
  }

  function finalize() {
    finalizeTimer = 0;
    if (locked || darkWaiting || taps.length < 3) return;
    generate(classify());
  }

  function scheduleFinalize() {
    clearTimeout(finalizeTimer);
    finalizeTimer = setTimeout(finalize, FINALIZE_MS);
  }

  function cancelDarkWait({ preserveTaps = true } = {}) {
    clearTimeout(darkTimer);
    darkTimer = 0;
    darkWaiting = false;
    if (!preserveTaps) taps = [];
    renderPreview();
  }

  function beginDarkWait() {
    if (taps.length !== 2) return false;
    clearTimeout(finalizeTimer);
    clearTimeout(darkTimer);
    finalizeTimer = 0;
    darkWaiting = true;
    darkTimer = setTimeout(() => {
      darkTimer = 0;
      if (!locked && darkWaiting && taps.length === 2 && document.visibilityState === 'visible') {
        generate('dark');
      } else {
        cancelDarkWait();
      }
    }, DARK_WAIT_MS);
    renderPreview();
    return true;
  }

  /** 手指真的碰到螢幕的時刻。畫面忙的時候處理會晚幾十毫秒，節奏不能跟著跑掉。 */
  function landedAt(event) {
    const now = performance.now();
    const at = event.timeStamp;
    return event.isTrusted && at > 0 && at <= now && now - at < 500 ? at : now;
  }

  function onPointerDown(event) {
    if (!button.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();

    if (locked || button.classList.contains('lit')) {
      navigator.vibrate?.([18, 28, 18]);
      return;
    }

    const now = landedAt(event);
    const previous = taps.at(-1)?.time;
    if (!previous || now - previous > RESET_GAP_MS) resetInput();

    if (darkWaiting) cancelDarkWait();
    taps.push({ time: now });
    if (taps.length > 12) taps.shift();

    button.classList.add('tapped');
    setTimeout(() => button.classList.remove('tapped'), 120);
    addRipple();
    navigator.vibrate?.(14);
    renderPreview();

    if (taps.length === 2 && beginDarkWait()) return;
    scheduleFinalize();
  }

  function clearAfterExtinguish() {
    ignoreIncomingUntil = Date.now() + 3200;
    locked = false;
    resetInput();
    hideBadge();
    requestAnimationFrame(() => {
      if (!button.classList.contains('lit')) {
        button.removeAttribute('data-flame-type');
        card.removeAttribute('data-flame-type');
      }
    });
  }

  function syncPayload(payload) {
    if (payload?.roomCode) roomCode = payload.roomCode;
    if (payload?.deviceId) deviceId = payload.deviceId;
    const current = payload?.state?.current || payload?.current;
    if (!current) return;

    if (current.flame) {
      if (Date.now() < ignoreIncomingUntil && !button.classList.contains('lit')) return;
      renderFlame(current.flame);
    }
    // Empty polling responses never cancel the current rhythm or dark wait.
  }

  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    if (url.includes('/api/flame') && typeof init.body === 'string') {
      try {
        const body = JSON.parse(init.body);
        if (body.flame === null) ignoreIncomingUntil = Date.now() + 3200;
      } catch {
        // Leave unrelated requests untouched.
      }
    }
    const response = await baseFetch(input, init);
    response.clone().json().then(syncPayload).catch(() => {});
    return response;
  };

  document.addEventListener('pointerdown', onPointerDown, true);
  resetButton?.addEventListener('click', clearAfterExtinguish, true);
  leaveButton?.addEventListener('click', () => {
    roomCode = '';
    deviceId = '';
    clearAfterExtinguish();
  }, true);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && darkWaiting) resetInput();
  });
  window.addEventListener('pagehide', () => {
    if (darkWaiting) resetInput();
  });

  new MutationObserver(() => {
    const lit = button.classList.contains('lit');
    if (wasLit && !lit) clearAfterExtinguish();
    wasLit = lit;
  }).observe(button, { attributes: true, attributeFilter: ['class'] });
})();

'use strict';

// 火譜：你點過、接過、擦出過的每一種火。存在這支手機裡。
//
//   還沒遇見的火是一團灰，點開看得到要怎麼敲；遇見之後才亮起來，記下日期、從誰手上來、當時的火印，以及遇過哪些變體。
//   融合火不另外算一種：裡面的兩把火都算遇見。
//   圖（codex-fires.webp）是用同一個火焰引擎拍下來的，順序和 ORDER 一樣（tools/make-codex.mjs）。
(() => {
  const flames = window.firePassFlames?.FLAMES;
  const openButton = document.getElementById('codexButton');
  const countNode = document.getElementById('codexCount');
  if (!flames || !openButton) return;

  const KEY = 'firePassCodex';
  const ORDER = [
    'ember', 'azure', 'dream', 'forest', 'spark', 'rainbow', 'frost',
    'thunder', 'tide', 'moon', 'phoenix', 'wildfire', 'wisp', 'whirl',
    'heart', 'echo', 'blue-party', 'dawn', 'sakura', 'galaxy', 'iron',
    'sparkler', 'lotus', 'dark', 'pure-spark', 'aurora', 'lantern', 'flint'
  ];
  const GROUPS = [['common', '常見'], ['rare', '稀有'], ['epic', '罕見'], ['special', '特殊']];
  const HOW = {
    ember: '一下一下，穩穩地敲',
    azure: '越快越好，連續不停',
    dream: '慢慢來，每一下都隔將近一秒',
    forest: '長短交錯，別敲得太規律',
    spark: '隨意敲三下試試看',
    rainbow: '四下，越敲越快',
    frost: '四下，越敲越慢',
    moon: '四下，間隔是長、短、長',
    thunder: '五下，間隔是短、長、短、長',
    phoenix: '五下，間隔是長、短、長、短',
    tide: '六下，由慢變快，再由快變慢',
    heart: '七下：連三下，停，一下，停，連三下',
    sakura: '七下：一下、一下、連三下、一下、一下',
    echo: '八下：兩下一組，敲四組',
    galaxy: '八下，從很慢一路敲到很快',
    aurora: '十二下：三下一組，敲四組',
    'blue-party': '敲滿九下，快慢都可以',
    dawn: '十下：先一下，再兩下、三下、四下',
    'pure-spark': '十一下，愛的鼓勵：兩下、三下、四下、兩下',
    wisp: '四下：兩下，停，再兩下，像有人在敲門',
    wildfire: '五下：一下，停，再連四下',
    whirl: '六下：三下，停，再三下',
    iron: '七下：先一下，再兩下、兩下、兩下',
    lotus: '八下：四下，停，再四下',
    sparkler: '八下，從很快一路敲到很慢',
    lantern: '十二下：四下一組，敲三組',
    dark: '敲兩下，然後什麼都別做，一直等',
    flint: '兩個都沒有火的人，用手機連碰兩下'
  };

  let book = {};
  try {
    book = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  } catch {
    book = {};
  }
  const freshAt = {};
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(book));
    } catch {
      // 不能存就只在這次有效
    }
  };
  const known = () => ORDER.filter((type) => book[type]).length;
  const unseen = () => ORDER.filter((type) => book[type] && book[type].seen === false);
  const paintCount = () => {
    countNode.textContent = `${known()}／${ORDER.length}`;
    openButton.toggleAttribute('data-fresh', unseen().length > 0);
  };

  // ---------- 記進火譜 ----------
  function record(type, { name = '', how = 'lit', from = '', rhythm = [] } = {}) {
    if (!ORDER.includes(type)) return;
    let entry = book[type];
    if (!entry) {
      entry = book[type] = { at: Date.now(), how, from, n: 0, v: {}, seen: false };
      freshAt[type] = performance.now();
    }
    entry.n += 1;
    entry.v ||= {};
    if (rhythm.length && (how === 'lit' || !entry.r)) entry.r = rhythm.slice(0, 12);
    const variant = String(name).split('・')[1];
    if (variant && !entry.v[variant]) entry.v[variant] = Date.now();
  }
  let lastKey = '';
  window.addEventListener('firepass:flame', (event) => {
    const flame = event.detail?.flame;
    if (!flame) {
      lastKey = '';
      return;
    }
    const key = `${flame.type}|${flame.seed}|${flame.bornAt}|${flame.name}`;
    if (key === lastKey) return; // 同一把火，只是重新同步
    lastKey = key;
    const rhythm = Array.isArray(flame.rhythm) ? flame.rhythm : [];
    const materials = flame.fusion?.materials;
    if (Array.isArray(materials) && materials.length === 2) {
      materials.forEach((item) => record(item.type, { name: item.name, how: 'fused', rhythm: item.rhythm || [] }));
    } else {
      const passes = Number(flame.passes) || 0;
      const how = passes ? 'received' : flame.type === 'flint' ? 'kindled' : 'lit';
      const from = passes ? flame.lineage?.[flame.lineage.length - 1] || '' : how === 'kindled' ? String(flame.origin || '') : '';
      record(flame.type, { name: flame.fusion ? '' : flame.name, how, from, rhythm });
    }
    save();
    paintCount();
    if (dialog.open && !detail) renderAll();
  });

  // ---------- 畫面 ----------
  const dialog = document.createElement('dialog');
  dialog.id = 'codexDialog';
  dialog.className = 'codex-dialog';
  dialog.setAttribute('aria-labelledby', 'codexTitle');
  document.body.appendChild(dialog);
  let detail = '';

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const rgbOf = (type) => {
    const n = Number.parseInt(flames[type][2][1].slice(1), 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  };
  function picture(type) {
    const node = make('span', 'codex-fire');
    const index = ORDER.indexOf(type);
    node.style.setProperty('--col', index % 7);
    node.style.setProperty('--row', Math.floor(index / 7));
    return node;
  }
  function closeButton() {
    const node = make('button', 'dialog-close');
    node.type = 'button';
    node.setAttribute('aria-label', '關閉');
    node.innerHTML = '<svg class="i" aria-hidden="true"><use href="#i-close"></use></svg>';
    node.addEventListener('click', () => dialog.close());
    return node;
  }
  const current = () => (document.getElementById('ignitionButton')?.classList.contains('lit') ? document.getElementById('ignitionButton').dataset.flameType : '');

  function renderAll() {
    detail = '';
    const title = make('h2', '', '火譜');
    title.id = 'codexTitle';
    const count = make('p', 'codex-count');
    const have = known();
    if (have === ORDER.length) count.append(make('b', '', String(have)), ' 種火，你全都遇見過了。');
    else count.append('遇見過 ', make('b', '', String(have)), ` 種，還有 ${ORDER.length - have} 種在灰裡。`);
    const nodes = [closeButton(), title, count];
    const now = current();
    for (const [rarity, label] of GROUPS) {
      const group = make('section', 'codex-group');
      const grid = make('div', 'codex-grid');
      for (const type of ORDER.filter((item) => flames[item][1] === rarity)) {
        const has = Boolean(book[type]);
        const cell = make('button', 'codex-cell');
        cell.type = 'button';
        cell.dataset.type = type;
        cell.dataset.known = String(has);
        cell.style.setProperty('--cell-rgb', rgbOf(type));
        if (type === now) cell.dataset.now = '';
        cell.setAttribute('aria-label', has ? flames[type][0] : '還沒遇見的火');
        const seen = Object.keys(book[type]?.v || {}).length;
        cell.append(picture(type), make('strong', '', has ? flames[type][0] : '？'), make('small', '', type === now ? '正在燒' : seen ? `${seen} 種變體` : ''));
        cell.addEventListener('click', () => renderOne(type));
        grid.append(cell);
      }
      group.append(make('h3', '', label), grid);
      nodes.push(group);
    }
    nodes.push(make('p', 'dialog-note', '火譜存在這支手機裡。清除瀏覽器資料時會一起消失。'));
    dialog.replaceChildren(...nodes);
  }

  const when = (time) => new Date(time).toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric' });
  function story(entry) {
    if (entry.how === 'received') return entry.from ? `從 ${entry.from} 手上接到` : '從別人手上接到';
    if (entry.how === 'fused') return '和別人的火交融時遇見';
    if (entry.how === 'kindled') return entry.from ? `${entry.from.split('&').join(' 和 ')} 一起擦出` : '兩個人一起擦出';
    return '自己敲出來的';
  }
  function renderOne(type) {
    detail = type;
    const [name, rarity, , , meaning] = flames[type];
    const entry = book[type];
    const box = make('div', 'codex-detail');
    box.style.setProperty('--cell-rgb', rgbOf(type));
    const back = make('button', 'small-button codex-back', '回火譜');
    back.type = 'button';
    back.addEventListener('click', () => {
      renderAll();
      dialog.querySelector(`[data-type="${type}"]`)?.focus({ preventScroll: true });
    });
    const image = picture(type);
    if (!entry) image.style.filter = 'grayscale(1) brightness(.34) contrast(.85)';
    const title = make('h2', '', entry ? name : '還沒遇見');
    title.id = 'codexTitle';
    box.append(image, title, make('p', 'rank', GROUPS.find(([key]) => key === rarity)[1]));
    const facts = make('dl', 'codex-facts');
    const fact = (term, value) => {
      const row = make('div');
      const dd = make('dd');
      dd.append(value);
      row.append(make('dt', '', term), dd);
      facts.append(row);
    };
    if (entry) {
      box.append(make('p', 'meaning', meaning));
      fact('初次遇見', `${when(entry.at)}，${story(entry)}`);
    }
    fact(type === 'flint' ? '怎麼擦出' : '怎麼敲', HOW[type]);
    if (entry) {
      const seen = entry.v || {};
      const row = make('span', 'codex-variants');
      const labels = window.firePassVariants?.[type] || [];
      for (const label of labels) {
        const item = make('span', '', seen[label] ? label : '？');
        item.dataset.known = String(Boolean(seen[label]));
        row.append(item);
      }
      if (labels.length) fact('變體', row);
      if (entry.r?.length && window.firePassRing) {
        const seal = make('span', 'codex-seal');
        seal.innerHTML = window.firePassRing.seal(entry.r);
        fact('火印', seal);
      }
    }
    box.append(facts);
    dialog.replaceChildren(closeButton(), back, box);
    dialog.scrollTop = 0;
  }

  function open(type = '') {
    if (type) renderOne(type);
    else renderAll();
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    const fresh = unseen();
    if (type || !fresh.length) return;
    const cells = fresh.map((item) => dialog.querySelector(`.codex-cell[data-type="${item}"]`));
    cells.forEach((cell, i) => {
      cell.style.setProperty('--i', i);
      cell.classList.add('kindling');
    });
    cells[0].scrollIntoView({ block: 'center' });
    fresh.forEach((item) => { book[item].seen = true; });
    save();
    paintCount();
  }
  openButton.addEventListener('click', () => open());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', () => { detail = ''; });

  paintCount();
  window.firePassCodex = {
    open,
    total: ORDER.length,
    order: ORDER,
    get known() { return known(); },
    has: (type) => Boolean(book[type]),
    /** 這種火是第一次遇見（還沒記，或剛剛才記進去）。 */
    isNew: (type) => ORDER.includes(type) && (!book[type] || performance.now() - (freshAt[type] ?? -1e9) < 6000)
  };
})();

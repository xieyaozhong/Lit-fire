'use strict';

// 儀式：點著、命名、傳出、接到、交融、熄滅，每一件事都有自己的過程。
//
//   點著：火從炭裡竄起，名字像剛夾出來的鐵，從白熱慢慢冷成骨白。第一次遇見的火，四周會先暗下來，再記進火譜。
//   傳出：一道火往螢幕上緣飛走，自己的火還在。接到：火從螢幕上緣落進環裡。交融：兩把火繞著撞在一起。
//   火環疊著火環：火沿著整圈鐵環跑，再往中間收（接到）或漫上鐵環、被接走（傳出）；螢幕被蓋住的那支，拿開了才演。
//   熄滅：要按住。火會隨著時間變小，放手就回來；按到底才真的熄，留下一縷煙，和這把火的一生。
//   醒來：關掉 App 再打開，火從炭裡醒來（app.js 的「醒火」送出 firepass:wake）。
//   碰到的按鈕會熱起來，離開後慢慢冷。
//
// 儀式不會擋住操作：點一下畫面就能跳過。偏好減少動態時，只留下文字。
(() => {
  const button = document.getElementById('ignitionButton');
  const card = document.getElementById('flameCard');
  const nameNode = document.getElementById('flameName');
  const resetButton = document.getElementById('resetFlameButton');
  const hearth = window.firePassHearth;
  if (!button || !card || !nameNode || !hearth) return;

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const later = (run, ms) => window.setTimeout(run, ms);
  const cue = (name, detail) => {
    try {
      window.firePassSound?.cue(name, detail);
    } catch {
      // 沒有聲音也沒關係
    }
  };
  const codex = () => window.firePassCodex;
  const typeOf = (transfer) => button.dataset.flameType || transfer?.type || '';

  // 名字太長（融合火）就用小一點的字
  const fit = () => nameNode.toggleAttribute('data-long', nameNode.textContent.trim().length > 7);
  new MutationObserver(fit).observe(nameNode, { childList: true, characterData: true, subtree: true });
  fit();

  // ---------- 命名 ----------
  const first = document.createElement('p');
  first.className = 'rite-first';
  first.setAttribute('aria-live', 'polite');
  card.querySelector('.flame-actions')?.insertAdjacentElement('beforebegin', first);

  let namingTimer = 0;
  let darkTimer = 0;
  function endRite() {
    window.clearTimeout(darkTimer);
    document.body.classList.remove('rite');
  }
  function reveal(type, { rank = 1, wait = 0.25 } = {}) {
    const fresh = Boolean(codex()?.isNew(type));
    const time = 1.25 + rank * 0.22 + (fresh ? 0.5 : 0);
    window.clearTimeout(namingTimer);
    card.classList.remove('naming', 'first');
    void card.offsetWidth;
    card.style.setProperty('--name-time', `${time}s`);
    card.style.setProperty('--name-wait', `${wait}s`);
    first.textContent = '';
    if (fresh) {
      const total = codex().total;
      first.textContent = `新火入譜　${Math.min(total, codex().known + (codex().has(type) ? 0 : 1))}／${total}`;
      card.classList.add('first');
      document.body.classList.add('rite');
      window.clearTimeout(darkTimer);
      darkTimer = later(endRite, 4400 + rank * 200);
      later(() => document.body.classList.contains('rite') && cue('seal'), (wait + 1.85) * 1000);
    }
    card.classList.add('naming');
    namingTimer = later(() => card.classList.remove('naming', 'first'), fresh ? 5600 : (wait + time + 1.2) * 1000);
  }
  // 點一下就跳過（傳火、敲擊都照常）
  window.addEventListener('pointerdown', () => {
    if (document.body.classList.contains('rite')) endRite();
  }, { capture: true, passive: true });

  window.addEventListener('firepass:ignite', (event) => {
    const { type, rank = 1 } = event.detail || {};
    hearth.play('ignite', { strength: 0.75 + rank * 0.22 });
    reveal(type, { rank });
  });

  // 醒來：不是新的火，所以輕一點，名字也只冷一次
  window.addEventListener('firepass:wake', () => {
    hearth.play('ignite', { strength: 0.5 });
    window.firePassAtmosphere?.bloom(0.55);
    cue('wake');
    reveal(button.dataset.flameType, { rank: 1, wait: 0.35 });
  });

  // ---------- 傳火、接火、交融 ----------
  const caption = document.createElement('div');
  caption.className = 'rite-caption';
  caption.setAttribute('aria-hidden', 'true'); // 同樣的內容會由傳火狀態朗讀
  caption.innerHTML = '<strong></strong><span></span><small></small><ol class="rite-path"></ol>';
  document.body.appendChild(caption);
  let captionTimer = 0;
  let captionAt = 0;
  let mine = null; // 現在手上的火
  window.addEventListener('firepass:flame', (event) => { mine = event.detail?.flame || null; });

  // 這把火傳給過誰（熄滅的時候要說）；和火一樣記在這支手機裡
  const GIVEN = 'firePassGiven';
  const idOf = (flame) => (flame ? `${flame.bornAt || 0}-${flame.seed || 0}` : '');
  function given() {
    try {
      const saved = JSON.parse(localStorage.getItem(GIVEN) || 'null');
      return saved && saved.id === idOf(mine) && Array.isArray(saved.names) ? saved.names : [];
    } catch {
      return [];
    }
  }
  function giveTo(name) {
    if (!name || !mine) return;
    try {
      localStorage.setItem(GIVEN, JSON.stringify({ id: idOf(mine), names: [...given().filter((item) => item !== name), name].slice(-12) }));
    } catch {
      // 記不住就不說
    }
  }

  const FLAME_MARK = '<svg class="i" aria-hidden="true"><use href="#i-flame"></use></svg>';
  /** 一條火路：每一雙手依序亮起來，最後停在現在拿著火的人。meet 是兩把火（兩雙手）往中間會合。 */
  function drawPath(names, meet = false, fade = false) {
    const path = caption.lastElementChild;
    path.replaceChildren();
    path.classList.toggle('meet', meet);
    path.classList.toggle('fade', fade);
    if (names.length < 2) return 0;
    const list = meet ? [names[0], '', names[1]] : names.length > 5 ? ['…', ...names.slice(-4)] : names;
    list.forEach((name, i) => {
      const node = document.createElement('li');
      const order = meet ? [0, 1, 0][i] : i;
      node.style.setProperty('--i', order);
      const dot = document.createElement('i');
      if (i === (meet ? 1 : list.length - 1)) dot.innerHTML = FLAME_MARK;
      const label = document.createElement('b');
      label.textContent = name;
      node.append(dot, label);
      path.append(node);
      if (name && !reduceMotion) later(() => caption.classList.contains('show') && cue('hand', { step: fade ? 5 - i : i }), (fade ? 1500 : 760) + order * (fade ? 320 : 240));
    });
    return list.length;
  }

  function say(title, detail, note, hold = 3400, { path = [], meet = false, fade = false } = {}) {
    const [strong, span, small] = caption.children;
    const hands = drawPath(path, meet, fade);
    caption.classList.toggle('farewell', fade);
    strong.textContent = title;
    span.textContent = detail || '';
    small.textContent = note || '';
    caption.toggleAttribute('data-long', title.length > 10);
    caption.classList.remove('show');
    caption.style.setProperty('--below', document.body.classList.contains('immersive') ? '66vh' : `${Math.round(button.getBoundingClientRect().bottom + 2)}px`);
    const line = caption.lastElementChild;
    line.hidden = false;
    line.hidden = hands > 0 && line.getBoundingClientRect().bottom > window.innerHeight - 10; // 螢幕太矮就只留文字
    void caption.offsetWidth;
    caption.classList.add('show');
    document.body.classList.add('passing');
    captionAt = performance.now();
    window.clearTimeout(captionTimer);
    captionTimer = later(hush, hold + Math.max(0, hands - 2) * (fade ? 340 : 260));
  }
  function hush() {
    if (!caption.classList.contains('show')) return;
    window.clearTimeout(captionTimer);
    caption.classList.remove('show');
    document.body.classList.remove('passing');
  }
  window.addEventListener('pointerdown', () => {
    if (performance.now() - captionAt > 700) hush();
  }, { capture: true, passive: true });

  /** 火環不在畫面上時，先捲回來再開始。回傳要等多久。 */
  function bringHearth() {
    if (document.body.classList.contains('immersive')) return 0;
    const rect = button.getBoundingClientRect();
    if (rect.top > -rect.height * 0.12 && rect.bottom < window.innerHeight) return 0;
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    return reduceMotion ? 0 : Math.min(700, 260 + window.scrollY * 0.5);
  }

  const SCENES = {
    sent: {
      event: 'leave', stream: 'out', bloomAt: 60, bloom: 0.5,
      text: (t) => [`傳給 ${t.toName}`, `「${t.flameName}」也在你手上繼續燒著`, t.passes ? `${t.toName} 是第 ${t.passes + 1} 雙手` : ''],
      path: (t) => [...(mine?.lineage || []), '你', t.toName]
    },
    received: {
      event: 'arrive', stream: 'in', bloomAt: 560, bloom: 0.95, name: 0.75,
      text: (t) => [`接到 ${t.fromName} 的火`, `「${t.flameName}」${window.firePassRing?.age(mine) || ''}`, t.passes ? `你是第 ${t.passes + 1} 雙手` : ''],
      path: (t) => [...(mine?.lineage?.length ? mine.lineage : [t.fromName]), '你']
    },
    fusion: {
      event: 'fuse', bloomAt: 800, bloom: 1, name: 1.1,
      text: (t, me) => ['兩把火交融', `你和 ${me === t.fromId ? t.toName : t.fromName} 的火${t.replaced ? `換掉「${t.replaced}」，` : ''}成了同一把`, ''],
      path: (t, me) => ['你', me === t.fromId ? t.toName : t.fromName], meet: true
    },
    split: {
      event: 'ignite', bloomAt: 80, bloom: 0.7, name: 0.4,
      text: (t, me) => ['各自變回原本的火', `「${me === t.fromId ? t.fromFlameName : t.toFlameName}」回到你手上`, '']
    },
    kindle: {
      event: 'ignite', bloomAt: 60, bloom: 1, name: 0.4,
      text: (t, me) => ['一起擦出了火', `你和 ${me === t.fromId ? t.toName : t.fromName}，兩雙手，同一把「${t.flameName}」`, ''],
      path: (t, me) => ['你', me === t.fromId ? t.toName : t.fromName], meet: true
    }
  };
  // 舊的字留一份殘影淡出，本尊先藏起來換字；不然新名字會搶在儀式前面閃一下
  window.addEventListener('firepass:before-transfer', () => {
    if (reduceMotion || card.classList.contains('swapping')) return;
    const ghost = card.cloneNode(true); // 排在本尊後面，getElementById 找到的仍是本尊
    ghost.classList.add('leaving');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    ghost.style.cssText += `;top:${card.offsetTop}px;left:${card.offsetLeft}px;width:${card.offsetWidth}px`;
    card.after(ghost);
    card.classList.add('swapping');
    later(() => {
      ghost.remove();
      card.classList.remove('swapping');
    }, 900); // 這時整頁已經暗下來
  });
  // 兩個火環疊在一起傳的火：火沿著整圈鐵環過來、過去，不是從螢幕上緣
  const RING = {
    sent: { event: 'ringOut', stream: '', bloomAt: 420 },
    received: { event: 'ringIn', stream: '', bloomAt: 1180, name: 1.3 },
    fusion: { event: 'ringFuse', bloomAt: 1220, name: 1.5 },
    split: { event: 'ringIn', bloomAt: 1180, bloom: 0.7, name: 1.3 },
    kindle: { event: 'ringSpark', bloomAt: 580, name: 0.9 }
  };
  // 螢幕還被另一支手機蓋著：先用聲音和觸感讓兩個人知道火過去了
  window.addEventListener('firepass:covered', () => {
    cue('link');
    window.firePassHaptic?.([60, 40, 90], [0, 120]);
  });
  window.addEventListener('firepass:transfer', (event) => {
    const { direction, transfer } = event.detail || {};
    if (!SCENES[direction] || !transfer) return;
    const linked = transfer.way === 'ring';
    const scene = linked ? { ...SCENES[direction], ...RING[direction] } : SCENES[direction];
    if (linked && !transfer.covered?.includes(window.firePassMe?.())) cue('link');
    if (direction === 'sent') giveTo(transfer.toName);
    const wait = bringHearth();
    document.body.classList.add('passing');
    const atmosphere = window.firePassAtmosphere;
    atmosphere?.hush(wait + 1600);
    if (['arrive', 'fuse', 'ringIn', 'ringFuse', 'ringSpark'].includes(scene.event)) hearth.gain = 0.02; // 火還在路上
    later(() => {
      hearth.gain = 1;
      hearth.play(scene.event);
      if (scene.stream) atmosphere?.stream(scene.stream);
      later(() => atmosphere?.bloom(scene.bloom), scene.bloomAt);
    }, wait);
    const me = window.firePassMe?.() || '';
    const [title, detail, note] = scene.text(transfer, me);
    const path = (scene.path?.(transfer, me) || []).filter(Boolean);
    const type = typeOf(transfer);
    const fresh = direction !== 'sent' && codex()?.isNew(type);
    later(() => say(title, detail, [note, fresh ? '新火入譜' : ''].filter(Boolean).join('　'), fresh ? 4200 : 3400, { path, meet: scene.meet }), wait + (scene.name ? 420 : 120));
    if (fresh) later(() => cue('seal'), wait + 1700);
    if (scene.name) {
      // 名字等字幕退場之後，在原本的位置再冷一次
      window.clearTimeout(namingTimer);
      card.classList.remove('naming', 'first');
    }
  });

  // ---------- 火的一生 ----------
  /** 熄滅之後，煙往上走，說完這把火燒了多久、經過誰的手，名字一個一個暗下去。 */
  function farewell(flame) {
    if (!flame) return;
    const hands = (Number(flame.passes) || 0) + 1;
    const names = given();
    const burned = window.firePassRing?.burned(flame) || '';
    const road = hands > 1 ? `走過 ${hands} 雙手` : names.length ? '從你手上傳了出去' : '';
    const last = names.slice(-2).join('、');
    const note = names.length ? `你把它傳給過 ${last}${names.length > 2 ? ` 等 ${names.length} 個人` : ''}` : '';
    say(`${flame.name || '火'} 熄了`, [burned, road].filter(Boolean).join('，') || '才剛點著，就回到炭裡', note, 4200, {
      path: hands > 1 ? [...(flame.lineage || []), '你'] : [], fade: true
    });
  }

  // ---------- 按住熄滅 ----------
  const HOLD = 1100;
  if (resetButton) {
    const label = resetButton.querySelector('span');
    let holding = 0;
    let coolTimer = 0;
    let startedAt = 0;
    let armed = false;
    resetButton.style.setProperty('--hold', `${HOLD}ms`);
    resetButton.title = '按住熄滅';

    const wane = () => {
      if (!holding) return;
      const k = Math.min(1, (performance.now() - startedAt) / HOLD);
      hearth.gain = 1 - 0.9 * k ** 1.4;
      if (k < 1) {
        holding = window.requestAnimationFrame(wane);
        return;
      }
      holding = 0;
      resetButton.classList.remove('holding');
      if (label) label.textContent = '熄滅';
      cue('quench');
      document.body.classList.add('cooling');
      window.clearTimeout(coolTimer);
      coolTimer = later(() => document.body.classList.remove('cooling'), 2300);
      window.firePassHaptic?.([30], [0]);
      const last = mine;
      armed = true;
      resetButton.click();
      armed = false;
      farewell(last);
      later(() => { hearth.gain = 1; }, 400);
    };
    const start = (event) => {
      if (resetButton.disabled || holding || (event.button ?? 0) > 0 || Math.max(event.width || 0, event.height || 0) > 100) return; // 比手指大得多的，是疊上來的手機
      startedAt = performance.now();
      resetButton.classList.add('holding');
      if (label) label.textContent = '按住…';
      cue('smother');
      holding = window.requestAnimationFrame(wane);
      try {
        resetButton.setPointerCapture(event.pointerId);
      } catch {
        // 不能捕捉指標也沒關係
      }
    };
    const stop = () => {
      if (!holding) return;
      window.cancelAnimationFrame(holding);
      holding = 0;
      resetButton.classList.remove('holding');
      if (label) label.textContent = '熄滅';
      // 火慢慢旺回來
      const from = hearth.gain;
      const back = performance.now();
      const grow = () => {
        if (holding) return;
        const k = Math.min(1, (performance.now() - back) / 600);
        hearth.gain = from + (1 - from) * k;
        if (k < 1) window.requestAnimationFrame(grow);
      };
      grow();
    };
    resetButton.addEventListener('pointerdown', start);
    resetButton.addEventListener('pointerup', stop);
    resetButton.addEventListener('pointercancel', stop);
    window.addEventListener('firepass:covered', stop);
    resetButton.addEventListener('contextmenu', (event) => event.preventDefault());
    // 短按不算；鍵盤與輔助工具的「按一下」（detail 為 0）直接熄滅
    window.addEventListener('click', (event) => {
      if (!event.target?.closest?.('#resetFlameButton') || armed) return;
      if (event.detail === 0) {
        const last = mine;
        later(() => farewell(last), 0);
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      const toast = document.getElementById('toast');
      if (toast && !resetButton.disabled) {
        toast.textContent = '按住「熄滅」，火才會熄';
        toast.classList.add('show');
        later(() => toast.classList.remove('show'), 1800);
      }
    }, true);
  }

  // ---------- 手指碰到的地方會熱 ----------
  let warm = null;
  const coolDown = () => {
    if (!warm) return;
    const node = warm;
    warm = null;
    later(() => node.classList.remove('hot'), 90);
  };
  document.addEventListener('pointerdown', (event) => {
    const node = event.target?.closest?.('button:not(#ignitionButton):not(:disabled), a.secondary-button');
    if (!node) return;
    const rect = node.getBoundingClientRect();
    node.classList.add('heats');
    node.style.setProperty('--hx', `${event.clientX - rect.left}px`);
    node.style.setProperty('--hy', `${event.clientY - rect.top}px`);
    void node.offsetWidth;
    node.classList.add('hot');
    warm = node;
  }, { passive: true });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((type) => document.addEventListener(type, coolDown, { passive: true }));

  window.firePassRite = { reveal, say, end() { endRite(); hush(); } };
})();

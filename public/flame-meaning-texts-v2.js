'use strict';

(() => {
  if (window.__flameMeaningTextsV2Loaded) return;
  window.__flameMeaningTextsV2Loaded = true;

  const MEANINGS = {
    ember: {
      name: '恆星火',
      description: '它不追逐瞬間的耀眼，而是在一次次穩定節拍中持續燃燒。象徵守護、可靠，以及願意長久陪伴的承諾。',
      symbolicMeaning: '守護、可靠，以及願意長久陪伴的承諾。'
    },
    azure: {
      name: '疾風火',
      description: '它像迎面而來的風，催促人跨出停留已久的那一步。象徵行動、突破，以及面對未知仍選擇前進的勇氣。',
      symbolicMeaning: '行動、突破，以及面對未知仍選擇前進的勇氣。'
    },
    dream: {
      name: '夢燼',
      description: '它在緩慢的留白裡保存尚未熄滅的願望，讓疲憊的心重新找到想像。象徵療癒、夢想，以及黑暗中仍被珍藏的希望。',
      symbolicMeaning: '療癒、夢想，以及黑暗中仍被珍藏的希望。'
    },
    forest: {
      name: '森靈火',
      description: '它隨著長短交錯的節奏生長，像新芽穿過土壤，重新與世界相連。象徵成長、復甦，以及在變化中保持生命力。',
      symbolicMeaning: '成長、復甦，以及在變化中保持生命力。'
    },
    spark: {
      name: '星火',
      description: '它也許微小，卻足以成為一段故事、一個選擇或一次改變的起點。象徵靈感、開始，以及把光傳往更遠地方的可能。',
      symbolicMeaning: '靈感、開始，以及把光傳往更遠地方的可能。'
    },
    rainbow: {
      name: '虹焰',
      description: '它讓不同色彩在同一簇火中共存，不必被迫成為單一模樣。象徵多元、自由，以及坦然擁抱完整而真實的自己。',
      symbolicMeaning: '多元、自由，以及坦然擁抱完整而真實的自己。'
    },
    frost: {
      name: '霜晶火',
      description: '它把躁動凝結成清澈的冰光，使人能在安靜中重新看見真正重要的事。象徵沉澱、清醒，以及不被雜音動搖的純粹。',
      symbolicMeaning: '沉澱、清醒，以及不被雜音動搖的純粹。'
    },
    thunder: {
      name: '雷脈火',
      description: '它在停頓與爆發之間劃出雷光，提醒人不再等待完美時機。象徵覺醒、決斷，以及打破停滯的力量。',
      symbolicMeaning: '覺醒、決斷，以及打破停滯的力量。'
    },
    tide: {
      name: '潮汐火',
      description: '它懂得湧向前方，也懂得退回內心休息，如潮水般保有自己的節奏。象徵包容、平衡，以及進退之間的智慧。',
      symbolicMeaning: '包容、平衡，以及進退之間的智慧。'
    },
    heart: {
      name: '心願火',
      description: '它把沒有說出口的心意凝成柔亮粉光，等待被重要的人看見。象徵真心、溫柔，以及勇敢表達愛與思念。',
      symbolicMeaning: '真心、溫柔，以及勇敢表達愛與思念。'
    },
    dark: {
      name: '黯火',
      description: '它不逃避陰影，而是在最深的黑暗中守住一點不肯消失的核心。象徵直面自己、沉靜蓄力，以及從低谷重新站起。',
      symbolicMeaning: '直面自己、沉靜蓄力，以及從低谷重新站起。'
    },
    'blue-party': {
      name: '歸藍趴火',
      description: '它一明一滅地召集失散的節拍，讓快樂不再只屬於一個人。象徵重新歸隊、共享歡樂，以及與夥伴再次連結。',
      symbolicMeaning: '重新歸隊、共享歡樂，以及與夥伴再次連結。'
    },
    dawn: {
      name: '破曉火',
      description: '它從微弱晨光慢慢變亮，提醒人黑夜再長，也無法阻止新的一天到來。象徵重啟、希望，以及相信黎明終會抵達。',
      symbolicMeaning: '重啟、希望，以及相信黎明終會抵達。'
    },
    echo: {
      name: '回聲火',
      description: '它把曾經說出的心聲送往遠方，再以另一種形式回到身邊。象徵記憶、回應，以及真心終有被聽見的一刻。',
      symbolicMeaning: '記憶、回應，以及真心終有被聽見的一刻。'
    },
    'pure-spark': {
      name: '純正星火',
      description: '四段近乎無誤的節奏彼此咬合，凝成不受雜質干擾的金白星芒。象徵純粹的初心、堅定的信念，以及把最真實的光傳向遠方。',
      symbolicMeaning: '純粹的初心、堅定的信念，以及把最真實的光傳向遠方。'
    },
    moon: {
      name: '月輪火',
      description: '它像月亮一樣有盈有缺，卻從不因缺角而停止發光。象徵接納不完美、循環與等待，以及在安靜中慢慢圓滿。',
      symbolicMeaning: '接納不完美、循環與等待，以及在安靜中慢慢圓滿。'
    },
    phoenix: {
      name: '鳳翼火',
      description: '它在每一次停頓後重新振翅，把燃盡的灰燼化為新的羽翼。象徵重生、浴火後的堅強，以及跌倒後仍願意再飛一次。',
      symbolicMeaning: '重生、浴火後的堅強，以及跌倒後仍願意再飛一次。'
    },
    sakura: {
      name: '櫻吹雪火',
      description: '它在短暫的盛開裡把花瓣送向風中，讓美好在離開時也成為祝福。象徵珍惜當下、溫柔的告別，以及每一次相遇的可貴。',
      symbolicMeaning: '珍惜當下、溫柔的告別，以及每一次相遇的可貴。'
    },
    galaxy: {
      name: '星河火',
      description: '它從緩慢的第一顆星開始，越轉越快，最後匯成整條旋轉的銀河。象徵累積、加速成長，以及微小的光終會連成一片。',
      symbolicMeaning: '累積、加速成長，以及微小的光終會連成一片。'
    },
    aurora: {
      name: '極光火',
      description: '四組三拍的節奏在夜空展開成流動的光帶，只在最專注的時刻出現。象徵奇蹟、靈感的降臨，以及在寒冷中依然閃耀的希望。',
      symbolicMeaning: '奇蹟、靈感的降臨，以及在寒冷中依然閃耀的希望。'
    },
    wildfire: {
      name: '燎原火',
      description: '它從一點火星開始，借著一陣風，就能走過整片草原；燒過的地方，春天又會長出新的草。象徵把心意傳開的力量、一個人也能帶動一群人，以及野火燒不盡的生命力。',
      symbolicMeaning: '把心意傳開的力量、一個人也能帶動一群人，以及野火燒不盡的生命力。'
    },
    wisp: {
      name: '幽燐火',
      description: '它沒有柴、也沒有根，在夜裡的草叢間忽明忽滅；你靠近一步，它就退後一步。象徵好奇心、陪人走夜路的微光，以及不必抓在手裡的美好。',
      symbolicMeaning: '好奇心、陪人走夜路的微光，以及不必抓在手裡的美好。'
    },
    whirl: {
      name: '龍捲火',
      description: '四面的風往中間收攏，散落的小火被捲成同一根柱子，一圈一圈往上爬。象徵凝聚、專注，以及把混亂擰成一股力量的決心。',
      symbolicMeaning: '凝聚、專注，以及把混亂擰成一股力量的決心。'
    },
    iron: {
      name: '鐵花火',
      description: '燒熔的鐵水潑向夜空，炸成一整樹的金花，落到地上還要再彈一下。象徵千錘百鍊之後的綻放、豪氣，以及敢把最燙的心意交給眾人看。',
      symbolicMeaning: '千錘百鍊之後的綻放、豪氣，以及敢把最燙的心意交給眾人看。'
    },
    sparkler: {
      name: '線香花火',
      description: '一根細細的紙撚，含苞、盛開、松葉、垂柳、散菊，在幾次呼吸之間走完一生。象徵夏夜、相聚的時光，以及因為短暫而更想一起看完的美。',
      symbolicMeaning: '夏夜、相聚的時光，以及因為短暫而更想一起看完的美。'
    },
    lotus: {
      name: '紅蓮火',
      description: '它從燒黑的炭裡開出來，一瓣一瓣把火打開；越是滾燙的地方，開得越乾淨。象徵淬鍊之後的清明、慈悲，以及在艱難裡仍然完整綻放的自己。',
      symbolicMeaning: '淬鍊之後的清明、慈悲，以及在艱難裡仍然完整綻放的自己。'
    },
    lantern: {
      name: '天燈火',
      description: '一團小小的火，把一張薄紙烘得鼓起來，帶著心願離開地面；抬頭一看，遠處還有別人的燈。象徵祈願、放手，以及一群人把光一起送上天。',
      symbolicMeaning: '祈願、放手，以及一群人把光一起送上天。'
    },
    flint: {
      name: '燧火',
      description: '它不是從節奏裡點出來的，而是兩個還沒有火的人，像敲擊燧石一樣連碰兩下，一起擦出的第一道火。象徵相遇、從零開始，以及兩個人一起創造的可能。',
      symbolicMeaning: '相遇、從零開始，以及兩個人一起創造的可能。'
    }
  };

  const BY_NAME = Object.fromEntries(
    Object.entries(MEANINGS).map(([type, value]) => [value.name, { type, ...value }])
  );

  const originalFetch = window.fetch.bind(window);
  const flameName = document.getElementById('flameName');
  const flameDescription = document.getElementById('flameDescription');

  function resolveMeaning(flame) {
    if (!flame || typeof flame !== 'object') return null;
    const plainName = String(flame.name || '').split('・')[0];
    return MEANINGS[flame.type] || BY_NAME[plainName] || null;
  }

  function variantSuffix(flame) {
    const source = String(flame?.displayName || flame?.name || '');
    const separator = source.indexOf('・');
    return separator >= 0 ? source.slice(separator) : '';
  }

  function updateFlame(flame) {
    const meaning = resolveMeaning(flame);
    if (!meaning) return flame;
    const suffix = variantSuffix(flame);
    const normalizedName = `${meaning.name}${suffix}`;
    return {
      ...flame,
      name: normalizedName,
      displayName: suffix ? normalizedName : flame.displayName,
      description: meaning.description,
      symbolicMeaning: meaning.symbolicMeaning
    };
  }

  function syncVisibleText() {
    if (!flameName || !flameDescription) return;
    const plainName = flameName.textContent.trim().split('・')[0];
    const meaning = BY_NAME[plainName];
    if (!meaning) return;
    if (flameDescription.textContent !== meaning.description) {
      flameDescription.textContent = meaning.description;
    }
  }

  window.fetch = async (input, init = {}) => {
    let nextInit = init;
    const url = typeof input === 'string' ? input : input?.url || '';

    if (url.includes('/api/flame') && typeof init.body === 'string') {
      try {
        const body = JSON.parse(init.body);
        if (body.flame && typeof body.flame === 'object') {
          body.flame = updateFlame(body.flame);
          nextInit = { ...init, body: JSON.stringify(body) };
        }
      } catch {
        // Leave unrelated requests unchanged.
      }
    }

    const response = await originalFetch(input, nextInit);

    response.clone().json().then((payload) => {
      const flame = payload?.state?.current?.flame || payload?.current?.flame;
      if (flame) {
        const meaning = resolveMeaning(flame);
        if (meaning) {
          [0, 120, 360].forEach((delay) => window.setTimeout(syncVisibleText, delay));
        }
      }
    }).catch(() => {});

    return response;
  };

  if (flameName) {
    new MutationObserver(syncVisibleText).observe(flameName, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  if (flameDescription) {
    new MutationObserver(syncVisibleText).observe(flameDescription, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  syncVisibleText();
})();

'use strict';

(() => {
  if (window.__flameVariantSystemLoaded) return;
  window.__flameVariantSystemLoaded = true;

  const originalFetch = window.fetch.bind(window);
  const button = document.getElementById('ignitionButton');
  const card = document.getElementById('flameCard');
  const nameNode = document.getElementById('flameName');
  const descriptionNode = document.getElementById('flameDescription');
  const sigilNode = document.getElementById('flameSigil');
  const badge = document.getElementById('flameRarityBadge');

  if (!button || !card) return;

  const VARIANTS = {
    ember: [
      { id: 'ember-corona', label: '日冕', chance: .22, style: 'a', glow: '255,215,112', hue: 5, speed: 3.1, ringSpeed: 3.35, flashSpeed: 2.42, scale: 1.035, brightness: 1.18, saturate: 1.08 },
      { id: 'ember-amber', label: '琥珀', chance: .11, style: 'b', glow: '255,145,72', hue: 7, speed: 2.45, ringSpeed: 2.65, flashSpeed: 1.76, scale: 1.055, brightness: 1.22, saturate: 1.18 },
      { id: 'ember-blaze', label: '熾陽', chance: .08, style: 'halo', glow: '255,190,90', hue: -3, speed: 2.9, ringSpeed: 3.2, flashSpeed: 2.3, scale: 1.04, brightness: 1.24, saturate: 1.1 },
      { id: 'ember-magma', label: '熔心', chance: .05, style: 'ripple', glow: '255,120,60', hue: -5, speed: 2.6, ringSpeed: 2.2, flashSpeed: 2.0, scale: 1.05, brightness: 1.16, saturate: 1.25 }
    ],
    azure: [
      { id: 'azure-gale', label: '疾電', chance: .22, style: 'a', glow: '112,231,255', hue: -10, speed: 2.35, ringSpeed: 2.54, flashSpeed: 1.83, scale: 1.045, brightness: 1.2, saturate: 1.18 },
      { id: 'azure-comet', label: '流光', chance: .11, style: 'b', glow: '112,162,255', hue: 12, speed: 2.75, ringSpeed: 2.97, flashSpeed: 1.98, scale: 1.025, brightness: 1.16, saturate: 1.12 },
      { id: 'azure-cyclone', label: '旋風', chance: .08, style: 'sparkle', glow: '140,240,255', hue: -16, speed: 2.1, ringSpeed: 2.4, flashSpeed: 1.7, scale: 1.05, brightness: 1.2, saturate: 1.15 },
      { id: 'azure-clearsky', label: '晴空', chance: .05, style: 'halo', glow: '170,220,255', hue: 20, speed: 3.0, ringSpeed: 3.3, flashSpeed: 2.4, scale: 1.03, brightness: 1.18, saturate: 1.05 }
    ],
    dream: [
      { id: 'dream-moonveil', label: '月幕', chance: .22, style: 'a', glow: '255,170,226', hue: 8, speed: 3.7, ringSpeed: 4, flashSpeed: 2.89, scale: 1.025, brightness: 1.14, saturate: 1.1 },
      { id: 'dream-stardust', label: '星塵', chance: .11, style: 'b', glow: '188,140,255', hue: -7, speed: 3.05, ringSpeed: 3.3, flashSpeed: 2.2, scale: 1.04, brightness: 1.18, saturate: 1.2 },
      { id: 'dream-starlit', label: '星夢', chance: .08, style: 'sparkle', glow: '230,170,255', hue: 14, speed: 3.6, ringSpeed: 4.4, flashSpeed: 2.9, scale: 1.035, brightness: 1.16, saturate: 1.14 },
      { id: 'dream-drift', label: '浮光', chance: .05, style: 'ripple', glow: '255,190,240', hue: -12, speed: 3.9, ringSpeed: 3.0, flashSpeed: 3.1, scale: 1.03, brightness: 1.2, saturate: 1.08 }
    ],
    forest: [
      { id: 'forest-moss', label: '苔靈', chance: .22, style: 'a', glow: '142,255,145', hue: 8, speed: 3.25, ringSpeed: 3.51, flashSpeed: 2.54, scale: 1.025, brightness: 1.14, saturate: 1.1 },
      { id: 'forest-sprout', label: '新芽', chance: .11, style: 'b', glow: '105,255,194', hue: 11, speed: 2.65, ringSpeed: 2.86, flashSpeed: 1.91, scale: 1.05, brightness: 1.19, saturate: 1.18 },
      { id: 'forest-firefly', label: '螢火', chance: .08, style: 'firefly', glow: '214,255,118', hue: -8, speed: 3.1, ringSpeed: 3.35, flashSpeed: 2.4, scale: 1.03, brightness: 1.2, saturate: 1.18 },
      { id: 'forest-vida', label: '維達', chance: .05, style: 'vida', glow: '82,214,120', hue: 14, speed: 3.55, ringSpeed: 3.84, flashSpeed: 2.78, scale: 1.01, brightness: 1.12, saturate: 1.08 },
      { id: 'forest-dew', label: '晨露', chance: .06, style: 'twin', glow: '170,255,210', hue: 16, speed: 3.3, ringSpeed: 3.6, flashSpeed: 2.6, scale: 1.035, brightness: 1.18, saturate: 1.06 },
      { id: 'forest-ancient', label: '古樹', chance: .04, style: 'halo', glow: '120,200,110', hue: -20, speed: 4.0, ringSpeed: 4.4, flashSpeed: 3.2, scale: 1.04, brightness: 1.1, saturate: 1.2 }
    ],
    spark: [
      { id: 'spark-drift', label: '飛絮', chance: .22, style: 'a', glow: '255,218,122', hue: -3, speed: 3.05, ringSpeed: 3.3, flashSpeed: 2.38, scale: 1.025, brightness: 1.17, saturate: 1.08 },
      { id: 'spark-flare', label: '爆芒', chance: .11, style: 'b', glow: '255,165,76', hue: -6, speed: 2.15, ringSpeed: 2.32, flashSpeed: 1.55, scale: 1.065, brightness: 1.25, saturate: 1.16 },
      { id: 'spark-meteor', label: '流星', chance: .08, style: 'ripple', glow: '255,230,150', hue: -5, speed: 2.4, ringSpeed: 1.9, flashSpeed: 1.8, scale: 1.045, brightness: 1.22, saturate: 1.08 },
      { id: 'spark-gemini', label: '雙子', chance: .05, style: 'twin', glow: '255,200,120', hue: -10, speed: 2.8, ringSpeed: 3.1, flashSpeed: 2.2, scale: 1.04, brightness: 1.18, saturate: 1.16 }
    ],
    rainbow: [
      { id: 'rainbow-prism', label: '稜鏡', chance: .2, style: 'a', glow: '255,225,128', hue: 16, speed: 2.8, ringSpeed: 3.02, flashSpeed: 2.18, scale: 1.045, brightness: 1.18, saturate: 1.22 },
      { id: 'rainbow-aurora', label: '極光', chance: .1, style: 'b', glow: '112,255,208', hue: -18, speed: 3.25, ringSpeed: 3.51, flashSpeed: 2.34, scale: 1.025, brightness: 1.16, saturate: 1.28 }
    ],
    frost: [
      { id: 'frost-glacier', label: '冰河', chance: .2, style: 'a', glow: '175,239,255', hue: 6, speed: 3.45, ringSpeed: 3.73, flashSpeed: 2.69, scale: 1.02, brightness: 1.16, saturate: 1.06 },
      { id: 'frost-snowglint', label: '雪耀', chance: .1, style: 'b', glow: '238,252,255', hue: 7, speed: 2.6, ringSpeed: 2.81, flashSpeed: 1.87, scale: 1.055, brightness: 1.25, saturate: 1.02 }
    ],
    thunder: [
      { id: 'thunder-storm', label: '暴雷', chance: .2, style: 'a', glow: '255,229,103', hue: -4, speed: 1.95, ringSpeed: 2.11, flashSpeed: 1.52, scale: 1.065, brightness: 1.28, saturate: 1.18 },
      { id: 'thunder-skybreak', label: '裂空', chance: .1, style: 'b', glow: '180,132,255', hue: 10, speed: 2.35, ringSpeed: 2.54, flashSpeed: 1.69, scale: 1.04, brightness: 1.22, saturate: 1.24 }
    ],
    tide: [
      { id: 'tide-seafoam', label: '浪沫', chance: .2, style: 'a', glow: '130,255,231', hue: 4, speed: 3.15, ringSpeed: 3.4, flashSpeed: 2.46, scale: 1.03, brightness: 1.15, saturate: 1.13 },
      { id: 'tide-deepsea', label: '深藍', chance: .1, style: 'b', glow: '88,173,255', hue: 13, speed: 3.55, ringSpeed: 3.83, flashSpeed: 2.56, scale: .99, brightness: 1.11, saturate: 1.22 }
    ],
    heart: [
      { id: 'heart-blush', label: '微醺', chance: .18, style: 'a', glow: '255,175,207', hue: -4, speed: 3.05, ringSpeed: 3.3, flashSpeed: 2.38, scale: 1.025, brightness: 1.18, saturate: 1.12 },
      { id: 'heart-vow', label: '誓約', chance: .09, style: 'b', glow: '255,130,181', hue: 8, speed: 2.4, ringSpeed: 2.59, flashSpeed: 1.73, scale: 1.06, brightness: 1.23, saturate: 1.2 }
    ],
    echo: [
      { id: 'echo-resonance', label: '共鳴', chance: .18, style: 'a', glow: '177,202,255', hue: -8, speed: 3.2, ringSpeed: 3.46, flashSpeed: 2.5, scale: 1.03, brightness: 1.16, saturate: 1.1 },
      { id: 'echo-afterglow', label: '餘音', chance: .09, style: 'b', glow: '150,140,255', hue: 9, speed: 3.7, ringSpeed: 4, flashSpeed: 2.66, scale: .99, brightness: 1.12, saturate: 1.2 }
    ],
    'blue-party': [
      { id: 'blue-party-strobe', label: '炫閃', chance: .18, style: 'a', glow: '110,218,255', hue: -10, speed: 1.65, ringSpeed: 1.78, flashSpeed: 1.29, scale: 1.075, brightness: 1.3, saturate: 1.28 },
      { id: 'blue-party-neon', label: '霓虹', chance: .09, style: 'b', glow: '82,150,255', hue: 13, speed: 2.05, ringSpeed: 2.21, flashSpeed: 1.48, scale: 1.045, brightness: 1.22, saturate: 1.32 }
    ],
    dawn: [
      { id: 'dawn-sunrise', label: '晨金', chance: .18, style: 'a', glow: '255,220,136', hue: 4, speed: 3.45, ringSpeed: 3.73, flashSpeed: 2.69, scale: 1.03, brightness: 1.18, saturate: 1.1 },
      { id: 'dawn-rosy', label: '曦紅', chance: .09, style: 'b', glow: '255,158,112', hue: -10, speed: 2.85, ringSpeed: 3.08, flashSpeed: 2.05, scale: 1.045, brightness: 1.22, saturate: 1.2 }
    ],
    dark: [
      { id: 'dark-abyss', label: '深淵', chance: .16, style: 'a', glow: '116,91,176', hue: -7, speed: 3.8, ringSpeed: 4.1, flashSpeed: 2.96, scale: .975, brightness: 1.07, saturate: 1.12 },
      { id: 'dark-eclipse', label: '蝕影', chance: .08, style: 'b', glow: '162,146,218', hue: 9, speed: 4.1, ringSpeed: 4.43, flashSpeed: 2.95, scale: 1.025, brightness: 1.11, saturate: 1.06 }
    ],
    'pure-spark': [
      { id: 'pure-spark-sacred', label: '聖輝', chance: .15, style: 'a', glow: '255,244,187', hue: 2, speed: 2.25, ringSpeed: 2.43, flashSpeed: 1.76, scale: 1.065, brightness: 1.3, saturate: 1.0 },
      { id: 'pure-spark-nova', label: '星核', chance: .07, style: 'b', glow: '255,216,118', hue: -6, speed: 1.85, ringSpeed: 2, flashSpeed: 1.33, scale: 1.085, brightness: 1.38, saturate: 1.0 }
    ],
    moon: [
      { id: 'moon-full', label: '滿月', chance: .2, style: 'a', glow: '236,242,255', hue: -6, speed: 3.6, ringSpeed: 3.9, flashSpeed: 2.8, scale: 1.03, brightness: 1.18, saturate: 1.04 },
      { id: 'moon-new', label: '新月', chance: .1, style: 'b', glow: '150,165,255', hue: 10, speed: 3.9, ringSpeed: 4.2, flashSpeed: 3.1, scale: 1.02, brightness: 1.08, saturate: 1.12 }
    ],
    phoenix: [
      { id: 'phoenix-rebirth', label: '涅槃', chance: .2, style: 'a', glow: '255,196,92', hue: 9, speed: 2.3, ringSpeed: 2.5, flashSpeed: 1.8, scale: 1.045, brightness: 1.2, saturate: 1.12 },
      { id: 'phoenix-crimson', label: '赤羽', chance: .1, style: 'b', glow: '255,96,120', hue: 4, speed: 2.0, ringSpeed: 2.2, flashSpeed: 1.6, scale: 1.05, brightness: 1.16, saturate: 1.2 }
    ],
    sakura: [
      { id: 'sakura-night', label: '夜櫻', chance: .18, style: 'a', glow: '255,170,210', hue: 8, speed: 3.4, ringSpeed: 3.7, flashSpeed: 2.6, scale: 1.03, brightness: 1.12, saturate: 1.1 },
      { id: 'sakura-haze', label: '春霞', chance: .09, style: 'b', glow: '255,226,240', hue: -6, speed: 3.0, ringSpeed: 3.25, flashSpeed: 2.3, scale: 1.035, brightness: 1.2, saturate: 1.04 }
    ],
    galaxy: [
      { id: 'galaxy-milkyway', label: '銀河', chance: .18, style: 'a', glow: '190,180,255', hue: 7, speed: 3.3, ringSpeed: 3.55, flashSpeed: 2.5, scale: 1.035, brightness: 1.16, saturate: 1.1 },
      { id: 'galaxy-comet', label: '彗尾', chance: .09, style: 'b', glow: '140,200,255', hue: -12, speed: 2.6, ringSpeed: 2.8, flashSpeed: 1.9, scale: 1.045, brightness: 1.2, saturate: 1.14 }
    ],
    aurora: [
      { id: 'aurora-north', label: '北境', chance: .15, style: 'a', glow: '120,255,200', hue: -10, speed: 3.6, ringSpeed: 3.9, flashSpeed: 2.7, scale: 1.03, brightness: 1.16, saturate: 1.08 },
      { id: 'aurora-phantom', label: '幻光', chance: .07, style: 'b', glow: '170,120,255', hue: 14, speed: 3.0, ringSpeed: 3.25, flashSpeed: 2.2, scale: 1.04, brightness: 1.2, saturate: 1.16 }
    ],
    wildfire: [
      { id: 'wildfire-spring', label: '春生', chance: .2, style: 'a', glow: '214,236,120', hue: 8, speed: 2.8, ringSpeed: 3.02, flashSpeed: 2.13, scale: 1.035, brightness: 1.16, saturate: 1.1 },
      { id: 'wildfire-autumn', label: '秋原', chance: .1, style: 'b', glow: '255,150,70', hue: -7, speed: 2.4, ringSpeed: 2.59, flashSpeed: 1.82, scale: 1.035, brightness: 1.18, saturate: 1.18 }
    ],
    wisp: [
      { id: 'wisp-guide', label: '引路', chance: .2, style: 'a', glow: '190,230,255', hue: 16, speed: 3.8, ringSpeed: 4.1, flashSpeed: 2.89, scale: 1.035, brightness: 1.18, saturate: 1.12 },
      { id: 'wisp-swarm', label: '群燐', chance: .1, style: 'b', glow: '190,255,170', hue: -16, speed: 3.1, ringSpeed: 3.35, flashSpeed: 2.36, scale: 1.035, brightness: 1.2, saturate: 1.2 }
    ],
    whirl: [
      { id: 'whirl-dragon', label: '赤蛟', chance: .2, style: 'a', glow: '255,110,90', hue: -8, speed: 2.2, ringSpeed: 2.38, flashSpeed: 1.67, scale: 1.035, brightness: 1.16, saturate: 1.14 },
      { id: 'whirl-twin', label: '雙旋', chance: .1, style: 'b', glow: '255,190,110', hue: 9, speed: 2.6, ringSpeed: 2.81, flashSpeed: 1.98, scale: 1.035, brightness: 1.2, saturate: 1.1 }
    ],
    iron: [
      { id: 'iron-tree', label: '火樹', chance: .18, style: 'a', glow: '255,190,100', hue: -5, speed: 2.2, ringSpeed: 2.38, flashSpeed: 1.67, scale: 1.035, brightness: 1.18, saturate: 1.16 },
      { id: 'iron-silver', label: '銀花', chance: .09, style: 'b', glow: '236,240,255', hue: 0, speed: 2.6, ringSpeed: 2.81, flashSpeed: 1.98, scale: 1.035, brightness: 1.24, saturate: 1, pale: .42 }
    ],
    sparkler: [
      { id: 'sparkler-peony', label: '牡丹', chance: .18, style: 'a', glow: '255,170,160', hue: -10, speed: 3.2, ringSpeed: 3.46, flashSpeed: 2.43, scale: 1.035, brightness: 1.18, saturate: 1.16 },
      { id: 'sparkler-pine', label: '松葉', chance: .09, style: 'b', glow: '255,230,150', hue: 10, speed: 2.6, ringSpeed: 2.81, flashSpeed: 1.98, scale: 1.035, brightness: 1.22, saturate: 1.08 }
    ],
    lotus: [
      { id: 'lotus-karma', label: '業火', chance: .18, style: 'a', glow: '255,110,70', hue: 7, speed: 2.5, ringSpeed: 2.7, flashSpeed: 1.9, scale: 1.035, brightness: 1.18, saturate: 1.14 },
      { id: 'lotus-twin', label: '並蒂', chance: .09, style: 'b', glow: '255,150,190', hue: -14, speed: 3.1, ringSpeed: 3.35, flashSpeed: 2.36, scale: 1.035, brightness: 1.18, saturate: 1.06 }
    ],
    lantern: [
      { id: 'lantern-festival', label: '千燈', chance: .15, style: 'a', glow: '255,205,120', hue: 4, speed: 3.4, ringSpeed: 3.67, flashSpeed: 2.58, scale: 1.035, brightness: 1.18, saturate: 1.1 },
      { id: 'lantern-far', label: '遠行', chance: .07, style: 'b', glow: '255,160,120', hue: -8, speed: 4, ringSpeed: 4.32, flashSpeed: 3.04, scale: 1.035, brightness: 1.14, saturate: 1.14 }
    ],
    // 燧火的變體由伺服器在擦出火時決定（server.js FLINT_VARIANTS），這裡只負責顯示
    flint: [
      { id: 'flint-steel', label: '火鐮', chance: .2, style: 'sparkle', glow: '255,226,150', hue: 6, speed: 2.4, ringSpeed: 2.6, flashSpeed: 1.8, scale: 1.04, brightness: 1.2, saturate: 1.08 },
      { id: 'flint-tinder', label: '火絨', chance: .1, style: 'halo', glow: '255,150,90', hue: -8, speed: 3.4, ringSpeed: 3.7, flashSpeed: 2.6, scale: 1.03, brightness: 1.14, saturate: 1.16 }
    ]
  };

  // 每個變體「怎麼燒」：火的高矮寬窄、快慢、亂流、火星、煙與餘燼，以及各種火自己的特色（themed-fire.js 讀取）。
  // 不是在火上加裝飾，而是同一種火換一種燒法；note 會顯示在火種卡片上。
  const PROFILES = {
    'ember-corona': { note: '火拉得又高又亮，火冠往上竄，不時迸出火星', burn: { height: 1.35, width: 0.8, cool: -0.1, sparks: 4, flicker: 1.25 } },
    'ember-amber': { note: '火燒得低而溫，沉成琥珀色，慢慢飄出餘燼', burn: { height: 0.78, width: 1.25, cool: 0.2, tempo: 0.72, turbulence: 0.55, embers: 7 } },
    'ember-blaze': { note: '火勢猛烈、往兩側翻騰不止，像正午的烈日', burn: { density: 1.6, width: 1.45, height: 1.05, size: 1.15, turbulence: 2.3, flicker: 1.8, sparks: 8, cool: -0.08 } },
    'ember-magma': { note: '火壓得低而厚，像熔岩一陣陣湧動，滴下熔滴、冒出黑煙', burn: { height: 0.62, width: 1.45, size: 1.25, cool: 0.24, pulse: 0.32, pulsePeriod: 2.6, smoke: 9, drips: 3, turbulence: 0.7 } },
    'azure-gale': { note: '風更急，火舌被甩得左右狂舞', burn: { tempo: 1.3, gust: 1.5, turbulence: 1.35 } },
    'azure-comet': { note: '火被拉成細長的一道，火星像流星往上拖曳', burn: { height: 1.4, width: 0.7, gust: 0.6, sparks: 9, turbulence: 0.7 } },
    'azure-cyclone': { note: '火被旋風捲著，忽左忽右地打轉', burn: { gust: 0.8, sway: 0.9, swayPeriod: 1.3, turbulence: 1.6, flicker: 1.5 } },
    'azure-clearsky': { note: '風停了，火筆直而清透地往上燒', burn: { gust: 0.18, tempo: 0.8, turbulence: 0.5, height: 1.1, cool: -0.06 } },
    'dream-moonveil': { note: '火更慢、更寬，像一層垂下的月光帷幕', burn: { tempo: 0.68, width: 1.45, height: 0.85, size: 1.2, cool: 0.1 } },
    'dream-stardust': { note: '餘燼化成滿天星塵，在火的四周閃爍遊走', burn: { embers: 14, emberBlink: true, sparks: 2 } },
    'dream-starlit': { note: '火團升得更高，周圍的餘燼一明一滅', burn: { tempo: 0.85, height: 1.25, embers: 9, emberBlink: true } },
    'dream-drift': { note: '火團輕飄飄地隨氣流左右浮動，比原本更慢', burn: { tempo: 0.6, sway: 0.45, swayPeriod: 5, height: 1.2, size: 0.9 } },
    'forest-moss': { note: '火貼著地面蔓延，像苔蘚一樣又低又密', burn: { height: 0.75, width: 1.35, cool: 0.1, density: 1.2, sprouts: 0.6, embers: 4 } },
    'forest-sprout': { note: '火枝冒得又多又快，像春天一齊抽芽', burn: { sprouts: 1.9, tempo: 1.15, height: 1.1 } },
    'forest-firefly': { note: '林間飄出一閃一閃的螢火蟲餘燼', burn: { tempo: 0.9, fireflies: 1 } },
    'forest-vida': { note: '火枝長得更茂盛、分岔更多', burn: { sprouts: 1.45, density: 1.2, branchWidth: 1.2 } },
    'forest-dew': { note: '清晨的火，安靜清透，火尖凝出會滴落的露珠火光', burn: { cool: -0.06, turbulence: 0.5, tempo: 0.85, drips: 4 } },
    'forest-ancient': { note: '火枝長得慢而粗壯，像百年古樹', burn: { tempo: 0.7, size: 1.2, branchWidth: 1.8, sprouts: 0.75, cool: 0.12 } },
    'spark-drift': { note: '少了劈啪聲，火星化成棉絮般的餘燼慢慢飄走', burn: { pops: 0.4, embers: 12, tempo: 0.85 } },
    'spark-flare': { note: '每一次迸裂都更猛，火星炸得又多又遠', burn: { popPower: 2.2, density: 1.2, flicker: 1.4 } },
    'spark-meteor': { note: '火星劃出長長的弧線，像流星一樣掠過', burn: { meteors: 2.5, pops: 0.7 } },
    'spark-gemini': { note: '火分成左右兩簇，輪流迸出火星', burn: { twin: 0.15, width: 0.75 } },
    'rainbow-prism': { note: '光譜往上爬得更快，火尖迸出彩色火星', burn: { spectrum: 2.2, sparks: 5 } },
    'rainbow-aurora': { note: '火燒得更高，像極光一樣緩緩擺動、色帶慢慢流', burn: { spectrum: 0.5, sway: 0.5, swayPeriod: 4, height: 1.25, tempo: 0.8 } },
    'frost-glacier': { note: '寒氣更重，火被壓低成一片冰河', burn: { mist: 2.4, crystals: 0.5, height: 0.78, width: 1.3, tempo: 0.8 } },
    'frost-snowglint': { note: '冰晶凝結得特別多，閃閃發亮', burn: { crystals: 2.8, height: 1.15, sparks: 3, cool: -0.06 } },
    'thunder-storm': { note: '放電更頻繁，電弧在火上亂竄', burn: { strikes: 2.2, arcs: 1.7, turbulence: 1.4 } },
    'thunder-skybreak': { note: '很久才劈一次，但一劈就是貫穿天空的巨雷', burn: { strikes: 0.6, boltSize: 1.6, arcs: 0.6, height: 1.2 } },
    'tide-seafoam': { note: '浪更高、來得更急，浪頭一道一道捲下來，摔成滿天火珠', burn: { spray: 2.6, waves: 1.25, tempo: 1.15 } },
    'tide-deepsea': { note: '液面漲得更滿，浪又慢又低，亮的火絲在深處靜靜地流', burn: { waves: 0.55, spray: 0.3, tempo: 0.7, cool: 0.15, depth: 0.2, moonlight: 1.7 } },
    'heart-blush': { note: '心跳慢下來，火緣柔柔地搏動，飄出微醺的餘燼', burn: { beat: 0.55, tempo: 0.82, embers: 6 } },
    'heart-vow': { note: '心跳更強更快，每一下都把火往上推', burn: { beat: 1.7, tempo: 1.15, sparks: 4, height: 1.15 } },
    'echo-resonance': { note: '回聲不只三圈，一圈接一圈地共鳴', burn: { rings: 5 } },
    'echo-afterglow': { note: '火環擴散得很慢，餘音久久不散', burn: { ringSpeed: 0.55, ringLife: 1.7, tempo: 0.85 } },
    'blue-party-strobe': { note: '節拍加快，彩屑火花灑得更多', burn: { tempo: 1.3, confetti: 2 } },
    'blue-party-neon': { note: '小火像霓虹燈管一樣又高又穩地跟著節拍亮起', burn: { tempo: 0.85, height: 1.3, turbulence: 0.45, cool: -0.05 } },
    'dawn-sunrise': { note: '浮起來的那滴火更大、更金黃，滴下的火珠也更多', burn: { sunSize: 1.3, spray: 1.8, cool: -0.06 } },
    'dawn-rosy': { note: '日出更慢，整片火海燒得更紅、更旺', burn: { tempo: 0.72, horizon: 2, waves: 1.6, cool: 0.15 } },
    'dark-abyss': { note: '黑火更濃、更沉，像深不見底的深淵', burn: { shadow: 1.6, height: 0.8, tempo: 0.8 } },
    'dark-eclipse': { note: '黑火燒得更高，紫色餘燼飄得到處都是', burn: { shadow: 0.8, height: 1.25, embers: 10, flicker: 1.3 } },
    'pure-spark-sacred': { note: '火心的星芒更大更亮，火焰更安定', burn: { star: 1.45, tempo: 0.85 } },
    'pure-spark-nova': { note: '火心像恆星一樣脈動，每次脈動都噴出火星', burn: { pulse: 0.35, pulsePeriod: 1.6, star: 1.2, sparks: 6, density: 1.2 } },
    'moon-full': { note: '月亮大部分時間都是滿的，火環燒得完整', burn: { fullness: 2.6 } },
    'moon-new': { note: '月亮只盈到一彎細細的月牙，暗面飄著餘燼', burn: { fullness: 0.55, tempo: 0.8, embers: 6 } },
    'phoenix-rebirth': { note: '涅槃來得更頻繁，一次次燒成餘燼又猛然復燃', burn: { tempo: 1.5, sparks: 4 } },
    'phoenix-crimson': { note: '火翼更大、拍得更有力', burn: { wings: 1.5 } },
    'sakura-night': { note: '夜裡的櫻火，風輕，花瓣慢慢地飄', burn: { petals: 0.6, gust: 0.5, tempo: 0.75, cool: 0.1 } },
    'sakura-haze': { note: '風大了，花瓣餘燼一陣陣吹滿整個畫面', burn: { petals: 2.3, gust: 1.4, size: 1.1 } },
    'galaxy-milkyway': { note: '火旋得更慢、更寬，像一整條銀河', burn: { spin: 0.65, funnel: 1.3 } },
    'galaxy-comet': { note: '轉得更快，不時甩出拖著長尾的彗星火', burn: { spin: 1.4, meteors: 1.5 } },
    'aurora-north': { note: '光幕摺得更深，流動緩慢而壯闊', burn: { fold: 1.6, tempo: 0.8 } },
    'flint-steel': { note: '每一次擊打都濺出一大把火星，火被打得又高又亮', burn: { strikePower: 1.9, strikeEvery: 0.7, height: 1.15, density: 0.85, cool: 0.06 } },
    'flint-tinder': { note: '火星落在火絨上慢慢引燃，火燒得低而柔、餘燼不斷', burn: { strikePower: 0.6, tempo: 0.8, height: 0.8, width: 1.3, embers: 8, cool: 0.14 } },
    'wildfire-spring': { note: '火一走過，草就搶著長回來，一輪接著一輪，停不下來', burn: { spread: 1.4, grass: 1.3, spray: 0.7 } },
    'wildfire-autumn': { note: '草又高又乾，火頭竄得更高，火星被風捲得滿天都是', burn: { height: 1.35, spray: 2.4, grass: 1.15 } },
    'wisp-guide': { note: '只剩一盞大的，慢慢飄在前面，像在替人帶路', burn: { wisps: 1, size: 1.6, drift: 0.7 } },
    'wisp-swarm': { note: '分成好幾盞小的，追來追去，手指一靠近就散開', burn: { wisps: 6, size: 0.7, drift: 1.4 } },
    'whirl-dragon': { note: '火柱收得又細又長，轉得更快，像一條往上竄的蛟龍', burn: { spin: 1.4, width: 0.74, height: 1.1 } },
    'whirl-twin': { note: '兩根火柱繞著彼此轉，一前一後，分不開', burn: { columns: 2 } },
    'iron-tree': { note: '一杓接著一杓地潑，前一樹還沒落完，後一樹又開了', burn: { strikes: 1.7 } },
    'iron-silver': { note: '鐵水燒得更白、更燙，炸開是一整片銀色的花', burn: { spray: 1.35, strikes: 0.85 } },
    'sparkler-peony': { note: '火花開得又大又慢，一朵一朵看得清清楚楚', burn: { needles: 0.5, needleSize: 1.3 } },
    'sparkler-pine': { note: '細細密密的松葉火花，像停不下來的掌聲', burn: { needles: 1.7, needleSize: 0.86 } },
    'lotus-karma': { note: '開得更快、更滿，火舌不停從花瓣之間竄出來', burn: { bloom: 1.12, tempo: 1.35, height: 1.08, sparks: 3 } },
    'lotus-twin': { note: '同一窩炭裡開出兩朵，一起開、一起合', burn: { twin: 0.2 } },
    'lantern-festival': { note: '遠遠近近全是燈，一盞一盞往上飄，把山谷照亮', burn: { lamps: 1.6, size: 0.84 } },
    'lantern-far': { note: '燈飄得又高又遠，只剩小小一盞，安靜地亮著', burn: { size: 0.66, tempo: 0.75 } },
    'aurora-phantom': { note: '光幕流動得更快，忽明忽暗像幻影', burn: { tempo: 1.4, flicker: 1.6, phantom: 1 } }
  };
  const OTHERWORLD = { note: '顏色翻轉成互補色，像另一個世界的火', burn: {} };
  // 顏色差異放大，讓變體一眼看得出來（亮度保持在 App 圖示能對得上的範圍）。
  const PALE = new Set(['azure-clearsky', 'frost-snowglint', 'sakura-haze', 'forest-dew', 'dream-drift']);
  for (const choices of Object.values(VARIANTS)) {
    for (const choice of choices) {
      choice.hue = Math.max(-34, Math.min(34, Math.round(choice.hue * 1.9)));
      choice.saturate = choice.pale || (PALE.has(choice.id) ? 0.82 : 0) || Math.round((1 + (choice.saturate - 1) * 1.9) * 100) / 100;
      choice.brightness = 1 + (Math.min(1.3, choice.brightness) - 1) * 0.4; // 火本身已經曝光得夠亮，再提亮只會變成一片白
    }
  }

  for (const [type, choices] of Object.entries(VARIANTS)) {
    const source = choices[0];
    choices.push({
      ...source,
      id: `${type}-otherworld`,
      label: '異界',
      chance: .06,
      style: 'otherworld',
      hue: 0,
      brightness: Math.max(1.05, source.brightness || 1),
      saturate: Math.max(1.12, source.saturate || 1),
      complementary: true
    });
  }


  const profileOf = (id) => {
    if (!id) return null;
    if (PROFILES[id]) return PROFILES[id];
    return /-otherworld$/.test(id) ? OTHERWORLD : null;
  };
  // 給 themed-fire.js 讀取：這個變體的火要怎麼燒
  window.firePassVariantBurn = (id) => profileOf(id)?.burn || null;

  /** 這個變體的顏色濾鏡（和畫面上套用的一樣）。 */
  window.firePassVariantFilter = (id) => {
    const item = Object.values(VARIANTS).flat().find((choice) => choice.id === id);
    if (!item) return 'none';
    return item.complementary ? 'hue-rotate(180deg) saturate(1.14) brightness(1.04)' : `hue-rotate(${item.hue}deg) saturate(${item.saturate}) brightness(${item.brightness})`;
  };
  // 火譜用：每種火有哪些變體
  window.firePassVariants = Object.fromEntries(Object.entries(VARIANTS).map(([type, choices]) => [type, choices.map((choice) => choice.label)]));

  // 變體的顏色用濾鏡轉，火焰與圖示才會一致；異界是整個反相的顏色
  const style = document.createElement('style');
  style.textContent = `
    #ignitionButton[data-flame-variant] #persistentFlameCanvas{filter:hue-rotate(var(--variant-hue)) saturate(var(--variant-saturate)) brightness(var(--variant-brightness))}
    #ignitionButton[data-flame-variant-style="otherworld"] #persistentFlameCanvas{filter:hue-rotate(180deg) saturate(1.14) brightness(1.04)}
  `;
  document.head.appendChild(style);

  const noteNode = document.createElement('p');
  noteNode.id = 'flameVariantNote';
  noteNode.className = 'flame-variant-note';
  noteNode.hidden = true;
  (descriptionNode?.parentElement || card).insertBefore(noteNode, descriptionNode?.nextSibling || null);

  const overlay = document.createElement('span');
  overlay.className = 'flame-variant-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  button.appendChild(overlay);

  function pickVariant(type) {
    const choices = VARIANTS[type];
    if (!choices?.length) return null;
    const roll = Math.random();
    let cursor = 0;
    for (const choice of choices) {
      cursor += choice.chance;
      if (roll <= cursor) return choice;
    }
    return null;
  }

  function findVariant(flame) {
    const choices = VARIANTS[flame?.type];
    if (!choices?.length) return null;
    if (flame.variantId) {
      const direct = choices.find((choice) => choice.id === flame.variantId);
      if (direct) return direct;
    }
    const savedName = String(flame?.displayName || flame?.name || '');
    return choices.find((choice) => savedName.endsWith(`・${choice.label}`)) || null;
  }

  function withVariantMetadata(flame, variant) {
    const currentName = String(flame.name || '無名之火');
    const baseName = currentName.includes('・') ? currentName.split('・')[0] : currentName;
    const displayName = `${baseName}・${variant.label}`;
    return {
      ...flame,
      name: displayName,
      baseType: flame.type,
      variantResolved: true,
      variantVersion: 4,
      variantId: variant.id,
      variantLabel: variant.label,
      variantStyle: variant.style,
      complementaryVariant: Boolean(variant.complementary),
      displayName,
      variantFx: {
        glow: variant.glow,
        hue: `${variant.hue}deg`,
        speed: `${variant.speed}s`,
        ringSpeed: `${variant.ringSpeed}s`,
        flashSpeed: `${variant.flashSpeed}s`,
        scale: variant.scale,
        brightness: variant.brightness,
        saturate: variant.saturate,
        complementary: Boolean(variant.complementary)
      }
    };
  }

  function decorateFlame(flame) {
    if (!flame?.type) return flame;
    const existing = findVariant(flame);
    if (existing) return withVariantMetadata(flame, existing);
    if (flame.variantResolved) return flame;

    const variant = pickVariant(flame.type);
    if (!variant) {
      return {
        ...flame,
        baseType: flame.type,
        variantResolved: true,
        variantVersion: 4,
        variantId: null,
        variantLabel: '',
        displayName: flame.name
      };
    }
    return withVariantMetadata(flame, variant);
  }

  function hydrateFlame(flame) {
    if (!flame?.type) return flame;
    const variant = findVariant(flame);
    return variant ? withVariantMetadata(flame, variant) : flame;
  }

  function clearVariantUi() {
    button.removeAttribute('data-flame-variant');
    button.removeAttribute('data-flame-variant-style');
    button.removeAttribute('data-flame-complementary');
    card.removeAttribute('data-flame-variant');
    card.removeAttribute('data-flame-variant-style');
    card.removeAttribute('data-flame-complementary');
    ['--variant-glow','--variant-hue','--variant-speed','--variant-ring-speed','--variant-flash-speed','--variant-scale','--variant-brightness','--variant-saturate'].forEach((property) => button.style.removeProperty(property));
    card.style.removeProperty('--variant-glow');
    noteNode.hidden = true;
    noteNode.textContent = '';
  }

  function applyVariantUi(rawFlame) {
    const flame = hydrateFlame(rawFlame);
    if (!flame) return;
    if (nameNode) nameNode.textContent = flame.displayName || flame.name || nameNode.textContent;
    if (descriptionNode && flame.description) descriptionNode.textContent = flame.description;
    if (sigilNode && flame.sigil) sigilNode.textContent = flame.sigil;

    if (!flame.variantId) {
      clearVariantUi();
      return;
    }

    const fx = flame.variantFx || {};
    button.dataset.flameVariant = flame.variantId;
    button.dataset.flameVariantStyle = flame.variantStyle || 'a';
    card.dataset.flameVariant = flame.variantId;
    card.dataset.flameVariantStyle = flame.variantStyle || 'a';

    if (flame.complementaryVariant || fx.complementary) {
      button.dataset.flameComplementary = 'true';
      card.dataset.flameComplementary = 'true';
    } else {
      button.removeAttribute('data-flame-complementary');
      card.removeAttribute('data-flame-complementary');
    }

    // 異界把顏色整個翻過去，說明文字與環上的細線也要跟著畫面上看到的顏色
    const glow = flame.variantStyle === 'otherworld' ? 'var(--fire-light-rgb)' : fx.glow || '255,200,120';
    button.style.setProperty('--variant-glow', glow);
    button.style.setProperty('--variant-hue', fx.hue || '0deg');
    button.style.setProperty('--variant-speed', fx.speed || '3s');
    button.style.setProperty('--variant-ring-speed', fx.ringSpeed || fx.speed || '3s');
    button.style.setProperty('--variant-flash-speed', fx.flashSpeed || fx.speed || '2.4s');
    button.style.setProperty('--variant-scale', String(fx.scale || 1));
    button.style.setProperty('--variant-brightness', String(fx.brightness || 1));
    button.style.setProperty('--variant-saturate', String(fx.saturate || 1));
    card.style.setProperty('--variant-glow', glow);
    const profile = profileOf(flame.variantId);
    if (profile?.note) {
      noteNode.replaceChildren();
      const label = document.createElement('b');
      label.textContent = `變體・${flame.variantLabel || ''}`;
      noteNode.append(label, profile.note);
      noteNode.hidden = false;
    } else {
      noteNode.hidden = true;
    }

    if (badge && flame.rarity) {
      badge.hidden = false;
      badge.dataset.rarity = flame.rarity;
      badge.textContent = flame.rarityLabel || badge.textContent;
    }
  }

  // 稍後再套用一次；這中間火熄了、或換了另一把火，就作廢（不然熄掉的火名會自己跑回來）
  let latest = null;
  function applySoon(flame, delays) {
    latest = flame;
    delays.forEach((delay) => setTimeout(() => {
      if (latest === flame && button.classList.contains('lit')) applyVariantUi(flame);
    }, delay));
  }

  function syncPayload(payload) {
    const flame = payload?.state?.current?.flame || payload?.current?.flame || payload?.flame;
    if (!flame) return;
    applySoon(flame, [20, 120, 360]);
  }

  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input?.url || '';
    let nextInit = init;

    if (url.includes('/api/flame') && typeof init.body === 'string') {
      try {
        const body = JSON.parse(init.body);
        if (body.flame && typeof body.flame === 'object') {
          body.flame = decorateFlame(body.flame);
          nextInit = { ...init, body: JSON.stringify(body) };
          applySoon(body.flame, [0, 90, 280]);
        }
      } catch {
        // Leave unrelated requests untouched.
      }
    }

    const response = await originalFetch(input, nextInit);
    response.clone().json().then(syncPayload).catch(() => {});
    return response;
  };

  new MutationObserver(() => {
    if (button.classList.contains('lit')) return;
    latest = null;
    clearVariantUi();
  }).observe(button, { attributes: true, attributeFilter: ['class'] });
})();

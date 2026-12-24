// 火的流體模擬與繪圖（WebGL2，在手機的繪圖晶片上算）。
//
// fluid-fire.js 決定「火從哪裡燒起、往哪裡去」（每種火、每個變體的個性）；這裡負責讓它真的燒起來：
//   1. 火不是一片，是前後四層火舌：每一層有自己的空氣、自己竄自己的，疊在一起才有厚度；
//   2. 火種把熱與速度灑進那一層的空氣場；熱空氣往上浮、推開旁邊的空氣、捲出渦流（不可壓縮流體，每一格都解一次）；
//   3. 熱被氣流帶著走、邊走邊冷卻，冷到一半變成煙；
//   4. 順著氣流抹開一點點（像底片曝光的那一瞬間火還在動），火舌才會柔順、一絲一絲；
//   5. 依疊了幾層、多熱來上色：單單一層是透的深色，層層疊起來才亮到白熱；融合火的兩套顏色分在不同層裡交纏；
//   6. 火星與餘燼也在同一陣氣流裡，真的會被火捲上去；
//   7. 炭床、海面、極光、日出、星盤、月面是火所在的場景。
// 四層一次算完：貼圖的 xyzw 就是由後往前的四層。
// 手機不支援時 create() 回傳 null，畫面會自動改用原本的畫法（themed-fire.js）。
(() => {
  const VEL_RES = 128; // 空氣流動的格數
  const HEAT_RES = 512; // 熱與煙的格數：越細，火舌的摺子越清楚
  const SRC_RES = 256; // 火種
  const SOFT_RES = 128; // 火舌裡外的深淺
  const GLOW_RES = 64; // 光暈
  const SPARK_SIDE = 32; // 火星最多 32×32 顆
  const MAX_SPARKS = SPARK_SIDE * SPARK_SIDE;
  const SMOKE_RES = 256; // 煙
  const MAX_SPLATS = 1800;
  const FLOATS = 8; // x, y, 半徑, 熱, vx, vy, 色（0＝第一把火、1＝第二把火）, 第幾層（0 最後面、3 最前面）

  const VERTEX = `#version 300 es
    precision highp float;
    layout(location = 0) in vec2 aPos;
    out vec2 uv;
    void main() { uv = aPos * .5 + .5; gl_Position = vec4(aPos, 0., 1.); }`;

  const HEAD = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    in vec2 uv;
    out vec4 o;`;

  const NOISE = `
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 37.7)); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
      }
      float fbm(vec2 p) { return vnoise(p) * .56 + vnoise(p * 2.07 + 11.3) * .29 + vnoise(p * 4.31 + 27.1) * .15; }`;

  // 空氣的左右（oU）與上下（oV）各一張，xyzw 是四層
  const HEAD2 = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    in vec2 uv;
    layout(location = 0) out vec4 oU;
    layout(location = 1) out vec4 oV;`;

  // 四層各自獨立的雜訊，一次算完
  const NOISE4 = `
      vec4 hash4(vec2 p) {
        vec4 q = fract(p.xyxy * vec4(.1031, .1030, .0973, .1099));
        q += dot(q, q.wzxy + 33.33);
        return fract((q.xxyz + q.yzzw) * q.zywx);
      }
      vec4 noise4(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(hash4(i), hash4(i + vec2(1., 0.)), f.x), mix(hash4(i + vec2(0., 1.)), hash4(i + vec2(1., 1.)), f.x), f.y);
      }`;

  const COLORS = `
      uniform vec3 uWhite, uLight, uPrimary, uSecondary, uDark;
      vec3 ramp(float t) {
        // 暗的地方多留一點次色：淡黃、淡藍的火直接變暗會像泥土色
        vec3 c = mix(uDark, uSecondary, smoothstep(.02, .2, t));
        c = mix(c, uPrimary, smoothstep(.23, .56, t));
        c = mix(c, uLight, smoothstep(.52, .83, t));
        return mix(c, uWhite, smoothstep(.78, 1., t));
      }`;

  // 融合火的第二套顏色（白熱、亮、主、次、暗）
  const COLORS2 = `
      uniform vec3 uTwo[5];
      vec3 ramp2(float t) {
        vec3 c = mix(uTwo[4], uTwo[3], smoothstep(.02, .2, t));
        c = mix(c, uTwo[2], smoothstep(.23, .56, t));
        c = mix(c, uTwo[1], smoothstep(.52, .83, t));
        return mix(c, uTwo[0], smoothstep(.78, 1., t));
      }`;

  // 場景共用：p 是以火環中心為原點、火環半徑為 1 的座標（y 向上）
  const SCENE = `${HEAD}
      uniform float uTime, uSpan, uShow;
      ${NOISE}
      ${COLORS}
      float stars(vec2 p, float density) {
        vec2 g = p * density, i = floor(g), f = fract(g) - .5;
        float h = hash(i);
        vec2 at = (hash2(i + 5.) - .5) * .7;
        float size = .02 + .05 * hash(i + 9.);
        return step(.72, h) * smoothstep(size, 0., length(f - at)) * (.45 + .55 * sin(uTime * (1. + 3. * hash(i + 3.)) + h * 40.));
      }
      void finish(vec3 c, float a, vec2 p) {
        float mask = smoothstep(1., .965, length(p)) * uShow;
        c += (hash(gl_FragCoord.xy + fract(uTime)) - .5) / 255.;
        // 邊緣往裡暗下去，像從火環望進去
        c *= mix(.35, 1., smoothstep(1., .72, length(p)));
        o = vec4(max(c, 0.) * mask, a * mask);
      }`;

  // 液態的火：火絲順著流動的方向拉長、打結、又鬆開；亮的地方白熱，絲與絲之間暗下去。
  // q：x 是沿著液面走的方向、y 是往深處；d 是離表面多深；heat 是整體多熱
  const MOLTEN = `
      ${COLORS2}
      uniform float uDuo;
      float side;
      // 比一般的火濃：暗的地方不是變灰，是沉成更深、更飽和的顏色
      vec3 rich(vec3 white, vec3 light, vec3 main, vec3 low, float t) {
        low /= max(max(low.r, low.g), max(low.b, .01));
        vec3 deep = low * low;
        vec3 c = mix(deep * low * .5, deep, smoothstep(0., .26, t));
        c = mix(c, mix(low, main, .35), smoothstep(.2, .5, t));
        c = mix(c, main, smoothstep(.44, .7, t));
        c = mix(c, light, smoothstep(.66, .88, t));
        return mix(c, white, smoothstep(.86, 1., t));
      }
      vec3 hot(float t) {
        vec3 c = rich(uWhite, uLight, uPrimary, uSecondary, t);
        return uDuo > 0. ? mix(c, rich(uTwo[0], uTwo[1], uTwo[2], uTwo[3], t), side) : c;
      }
      float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
      vec3 molten(vec2 q, float d, float heat) {
        float t = uTime * .22;
        vec2 a = vec2(fbm(q * vec2(.9, .8) + vec2(t, 3.1)), fbm(q * vec2(.9, .8) + vec2(5.2, -t * .8))) - .5;
        vec2 b = q + a * vec2(2.6, 3.4) + vec2(-t * .5, t * .3);
        vec2 e = b + (vec2(vnoise(b * 1.7 + t), vnoise(b * 1.7 + 8.3 - t)) - .5) * vec2(.9, 1.1);
        float f = fbm(e * vec2(.62, 1.15)), g = fbm(e * vec2(1.5, 3.1) + 4.7);
        side = smoothstep(.42, .58, a.x * .8 + f); // 融合火：兩種顏色像油和水，纏在一起卻不混
        float strand = pow(max(0., 1. - abs(f - .5) * 4.6), 2.2);
        float hair = pow(max(0., 1. - abs(g - .5) * 4.2), 2.6);
        float deep = exp(-d * 1.15);
        float glow = heat * (.05 + .54 * strand + .32 * hair * (.25 + strand) + .24 * smoothstep(.5, .8, f)) * (.26 + .92 * deep);
        return hot(clamp(.03 + glow * .92, 0., 1.)) * (.16 + 1.5 * glow * (.75 + .4 * glow));
      }`;

  const SHADERS = {
    // 空氣：被自己帶著走、熱的往上浮、順著火種的方向流
    velocity: `${HEAD2}
      uniform sampler2D uU, uV, uHeat, uSmoke, uSrc, uSrcU, uSrcV;
      uniform vec2 uUp, uWind;
      uniform float uDt, uLift, uDamp, uDrive, uSmokeLift, uFloor, uTime, uWild, uStiff, uStretch;
      uniform vec2 uDraft; // 火堆自己抽上來的風：強度、寬度
      uniform vec4 uLean; // 每一層抽風的中心偏多少
      ${NOISE4}
      // 轉個角度、再推歪一點：格子狀的雜訊會讓火的邊緣長出一排整齊的倒刺
      vec4 swirlField(vec2 p) {
        p = mat2(.8, .6, -.6, .8) * p;
        p += (noise4(p * .47 + 5.).xy - .5) * vec2(1.9, -1.4);
        return noise4(p) + .42 * noise4(p * 1.93 + 17.);
      }
      uniform vec4 uPoke[3];
      uniform vec3 uPokeR;
      void main() {
        vec4 u0 = texture(uU, uv), v0 = texture(uV, uv), U, V;
        #define CARRY(C) { vec2 p = uv - uDt * vec2(u0.C, v0.C); U.C = texture(uU, p).C; V.C = texture(uV, p).C; }
        CARRY(x) CARRY(y) CARRY(z) CARRY(w)
        // 橫向的阻力大一點：真的火是立體的，不會像平面的煙那樣左右亂倒
        U *= exp(-(uDamp + uStiff) * uDt);
        V *= exp(-uDamp * uDt);
        vec4 T = texture(uHeat, uv);
        vec4 lift = (uLift * T + uSmokeLift * texture(uSmoke, uv).r) * uDt, blown = min(T * 2.5, 1.) * uDt;
        U += uUp.x * lift + uWind.x * blown;
        V += uUp.y * lift + uWind.y * blown;
        // 周圍空氣的亂流：把火撕成一片片火舌
        // （跟著火一起往上走，不然火經過時會被切成一格一格的鋸齒）
        vec2 q = vec2(uv.x * 7., uv.y * 5.5 - uTime * (2.3 + uDraft.x * 3.2));
        vec4 n0 = swirlField(q), stir = uWild * min(T * 3., 1.) * uDt / .12;
        U += (swirlField(q + vec2(0., .12)) - n0) * stir;
        V += (n0 - swirlField(q + vec2(.12, 0.))) * stir;
        // 火堆會抽風：整柱空氣一起往上走，火舌才會拉長，不會捲成一朵香菇
        // （手機傾斜時，風也跟著往真正的上方抽）
        vec4 off = (uv.x - .5 - uLean - (uv.y - .27) * uUp.x / max(uUp.y, .4)) / uDraft.y;
        // 越往上抽得越快：火舌一路被拉長、拉細，尖端才會是尖的
        float pull = uDraft.x * smoothstep(uFloor, uFloor + .12, uv.y) * (1. + uStretch * max(0., uv.y - uFloor));
        vec4 more = max(vec4(0.), pull * exp(-off * off) - U * uUp.x - V * uUp.y) * (1. - exp(-5. * uDt));
        U += uUp.x * more;
        V += uUp.y * more;
        vec4 hot = texture(uSrc, uv), per = 1. / max(hot, 1e-4), follow = 1. - exp(-hot * uDrive * uDt);
        U = mix(U, texture(uSrcU, uv) * per, follow);
        V = mix(V, texture(uSrcV, uv) * per, follow);
        vec2 d0 = (uv - uPoke[0].xy) / max(uPokeR.x, 1e-3);
        vec2 d1 = (uv - uPoke[1].xy) / max(uPokeR.y, 1e-3);
        vec2 d2 = (uv - uPoke[2].xy) / max(uPokeR.z, 1e-3);
        vec2 poke = uPoke[0].zw * exp(-dot(d0, d0)) + uPoke[1].zw * exp(-dot(d1, d1)) + uPoke[2].zw * exp(-dot(d2, d2));
        U += poke.x * vec4(.8, .92, 1.04, 1.16); // 越前面的火舌越容易被撥動
        V += poke.y * vec4(.8, .92, 1.04, 1.16);
        U *= smoothstep(0., .05, uv.x) * smoothstep(0., .05, 1. - uv.x);
        V *= smoothstep(0., .03, uv.y);
        // 地面：冷的寒氣流到地上會往兩旁散開
        if (uFloor > 0. && uv.y < uFloor) V = max(V, 0.);
        oU = clamp(U, -4., 4.);
        oV = clamp(V, -4., 4.);
      }`,
    curl: `${HEAD}
      uniform sampler2D uU, uV;
      uniform vec2 uTexel;
      void main() {
        vec2 dx = vec2(uTexel.x, 0.), dy = vec2(0., uTexel.y);
        o = .5 * (texture(uV, uv + dx) - texture(uV, uv - dx) - texture(uU, uv + dy) + texture(uU, uv - dy)) / uTexel.x;
      }`,
    // 渦流：把格子磨掉的小漩渦補回來，火舌才會捲
    vorticity: `${HEAD2}
      uniform sampler2D uU, uV, uCurl;
      uniform vec2 uTexel;
      uniform float uDt, uSwirl, uEven;
      void main() {
        vec2 dx = vec2(uTexel.x, 0.), dy = vec2(0., uTexel.y);
        vec4 nx = abs(texture(uCurl, uv + dx)) - abs(texture(uCurl, uv - dx));
        vec4 ny = abs(texture(uCurl, uv + dy)) - abs(texture(uCurl, uv - dy));
        vec4 push = clamp(texture(uCurl, uv), -60., 60.) * uSwirl * uTexel.x * uDt / (sqrt(nx * nx + ny * ny) + uEven); // uEven：很弱的渦流不必補，不然會抖出一格一格的橫紋
        oU = texture(uU, uv) + ny * push;
        oV = texture(uV, uv) - nx * push;
      }`,
    divergence: `${HEAD}
      uniform sampler2D uU, uV, uSrc;
      uniform vec2 uTexel;
      uniform float uExpand;
      void main() {
        vec2 dx = vec2(uTexel.x, 0.), dy = vec2(0., uTexel.y);
        // 燃燒會膨脹：火種所在的地方把空氣往外推
        o = .5 * (texture(uU, uv + dx) - texture(uU, uv - dx) + texture(uV, uv + dy) - texture(uV, uv - dy))
          - (1. - exp(-texture(uSrc, uv))) * uExpand * uTexel.x;
      }`,
    pressure: `${HEAD}
      uniform sampler2D uPrs, uDiv;
      uniform vec2 uTexel;
      void main() {
        vec2 dx = vec2(uTexel.x, 0.), dy = vec2(0., uTexel.y);
        o = (texture(uPrs, uv - dx) + texture(uPrs, uv + dx) + texture(uPrs, uv - dy) + texture(uPrs, uv + dy) - texture(uDiv, uv)) * .25;
      }`,
    project: `${HEAD2}
      uniform sampler2D uPrs, uU, uV;
      uniform vec2 uTexel;
      void main() {
        vec2 dx = vec2(uTexel.x, 0.), dy = vec2(0., uTexel.y);
        oU = texture(uU, uv) - texture(uPrs, uv + dx) + texture(uPrs, uv - dx);
        oV = texture(uV, uv) - texture(uPrs, uv + dy) + texture(uPrs, uv - dy);
      }`,
    fade: `${HEAD}
      uniform sampler2D uPrs;
      void main() { o = texture(uPrs, uv) * .8; }`,
    // 熱：被空氣帶著走、冷卻；新的熱從火種慢慢點著
    heat: `${HEAD}
      uniform sampler2D uU, uV, uHeat, uSrc;
      uniform float uDt, uCool, uCoolK, uCatch, uBaseY, uSpan, uRes, uTime, uMottle, uCrisp, uFiber;
      ${NOISE4}
      // 銳利的取樣（Catmull-Rom）：熱每一格都要被搬一次，用一般的內插會越搬越糊，火就像果凍
      vec4 carry(vec2 p) {
        vec2 at = p * uRes, tc = floor(at - .5) + .5, f = at - tc;
        vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
        vec2 w = w1 + w2, t0 = (tc - 1.) / uRes, t1 = (tc + w2 / w) / uRes, t3 = (tc + 2.) / uRes;
        vec4 m = texture(uHeat, t1), a = texture(uHeat, vec2(t0.x, t1.y)), b = texture(uHeat, vec2(t3.x, t1.y)), d = texture(uHeat, vec2(t1.x, t0.y)), e = texture(uHeat, vec2(t1.x, t3.y));
        vec4 c = (a * w0.x + m * w.x + b * w3.x) * w.y + d * w.x * w0.y + e * w.x * w3.y;
        c /= (w0.x + w.x + w3.x) * w.y + w.x * (w0.y + w3.y);
        // 不能超出附近的範圍，否則邊緣會抖
        return clamp(c, min(m, min(min(a, b), min(d, e))), max(m, max(max(a, b), max(d, e))));
      }
      void main() {
        vec4 u = texture(uU, uv), v = texture(uV, uv), T, s1, s2, s3 = texture(uSrc, uv);
        // 大半個畫面都沒有火：先看一眼，沒有熱會流過來就不必細算
        #define PEEK(C) texture(uHeat, uv - uDt * vec2(u.C, v.C)).C
        if (dot(s3, vec4(1.)) < 1e-4 && PEEK(x) + PEEK(y) + PEEK(z) + PEEK(w) < 1e-3) { o = vec4(0.); return; }
        #define CARRY(C) { vec2 from = uv - uDt * vec2(u.C, v.C); T.C = mix(texture(uHeat, from).C, carry(from).C, uCrisp); s1.C = texture(uSrc, mix(from, uv, .3333)).C; s2.C = texture(uSrc, mix(from, uv, .6667)).C; }
        CARRY(x) CARRY(y) CARRY(z) CARRY(w)
        // 竄得太高的火尖冷得快，不會頂到畫布邊
        float high = smoothstep(1.15, 1.75, (uv.y - uBaseY) * uSpan);
        // 冷熱不均：混到冷空氣的地方先暗下來，火裡才有一條條的紋理與破洞
        vec2 q = vec2(uv.x * 15., uv.y * 8. - uTime * 4.6);
        // （再怎麼樣都要冷一點，小於零的話空中會憑空自己燒起來）
        vec4 cold = max(vec4(.18), 1. + uMottle * (noise4(q) * 1.3 + noise4(q * 2.3 + 9.) * .9 - 1.1));
        T = max(vec4(0.), T - uDt * (uCool * (1. + 6. * high) + uCoolK * T * T) * cold);
        // 燃料不是均勻的：火根有的地方冒得多、有的地方少，被氣流一拉就成了一絲一絲往上的紋理
        vec4 fuel = mix(vec4(1.), noise4(vec2(uv.x * 34. + sin(uTime * .7) * 1.5, uv.y * 7. - uTime * 2.6)) * 1.25 + noise4(vec2(uv.x * 83., uv.y * 15. - uTime * 5.)) * .75 - .12, uFiber);
        s1 *= fuel; s2 *= fuel; s3 *= fuel;
        // 沿著這一步走過的路，分三小步點著（只看終點的話，火裡會留下一圈圈的紋路）
        float rate = 1. - exp(-uDt * uCatch / 3.);
        T += max(vec4(0.), 1. - exp(-s1) - T) * rate;
        T += max(vec4(0.), 1. - exp(-s2) - T) * rate;
        T += max(vec4(0.), 1. - exp(-s3) - T) * rate;
        vec2 e = smoothstep(vec2(0.), vec2(.04), uv) * smoothstep(vec2(0.), vec2(.04), 1. - uv);
        o = T * mix(.9, 1., e.x * e.y);
      }`,
    // 融合火：每一層各是哪一把火的顏色，跟著那一層的氣流走
    tint: `${HEAD}
      uniform sampler2D uU, uV, uHeat, uTint, uSrc, uSrcT;
      uniform float uDt, uCatch;
      void main() {
        // 和熱一樣，沿著走過的路分三小步沾上顏色，不然兩種顏色之間會有一條一條的橫紋
        vec4 u = texture(uU, uv), v = texture(uV, uv), t, hot = texture(uSrc, uv), dye = texture(uSrcT, uv);
        #define CARRY(C) { vec2 from = uv - uDt * vec2(u.C, v.C), a = mix(from, uv, .3333), b = mix(from, uv, .6667); t.C = texture(uTint, from).C; hot.C += texture(uSrc, a).C + texture(uSrc, b).C; dye.C += texture(uSrcT, a).C + texture(uSrcT, b).C; }
        CARRY(x) CARRY(y) CARRY(z) CARRY(w)
        vec4 fresh = (1. - exp(-hot * .3333)) * (1. - exp(-uDt * uCatch)) * 5. / (texture(uHeat, uv) + .05);
        o = mix(t, dye / max(hot, 1e-4), clamp(fresh, 0., 1.) * step(1e-4, hot));
      }`,
    // 煙：四層的火一起冒，跟著平均的氣流慢慢散開
    smoke: `${HEAD}
      uniform sampler2D uU, uV, uHeat, uSmoke;
      uniform vec2 uFall; // 寒氣：比空氣重，往下沉（y）、碰到地面往兩旁流（x）
      uniform float uDt, uSoot, uSmokeFade, uFloor;
      void main() {
        vec4 T = texture(uHeat, uv);
        vec4 share = (T + .02) / dot(T + .02, vec4(1.));
        vec2 flow = vec2(dot(texture(uU, uv), share), dot(texture(uV, uv), share));
        float hot = 1. - smoothstep(.3, .6, max(max(T.x, T.y), max(T.z, T.w)));
        float gone = uSmokeFade, born0 = 1.;
        if (uFall.y > 0.) {
          float high = uv.y - uFloor, wide = abs(uv.x - .5);
          vec2 sink = vec2(sign(uv.x - .5) * uFall.x * smoothstep(.17, .03, high), -uFall.y * smoothstep(-.02, .17, high));
          flow = mix(flow, sink + flow * vec2(.35, 0.), hot * .92);
          gone += 9. * smoothstep(.15, .25, wide) + 3. * smoothstep(.05, 0., high); // 流到火環邊、沉到底就散了
          born0 = smoothstep(.42, .12, high);
        }
        float smoke = texture(uSmoke, uv - uDt * flow).r * exp(-uDt * gone);
        vec4 born = smoothstep(vec4(.015), vec4(.1), T) * (1. - smoothstep(vec4(.12), vec4(.3), T));
        smoke += uDt * uSoot * min(1., dot(born, vec4(1.))) * hot * born0;
        vec2 e = smoothstep(vec2(0.), vec2(.04), uv) * smoothstep(vec2(0.), vec2(.04), 1. - uv);
        o = vec4(min(smoke, 1.6) * mix(.9, 1., e.x * e.y), 0., 0., 1.);
      }`,
    // 柔順：順著每一層的氣流前後抹開一點點，像快門打開的那一瞬間火還在往上走
    silk: `${HEAD}
      uniform sampler2D uU, uV, uHeat;
      uniform float uStreak, uLimit;
      void main() {
        vec4 u = texture(uU, uv) * uStreak, v = texture(uV, uv) * uStreak, c = texture(uHeat, uv) * .4;
        vec4 most = uLimit / max(sqrt(u * u + v * v), vec4(uLimit)) * vec4(1.35, 1.1, .9, .6); // 衝得再快也不要糊成一片；後面的柔、前面的清楚
        u *= most; v *= most;
        #define ALONG(C) { vec2 d = vec2(u.C, v.C); c.C += (texture(uHeat, uv - d).C + texture(uHeat, uv + d).C) * .3; }
        ALONG(x) ALONG(y) ALONG(z) ALONG(w)
        o = c;
      }`,
    copy: `${HEAD}
      uniform sampler2D uTex;
      void main() { o = texture(uTex, uv); }`,
    blur: `${HEAD}
      uniform sampler2D uTex;
      uniform vec2 uStep;
      void main() {
        vec4 c = texture(uTex, uv) * .204;
        c += (texture(uTex, uv + uStep * 1.4) + texture(uTex, uv - uStep * 1.4)) * .304;
        c += (texture(uTex, uv + uStep * 3.3) + texture(uTex, uv - uStep * 3.3)) * .094;
        o = c;
      }`,
    // 火身：四層火舌由後往前疊起來，依溫度與疊了幾層上色
    flame: `${HEAD}
      uniform sampler2D uHeat, uGlow, uHaze, uSmoke, uTint;
      uniform vec3 uRootColor;
      uniform float uDuo;
      uniform float uTime, uSpan, uPixels, uDetail, uGlowGain, uSmokeGain, uExposure, uBaseY, uHueSpeed, uHueScale, uFill, uSkin, uRoot, uRootGain, uStrand, uMist, uVeil, uAura;
      uniform vec2 uShift; // 手機傾斜時前後層錯開多少
      uniform vec2 uThick; // 單獨一層有多亮、被別層包著時多亮
      uniform vec2 uShade; // 底光、熱光
      uniform vec3 uTone; // 曝光、飽和、總亮度
      uniform vec4 uDepth; // 四層各自的亮度（由後往前）
      uniform int uMode; // 0 一般、1 黑火、2 虹焰
      ${NOISE}
      ${NOISE4}
      ${COLORS}
      ${COLORS2}
      // 圓滑的光譜：相鄰的顏色互相滲過去，沒有生硬的色帶
      vec3 spectrum(float h) { return .5 + .5 * cos(6.28318 * (h - vec3(0., .33, .67))); }
      void main() {
        vec4 far = texture(uGlow, uv), wide = texture(uHaze, uv);
        float glow = dot(far, vec4(.42)), haze = dot(wide, vec4(.42)) * smoothstep(1.27, .6, length(uv - .5) * uSpan); // 餘光留在火環裡，不要照出畫布的方角
        vec2 e = smoothstep(vec2(0.), vec2(.07), uv) * smoothstep(vec2(0.), vec2(.07), 1. - uv);
        float fade = e.x * e.y, fog = texture(uSmoke, uv).r;
        vec3 smokeColor = mix(vec3(.2, .185, .205), uSecondary, .12 + glow * .5) * (.5 + glow * 1.6);
        smokeColor = mix(smokeColor, mix(uPrimary, uLight, .6) * (.34 + glow * .9), uMist) * uSmokeGain; // 寒氣
        float dither = (hash(gl_FragCoord.xy + fract(uTime)) - .5) / 255.; // 抖色：避免暗部一圈圈的色帶
        if (glow < .0015 && uMode != 2 && uDuo < .5) {
          // 附近沒有火：只有餘光和煙，不必細算
          vec3 c = uPrimary * (glow * .6 + haze * uAura) * uGlowGain + smokeColor * fog;
          o = vec4(max(c + dither, 0.) * fade, clamp(fog * uSmokeGain * .7, 0., 1.) * fade);
          return;
        }
        // 往上流的細碎亂流：補上格子解析不到的細紋（四層各推各的）
        float up = clamp((uv.y - uBaseY) * 2.2, 0., 1.);
        vec2 q = vec2(uv.x * 11., uv.y * 6.5 - uTime * 2.1);
        vec4 w = (noise4(q) * .66 + noise4(q * 2.07 + 11.3) * .34 - .5) * uDetail * (.25 + up);
        vec4 T;
        T.x = texture(uHeat, uv - uShift * 1.5 + w.xy).x;
        T.y = texture(uHeat, uv - uShift * .5 + w.yz).y;
        T.z = texture(uHeat, uv + uShift * .5 + w.zw).z;
        T.w = texture(uHeat, uv + uShift * 1.5 + w.wx).w;
        vec4 gx = dFdx(T), gy = dFdy(T);
        vec4 skin = clamp(sqrt(gx * gx + gy * gy) * uPixels * .0085, 0., 1.);
        // 細絲：火裡一縷縷往上的明暗
        vec4 strand = noise4(vec2(uv.x * 26., uv.y * 5.5 - uTime * 3.1)) * .62 + noise4(vec2(uv.x * 57., uv.y * 11. - uTime * 6.)) * .38;
        T *= 1. - uStrand * .5 + uStrand * strand;
        T *= 1. - .92 * smoothstep(1.3, 1.75, (uv.y - uBaseY) * uSpan); // 竄出火環太高的碎火淡掉
        // 火根：剛從炭裡冒出來的地方比較透
        float side = (uv.x - .5) * uSpan, heap = uBaseY + (.02 - side * side * .16) / uSpan; // 炭堆中間高、兩旁低
        float root = uRoot > 0. ? smoothstep(heap - .02, heap + uRoot * .8, uv.y) : 1.;
        T *= mix(.22, 1., root);
        vec4 body = smoothstep(vec4(.02), vec4(.24), T);
        vec4 two = uDuo * smoothstep(vec4(.3), vec4(.7), texture(uTint, uv));
        float share = dot(wide, two) / max(dot(wide, vec4(1.)), 1e-3);
        vec3 main1 = mix(uPrimary, uTwo[2], share);
        vec3 color = vec3(0.);
        float cover = 0.;
        if (uMode == 1) {
          // 黑火：一層層吞掉光的黑紗，只有燃燒的邊緣透出光；前面的紗蓋住後面的
          for (int i = 0; i < 4; i++) {
            float t = T[i], a = smoothstep(.05, .22, t) * .93;
            float rim = pow(skin[i], .8) * smoothstep(.03, .16, t), inner = smoothstep(.3, .8, t);
            vec3 c = mix(uSecondary, uPrimary, smoothstep(.05, .35, t)) * rim * (3. - 1.3 * inner);
            c += uLight * pow(rim, 2.2) * 1.9 * (1. - .7 * inner) + uSecondary * .1 * strand[i] * inner;
            c = mix(c, ramp2(t) * rim * 1.4, two[i]);
            color = color * (1. - a) + c * uDepth[i];
            cover = cover + a * (1. - cover);
          }
          color += main1 * (glow * .6 + haze * uAura) * uGlowGain * (1. - cover);
        } else {
          float crowd = dot(body, vec4(1.));
          float open = 1.; // 前面的火舌稍微擋住後面的，才分得出前後
          for (int i = 3; i >= 0; i--) {
            float t = T[i], b = body[i];
            float level = clamp(t * uExposure * mix(uThick.x, uThick.y, clamp((crowd - b) / 2.2, 0., 1.)), 0., 1.);
            vec3 c = mix(ramp(level), ramp2(level), two[i]);
            if (uMode == 2) {
              vec3 band = spectrum((uv.y - uBaseY) * uHueScale - uTime * uHueSpeed + float(i) * .035 + t * .06);
              c = mix(band * (.55 + .6 * level), mix(band, vec3(1.), .82), smoothstep(.55, 1., level));
            }
            float light = b * ((uShade.x + uShade.y * level * level) * uFill + skin[i] * uSkin);
            color += c * light * uDepth[i] * open;
            open *= 1. - uVeil * b;
            cover = cover + b * (.22 + .5 * t) * min(uFill, 1.) * (1. - cover);
          }
          // 像底片曝光：疊得越厚越往白熱靠，不會整塊死在同一個顏色
          color = 1. - exp(-color * uTone.x);
          color = max(mix(vec3(dot(color, vec3(.3, .59, .11))), color, uTone.y), 0.) * uTone.z; // 曝光會讓顏色變淡，補回來
          float solid = min(crowd, 1.);
          color += uRootColor * (1. - smoothstep(uBaseY, uBaseY + .13, uv.y)) * (dot(skin * body, vec4(.4)) + solid * .2) * uRootGain;
          vec3 halo = uMode == 2 ? spectrum((uv.y - uBaseY) * uHueScale - uTime * uHueSpeed) * .75 : main1;
          color += halo * (glow * .6 + haze * uAura) * uGlowGain * (1. - solid * .6);
        }
        float fire = min(dot(body, vec4(1.)), 1.);
        float smoke = fog * (1. - fire);
        color += smokeColor * smoke + dither;
        cover = max(cover, smoke * uSmokeGain * .7);
        o = vec4(max(color, 0.) * fade, clamp(cover, 0., 1.) * fade);
      }`,
    // 沖印：把疊好的底片輸出到畫布。光暈的顏色比透明度亮，直接輸出時各家瀏覽器疊起來會不一樣，這裡補齊透明度
    finish: `${HEAD}
      uniform sampler2D uTex;
      void main() {
        vec4 c = texture(uTex, uv);
        c.rgb = min(c.rgb, 1.);
        o = vec4(c.rgb, clamp(max(c.a, max(c.r, max(c.g, c.b))), 0., 1.));
      }`,
    // 炭床：火環底下盛著一堆炭。燒過的木炭會裂成一格一格，火從裂縫裡透出來；頂面積一層灰。
    // 火越旺越紅，火熄了慢慢冷成灰
    bed: `${HEAD}
      uniform float uTime, uBaseY, uSpan, uEmber, uShow, uFire, uCold, uDuo, uTurn;
      ${NOISE}
      ${COLORS}
      ${COLORS2}
      float side = 0.; // 融合火：這裡映著哪一把火（和鐵環上的光同一邊）
      vec3 heatColor(float t) { return side > 0. ? mix(ramp(t), ramp2(t), side) : ramp(t); }
      const float CELL = 5.;
      const float SQUASH = 1.42; // 從斜上方看，壓扁
      // 一層炭：遮罩、編號；q 是炭塊自己的座標（x 順著木紋）、n 是切面的方向
      vec2 coal(vec2 p, vec2 shift, float drop, out vec2 q, out vec2 n) {
        vec2 g = vec2(p.x, p.y * SQUASH) * CELL + shift;
        vec2 ip = floor(g), fp = fract(g);
        float near = 9.;
        vec2 id = vec2(0.), to = vec2(0.);
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 c = vec2(float(x), float(y));
          vec2 r = c + .5 + (hash2(ip + c + shift) - .5) * .6 - fp;
          float d = dot(r, r);
          if (d < near) { near = d; id = ip + c; to = r; }
        }
        float h = hash(id + shift + 3.);
        vec2 at = (g + to - shift) / CELL;
        at.y /= SQUASH;
        // 中間高、兩旁低的一堆
        float keep = step(at.y, .05 - drop - at.x * at.x * .16 + (h - .5) * .05);
        float turn = (h - .5) * 2.6 + (hash(id + 21.) < .3 ? 1.5 : 0.);
        mat2 m = mat2(cos(turn), -sin(turn), sin(turn), cos(turn));
        q = m * -to / (.55 + .1 * h);
        q.x *= .78 + .3 * hash(id + 7.);
        // 八個面的木炭塊：離哪一面近，就朝那一面傾
        vec4 s = vec4(q.x * .86, q.y * 1.1, dot(q, vec2(.62, .8)), dot(q, vec2(.72, -.68)));
        vec4 k = abs(s);
        float side = max(max(k.x, k.y), max(k.z, k.w));
        vec2 dir = side == k.x ? vec2(sign(s.x), 0.) : side == k.y ? vec2(0., sign(s.y)) : side == k.z ? vec2(.62, .8) * sign(s.z) : vec2(.72, -.68) * sign(s.w);
        vec2 tilt = (hash2(id + 13.) - .5) * .7;
        n = (mix(tilt, dir * 1.15, smoothstep(.5, .62, side)) * m); // 轉回畫面的方向
        float rough = vnoise(q * 3.1 + h * 40.) * .6 + vnoise(q * 9. + h * 17.) * .4;
        return vec2(smoothstep(1., .95, side + (rough - .5) * .3) * keep, h);
      }
      vec3 shade(vec2 p, float id, vec2 q, vec2 slope, float ember, float middle) {
        float grain = vnoise(vec2(q.x * 2.4 + id * 31., q.y * 15.)), fine = vnoise(vec2(q.x * 9., q.y * 34.) + id * 53.);
        // 燒裂的格子：順著木紋長、橫著短
        vec2 w = q * vec2(2.3, 3.5) + (vec2(vnoise(q * 2.7 + id * 11.), vnoise(q * 2.7 + id * 19. + 4.)) - .5) * 1.1 + id * 7.;
        float row = floor(w.y);
        w.x += hash(vec2(row, floor(id * 97.)));
        vec2 f = fract(w), gap = min(f, 1. - f) / vec2(2.3, 3.5);
        float slit = min(gap.x, gap.y), block = hash(vec2(floor(w.x), row) + id);
        float open = smoothstep(.35, .75, vnoise(q * 1.7 + id * 23.) + .25 * vnoise(q * 6. + id * 5.)); // 不是每一道都裂開
        float crack = smoothstep(.034, .006, slit) * (.25 + .75 * open);
        vec3 n = normalize(vec3(slope + (vec2(fine, grain) - .5) * .5 + (vec2(block, fract(block * 7.)) - .5) * .35, .8));
        vec3 sun = normalize(vec3(-p.x * 1.3, .95, .55)); // 光從上方的火打下來
        float key = max(dot(n, sun), 0.);
        float shine = pow(max(dot(n, normalize(sun + vec3(0., 0., 1.))), 0.), 22.);
        float dust = fbm(p * 13. + id * 9.) * .65 + fine * .35;
        float ash = smoothstep(.1, .62, n.y) * smoothstep(.44, .72, dust) * mix(.28, 1., uCold) * (1. - crack);
        vec3 stone = mix(vec3(.034, .03, .033) * (.55 + .9 * grain) * (.75 + .5 * block), vec3(.27, .255, .26), ash * .6) * (1. - .75 * crack);
        vec3 glowing = mix(mix(uPrimary, uLight, .3), mix(uTwo[2], uTwo[1], .3), side) * uFire * (1.5 + 3.3 * middle);
        vec3 color = stone * (.2 + .75 * key) * (1. + 1.1 * uCold) + stone * glowing * key * 1.9;
        color += glowing * shine * .05 * (.4 + grain) * (1. - ash);
        // 火在炭裡慢慢走：有的地方亮、有的地方暗
        float walk = fbm(p * 7. + vec2(id * 9., -uTime * .11));
        float spot = smoothstep(.4, .74, walk + ember * .2);
        float under = smoothstep(.3, -.8, slope.y);
        float slitHot = crack * (.1 + .62 * spot + .22 * under);
        float faceHot = (spot * spot * (.16 + .5 * grain) + under * .18) * (1. - ash * .7);
        float hot = min(ember * (slitHot + faceHot), .68);
        return color + heatColor(.06 + .82 * hot) * pow(hot, 1.15) * 1.9;
      }
      void main() {
        vec2 p = (uv - vec2(.5, uBaseY)) * uSpan;
        float ring = length(p - vec2(0., .6));
        if (p.y > .16 || ring > 1.) { o = vec4(0.); return; }
        side = uDuo * smoothstep(-.34, .34, -p.x * cos(uTurn) + (vnoise(p * 4. + 3.) - .5) * .3);
        float middle = exp(-p.x * p.x * 4.2);
        // 每塊炭各自忽明忽暗
        float wide = uEmber * (.34 + .8 * middle);
        vec2 qa, na, qb, nb, q0, n0;
        vec2 a = coal(p, vec2(3.7, 11.2), .035, qa, na), b = coal(p, vec2(0.), 0., qb, nb);
        float breathA = .35 + .65 * vnoise(vec2(a.y * 40., uTime * (.4 + .5 * a.y)));
        float breathB = .35 + .65 * vnoise(vec2(b.y * 40. + 7., uTime * (.35 + .5 * b.y)));
        // 最底下：炭與炭之間透出來的火光
        float fill = smoothstep(.0, -.05, p.y + p.x * p.x * .16);
        float deep = wide * (.4 + .8 * fbm(vec2(p.x * 7., p.y * 9. - uTime * .22)));
        vec3 color = vec3(.012, .009, .011) + heatColor(.08 + .5 * deep) * pow(deep, 1.3) * 1.25;
        if (b.x < .99) { // 被上層蓋住的就不必算
          if (a.x > .01) color = mix(color, shade(p, a.y, qa, na, wide * breathA, middle) * .72, a.x);
          color *= 1. - .55 * coal(p + vec2(.014, .034), vec2(0.), 0., q0, n0).x; // 上層炭壓在下層上的影子
        }
        if (b.x > .01) color = mix(color, shade(p, b.y, qb, nb, wide * breathB, middle), b.x);
        float cover = max(max(a.x, b.x), fill);
        color *= mix(.12, 1., smoothstep(-.4, -.1, p.y)) * smoothstep(1., .93, ring);
        o = vec4(max(color, 0.), 1.) * cover * smoothstep(1., .985, ring) * uShow;
      }`,
    // 潮汐：一整盆液態的火。液面的高低由 fluid-fire.js 算好（96 點），浪頭往前傾、捲下來；火珠靠近液面就會融進去
    sea: `${SCENE}
      ${MOLTEN}
      uniform vec4 uSurf[24], uDrop[14];
      uniform vec4 uFlow; // 平均液面、液面傾斜、漂了多遠、浪頭往前傾多少
      uniform float uFlood;
      float at(int i) { i = clamp(i, 0, 95); return uSurf[i >> 2][i & 3]; }
      float surf(float x) {
        float f = clamp((x + 1.05) * 45.238, 0., 95.);
        int i = int(f);
        f -= float(i);
        float a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
        return b + .5 * f * (c - a + f * (2. * a - 5. * b + 4. * c - d + f * (3. * (b - c) + d - a)));
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        float wall = 1. - length(p);
        if (wall < -.01) { o = vec4(0.); return; }
        float ca = cos(uFlow.y), sa = sin(uFlow.y);
        p = mat2(ca, sa, -sa, ca) * p; // 手機傾斜時，液面還是平的
        float level = uFlow.x;
        float climb = .035 * exp(-max(wall, 0.) * 22.); // 貼著鐵環的地方，液體會往上爬一點
        float q = max(0., p.y - level - .05);
        float x = p.x - .3 * (1. - exp(-uFlow.w * q * q * (1. + 1.6 * q) / .3));
        float h = surf(x) + climb;
        float slope = (surf(x + .012) - surf(x - .012)) / .024;
        float s = (p.y - h) / sqrt(1. + .8 * slope * slope);
        float body = s;
        if (p.y > level - .2) for (int i = 0; i < 14; i++) if (uDrop[i].z > 0.) s = smin(s, length(p - uDrop[i].xy) - uDrop[i].z, .055);
        float drops = smoothstep(.0, .03, body - s);
        // 浪的大樣子（抹平一點），火絲跟著它彎
        float broad = (surf(x - .2) + surf(x - .1) + surf(x) + surf(x + .1) + surf(x + .2)) * .2;

        // 空氣：被下面的火照亮
        vec3 c = uDark * .05 + hot(.1) * exp(-max(s, 0.) * 3.) * (.16 + .3 * uFlood);
        // 後面那一道液面
        float hb = level + .07 + climb + (surf(p.x * .8 + .16) - level) * .5 + .012 * sin(p.x * 9. - uTime * 1.7);
        float back = hb - p.y;
        if (back > -.03 && s > -.02) {
          vec3 skin = molten(vec2(p.x * 1.6 - uFlow.z * 1.2, back * 22.), .1, .75);
          c = mix(c, skin * .8, smoothstep(-.004, .008, back));
          c += hot(.72) * exp(-abs(back) * 60.) * .4;
        }
        if (s < .03) {
          float d = max(-s, 0.);
          float D = max(d, (broad - p.y) * .8);
          float high = clamp((broad - level) * 3.4, 0., 1.);
          vec3 fire = molten(vec2(x * 1.25 - uFlow.z, (broad - p.y) * 3.3), D, .98 + .22 * uFlood + .5 * high * exp(-D * 3.));
          // 浪薄的地方整個燒透
          fire += hot(.5) * high * exp(-d * 7.) * .6;
          fire = mix(fire, hot(.74) * 1.15, drops);
          c = mix(c, fire, smoothstep(.004, -.004, s));
          c += hot(.93) * exp(-abs(s) * 52.) * (.42 + .6 * high); // 燒著的表面
          c += hot(.55) * exp(-max(wall, 0.) * 26.) * .3 * smoothstep(.0, -.02, s); // 鐵環邊的反光
        }
        finish(c, 1., (uv - .5) * uSpan);
      }`,
    // 極光：光幕是一條會摺的緞帶，摺起來的地方最亮
    aurora: `${SCENE}
      uniform float uFold, uGain;
      float curtain(float s, float l) {
        float a = s * 6.2831;
        return (s * 2. - 1.) * 1.55 + uFold * (.25 * sin(a * 1.25 + uTime * .31 + l * 2.1) + .12 * sin(a * 2.9 - uTime * .46 + l * 1.3));
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        vec3 c = mix(uDark * .2, vec3(.004, .006, .018), smoothstep(-.7, .7, p.y));
        c += vec3(.85, .92, 1.) * stars(p, 12.) * .8 + vec3(.7, .8, 1.) * stars(p + 3.3, 21.) * .35;
        vec3 low = mix(uPrimary, vec3(.45, 1., .62), .35), mid = uPrimary, high = mix(uDark, vec3(1., .34, .78), .34);
        vec3 sky = vec3(0.);
        for (int L = 0; L < 3; L++) {
          float l = float(L);
          for (int i = 0; i < 34; i++) {
            float s = (float(i) + .5) / 34.;
            float x = curtain(s, l);
            float slope = (curtain(s + .004, l) - x) / .004;
            float width = clamp(abs(slope) / 34. * .95, .012, .12);
            float d = (p.x - x) / width;
            if (d * d > 9.) continue;
            float sl = s + (p.x - x) / (abs(slope) < .5 ? (slope < 0. ? -.5 : .5) : slope);
            float a = sl * 6.2831;
            float base = -.42 + l * .27 + .15 * sin(a * .85 + uTime * .2 + l * 1.7) + .06 * sin(a * 2.3 - uTime * .34);
            float ray = .3 + .7 * vnoise(vec2(sl * 64. + l * 9., uTime * .55));
            ray *= .5 + .8 * vnoise(vec2(sl * 13. - uTime * .22, l * 5. + uTime * .12));
            float tall = .5 + .55 * vnoise(vec2(sl * 7. + 3., uTime * .16 + l * 4.));
            float v = (p.y - base) / tall;
            float body = smoothstep(-.035, .045, v) * exp(-max(v, 0.) * 2.3);
            vec3 tint = mix(low, mid, smoothstep(0., .3, v));
            tint = mix(tint, high, smoothstep(.28, 1.05, v));
            tint += uLight * exp(-pow(v / .05, 2.)) * .55;
            // 摺起來（slope 小）的地方光疊在一起
            float dense = clamp(3. / (abs(slope) + .5), .75, 2.6);
            sky += tint * body * ray * dense * exp(-d * d) * (1. - l * .27);
          }
        }
        c += sky * uGain * 1.05;
        // 遠山與雪地：給光一個尺度
        float ridge = -.58 + .1 * fbm(vec2(p.x * 2.1 + 4., 1.)) + .03 * vnoise(vec2(p.x * 11., 3.));
        float land = smoothstep(.006, -.006, p.y - ridge);
        float snow = exp(-(ridge - p.y) * 7.);
        c = mix(c, vec3(.008, .012, .022) + (low * .16 * snow + mid * .05) * uGain * (.5 + .8 * fbm(vec2(p.x * 8., p.y * 26.))), land);
        finish(c, 1., p);
      }`,
    // 破曉：一片熔化的火海，太陽是從裡面浮起來的一大滴火。離開液面時拉出一條頸子，斷開以後還會抖
    sun: `${SCENE}
      ${MOLTEN}
      uniform vec4 uSurf[24], uDrop[14];
      uniform vec4 uFlow; // 平均液面、液面傾斜、漂了多遠、（沒用到）
      uniform vec4 uSun; // 中心 x, y、半徑、拉長多少
      uniform vec4 uShake; // 抖動：兩瓣、三瓣、轉到哪裡、還黏著多少
      uniform float uRise;
      float at(int i) { i = clamp(i, 0, 95); return uSurf[i >> 2][i & 3]; }
      float surf(float x) {
        float f = clamp((x + 1.05) * 45.238, 0., 95.);
        int i = int(f);
        f -= float(i);
        float a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2);
        return b + .5 * f * (c - a + f * (2. * a - 5. * b + 4. * c - d + f * (3. * (b - c) + d - a)));
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        float wall = 1. - length(p);
        if (wall < -.01) { o = vec4(0.); return; }
        float ca = cos(uFlow.y), sa = sin(uFlow.y);
        p = mat2(ca, sa, -sa, ca) * p;
        float climb = .035 * exp(-max(wall, 0.) * 22.);
        float h = surf(p.x) + climb;
        float slope = (surf(p.x + .012) - surf(p.x - .012)) / .024;
        float sea = (p.y - h) / sqrt(1. + slope * slope);
        // 太陽：一滴火，會抖、會被拉長
        vec2 v = p - uSun.xy;
        vec2 e = vec2(v.x * (1. + .5 * uSun.w), v.y / (1. + uSun.w));
        float ang = atan(e.x, -e.y);
        float r = uSun.z * (1. + uShake.x * cos(ang * 2.) + uShake.y * cos(ang * 3. + 1.));
        float d0 = length(e);
        float ball = d0 - r;
        float round_ = ball;
        for (int i = 0; i < 14; i++) if (uDrop[i].z > 0.) ball = smin(ball, length(p - uDrop[i].xy) - uDrop[i].z, .05);
        float drops = smoothstep(.0, .025, round_ - ball); // 滴下來的小火珠：整顆都是亮的
        float s = smin(sea, ball, .02 + .26 * uShake.w);
        float who = smoothstep(-.05, .05, sea - ball) * smoothstep(-.05, .07, p.y - h); // 1 是太陽、0 是火海（還在底下的部分只是一團光）

        // 天：被火照亮的熱氣，越靠近太陽越亮；光芒從太陽裡往外流
        float far = max(length(v) - uSun.z, 0.);
        vec3 c = uDark * (.05 + .1 * uRise) * exp(-max(sea, 0.) * 1.1);
        c += hot(.2) * exp(-far * (4.4 - 1.6 * uRise)) * (.2 + .5 * uRise);
        c += hot(.5) * exp(-far * 11.) * (.2 + .34 * uRise);
        c += hot(.24) * exp(-max(sea, 0.) * 9.) * .3;
        vec2 way = v / max(length(v), .001); // 用方向當座標，繞一圈才不會有接縫
        way += vec2(-way.y, way.x) * sin(far * 4. - uTime * .5) * .05;
        float ray = pow(vnoise(way * 3.4 + vec2(uTime * .09, 4.)), 2.4) + .8 * pow(vnoise(way * 8.5 + vec2(9., -uTime * .16)), 3.);
        c += hot(.4) * ray * exp(-far * 2.5) * uRise * smoothstep(.0, .12, far) * .55;

        // 後面那一道液面
        float back = h + .055 + .012 * sin(p.x * 8. + uTime * .9) - p.y;
        if (back > -.03 && s > -.02) {
          float lane = exp(-pow((p.x - uSun.x) / (.2 + uSun.z * .5), 2.)) * uRise;
          vec3 skin = molten(vec2(p.x * 1.4 - uFlow.z * 1.2, back * 24.), .1, .7 + .7 * lane);
          c = mix(c, skin * (.8 + .5 * lane), smoothstep(-.004, .008, back) * (1. - who));
          c += hot(.74) * exp(-abs(back) * 60.) * (.35 + .6 * lane) * (1. - who);
        }
        if (s < .03) {
          float d = max(-s, 0.);
          vec3 fire = vec3(0.);
          if (who < .99) {
            // 太陽正下方的火海最亮：光順著液面流下來
            float lane = exp(-pow((p.x - uSun.x) / (.16 + d * .5 + uSun.z * .4), 2.)) * (.25 + .75 * uRise) + .8 * exp(-pow(length(v) / (uSun.z * 1.1), 2.));
            fire = molten(vec2(p.x * 1.25 - uFlow.z, (h - p.y) * -3.), max(h - p.y, 0.), .86 + .75 * lane) * (.85 + .5 * lane);
          }
          if (who > .01) {
            // 把火絲包在一顆球上，看起來才是一滴，不是一張圓紙片
            vec2 n = e / max(r, .02);
            float z = sqrt(max(0., 1. - dot(n, n)));
            vec2 wrap = vec2(atan(n.x, z + .25) * 1.25 + uShake.z, n.y * 1.3 - uTime * .1);
            vec3 drop = molten(wrap, (1. - z) * .5, 1.15 + .35 * z) * .85;
            drop += hot(.2 + .2 * z + .06 * uRise) * (.42 + .42 * z); // 整滴都是熱的，中心最亮
            fire = mix(fire, mix(drop, hot(.78) * 1.15, drops), who);
          }
          c = mix(c, fire, smoothstep(.004, -.004, s));
          c += hot(.93) * exp(-abs(s) * 50.) * (.5 + .4 * who);
          c += hot(.55) * exp(-max(wall, 0.) * 26.) * .3 * smoothstep(.0, -.02, s);
        }
        finish(c, 1., (uv - .5) * uSpan);
      }`,
    // 草地：一根一根的草被風壓彎。火線經過的地方燒成一截亮著的草梗，暗成灰，再長回來（燎原火）；
    // 沒有火線的時候就是一片被火映著的蘆葦（幽燐火、線香花火）
    field: `${SCENE}
      uniform vec4 uFire; // 從哪裡燒起、點著幾秒、往右的初速、加速度
      uniform vec4 uGrass; // 草有多高、風、往左的速度、多久燒一輪（0 是不燒）
      uniform vec4 uLamp[4]; // 光：x、y、多亮、照多遠
      uniform float uMoonlight;
      /** 這個位置燒過多久（秒）；還沒燒到就是上一輪留下來的。 */
      float burnt(float x) {
        if (uGrass.w <= 0.) return 99.;
        float d = x - uFire.x;
        float t = d > 0. ? (sqrt(uFire.z * uFire.z + 2. * uFire.w * d) - uFire.z) / uFire.w : -d / uGrass.z;
        float b = uFire.y - t;
        return b > 0. ? b : b + uGrass.w;
      }
      vec3 light(vec2 p, float near) {
        vec3 sum = vec3(0.);
        for (int i = 0; i < 4; i++) if (uLamp[i].z > 0.) {
          float r = length((p - uLamp[i].xy) * vec2(1., near)) / uLamp[i].w;
          sum += mix(uSecondary, uPrimary, exp(-r * 2.)) * uLamp[i].z * exp(-r * 1.7);
        }
        return sum;
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        vec3 c = mix(uDark * .16, vec3(.006, .006, .013), smoothstep(-.6, .7, p.y));
        c += vec3(.85, .88, 1.) * stars(p, 12.) * .3 * smoothstep(-.1, .5, p.y);
        c += light(vec2(p.x * .8, p.y), .7) * .2; // 火把低空映亮，草的影子才看得出來
        // 地平線上的遠草
        float far = -.40 + .03 * fbm(vec2(p.x * 7., 2.)) + .02 * vnoise(vec2(p.x * 40., 5.));
        c = mix(c, uDark * .1 + light(vec2(p.x, -.4), 1.) * .1, smoothstep(.004, -.004, p.y - far));
        for (int L = 0; L < 4; L++) {
          float f = float(L), base = -.47 - .115 * f, scale = .62 + .24 * f, cell = .034 * scale;
          float soil = base + .02 * vnoise(vec2(p.x * 9., f * 3.));
          float bs = burnt(p.x);
          // 土：燒過的地方留著一點一點的餘燼
          vec3 ground = uDark * .07 + light(vec2(p.x, base), 1.) * .07;
          float speck = vnoise(vec2(p.x * 46., p.y * 60. + f * 7.));
          ground += mix(uSecondary, uPrimary, .3) * smoothstep(.62, .85, speck) * exp(-bs * .9) * 1.3 * step(bs, 90.);
          c = mix(c, ground, smoothstep(.004, -.004, p.y - soil));
          float gx = p.x / cell;
          for (int j = -3; j <= 3; j++) {
            float id = floor(gx) + float(j);
            float h1 = hash(vec2(id, f * 7. + 1.3)), h2 = hash(vec2(id + 9., f * 5. + 2.7)), h3 = hash(vec2(id * 1.7, f + 4.1));
            float bx = (id + .5 + (h1 - .5) * 1.1) * cell;
            float b = burnt(bx);
            float grow = smoothstep(uGrass.w * .52, uGrass.w * .86, b + h3 * .35);
            float stub = .12 + .14 * h3;
            float left = b > 90. ? 1. : mix(mix(1., stub, smoothstep(0., .3, b)), 1., grow);
            float tall = uGrass.x * scale * (.5 + .8 * h2) * left;
            float u = (p.y - base + .02) / tall;
            if (u < 0. || u > 1.) continue;
            float bend = uGrass.y * (.45 + .8 * vnoise(vec2(bx * 1.7 - uTime * 1.5 * sign(uGrass.y + .001), f))) + (h1 - .5) * .7;
            float xb = bx + bend * tall * u * u * .62;
            float w = cell * .2 * (1. - u * .95) + .0012;
            float m = smoothstep(w + .0035, w - .0015, abs(p.x - xb));
            if (m <= 0.) continue;
            vec3 blade = uDark * .12 + light(vec2(xb, p.y), 1.) * (.2 + 1.05 * u * u) * (.5 + .7 * h2);
            blade += mix(vec3(.34, .42, .5), uSecondary, .25) * uMoonlight * (.03 + .12 * u) * (.4 + h3);
            if (b < 90.) {
              float glow = exp(-b * 1.5) * (1. - grow);
              blade = mix(blade, ramp(clamp(.95 - b * .5, .1, 1.)) * (.25 + 1.5 * glow), clamp(glow * 1.6, 0., 1.) * smoothstep(.0, .06, b));
            }
            c = mix(c, blade, m);
          }
        }
        finish(c, 1., p);
      }`,
    // 紅蓮：一瓣一瓣的火。花瓣怎麼張開由 fluid-fire.js 算好（由後往前排），這裡只負責讓每一瓣像薄薄的火
    lotus: `${SCENE}
      ${COLORS2}
      uniform vec4 uPetal[26], uShape[26]; // 根的位置、角度、長；寬、彎、前後、編號
      uniform vec4 uHeart; // 花心：x、y、多亮、有幾瓣
      uniform float uDuo;
      vec3 rose(float t, float side) {
        vec3 low = mix(uSecondary, uTwo[3], side), main = mix(uPrimary, uTwo[2], side), light = mix(uLight, uTwo[1], side);
        low /= max(max(low.r, low.g), max(low.b, .01));
        vec3 deep = low * low;
        vec3 c = mix(deep * low * .3, deep * .85, smoothstep(0., .26, t));
        c = mix(c, low, smoothstep(.2, .5, t));
        c = mix(c, main * vec3(1., 1.02, .72), smoothstep(.44, .72, t)); // 熱的地方偏金，才像火、不像染了色的花
        return mix(c, light, smoothstep(.74, 1.05, t));
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        float r = length(p - uHeart.xy);
        vec3 c = uDark * .05 + rose(.12, 0.) * (exp(-r * 2.2) * .16 + exp(-r * 5.) * .2) * uHeart.z;
        float count = uHeart.w;
        for (int i = 0; i < 26; i++) {
          if (float(i) >= count) break;
          vec4 a = uPetal[i], b = uShape[i];
          vec2 d = p - a.xy, axis = vec2(sin(a.z), cos(a.z));
          float t = dot(d, axis) / a.w;
          if (t < 0. || t > 1.) continue;
          float v = d.x * axis.y - d.y * axis.x;
          v -= b.y * a.w * t * t * (1.6 - 1.2 * t);
          float w = b.x * 2.05 * pow(t + .02, .62) * pow(1. - t, .62);
          float n = v / max(w, .002);
          if (abs(n) > 1.) continue;
          // 火絲從花托流向花瓣的尖端
          float side = uDuo * step(.5, fract(b.w * .5));
          float flow = uTime * .42;
          float strand = 1. - abs(2. * fbm(vec2(n * 1.7 + b.w * 5.3, t * 2.1 - flow)) - 1.);
          float hair = vnoise(vec2(n * 7. + b.w * 3.1, t * 1.7 - flow * 1.5));
          float rim = pow(abs(n), 5.);
          float near = .5 + .5 * b.z; // 1 最前面
          float heat = mix(1.02, .34, smoothstep(0., .7, t)) * (.34 + .95 * pow(strand, 2.4) + .42 * hair * hair) + .36 * rim * smoothstep(.05, .5, t) + .5 * smoothstep(.7, 1., t) * (.6 + .6 * strand);
          heat *= (.62 + .38 * near) * uHeart.z;
          // 花瓣是凹的：中間沉下去一點，前面那一瓣投下影子
          vec3 fire = rose(clamp(heat, 0., 1.1), side) * (.2 + 1.05 * heat) * (.78 + .22 * abs(n));
          float cover = smoothstep(1., .9, abs(n)) * smoothstep(0., .05, t) * smoothstep(1., .985, t);
          c = mix(c * (1. - .35 * smoothstep(1.25, .8, abs(n)) * cover), fire, cover * .93);
        }
        c += rose(.95, .5) * exp(-r * 9.) * .55 * uHeart.z;
        finish(c, 1., p);
      }`,
    // 夜空與天燈：一盞裡面點著火的紙燈，遠遠近近還有別人放的
    sky: `${SCENE}
      ${COLORS2}
      uniform vec4 uLantern; // 中心 x、y、大小、歪多少
      uniform vec4 uPaper; // 火現在多亮、鼓起來多少、火在燈裡的高度、遠處有多少盞
      uniform float uDuo;
      vec3 warm(float t, float side) {
        vec3 low = mix(uSecondary, uTwo[3], side * uDuo), main = mix(uPrimary, uTwo[2], side * uDuo);
        vec3 deep = low * low * vec3(.95, .75, .7);
        vec3 c = mix(deep * .4, deep, smoothstep(0., .22, t));
        c = mix(c, low, smoothstep(.18, .48, t));
        c = mix(c, main, smoothstep(.42, .75, t));
        return mix(c, mix(uLight, uWhite, .4), smoothstep(.72, 1.05, t));
      }
      float width(float v) { return (.60 + .40 * smoothstep(0., .62, v)) * pow(max(1. - pow(max(v - .58, 0.) / .42, 2.6), 0.), .5); }
      /** 一盞燈：q 是燈自己的座標（高 0～1、寬 -1～1 左右）。 */
      vec4 lantern(vec2 q, float glow, float detail, float side) {
        float w = width(q.y) * .47;
        float edge = (abs(q.x) - w);
        float cover = smoothstep(.02, -.02, edge / detail) * smoothstep(-.012, .012, q.y) * smoothstep(1.012, .985, q.y);
        if (cover <= 0.) return vec4(0.);
        float n = clamp(q.x / max(w, .01), -1., 1.);
        float z = sqrt(max(0., 1. - n * n));
        vec2 d = vec2(q.x * 1.25, q.y - uPaper.z);
        float lit = exp(-dot(d, d) * 5.5) * 1.05 + exp(-length(d) * 2.1) * .42;
        lit *= glow * (.62 + .38 * z);
        // 四片紙黏起來的接縫，和紙的摺痕
        float turn = asin(n) * .6366;
        float seam = exp(-pow((abs(turn) - .52) * 24., 2.));
        float crease = fbm(vec2(turn * 5. + 2., q.y * 7.)) * .55 + vnoise(vec2(turn * 17., q.y * 23.)) * .2;
        float t = lit * (.78 + .55 * crease) * (1. - .34 * seam);
        vec3 c = warm(clamp(t * .92, 0., 1.05), side) * (.1 + 1.12 * t);
        c += warm(.35, side) * exp(-abs(edge) * 34.) * .22 * glow; // 紙的邊
        c += warm(.9, side) * exp(-abs(q.y - .012) * 90.) * .5 * glow; // 底下那一圈竹框
        return vec4(c, cover);
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        vec2 at = uLantern.xy;
        vec3 c = mix(vec3(.062, .046, .112), vec3(.008, .010, .032), smoothstep(-.7, .75, p.y));
        c += vec3(.9, .92, 1.) * (stars(p, 11.) * .8 + stars(p + 3.7, 19.) * .5) * smoothstep(-.5, .1, p.y);
        c += warm(.3, .5) * exp(-length(p - at) * 2.3) * .2 * uPaper.x;
        // 遠處的燈：越遠越小、越慢
        for (int i = 0; i < 13; i++) {
          float f = float(i), h = hash(vec2(f, 3.1)), g = hash(vec2(f * 1.7, 8.3));
          if (f >= uPaper.w) break;
          float near = .25 + .75 * fract(f * .618 + .2);
          float size = .045 + .12 * near * near;
          float y = fract(g + uTime * (.012 + .022 * near)) * 2.5 - 1.25;
          float x = (h * 2. - 1.) * .95 + .05 * sin(uTime * .3 + f * 2.) * near;
          vec2 q = (p - vec2(x, y)) / size;
          float r = length(q - vec2(0., .4));
          float blink = .75 + .25 * sin(uTime * (3. + h * 4.) + f * 9.);
          c += warm(.4, h) * exp(-r * 1.3) * .22 * near * blink;
          if (abs(q.x) < .7 && q.y > -.1 && q.y < 1.1) {
            float w = width(clamp(q.y, 0., 1.)) * .47;
            float m = smoothstep(.1, -.1, abs(q.x) - w) * smoothstep(-.05, .08, q.y) * smoothstep(1.06, .9, q.y);
            float lit = exp(-pow(length(vec2(q.x, q.y - .16)), 2.) * 2.6);
            c = mix(c, warm(.3 + .6 * lit, h) * (.35 + .9 * lit) * blink * (.45 + .55 * near), m);
          }
        }
        // 山，和山裡的幾盞燈火
        float ridge = -.60 + .16 * fbm(vec2(p.x * 1.6 + 2., 1.)) + .02 * vnoise(vec2(p.x * 24., 3.));
        float back = -.50 + .2 * fbm(vec2(p.x * 1.1 + 7., 4.));
        c = mix(c, vec3(.030, .027, .062) + warm(.2, .5) * .05 * uPaper.x * exp(-abs(p.x - at.x) * 2.), smoothstep(.006, -.006, p.y - back));
        c = mix(c, vec3(.012, .011, .026) + warm(.22, .5) * exp(-(ridge - p.y) * 9.) * .1 * uPaper.x * exp(-abs(p.x - at.x) * 1.6), smoothstep(.005, -.005, p.y - ridge));
        vec2 cell = floor(p * vec2(26., 30.)), e = fract(p * vec2(26., 30.)) - .5;
        float home = step(.93, hash(cell + 2.)) * smoothstep(-.06, -.1, p.y - ridge) * smoothstep(-.34, -.2, p.y - ridge);
        c += warm(.7, 0.) * home * smoothstep(.22, .05, length(e)) * .5;
        // 手上這一盞
        vec2 q = p - at;
        float ca = cos(uLantern.w), sa = sin(uLantern.w);
        q = mat2(ca, sa, -sa, ca) * q;
        q = vec2(q.x / (uLantern.z * (.55 + .45 * uPaper.y)), q.y / uLantern.z + .46);
        float side = .5 + .5 * sin(q.x * 3. + q.y * 5. - uTime * .7);
        vec4 body = lantern(q, uPaper.x, 1.2, side);
        c = mix(c, body.rgb, body.a);
        c += warm(.45, side) * exp(-max(length((q - vec2(0., .42)) * vec2(1.05, .9)) - .42, 0.) * 6.5) * .17 * uPaper.x * (1. - body.a);
        finish(c, 1., p);
      }`,
    // 純正星火：一盞安靜的火，映在一片靜水上。火是一層薄薄的殼，火絲繞著它慢慢轉；外面披著幾層紗，火心有一顆星
    star: `${SCENE}
      ${COLORS2}
      uniform vec4 uBody; // 火根的高度、火有多高、多寬、火尖偏多少
      uniform vec4 uStar; // 星的高度（火身的幾成）、多大、多亮、水面的高度
      uniform vec4 uVeil; // 紗有多開、火絲多明顯、整體多亮、暈
      uniform float uDuo;
      vec3 tone(float t, float side) {
        // 深金 → 金 → 淡金 → 白：暗的地方濃，不會發綠、發灰
        vec3 low = uDuo > 0. ? mix(uSecondary, uTwo[3], side) : uSecondary;
        vec3 main = uDuo > 0. ? mix(uPrimary, uTwo[2], side) : uPrimary;
        vec3 deep = low * low * vec3(1., .82, .7);
        vec3 c = mix(deep * .55, deep, smoothstep(0., .2, t));
        c = mix(c, low, smoothstep(.16, .5, t));
        c = mix(c, main, smoothstep(.45, .78, t));
        return mix(c, vec3(1., .995, .97), smoothstep(.72, 1., t));
      }
      float axis(float u) { return uBody.w * u * u + .010 * sin(u * 5. - uTime * 1.9) * u; }
      float wide(float u) { return 1.86 * pow(u, .62) * pow(max(1. - u, 0.), .98); }
      /** 火身的光（預乘）。 */
      vec3 flame(vec2 p) {
        vec3 sum = vec3(0.);
        for (int k = 4; k >= 0; k--) {
          float f = float(k);
          float grow = 1. + f * uVeil.x;
          float u = (p.y - uBody.x + .016 * f) / (uBody.y * (1. + .075 * f));
          if (u <= 0. || u >= 1.) continue;
          float w = uBody.z * wide(u) * grow + .004;
          float n = (p.x - axis(u)) / w;
          float soft = smoothstep(1., k == 0 ? .55 : .8, abs(n));
          if (soft <= 0.) continue;
          n = clamp(n, -.999, .999);
          float turn = asin(n), spin = k % 2 == 0 ? 1. : -1.;
          // 薄殼：從側面看過去，邊緣疊得厚、中間透；越往上越實
          float hollow = k == 0 ? mix(.9, .1, smoothstep(.08, .5, u)) : .93 - .02 * f;
          float path = sqrt(1. - n * n) - sqrt(max(0., hollow * hollow - n * n));
          // 火絲：順著火殼往上流，慢慢繞著軸轉
          float th = turn * 1.5 + spin * (u * 2.4 + uTime * .15) + f * 2.3;
          float strand = 1. - abs(2. * fbm(vec2(th * 2.1, u * 1.7 - uTime * .22)) - 1.);
          float hair = vnoise(vec2(th * 9., u * 1.3 - uTime * .4));
          float silk = mix(1., .34 + 1.0 * pow(strand, 3.5) + .55 * hair * hair, uVeil.y);
          float side = .5 + .5 * sin(turn * 1.2 + spin * (u * 4.2 + uTime * .5)); // 融合火：兩色的絲繞在一起
          if (k == 0) {
            float body = smoothstep(.0, .36, u) * (1. - .5 * smoothstep(.7, 1., u));
            float heart = exp(-n * n * 5.5) * smoothstep(.14, .4, u) * (1. - smoothstep(.45, .95, u));
            float t = (.12 + .5 * path * silk) * body + .5 * heart * (.7 + .3 * silk);
            vec3 fire = tone(clamp(.1 + t, 0., 1.), side) * (.12 + 1.05 * t) * body;
            // 火根：還沒燒完全的地方是透的，帶一點藍
            fire += vec3(.10, .2, .85) * exp(-pow((u - .09) / .085, 2.)) * (.1 + .4 * path) * (uDuo > 0. ? .6 : 1.);
            sum += fire * soft * uVeil.z;
          } else {
            float t = path * silk;
            float rise = smoothstep(.02, .3, u) * (1. - smoothstep(.5, 1., u) * .7);
            sum += tone(.12 + .62 * t, side) * (t * (3.1 + .4 * f)) * rise * soft * exp(-f * .6) * uVeil.z;
          }
        }
        return sum;
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        vec2 at = vec2(axis(uStar.x), uBody.x + uBody.y * uStar.x);
        float water = uStar.w;
        bool under = p.y < water;
        vec2 q = p;
        float deep = max(water - p.y, 0.);
        if (under) {
          // 水面：倒影被細細的波紋一條一條拉開
          float rip = vnoise(vec2(p.x * 3.4, deep * 46. / (1. + deep * 3.) - uTime * .55)) - .5 + .5 * (vnoise(vec2(p.x * 9. + 4., deep * 90. / (1. + deep * 3.) + uTime * .4)) - .5);
          q = vec2(p.x + rip * (.02 + .26 * deep), water + deep * 2.4 + rip * .09);
        }
        vec2 d = q - at;
        float r = length(d);
        // 夜：越靠近火越暖
        vec3 c = vec3(.010, .009, .017) + tone(.2, .5) * (exp(-r * 2.6) * .15 + exp(-r * 6.) * .16) * uVeil.z;
        if (!under) c += (vec3(1., .93, .8) * stars(p, 10.) * .5 + vec3(.9, .94, 1.) * stars(p + 5.1, 17.) * .3) * smoothstep(.12, .5, r);
        // 月暈一樣淡的一圈，內緣偏暖、外緣偏冷
        vec3 ring = exp(-pow((vec3(r) - vec3(.70, .715, .73)) / .02, vec3(2.)));
        c += (ring * .035 + tone(.3, .5) * exp(-pow((r - .64) / .12, 2.)) * .03) * uVeil.w;
        c += flame(q);
        // 火心的星：一點白，四道又細又長的光，斜的四道短一點
        vec2 e = abs(mat2(.7071, .7071, -.7071, .7071) * d);
        vec2 a = abs(d);
        float size = uStar.y;
        float spike = exp(-a.x * 170.) * exp(-a.y * 5. / size) + exp(-a.y * 170.) * exp(-a.x * 5.6 / size) + .4 * (exp(-e.x * 210.) * exp(-e.y * 10. / size) + exp(-e.y * 210.) * exp(-e.x * 10. / size));
        c += mix(vec3(1.), tone(.62, .5), smoothstep(0., .4, r)) * spike * uStar.z * 1.6;
        c += vec3(1., .985, .94) * (exp(-r * r * 1500. / (size * size)) * 1.1 + exp(-r * 13. / size) * .3) * uStar.z;
        if (under) {
          c *= .85 * exp(-deep * 2.2);
          c += tone(.3, .5) * exp(-deep * 8.) * exp(-p.x * p.x * 5.) * .07;
        }
        c += tone(.55, .5) * exp(-abs(p.y - water) * 150.) * exp(-pow(p.x - at.x, 2.) * 9.) * .3 * uVeil.z;
        finish(c, 1., p);
      }`,
    // 星盤：斜斜看過去的一座星系，火沿著旋臂燒
    galaxy: `${SCENE}
      uniform float uSpin, uTilt, uSize;
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        vec3 c = vec3(.006, .005, .016) + uDark * .07;
        c += vec3(.86, .88, 1.) * stars(p, 11.) * .9 + vec3(.8, .8, 1.) * stars(p + 7.1, 19.) * .5 + stars(p + 2.2, 31.) * .22;
        float ca = cos(-.32), sa = sin(-.32);
        vec2 q = mat2(ca, -sa, sa, ca) * p;
        q.y /= uTilt;
        q /= uSize;
        float r = length(q), a = atan(q.y, q.x);
        float twist = a - uSpin + 2.7 * log(r + .09);
        float arm = pow(.5 + .5 * cos(twist * 2.), 2.4);
        float dust = fbm(q * 5. + 4.);
        float disc = exp(-r * 2.5) * smoothstep(1.25, .5, r);
        c += mix(uSecondary, uPrimary, exp(-r * 1.6)) * disc * (.5 + 2.8 * arm) * (.35 + 1.4 * dust);
        c += uLight * exp(-r * 8.5) * .95 + uWhite * exp(-r * 21.) * .8;
        finish(c, 1., p);
      }`,
    // 月面：被火照亮的一側有表面的明暗，暗面只剩微光
    moon: `${SCENE}
      uniform vec4 uMoonAt; // 中心 x, y、半徑、陰影位移
      uniform float uLit;
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        vec3 c = mix(vec3(.006, .007, .018), uDark * .16, smoothstep(.9, -.9, p.y));
        c += vec3(.86, .9, 1.) * stars(p, 12.) * .7 + vec3(.8, .86, 1.) * stars(p + 4.7, 20.) * .35;
        vec2 q = (p - uMoonAt.xy) / uMoonAt.z;
        float d = length(q);
        float disc = smoothstep(1.012, .988, d);
        float shade = smoothstep(.93, 1.1, length(q - vec2(uMoonAt.w / uMoonAt.z, 0.)));
        float sphere = sqrt(max(0., 1. - d * d));
        float sea = fbm(q * 2.3 + 5.) * .65 + fbm(q * 6. + 2.) * .35;
        vec3 rock = mix(uSecondary * .5, uLight, smoothstep(.28, .75, sea)) * (.35 + .65 * sphere);
        vec3 night = uDark * .1 + uSecondary * .035 * sea;
        c = mix(c, mix(night, rock * .92, shade), disc);
        c += uPrimary * exp(-max(d - 1., 0.) * 4.5) * (1. - disc) * .3 * uLit;
        finish(c, 1., p);
      }`
  };

  // 一顆火種只落在一層裡：熱、熱×左右速度、熱×上下速度、熱×顏色各寫一張
  const SPLAT_VERTEX = `#version 300 es
    precision highp float;
    layout(location = 0) in vec4 aSpot;
    layout(location = 1) in vec4 aFlow;
    uniform float uRes;
    out vec4 vLayer;
    out vec3 vFlow;
    void main() {
      gl_Position = vec4(aSpot.xy * 2. - 1., 0., 1.);
      gl_PointSize = max(2., aSpot.z * 2. * uRes);
      vLayer = vec4(1. - step(vec4(.5), abs(vec4(aFlow.w) - vec4(0., 1., 2., 3.)))) * aSpot.w;
      vFlow = aFlow.xyz;
    }`;
  const SPLAT_FRAGMENT = `#version 300 es
    precision highp float;
    in vec4 vLayer;
    in vec3 vFlow;
    layout(location = 0) out vec4 oHeat;
    layout(location = 1) out vec4 oU;
    layout(location = 2) out vec4 oV;
    layout(location = 3) out vec4 oTint;
    void main() {
      vec2 d = gl_PointCoord * 2. - 1.;
      float w = 1. - dot(d, d);
      if (w <= 0.) discard;
      vec4 a = vLayer * (w * w);
      oHeat = a;
      oU = a * vFlow.x;
      oV = a * vFlow.y;
      oTint = a * vFlow.z;
    }`;

  // 火星：一顆佔兩格貼圖 A(x, y, vx, vy)、B(年齡, 壽命, 大小, 種類＋冷熱)
  // 種類 0 火星（受重力）、1 餘燼（隨風飄）、2 會閃的餘燼、3 星點、4 彩屑、5 鐵珠（重，會落地彈起來）
  const SPARK_STEP = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uA, uB, uU, uV;
    uniform vec2 uUp;
    uniform float uDt, uTime, uBase;
    layout(location = 0) out vec4 oA;
    layout(location = 1) out vec4 oB;
    void main() {
      ivec2 at = ivec2(gl_FragCoord.xy);
      vec4 a = texelFetch(uA, at, 0), b = texelFetch(uB, at, 0);
      b.x += uDt;
      if (b.x < b.y) {
        float kind = floor(b.w);
        bool iron = kind > 4.5, heavy = kind < .5 || kind > 3.5;
        vec4 mine = vec4(1. - step(vec4(.5), abs(vec4(float((at.x + at.y * 3) % 4)) - vec4(0., 1., 2., 3.)))); // 每一顆跟著其中一層的氣流
        vec2 air = vec2(dot(texture(uU, a.xy), mine), dot(texture(uV, a.xy), mine));
        float seed = dot(vec2(at), vec2(12.9, 78.2));
        vec2 drift = vec2(sin(uTime * 1.7 + seed + a.y * 21.), cos(uTime * 1.3 + seed * 1.7 + a.x * 23.)) * (heavy ? .03 : .06);
        if (iron) a.zw *= exp(-.5 * uDt);
        else a.zw += (air * (heavy ? .75 : .95) + drift - a.zw) * (1. - exp(-(heavy ? 1.5 : 2.6) * uDt));
        a.zw += uUp * (kind > 2.5 && kind < 3.5 ? 0. : iron ? -.74 : heavy ? -.42 : .035) * uDt;
        a.xy += a.zw * uDt;
        if (iron && a.y < uBase && a.w < 0.) {
          float bounce = fract(sin(seed) * 43758.5);
          a.y = uBase;
          a.w *= -.16 - .34 * bounce;
          a.z = a.z * .55 + (bounce - .5) * .12;
          b.x += .1 * b.y;
        }
      }
      oA = a;
      oB = b;
    }`;
  const SPARK_VERTEX = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uA, uB;
    uniform float uTime;
    out vec2 q;
    out vec4 vInfo;
    void main() {
      ivec2 at = ivec2(gl_InstanceID % ${SPARK_SIDE}, gl_InstanceID / ${SPARK_SIDE});
      vec4 a = texelFetch(uA, at, 0), b = texelFetch(uB, at, 0);
      vec2 corner = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2. - 1.;
      q = corner;
      if (b.x >= b.y || b.y <= 0.) { gl_Position = vec4(2., 2., 0., 1.); vInfo = vec4(1., 0., 0., 0.); return; }
      float k = b.x / b.y;
      float kind = floor(b.w);
      float speed = length(a.zw);
      vec2 dir = speed > 1e-3 ? a.zw / speed : vec2(0., 1.);
      bool streak = kind < .5 || kind > 4.5;
      if (!streak) dir = vec2(0., 1.);
      float size = b.z * (1. - .45 * k);
      float seed = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
      float light = streak ? .75 + .25 * sin(uTime * 31. + seed * 60.) : .65 + .35 * sin(uTime * 5. + seed * 60.);
      if (kind > 1.5 && kind < 2.5) light = pow(max(0., sin(uTime * (2.4 + seed * 2.) + seed * 40.)), 3.);
      if (kind > 2.5 && kind < 3.5) light = .55 + .45 * sin(uTime * 13. + seed * 50.);
      vec2 along = dir * corner.y * size * (kind > 4.5 ? 1.5 + min(speed * 24., 22.) : streak ? 1.6 + min(speed * 7., 7.) : 2.4);
      vec2 across = vec2(-dir.y, dir.x) * corner.x * size * (streak ? 1.5 : 2.4);
      gl_Position = vec4((a.xy + along + across) * 2. - 1., 0., 1.);
      vInfo = vec4(k, kind, fract(b.w), light * smoothstep(0., .06, k) * pow(1. - k, .8));
    }`;
  const SPARK_FRAGMENT = `#version 300 es
    precision highp float;
    in vec2 q;
    in vec4 vInfo;
    out vec4 o;
    ${COLORS}
    vec3 hue(float h) { return clamp(abs(fract(h + vec3(0., .667, .333)) * 6. - 3.) - 1., 0., 1.); }
    void main() {
      float d = dot(q, q);
      float core = exp(-d * 9.), halo = exp(-d * 2.6) * smoothstep(1., .5, d);
      vec3 c = ramp(clamp(.98 - vInfo.x * .72 - vInfo.z * .5, .12, 1.));
      if (vInfo.y > 2.5 && vInfo.y < 3.5) {
        // 星點：十字光芒
        float cross = exp(-abs(q.x) * 26.) * exp(-abs(q.y) * 3.4) + exp(-abs(q.y) * 26.) * exp(-abs(q.x) * 3.4);
        halo = halo * .5 + cross * .9;
        c = mix(uLight, uWhite, .6);
      } else if (vInfo.y > 3.5 && vInfo.y < 4.5) {
        c = mix(hue(vInfo.z * 1.02), vec3(1.), .25);
      } else if (vInfo.y > 4.5) {
        // 鐵珠：剛飛出來是白的，一下子就變金，落地前轉成暗紅
        c = ramp(clamp(.86 - vInfo.x * .66 - vInfo.z * .45, .1, 1.));
        core *= .62;
      }
      o = vec4((mix(c, uWhite, core * .7) * core * 1.25 + c * halo * .42) * vInfo.w, 0.);
    }`;

  function create() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const gl = canvas.getContext('webgl2', {
      alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false
    });
    if (!gl) return null;
    const full = Boolean(gl.getExtension('EXT_color_buffer_float'));
    if (!full && !gl.getExtension('EXT_color_buffer_half_float')) return null;

    let lost = false;
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      lost = true;
    });

    // ---------- 程式 ----------
    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getShaderInfoLog(shader) || 'shader');
      }
      return shader;
    }
    function link(vertex, fragment) {
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
        throw new Error(gl.getProgramInfoLog(program) || 'program');
      }
      const uniforms = {};
      const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < count; i += 1) {
        const { name } = gl.getActiveUniform(program, i);
        uniforms[name.replace('[0]', '')] = gl.getUniformLocation(program, name);
      }
      return { program, uniforms };
    }

    // ---------- 圖層 ----------
    function makeTexture(size, exact) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      const filter = exact ? gl.NEAREST : gl.LINEAR;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const wide = exact && full;
      gl.texImage2D(gl.TEXTURE_2D, 0, wide ? gl.RGBA32F : gl.RGBA16F, size, size, 0, gl.RGBA, wide ? gl.FLOAT : gl.HALF_FLOAT, null);
      return texture;
    }
    function target(size, layers = 1, exact = false) {
      const textures = Array.from({ length: layers }, () => makeTexture(size, exact));
      const buffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      textures.forEach((texture, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0));
      if (layers > 1) gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer');
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { texture: textures[0], textures, buffer, size };
    }
    const pair = (size, layers = 1, exact = false) => {
      let a = target(size, layers, exact);
      let b = target(size, layers, exact);
      return {
        get read() { return a; },
        get write() { return b; },
        swap() { [a, b] = [b, a]; },
        clear() {
          for (const item of [a, b]) {
            gl.bindFramebuffer(gl.FRAMEBUFFER, item.buffer);
            gl.clear(gl.COLOR_BUFFER_BIT);
          }
        },
        dispose() {
          for (const item of [a, b]) {
            gl.deleteFramebuffer(item.buffer);
            item.textures.forEach((texture) => gl.deleteTexture(texture));
          }
        }
      };
    };

    let programs;
    let vel;
    let heat;
    let prs;
    let src;
    let div;
    let curl;
    let smoke;
    let tint;
    let silkA;
    let silk;
    let glow;
    let haze;
    let soft;
    let spark;
    let film = null;
    let coals = null; // 炭床變化慢，隔幾格才重畫一次
    let coalsAt = -1;
    let quadArray;
    let spotBuffer;
    let spotArray;
    let emptyArray;
    const CORE = ['velocity', 'curl', 'vorticity', 'divergence', 'pressure', 'project', 'fade', 'heat', 'tint', 'smoke', 'silk', 'copy', 'blur', 'flame', 'bed', 'finish'];
    function setup() {
      programs = Object.fromEntries(CORE.map((name) => [name, link(VERTEX, SHADERS[name])]));
      programs.splat = link(SPLAT_VERTEX, SPLAT_FRAGMENT);
      programs.sparkStep = link(VERTEX, SPARK_STEP);
      programs.sparkDraw = link(SPARK_VERTEX, SPARK_FRAGMENT);
      vel = pair(VEL_RES, 2);
      prs = pair(VEL_RES);
      heat = pair(HEAT_RES);
      silkA = target(HEAT_RES);
      silk = target(HEAT_RES);
      smoke = pair(SMOKE_RES);
      tint = pair(SMOKE_RES);
      soft = pair(SOFT_RES);
      glow = pair(GLOW_RES);
      haze = pair(GLOW_RES / 2);
      src = target(SRC_RES, 4);
      div = target(VEL_RES);
      curl = target(VEL_RES);
      spark = pair(SPARK_SIDE, 2, true);
      film = null;
      coals = null;
      quadArray = gl.createVertexArray();
      gl.bindVertexArray(quadArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      spotBuffer = gl.createBuffer();
      spotArray = gl.createVertexArray();
      gl.bindVertexArray(spotArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, spotBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, MAX_SPLATS * FLOATS * 4, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, FLOATS * 4, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, FLOATS * 4, 16);
      emptyArray = gl.createVertexArray();
      gl.bindVertexArray(null);
    }
    try {
      setup();
    } catch (error) {
      console.warn('[傳火] 這支裝置改用一般的火焰畫法：', error?.message || error);
      return null;
    }
    canvas.addEventListener('webglcontextrestored', () => {
      try {
        setup();
        lost = false;
      } catch {
        lost = true;
      }
    });

    /** 場景的程式第一次用到時才編譯。 */
    const failed = new Set();
    function scenes(name) {
      if (programs[name]) return programs[name];
      if (failed.has(name) || !SHADERS[name]) return null;
      try {
        programs[name] = link(VERTEX, SHADERS[name]);
      } catch (error) {
        console.warn('[傳火]', name, error?.message || error);
        failed.add(name);
        return null;
      }
      return programs[name];
    }

    /** 趁空檔先編一個還沒用到的場景；全部編好了回傳 false。 */
    function prepare() {
      const name = ['sea', 'moon', 'galaxy', 'sun', 'aurora', 'star', 'field', 'sky', 'lotus'].find((item) => !programs[item] && !failed.has(item));
      if (!name || lost) return false;
      scenes(name);
      return true;
    }

    function use(name) {
      const item = programs[name];
      gl.useProgram(item.program);
      return item.uniforms;
    }
    function bindTexture(uniforms, name, unit, texture) {
      if (uniforms[name] === undefined) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(uniforms[name], unit);
    }
    function blit(output) {
      gl.bindVertexArray(quadArray);
      if (output) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, output.buffer);
        gl.viewport(0, 0, output.size, output.size);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function setValues(uniforms, values) {
      for (const [name, value] of Object.entries(values)) {
        const at = uniforms[name];
        if (at === undefined) continue;
        if (typeof value === 'number') gl.uniform1f(at, value);
        else if (value instanceof Float32Array) gl.uniform4fv(at, value);
        else if (value.length === 2) gl.uniform2f(at, value[0], value[1]);
        else if (value.length === 3) gl.uniform3f(at, value[0], value[1], value[2]);
        else gl.uniform4f(at, value[0], value[1], value[2], value[3]);
      }
    }
    function setColors(uniforms, colors) {
      for (const [name, rgb] of [['uWhite', colors.white], ['uLight', colors.light], ['uPrimary', colors.primary], ['uSecondary', colors.secondary], ['uDark', colors.dark]]) {
        if (uniforms[name] !== undefined) gl.uniform3f(uniforms[name], rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
      }
    }

    // ---------- 火種與火星 ----------
    const spots = new Float32Array(MAX_SPLATS * FLOATS);
    let spotCount = 0;
    const bornA = new Float32Array(SPARK_SIDE * 4);
    const bornB = new Float32Array(SPARK_SIDE * 4);
    let born = 0;
    let sparkAt = 0;
    let sparkUntil = 0; // 最後一顆火星熄滅的時間（之後就不必算）
    let sparkClock = 0;
    function flushSparks() {
      // 寫進環狀佇列；跨列時分兩段
      let done = 0;
      while (done < born) {
        const x = sparkAt % SPARK_SIDE;
        const y = Math.floor(sparkAt / SPARK_SIDE);
        const count = Math.min(born - done, SPARK_SIDE - x);
        gl.activeTexture(gl.TEXTURE0);
        for (const [texture, data] of [[spark.read.textures[0], bornA], [spark.read.textures[1], bornB]]) {
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, x, y, count, 1, gl.RGBA, gl.FLOAT, data, done * 4);
        }
        done += count;
        sparkAt = (sparkAt + count) % MAX_SPARKS;
      }
      born = 0;
    }

    /** 只有炭的時候、或跟不上的手機，用粗一點的格子算熱；換的時候把正在燒的火抄過去，畫面不會斷。 */
    function fitHeat(coarse) {
      const want = coarse || quality <= 0.6 ? HEAT_RES / 2 : quality >= 0.8 ? HEAT_RES : heat.read.size;
      if (want === heat.read.size) return;
      const next = pair(want);
      const u = use('copy');
      bindTexture(u, 'uTex', 0, heat.read.texture);
      blit(next.write);
      next.swap();
      heat.dispose();
      heat = next;
      for (const item of [silkA, silk]) {
        gl.deleteFramebuffer(item.buffer);
        gl.deleteTexture(item.texture);
      }
      silkA = target(want);
      silk = target(want);
    }

    const texelV = 1 / VEL_RES;
    const poke = new Float32Array(12);
    const second = new Float32Array(15);
    let quality = 1;

    return {
      canvas,
      get ok() { return !lost; },
      /** 畫質：跟不上時由外面調低（1 → 0.4）。 */
      set quality(value) { quality = Math.max(0.4, Math.min(1, value)); },
      get quality() { return quality; },
      prepare,
      begin() { spotCount = 0; },
      /** 一顆火種：位置、半徑、速度都用畫布比例（0–1，y 向上）；layer 0 最後面、3 最前面。 */
      add(x, y, radius, amount, vx, vy, color = 0, layer = 1) {
        if (spotCount >= MAX_SPLATS || !(amount > 0.004)) return;
        const at = spotCount * FLOATS;
        spots[at] = x;
        spots[at + 1] = y;
        spots[at + 2] = radius;
        spots[at + 3] = amount;
        spots[at + 4] = vx;
        spots[at + 5] = vy;
        spots[at + 6] = color;
        spots[at + 7] = layer;
        spotCount += 1;
      },
      /** 一顆火星（畫布比例）。cool 0 最熱。 */
      spark(x, y, vx, vy, life, size, kind = 0, cool = 0) {
        if (lost) return;
        if (born >= SPARK_SIDE) flushSparks();
        const at = born * 4;
        bornA[at] = x;
        bornA[at + 1] = y;
        bornA[at + 2] = vx;
        bornA[at + 3] = vy;
        bornB[at] = 0;
        bornB[at + 1] = life;
        bornB[at + 2] = size;
        bornB[at + 3] = kind + clamp01(cool);
        born += 1;
        sparkUntil = Math.max(sparkUntil, sparkClock + life);
      },
      /** 融合開始時，正在燒的火算是哪一把的顏色（0 第一把、1 第二把），才不會一瞬間變色。 */
      paint(value) {
        if (lost) return;
        gl.clearColor(value, value, value, value);
        tint.clear();
        gl.clearColor(0, 0, 0, 0);
      },
      reset() {
        if (lost) return;
        gl.clearColor(0, 0, 0, 0);
        [vel, prs, heat, smoke, tint, glow, haze, soft, spark].forEach((item) => item.clear());
        born = 0;
        sparkUntil = 0;
        coalsAt = -1;
      },
      /** 往前燒一格並畫到 canvas。 */
      frame({ size, dt, time, colors, second: other = null, up = [0, 1], wind = [0, 0], shift = [0, 0], pokes = [], params: p, bed = null, scene = null, span = 2.6, render = true, coarse = false }) {
        if (lost) return false;
        const pixels = Math.max(64, Math.min(960, Math.round(size * (0.55 + 0.45 * quality))));
        if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
        gl.disable(gl.BLEND);
        gl.clearColor(0, 0, 0, 0);
        fitHeat(coarse);
        if (other) {
          [other.white, other.light, other.primary, other.secondary, other.dark].forEach((rgb, i) => {
            for (let c = 0; c < 3; c += 1) second[i * 3 + c] = rgb[c] / 255;
          });
        }

        // 火種
        gl.bindFramebuffer(gl.FRAMEBUFFER, src.buffer);
        gl.viewport(0, 0, src.size, src.size);
        gl.clear(gl.COLOR_BUFFER_BIT);
        if (spotCount) {
          const u = use('splat');
          gl.uniform1f(u.uRes, src.size);
          gl.bindVertexArray(spotArray);
          gl.bindBuffer(gl.ARRAY_BUFFER, spotBuffer);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, spots, 0, spotCount * FLOATS);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE);
          gl.drawArrays(gl.POINTS, 0, spotCount);
          gl.disable(gl.BLEND);
        }

        // 時間切小步走：畫面掉格時火也不會亂跳
        const steps = dt > 0.024 ? 2 : 1;
        const h = dt / steps;
        const solve = quality > 0.7 ? 14 : 9;
        poke.fill(0);
        const radii = [0.1, 0.1, 0.1];
        pokes.slice(0, 3).forEach((item, i) => {
          poke.set([item.x, item.y, item.vx / steps, item.vy / steps], i * 4);
          radii[i] = item.r;
        });
        for (let step = 0; step < steps; step += 1) {
          const air = (u, unit) => {
            bindTexture(u, 'uU', unit, vel.read.textures[0]);
            bindTexture(u, 'uV', unit + 1, vel.read.textures[1]);
          };
          let u = use('velocity');
          air(u, 0);
          bindTexture(u, 'uHeat', 2, heat.read.texture);
          bindTexture(u, 'uSmoke', 3, smoke.read.texture);
          bindTexture(u, 'uSrc', 4, src.textures[0]);
          bindTexture(u, 'uSrcU', 5, src.textures[1]);
          bindTexture(u, 'uSrcV', 6, src.textures[2]);
          gl.uniform4fv(u.uPoke, poke);
          setValues(u, { uUp: up, uWind: wind, uDt: h, uLift: p.lift, uDamp: p.damp, uDrive: p.drive, uSmokeLift: p.smokeLift, uFloor: p.floor, uTime: time % 1000, uWild: p.wild, uStiff: p.stiff, uDraft: p.draft, uStretch: p.stretch, uLean: p.lean, uPokeR: radii });
          blit(vel.write);
          vel.swap();

          u = use('curl');
          air(u, 0);
          gl.uniform2f(u.uTexel, texelV, texelV);
          blit(curl);

          u = use('vorticity');
          air(u, 0);
          bindTexture(u, 'uCurl', 2, curl.texture);
          setValues(u, { uTexel: [texelV, texelV], uDt: h, uSwirl: p.swirl, uEven: p.even ?? 4 });
          blit(vel.write);
          vel.swap();

          u = use('divergence');
          air(u, 0);
          bindTexture(u, 'uSrc', 2, src.textures[0]);
          setValues(u, { uTexel: [texelV, texelV], uExpand: p.expand });
          blit(div);

          u = use('fade');
          bindTexture(u, 'uPrs', 0, prs.read.texture);
          blit(prs.write);
          prs.swap();

          u = use('pressure');
          bindTexture(u, 'uDiv', 1, div.texture);
          gl.uniform2f(u.uTexel, texelV, texelV);
          for (let i = 0; i < solve; i += 1) {
            bindTexture(u, 'uPrs', 0, prs.read.texture);
            blit(prs.write);
            prs.swap();
          }

          u = use('project');
          air(u, 0);
          bindTexture(u, 'uPrs', 2, prs.read.texture);
          gl.uniform2f(u.uTexel, texelV, texelV);
          blit(vel.write);
          vel.swap();

          if (other) {
            // 只有融合火要記顏色
            u = use('tint');
            air(u, 0);
            bindTexture(u, 'uHeat', 2, heat.read.texture);
            bindTexture(u, 'uTint', 3, tint.read.texture);
            bindTexture(u, 'uSrc', 4, src.textures[0]);
            bindTexture(u, 'uSrcT', 5, src.textures[3]);
            setValues(u, { uDt: h, uCatch: p.catch });
            blit(tint.write);
            tint.swap();
          }

          u = use('heat');
          air(u, 0);
          bindTexture(u, 'uHeat', 2, heat.read.texture);
          bindTexture(u, 'uSrc', 3, src.textures[0]);
          setValues(u, { uDt: h, uCool: p.cool, uCoolK: p.coolHot, uCatch: p.catch, uBaseY: p.baseY, uSpan: span, uRes: heat.read.size, uTime: time % 1000, uMottle: p.mottle, uCrisp: p.crisp, uFiber: p.fiber });
          blit(heat.write);
          heat.swap();
        }

        // 煙：軟軟的，算粗一點、一格算一次就夠
        {
          const u = use('smoke');
          bindTexture(u, 'uU', 0, vel.read.textures[0]);
          bindTexture(u, 'uV', 1, vel.read.textures[1]);
          bindTexture(u, 'uHeat', 2, heat.read.texture);
          bindTexture(u, 'uSmoke', 3, smoke.read.texture);
          setValues(u, { uDt: dt, uSoot: p.soot, uSmokeFade: p.smokeFade, uFall: p.fall, uFloor: p.floor });
          blit(smoke.write);
          smoke.swap();
        }

        // 火星跟著同一陣氣流走
        sparkClock += dt;
        flushSparks();
        const sparking = sparkClock < sparkUntil + 0.1;
        if (sparking) {
          const u = use('sparkStep');
          bindTexture(u, 'uA', 0, spark.read.textures[0]);
          bindTexture(u, 'uB', 1, spark.read.textures[1]);
          bindTexture(u, 'uU', 2, vel.read.textures[0]);
          bindTexture(u, 'uV', 3, vel.read.textures[1]);
          setValues(u, { uUp: up, uDt: dt, uTime: time % 1000, uBase: p.baseY });
          blit(spark.write);
          spark.swap();
        }
        if (!render) return true;

        // 順著氣流抹開
        // （抹兩次，一次大步、一次小步，等於密密地取了九個點，不會留下一格一格的重影）
        let u = use('silk');
        bindTexture(u, 'uU', 0, vel.read.textures[0]);
        bindTexture(u, 'uV', 1, vel.read.textures[1]);
        for (const [from, to, part] of [[heat.read.texture, silkA, 0.72], [silkA.texture, silk, 0.24]]) {
          bindTexture(u, 'uHeat', 2, from);
          setValues(u, { uStreak: p.silk * part, uLimit: 0.026 * part });
          blit(to);
        }

        // 光暈：近的一圈、遠的一大片
        const spread = (from, to, steps2) => {
          let w = use('copy');
          bindTexture(w, 'uTex', 0, from);
          blit(to.write);
          to.swap();
          w = use('blur');
          for (const [x, y] of steps2) {
            bindTexture(w, 'uTex', 0, to.read.texture);
            gl.uniform2f(w.uStep, x / to.read.size, y / to.read.size);
            blit(to.write);
            to.swap();
          }
        };
        spread(silk.texture, soft, [[1, 0], [0, 1]]);
        spread(soft.read.texture, glow, [[1, 0], [0, 1]]);
        spread(glow.read.texture, haze, [[1, 0], [0, 1], [2, 0], [0, 2], [3, 0], [0, 3]]);

        // 由後往前畫：場景 → 炭床 → 火 → 火星
        if (!film || film.size !== canvas.width) {
          if (film) {
            gl.deleteFramebuffer(film.buffer);
            gl.deleteTexture(film.texture);
          }
          film = target(canvas.width);
        }
        const bedded = bed && bed.show > 0.003;
        if (bedded) {
          if (coals && coals.size !== canvas.width) {
            gl.deleteFramebuffer(coals.buffer);
            gl.deleteTexture(coals.texture);
            coals = null;
          }
          if (!coals || Math.abs(time - coalsAt) > 0.045) {
            coalsAt = time;
            coals ||= target(canvas.width);
            u = use('bed');
            setColors(u, bed.colors || colors);
            if (other) gl.uniform3fv(u.uTwo, second);
            setValues(u, { uTime: time % 1000, uSpan: span, uBaseY: p.baseY, uShow: bed.show, uEmber: bed.ember, uFire: bed.fire, uCold: bed.cold, uDuo: other ? 1 : 0, uTurn: bed.turn || 0 });
            blit(coals);
          }
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, film.buffer);
        gl.viewport(0, 0, film.size, film.size);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        const shared = { uTime: time % 1000, uSpan: span, uBaseY: p.baseY };
        if (scene && scene.show > 0.003 && scenes(scene.name)) {
          u = use(scene.name);
          setColors(u, colors);
          if (other && u.uTwo) gl.uniform3fv(u.uTwo, second);
          setValues(u, { ...shared, uShow: scene.show, uDuo: other ? 1 : 0, ...scene.values });
          blit(film);
        }
        if (bedded) {
          u = use('copy');
          bindTexture(u, 'uTex', 0, coals.texture);
          blit(film);
        }
        u = use('flame');
        bindTexture(u, 'uHeat', 0, silk.texture);
        bindTexture(u, 'uGlow', 1, glow.read.texture);
        bindTexture(u, 'uHaze', 2, haze.read.texture);
        bindTexture(u, 'uSmoke', 3, smoke.read.texture);
        bindTexture(u, 'uTint', 4, tint.read.texture);
        setColors(u, colors);
        if (other) gl.uniform3fv(u.uTwo, second);
        gl.uniform1i(u.uMode, p.mode);
        setValues(u, {
          ...shared, uDuo: other ? 1 : 0, uPixels: canvas.width, uShift: shift, uDetail: p.detail, uGlowGain: p.glow, uSmokeGain: p.smoke, uExposure: p.exposure,
          uHueSpeed: p.hueSpeed, uHueScale: p.hueScale, uFill: p.fill, uSkin: p.skin, uRoot: p.root, uRootGain: p.rootGain,
          uRootColor: p.rootColor, uStrand: p.strand, uMist: p.mist, uVeil: p.veil, uAura: p.aura, uThick: p.thick, uShade: p.shade, uTone: p.tone, uDepth: p.depth
        });
        blit(film);
        if (sparking) {
          u = use('sparkDraw');
          gl.blendFunc(gl.ONE, gl.ONE);
          bindTexture(u, 'uA', 0, spark.read.textures[0]);
          bindTexture(u, 'uB', 1, spark.read.textures[1]);
          setColors(u, colors);
          gl.uniform1f(u.uTime, time % 1000);
          gl.bindVertexArray(emptyArray);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, MAX_SPARKS);
        }
        gl.disable(gl.BLEND);
        u = use('finish');
        bindTexture(u, 'uTex', 0, film.texture);
        blit(null);
        gl.bindVertexArray(null);
        return !gl.isContextLost();
      }
    };
  }

  function clamp01(value) {
    return Math.max(0, Math.min(0.99, value));
  }

  window.firePassFireSim = { create };
})();

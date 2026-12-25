// 火的流體模擬與繪圖（WebGL2，在手機的繪圖晶片上算）。
//
// fluid-fire.js 決定「火從哪裡燒起、往哪裡去」（每種火、每個變體的個性）；這裡負責讓它真的燒起來：
//   1. 火不是一片，是前後四層火舌：每一層有自己的空氣、自己竄自己的，疊在一起才有厚度；
//   2. 火種把熱與速度灑進那一層的空氣場；熱空氣往上浮、推開旁邊的空氣、捲出渦流（不可壓縮流體，每一格都解一次）；
//   3. 熱被氣流帶著走、邊走邊冷卻，冷到一半變成煙；
//   4. 每一層的空氣都記得自己是從哪裡來的（way），細絲貼在空氣上：火怎麼流，絲就怎麼被拉長、捲起來、纏在一起；
//   5. 依疊了幾層、多熱來上色：單單一層是透的深色，層層疊起來才亮到白熱；融合火的兩套顏色分在不同層裡交纏；
//   6. 火星與餘燼也在同一陣氣流裡，真的會被火捲上去。
// 每一種火都在同一盆炭上燒，差別只在火本身。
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
  const WAY_RES = 256; // 每一層的空氣走過的路
  const GRAIN = [512, 1024]; // 細絲用的紋理（寬、高）
  const WAY_PERIOD = 1.1; // 細絲跟著氣流走多久換一批（秒）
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

  const SHADERS = {
    // 空氣：被自己帶著走、熱的往上浮、順著火種的方向流
    velocity: `${HEAD2}
      uniform sampler2D uU, uV, uHeat, uSmoke, uSrc, uSrcU, uSrcV;
      uniform vec2 uUp, uWind;
      uniform float uDt, uLift, uDamp, uDrive, uSmokeLift, uFloor, uTime, uWild, uStiff, uStretch;
      uniform vec2 uDraft; // 火堆自己抽上來的風：強度、寬度
      uniform vec4 uLean; // 每一層抽風的中心偏多少
      uniform vec4 uAir; // 每一層的浮力與抽風各要多少（0 是飄在原地的火）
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
        vec4 lift = (uLift * T + uSmokeLift * texture(uSmoke, uv).r) * uAir * uDt, blown = min(T * 2.5, 1.) * uDt;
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
        vec4 more = max(vec4(0.), pull * uAir * exp(-off * off) - U * uUp.x - V * uUp.y) * (1. - exp(-5. * uDt)) * step(vec4(.01), uAir);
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
      uniform vec4 uChill; // 每一層各冷得多快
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
        T = max(vec4(0.), T - uDt * (uCool * (1. + 6. * high) + uCoolK * T * T) * uChill * cold);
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
    // 細絲用的紋理：四張各自獨立、可以無縫接起來的雲紋，只畫一次。
    // 先拉長了再存：絲是直的，橫的密、直的疏，存成方的會斷成一節一節
    grain: `${HEAD}
      float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float cloud(vec2 p, vec2 wrap, float seed) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * f * (f * (f * 6. - 15.) + 10.);
        #define AT(X, Y) hash(mod(i + vec2(X, Y), wrap) + seed)
        return mix(mix(AT(0., 0.), AT(1., 0.), f.x), mix(AT(0., 1.), AT(1., 1.), f.x), f.y);
      }
      void main() {
        #define PART(N, S) cloud(uv * vec2(N, N * .5), vec2(N, N * .5), S)
        #define ONE(S) (PART(16., S) * .56 + PART(32., S + 19.) * .29 + PART(64., S + 43.) * .15)
        o = vec4(ONE(3.), ONE(74.3), ONE(145.6), ONE(216.9));
      }`,
    // 每一層的空氣走過的路（xy、zw 各是一批，輪流歸零）：細絲貼在空氣上，才會跟著火一起被拉長、捲起來
    way: `#version 300 es
      precision highp float;
      precision highp sampler2D;
      in vec2 uv;
      layout(location = 0) out vec4 o0;
      layout(location = 1) out vec4 o1;
      layout(location = 2) out vec4 o2;
      layout(location = 3) out vec4 o3;
      uniform sampler2D uU, uV, uWay0, uWay1, uWay2, uWay3;
      uniform float uDt;
      uniform vec2 uKeep;
      void main() {
        vec4 u = texture(uU, uv) * uDt, v = texture(uV, uv) * uDt, keep = uKeep.xxyy;
        #define GO(O, W, C) { vec2 d = vec2(u.C, v.C); O = (texture(W, uv - d) + d.xyxy) * keep; }
        GO(o0, uWay0, x) GO(o1, uWay1, y) GO(o2, uWay2, z) GO(o3, uWay3, w)
      }`,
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
      uniform sampler2D uHeat, uGlow, uHaze, uSmoke, uTint, uGrain, uWay0, uWay1, uWay2, uWay3;
      uniform vec4 uHair; // 細絲多明顯、橫的多細、直的多細、邊緣散開多少
      uniform vec3 uMix; // 兩批細絲的比重、各自的位置
      uniform float uFine;
      uniform vec3 uRound; // 細絲從哪裡往外放射（畫布座標）、繞一圈排幾張紋理（0 是一般由下往上的火）
      uniform vec2 uTip; // 越往上顏色越往外焰靠：從多高開始、多少
      uniform vec3 uRootColor, uHalo; // uHalo：光暈的顏色
      uniform float uDuo;
      uniform float uTime, uSpan, uPixels, uGlowGain, uSmokeGain, uExposure, uBaseY, uHueSpeed, uHueScale, uFill, uSkin, uRoot, uRootGain, uMist, uVeil, uAura;
      uniform vec2 uShift; // 手機傾斜時前後層錯開多少
      uniform vec2 uThick; // 單獨一層有多亮、被別層包著時多亮
      uniform vec2 uShade; // 底光、熱光
      uniform vec3 uTone; // 曝光、飽和、總亮度
      uniform vec4 uDepth; // 四層各自的亮度（由後往前）
      uniform int uMode; // 0 一般、1 黑火、2 虹焰
      ${NOISE}
      ${COLORS}
      ${COLORS2}
      /** 圓滑地讀（三次樣條）：走過的路存得比畫面粗，直接內插的話，細絲會斷成一節一節 */
      vec4 smoothly(sampler2D map) {
        if (uFine < .5) return texture(map, uv); // 跟不上的手機：省一點
        vec2 at = uv * ${WAY_RES}. - .5, i = floor(at), f = at - i, g = 1. - f;
        vec2 w0 = g * g * g / 6., w3 = f * f * f / 6., w1 = 2. / 3. - f * f * (1. - .5 * f), w2 = 1. - w0 - w1 - w3;
        vec2 a = w0 + w1, b = w2 + w3, p = (i - .5 + w1 / a) / ${WAY_RES}., q = (i + 1.5 + w3 / b) / ${WAY_RES}.;
        return (texture(map, p) * a.x + texture(map, vec2(q.x, p.y)) * b.x) * a.y + (texture(map, vec2(p.x, q.y)) * a.x + texture(map, q) * b.x) * b.y;
      }
      /** 細絲在紋理上的位置，和它在畫面上變化得多快。一般的火絲是直的；有中心的火（太陽、星星、展翅的鳥），絲從中心往外放射。 */
      vec2 lay(vec2 p, out vec2 dx, out vec2 dy) {
        vec2 at;
        if (uRound.z < .5) {
          at = p * uHair.yz;
          dx = dFdx(at);
          dy = dFdy(at);
          return at;
        }
        vec2 q = p - uRound.xy + 1e-5; // 正中央沒有角度可算，避開
        at = vec2(atan(q.x, -q.y) / 6.28318, length(q) * uHair.z);
        dx = dFdx(at);
        dy = dFdy(at);
        dx.x -= floor(dx.x + .5); // 繞完一圈接回來的地方，不要當成突然跳了一大段
        dy.x -= floor(dy.x + .5);
        at.x *= uRound.z;
        dx.x *= uRound.z;
        dy.x *= uRound.z;
        return at;
      }
      /** 一層火的細絲：貼在空氣上，跟著氣流一起被拉長、捲起來。x 是大一點的摺子、y 是一根一根的絲（中間值 0）。 */
      vec2 threads(vec4 way, float seed) {
        vec2 ax, ay, bx, by;
        vec2 a = lay(uv - way.xy, ax, ay) + vec2(seed * 1.37 + uMix.y, seed * .71), b = lay(uv - way.zw, bx, by) + vec2(seed * 1.37 + uMix.z, seed * .71 + .5);
        const vec2 FINE = vec2(3., 1.7);
        vec4 ga = textureGrad(uGrain, a, ax, ay), gb = textureGrad(uGrain, b, bx, by);
        vec2 fa = textureGrad(uGrain, a * FINE + .31, ax * FINE, ay * FINE).zw, fb = textureGrad(uGrain, b * FINE + .31, bx * FINE, by * FINE).zw;
        // 絲：雲紋跨過中間值的地方，是一條一條細細的線
        // （線細過一個點的時候改成淡一點、寬一點，斜的線才不會有鋸齒）
        vec2 na = vec2(ga.y, fa.x) - .5, nb = vec2(gb.y, fb.x) - .5, thick = vec2(.1, .13);
        vec2 wa = max(thick, fwidth(na) * 1.4), wb = max(thick, fwidth(nb) * 1.4);
        vec2 la = (1. - smoothstep(vec2(0.), wa, abs(na))) * thick / wa, lb = (1. - smoothstep(vec2(0.), wb, abs(nb))) * thick / wb;
        // 被氣流擠得太密、格子已經記不住的地方，絲就淡掉，不然會斷成一點一點
        vec2 ta = (abs(ax) + abs(ay)) * 16. * uPixels / ${WAY_RES}., tb = (abs(bx) + abs(by)) * 16. * uPixels / ${WAY_RES}.;
        vec2 da = max(ta.x, ta.y) * vec2(1., 2.6), db = max(tb.x, tb.y) * vec2(1., 2.6);
        la = mix(vec2(.36, .3), la, smoothstep(vec2(1.5), vec2(.5), da));
        lb = mix(vec2(.36, .3), lb, smoothstep(vec2(1.5), vec2(.5), db));
        float w = uMix.x, norm = 1. / sqrt(w * w + (1. - w) * (1. - w));
        float fold = ((ga.x - .5) * w + (gb.x - .5) * (1. - w)) * norm * 3.2;
        float hair = (dot(la, vec2(.6, .45)) - .36) * w + (dot(lb, vec2(.6, .45)) - .36) * (1. - w);
        return vec2(fold, hair * norm * 1.5);
      }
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
          vec3 c = uHalo * (glow * .6 + haze * uAura) * uGlowGain + smokeColor * fog;
          o = vec4(max(c + dither, 0.) * fade, clamp(fog * uSmokeGain * .7, 0., 1.) * fade);
          return;
        }
        float up = clamp((uv.y - uBaseY) * 2.2, 0., 1.);
        vec4 T;
        T.x = texture(uHeat, uv - uShift * 1.5).x;
        T.y = texture(uHeat, uv - uShift * .5).y;
        T.z = texture(uHeat, uv + uShift * .5).z;
        T.w = texture(uHeat, uv + uShift * 1.5).w;
        vec4 two = uDuo * smoothstep(vec4(.3), vec4(.7), texture(uTint, uv));
        float other = dot(wide, two) / max(dot(wide, vec4(1.)), 1e-3);
        vec3 main1 = mix(uPrimary, uTwo[2], other), around = mix(uHalo, uTwo[2], other);
        if (max(max(T.x, T.y), max(T.z, T.w)) < .003 && uMode != 2) {
          // 火的旁邊：只有光暈，不必算火絲
          vec3 c = around * (glow * .6 + haze * uAura) * uGlowGain + smokeColor * fog;
          o = vec4(max(c + dither, 0.) * fade, clamp(fog * uSmokeGain * .7, 0., 1.) * fade);
          return;
        }
        // 細絲：越往上、越靠近邊緣越明顯；火根和火心是整片的
        vec2 h0 = threads(smoothly(uWay0), 0.), h1 = threads(smoothly(uWay1), 1.), h2 = threads(smoothly(uWay2), 2.), h3 = threads(smoothly(uWay3), 3.);
        vec4 fold = vec4(h0.x, h1.x, h2.x, h3.x), hair = vec4(h0.y, h1.y, h2.y, h3.y);
        vec4 thin = 1. - smoothstep(vec4(.12), vec4(.75), T);
        float loose = mix(.3, 1., smoothstep(.0, .55, up));
        T += (fold * .5 + hair * .5) * uHair.w * loose * thin * smoothstep(vec4(.0), vec4(.12), T);
        T = max(T, 0.) * (1. + (fold * .42 + hair * .58) * uHair.x * loose * (.55 + .45 * thin));
        T = clamp(T, 0., 1.4);
        vec4 gx = dFdx(T), gy = dFdy(T);
        vec4 skin = clamp(sqrt(gx * gx + gy * gy) * uPixels * .0085, 0., 1.);
        T *= 1. - .92 * smoothstep(1.3, 1.75, (uv.y - uBaseY) * uSpan); // 竄出火環太高的碎火淡掉
        // 火根：剛從炭裡冒出來的地方比較透
        float side = (uv.x - .5) * uSpan, heap = uBaseY + (.02 - side * side * .16) / uSpan; // 炭堆中間高、兩旁低
        float root = uRoot > 0. ? smoothstep(heap - .02, heap + uRoot * .8, uv.y) : 1.;
        T *= mix(.22, 1., root);
        vec4 body = smoothstep(vec4(.02), vec4(.24), T);
        vec3 color = vec3(0.);
        float cover = 0.;
        if (uMode == 1) {
          // 黑火：一層層吞掉光的黑紗，只有燃燒的邊緣透出光；前面的紗蓋住後面的
          for (int i = 0; i < 4; i++) {
            float t = T[i], a = smoothstep(.05, .22, t) * .93;
            float rim = pow(skin[i], .8) * smoothstep(.03, .16, t), inner = smoothstep(.3, .8, t);
            vec3 c = mix(uSecondary, uPrimary, smoothstep(.05, .35, t)) * rim * (3. - 1.3 * inner);
            c += uLight * pow(rim, 2.2) * 1.9 * (1. - .7 * inner) + uSecondary * .08 * (.6 + hair[i]) * inner;
            c = mix(c, ramp2(t) * rim * 1.4, two[i]);
            color = color * (1. - a) + c * uDepth[i];
            cover = cover + a * (1. - cover);
          }
          color += around * (glow * .6 + haze * uAura) * uGlowGain * (1. - cover);
        } else {
          float crowd = dot(body, vec4(1.));
          float tip = 1. - uTip.y * smoothstep(uTip.x, uTip.x + .8, (uv.y - uBaseY) * uSpan);
          float open = 1.; // 前面的火舌稍微擋住後面的，才分得出前後
          for (int i = 3; i >= 0; i--) {
            float t = T[i], b = body[i];
            float level = clamp(t * uExposure * mix(uThick.x, uThick.y, clamp((crowd - b) / 2.2, 0., 1.)) * tip, 0., 1.);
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
          // 最亮的地方也留著火絲：絲是白的，絲和絲之間透出火的顏色，火心才不會糊成一團白
          float white = smoothstep(.62, .98, min(color.r, min(color.g, color.b))), lines = dot(hair, body) / max(crowd, .01);
          vec3 between = mix(main1 / max(max(main1.r, main1.g), main1.b), vec3(1.), .3);
          color *= mix(vec3(1.), between, white * clamp(.42 - lines * 1.2, 0., 1.) * min(uHair.x * 1.25, 1.) * float(uMode != 2));
          float solid = min(crowd, 1.);
          color += uRootColor * (1. - smoothstep(uBaseY, uBaseY + .13, uv.y)) * (dot(skin * body, vec4(.4)) + solid * .2) * uRootGain;
          vec3 halo = uMode == 2 ? spectrum((uv.y - uBaseY) * uHueScale - uTime * uHueSpeed) * .75 : around;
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
  // 種類 0 火星（受重力）、1 餘燼（隨風飄）、2 會閃的餘燼
  const SPARK_STEP = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uA, uB, uU, uV;
    uniform vec2 uUp;
    uniform float uDt, uTime;
    layout(location = 0) out vec4 oA;
    layout(location = 1) out vec4 oB;
    void main() {
      ivec2 at = ivec2(gl_FragCoord.xy);
      vec4 a = texelFetch(uA, at, 0), b = texelFetch(uB, at, 0);
      b.x += uDt;
      if (b.x < b.y) {
        float kind = floor(b.w);
        bool heavy = kind < .5;
        vec4 mine = vec4(1. - step(vec4(.5), abs(vec4(float((at.x + at.y * 3) % 4)) - vec4(0., 1., 2., 3.)))); // 每一顆跟著其中一層的氣流
        vec2 air = vec2(dot(texture(uU, a.xy), mine), dot(texture(uV, a.xy), mine));
        float seed = dot(vec2(at), vec2(12.9, 78.2));
        vec2 drift = vec2(sin(uTime * 1.7 + seed + a.y * 21.), cos(uTime * 1.3 + seed * 1.7 + a.x * 23.)) * (heavy ? .03 : .06);
        a.zw += (air * (heavy ? .75 : .95) + drift - a.zw) * (1. - exp(-(heavy ? 1.5 : 2.6) * uDt));
        a.zw += uUp * (heavy ? -.42 : .035) * uDt;
        a.xy += a.zw * uDt;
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
      bool streak = kind < .5;
      if (!streak) dir = vec2(0., 1.);
      float size = b.z * (1. - .45 * k);
      float seed = fract(sin(float(gl_InstanceID) * 12.9898) * 43758.5453);
      float light = streak ? .75 + .25 * sin(uTime * 31. + seed * 60.) : .65 + .35 * sin(uTime * 5. + seed * 60.);
      if (kind > 1.5 && kind < 2.5) light = pow(max(0., sin(uTime * (2.4 + seed * 2.) + seed * 40.)), 3.);
      vec2 along = dir * corner.y * size * (streak ? 1.6 + min(speed * 7., 7.) : 2.4);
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
    void main() {
      float d = dot(q, q);
      float core = exp(-d * 9.), halo = exp(-d * 2.6) * smoothstep(1., .5, d);
      vec3 c = ramp(clamp(.98 - vInfo.x * .72 - vInfo.z * .5, .12, 1.));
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
    let way;
    let grain;
    let wayAge = [0, 0.5]; // 兩批細絲各走了多久（0～1，走完一輪就換一批）
    let waySeed = [0, 0.37];
    const CORE = ['velocity', 'curl', 'vorticity', 'divergence', 'pressure', 'project', 'fade', 'heat', 'tint', 'smoke', 'silk', 'copy', 'blur', 'flame', 'bed', 'finish', 'grain', 'way'];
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
      way = pair(WAY_RES, 4);
      grain = null;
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
      makeGrain();
      gl.bindVertexArray(null);
    }
    /** 細絲的紋理：畫一次，之後只要查表。 */
    function makeGrain() {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, GRAIN[0], GRAIN[1], 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      const buffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.disable(gl.BLEND);
      use('grain');
      gl.bindVertexArray(quadArray);
      gl.viewport(0, 0, GRAIN[0], GRAIN[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(buffer);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.generateMipmap(gl.TEXTURE_2D);
      grain = texture;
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
        [vel, prs, heat, smoke, tint, glow, haze, soft, spark, way].forEach((item) => item.clear());
        born = 0;
        sparkUntil = 0;
        coalsAt = -1;
      },
      /** 往前燒一格並畫到 canvas。 */
      frame({ size, dt, time, colors, second: other = null, up = [0, 1], wind = [0, 0], shift = [0, 0], pokes = [], params: p, bed = null, span = 2.6, render = true, coarse = false }) {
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
          setValues(u, { uUp: up, uWind: wind, uDt: h, uLift: p.lift, uDamp: p.damp, uDrive: p.drive, uSmokeLift: p.smokeLift, uFloor: p.floor, uTime: time % 1000, uWild: p.wild, uStiff: p.stiff, uDraft: p.draft, uStretch: p.stretch, uLean: p.lean, uAir: p.air, uPokeR: radii });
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
          setValues(u, { uDt: h, uCool: p.cool, uCoolK: p.coolHot, uCatch: p.catch, uBaseY: p.baseY, uSpan: span, uRes: heat.read.size, uTime: time % 1000, uMottle: p.mottle, uCrisp: p.crisp, uFiber: p.fiber, uChill: p.chill });
          blit(heat.write);
          heat.swap();

          // 細絲跟著空氣走一步；走完一輪的那一批這時候看不見，悄悄換掉
          const keep = [1, 1];
          for (let k = 0; k < 2; k += 1) {
            wayAge[k] += h / WAY_PERIOD;
            if (wayAge[k] >= 1) {
              wayAge[k] %= 1;
              waySeed[k] = (waySeed[k] + 0.618) % 1;
              keep[k] = 0;
            }
          }
          u = use('way');
          air(u, 0);
          for (let k = 0; k < 4; k += 1) bindTexture(u, `uWay${k}`, 2 + k, way.read.textures[k]);
          setValues(u, { uDt: h, uKeep: keep });
          blit(way.write);
          way.swap();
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
          setValues(u, { uUp: up, uDt: dt, uTime: time % 1000 });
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

        // 由後往前畫：炭床 → 火 → 火星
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
        bindTexture(u, 'uGrain', 5, grain);
        for (let k = 0; k < 4; k += 1) bindTexture(u, `uWay${k}`, 6 + k, way.read.textures[k]);
        setColors(u, colors);
        if (other) gl.uniform3fv(u.uTwo, second);
        gl.uniform1i(u.uMode, p.mode);
        setValues(u, {
          ...shared, uDuo: other ? 1 : 0, uPixels: canvas.width, uShift: shift, uGlowGain: p.glow, uSmokeGain: p.smoke, uExposure: p.exposure,
          uHueSpeed: p.hueSpeed, uHueScale: p.hueScale, uFill: p.fill, uSkin: p.skin, uRoot: p.root, uRootGain: p.rootGain,
          uRootColor: p.rootColor, uMist: p.mist, uVeil: p.veil, uAura: p.aura, uThick: p.thick, uShade: p.shade, uTone: p.tone, uDepth: p.depth,
          uFine: quality > 0.7 ? 1 : 0, uRound: p.round, uHalo: (p.halo || colors.primary).map((v) => v / 255), uTip: p.tip, uHair: p.hair, uMix: [1 - Math.abs(2 * wayAge[0] - 1), waySeed[0], waySeed[1]]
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

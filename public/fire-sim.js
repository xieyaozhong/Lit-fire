// 火的流體模擬與繪圖（WebGL2，在手機的繪圖晶片上算）。
//
// fluid-fire.js 決定「火從哪裡燒起、往哪裡去」（每種火、每個變體的個性）；這裡負責讓它真的燒起來：
//   1. 火種把熱與速度灑進一個看不見的空氣場；
//   2. 熱空氣往上浮、推開旁邊的空氣、捲出渦流（不可壓縮流體，每一格都解一次）；
//   3. 熱被氣流帶著走、邊走邊冷卻，冷到一半變成煙；
//   4. 依溫度上色：最熱的地方白熱，往外依序是亮色、主色、次色、暗色；融合火有兩套顏色在火裡交纏；
//   5. 火星與餘燼也在同一個空氣場裡，真的會被火的氣流捲上去；
//   6. 炭床、海面、極光、日出、星盤、月面是火所在的場景。
// 手機不支援時 create() 回傳 null，畫面會自動改用原本的畫法（themed-fire.js）。
(() => {
  const VEL_RES = 128; // 空氣流動的格數
  const HEAT_RES = 512; // 熱與煙的格數：越細，火舌的摺子越清楚
  const SRC_RES = 256; // 火種
  const SOFT_RES = 128; // 火舌裡外的深淺
  const GLOW_RES = 64; // 光暈
  const SPARK_SIDE = 32; // 火星最多 32×32 顆
  const MAX_SPARKS = SPARK_SIDE * SPARK_SIDE;
  const MAX_SPLATS = 900;
  const FLOATS = 7; // x, y, 半徑, 熱, vx, vy, 色（0＝第一把火、1＝第二把火）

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

  const COLORS = `
      uniform vec3 uWhite, uLight, uPrimary, uSecondary, uDark;
      vec3 ramp(float t) {
        // 暗的地方多留一點次色：淡黃、淡藍的火直接變暗會像泥土色
        vec3 c = mix(uDark, uSecondary, smoothstep(.02, .2, t));
        c = mix(c, uPrimary, smoothstep(.23, .56, t));
        c = mix(c, uLight, smoothstep(.52, .83, t));
        return mix(c, uWhite, smoothstep(.78, 1., t));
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

  const SHADERS = {
    // 空氣：被自己帶著走、熱的往上浮、順著火種的方向流
    velocity: `${HEAD}
      uniform sampler2D uVel, uHeat, uSrc;
      uniform vec2 uUp, uWind;
      uniform float uDt, uLift, uDamp, uDrive, uSmokeLift, uFloor, uTime, uWild, uStiff;
      uniform vec2 uDraft; // 火堆自己抽上來的風：強度、寬度
      ${NOISE}
      // 轉個角度、再推歪一點：格子狀的雜訊會讓火的邊緣長出一排整齊的倒刺
      float swirlField(vec2 p) {
        p = mat2(.8, .6, -.6, .8) * p;
        p += (vnoise(p * .47 + 5.) - .5) * vec2(1.9, -1.4);
        return vnoise(p) + .42 * vnoise(p * 1.93 + 17.);
      }
      uniform vec4 uPoke[3];
      uniform vec3 uPokeR;
      void main() {
        vec2 v = texture(uVel, uv).xy;
        // 橫向的阻力大一點：真的火是立體的，不會像平面的煙那樣左右亂倒
        vec2 a = texture(uVel, uv - uDt * v).xy * exp(-vec2(uDamp + uStiff, uDamp) * uDt);
        vec2 h = texture(uHeat, uv).rg;
        a += uUp * ((uLift * h.r + uSmokeLift * h.g) * uDt);
        a += uWind * (min(h.r * 2.5, 1.) * uDt);
        // 周圍空氣的亂流：把火撕成一片片火舌
        // （跟著火一起往上走，不然火經過時會被切成一格一格的鋸齒）
        vec2 q = vec2(uv.x * 7., uv.y * 5.5 - uTime * (2.3 + uDraft.x * 3.2));
        float n0 = swirlField(q);
        vec2 stir = vec2(swirlField(q + vec2(0., .12)) - n0, n0 - swirlField(q + vec2(.12, 0.))) / .12;
        a += stir * (uWild * min(h.r * 3., 1.) * uDt);
        // 火堆會抽風：整柱空氣一起往上走，火舌才會拉長，不會捲成一朵香菇
        float off = (uv.x - .5) / uDraft.y;
        a.y += max(0., uDraft.x * exp(-off * off) * smoothstep(uFloor, uFloor + .12, uv.y) - a.y) * (1. - exp(-5. * uDt));
        vec4 s = texture(uSrc, uv);
        float hot = s.r + s.g;
        a = mix(a, s.ba / max(hot, 1e-4), 1. - exp(-hot * uDrive * uDt));
        vec2 d0 = (uv - uPoke[0].xy) / max(uPokeR.x, 1e-3);
        vec2 d1 = (uv - uPoke[1].xy) / max(uPokeR.y, 1e-3);
        vec2 d2 = (uv - uPoke[2].xy) / max(uPokeR.z, 1e-3);
        a += uPoke[0].zw * exp(-dot(d0, d0)) + uPoke[1].zw * exp(-dot(d1, d1)) + uPoke[2].zw * exp(-dot(d2, d2));
        a.x *= smoothstep(0., .05, uv.x) * smoothstep(0., .05, 1. - uv.x);
        a.y *= smoothstep(0., .03, uv.y);
        // 地面：冷的寒氣流到地上會往兩旁散開
        if (uFloor > 0. && uv.y < uFloor) a.y = max(a.y, 0.);
        o = vec4(clamp(a, -4., 4.), 0., 1.);
      }`,
    curl: `${HEAD}
      uniform sampler2D uVel;
      uniform vec2 uTexel;
      void main() {
        float l = texture(uVel, uv - vec2(uTexel.x, 0.)).y;
        float r = texture(uVel, uv + vec2(uTexel.x, 0.)).y;
        float b = texture(uVel, uv - vec2(0., uTexel.y)).x;
        float t = texture(uVel, uv + vec2(0., uTexel.y)).x;
        o = vec4(.5 * (r - l - t + b) / uTexel.x, 0., 0., 1.);
      }`,
    // 渦流：把格子磨掉的小漩渦補回來，火舌才會捲
    vorticity: `${HEAD}
      uniform sampler2D uVel, uCurl;
      uniform vec2 uTexel;
      uniform float uDt, uSwirl;
      void main() {
        float l = abs(texture(uCurl, uv - vec2(uTexel.x, 0.)).r);
        float r = abs(texture(uCurl, uv + vec2(uTexel.x, 0.)).r);
        float b = abs(texture(uCurl, uv - vec2(0., uTexel.y)).r);
        float t = abs(texture(uCurl, uv + vec2(0., uTexel.y)).r);
        float c = clamp(texture(uCurl, uv).r, -60., 60.);
        vec2 n = vec2(r - l, t - b);
        n /= length(n) + 1e-3;
        vec2 f = vec2(n.y, -n.x) * c * uSwirl * uTexel.x;
        o = vec4(texture(uVel, uv).xy + f * uDt, 0., 1.);
      }`,
    divergence: `${HEAD}
      uniform sampler2D uVel, uSrc;
      uniform vec2 uTexel;
      uniform float uExpand;
      void main() {
        float l = texture(uVel, uv - vec2(uTexel.x, 0.)).x;
        float r = texture(uVel, uv + vec2(uTexel.x, 0.)).x;
        float b = texture(uVel, uv - vec2(0., uTexel.y)).y;
        float t = texture(uVel, uv + vec2(0., uTexel.y)).y;
        // 燃燒會膨脹：火種所在的地方把空氣往外推
        vec2 s = texture(uSrc, uv).rg;
        float burn = 1. - exp(-s.r - s.g);
        o = vec4(.5 * (r - l + t - b) - burn * uExpand * uTexel.x, 0., 0., 1.);
      }`,
    pressure: `${HEAD}
      uniform sampler2D uPrs, uDiv;
      uniform vec2 uTexel;
      void main() {
        float l = texture(uPrs, uv - vec2(uTexel.x, 0.)).r;
        float r = texture(uPrs, uv + vec2(uTexel.x, 0.)).r;
        float b = texture(uPrs, uv - vec2(0., uTexel.y)).r;
        float t = texture(uPrs, uv + vec2(0., uTexel.y)).r;
        o = vec4((l + r + b + t - texture(uDiv, uv).r) * .25, 0., 0., 1.);
      }`,
    project: `${HEAD}
      uniform sampler2D uPrs, uVel;
      uniform vec2 uTexel;
      void main() {
        float l = texture(uPrs, uv - vec2(uTexel.x, 0.)).r;
        float r = texture(uPrs, uv + vec2(uTexel.x, 0.)).r;
        float b = texture(uPrs, uv - vec2(0., uTexel.y)).r;
        float t = texture(uPrs, uv + vec2(0., uTexel.y)).r;
        o = vec4(texture(uVel, uv).xy - vec2(r - l, t - b), 0., 1.);
      }`,
    fade: `${HEAD}
      uniform sampler2D uPrs;
      void main() { o = texture(uPrs, uv) * .8; }`,
    // 熱：被空氣帶著走、冷卻、變成煙；新的熱從火種慢慢點著。r 溫度、g 煙、b 兩把火的比例
    heat: `${HEAD}
      uniform sampler2D uVel, uHeat, uSrc;
      uniform float uDt, uCool, uCoolK, uCatch, uSoot, uSmokeFade, uBaseY, uSpan, uRes, uTime, uMottle, uCrisp;
      ${NOISE}
      // 銳利的取樣（Catmull-Rom）：熱每一格都要被搬一次，用一般的內插會越搬越糊，火就像果凍
      vec4 carry(vec2 p) {
        vec2 at = p * uRes, tc = floor(at - .5) + .5, f = at - tc;
        vec2 w0 = f * (-.5 + f * (1. - .5 * f)), w1 = 1. + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2. - 1.5 * f)), w3 = f * f * (-.5 + .5 * f);
        vec2 w = w1 + w2, t0 = (tc - 1.) / uRes, t1 = (tc + w2 / w) / uRes, t3 = (tc + 2.) / uRes;
        vec4 c = (texture(uHeat, vec2(t0.x, t1.y)) * w0.x + texture(uHeat, t1) * w.x + texture(uHeat, vec2(t3.x, t1.y)) * w3.x) * w.y
          + texture(uHeat, vec2(t1.x, t0.y)) * w.x * w0.y + texture(uHeat, vec2(t1.x, t3.y)) * w.x * w3.y;
        c /= (w0.x + w.x + w3.x) * w.y + w.x * (w0.y + w3.y);
        // 不能超出附近四格的範圍，否則邊緣會抖
        ivec2 i = ivec2(tc);
        vec4 a = texelFetch(uHeat, i, 0), b = texelFetch(uHeat, i + ivec2(1, 0), 0), d = texelFetch(uHeat, i + ivec2(0, 1), 0), e = texelFetch(uHeat, i + 1, 0);
        return clamp(c, min(min(a, b), min(d, e)), max(max(a, b), max(d, e)));
      }
      void main() {
        vec2 v = texture(uVel, uv).xy;
        vec2 from = uv - uDt * v;
        vec4 h = mix(texture(uHeat, from), carry(from), uCrisp);
        // 竄得太高的火尖冷得快，不會頂到畫布邊
        float high = smoothstep(1.15, 1.75, (uv.y - uBaseY) * uSpan);
        // 冷熱不均：混到冷空氣的地方先暗下來，火裡才有一條條的紋理與破洞
        vec2 q = vec2(uv.x * 15., uv.y * 8. - uTime * 4.6);
        // （再怎麼樣都要冷一點，小於零的話空中會憑空自己燒起來）
        float cold = max(.18, 1. + uMottle * (vnoise(q) * 1.3 + vnoise(q * 2.3 + 9.) * .9 - 1.1));
        float T = max(0., h.r - uDt * (uCool * (1. + 6. * high) + uCoolK * h.r * h.r) * cold);
        // 沿著這一步走過的路，分三小步點著（只看終點的話，火裡會留下一圈圈的紋路）
        float rate = 1. - exp(-uDt * uCatch / 3.), add = 0.;
        vec2 fed = vec2(0.);
        for (int i = 1; i <= 3; i++) {
          vec2 s = texture(uSrc, mix(from, uv, float(i) / 3.)).rg;
          float more = max(0., 1. - exp(-s.r - s.g) - T) * rate;
          T += more;
          add += more;
          fed += s;
        }
        float hot = fed.r + fed.g;
        float tint = mix(h.b, fed.g / max(hot, 1e-4), clamp(add * 6. / (T + .02) * step(1e-4, hot), 0., 1.));
        float smoke = h.g * exp(-uDt * uSmokeFade);
        smoke += uDt * uSoot * smoothstep(.015, .1, h.r) * (1. - smoothstep(.12, .3, h.r));
        vec2 e = smoothstep(vec2(0.), vec2(.04), uv) * smoothstep(vec2(0.), vec2(.04), 1. - uv);
        float keep = mix(.9, 1., e.x * e.y);
        o = vec4(T * keep, min(smoke, 1.6) * keep, tint, 1.);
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
    // 火身：依溫度上色
    flame: `${HEAD}
      uniform sampler2D uHeat, uGlow, uSoft;
      uniform vec2 uTexel;
      uniform vec3 uRootColor;
      uniform vec3 uTwo[5]; // 融合火的第二套顏色（白熱、亮、主、次、暗）
      uniform float uDuo;
      uniform float uTime, uSpan, uDetail, uGlowGain, uSmokeGain, uExposure, uBaseY, uHueSpeed, uHueScale, uFill, uSkin, uRoot, uRootGain, uStrand, uMist;
      uniform vec3 uThick; // 薄處的亮度、厚處的亮度、多厚算厚
      uniform vec4 uShade; // 火舌邊緣、裡面的亮度；底光、熱光
      uniform vec3 uTone; // 曝光、飽和、總亮度
      uniform int uMode; // 0 一般、1 黑火、2 虹焰
      ${NOISE}
      ${COLORS}
      vec3 ramp2(float t) {
        vec3 c = mix(uTwo[4], uTwo[3], smoothstep(.02, .2, t));
        c = mix(c, uTwo[2], smoothstep(.23, .56, t));
        c = mix(c, uTwo[1], smoothstep(.52, .83, t));
        return mix(c, uTwo[0], smoothstep(.78, 1., t));
      }
      // 圓滑的光譜：相鄰的顏色互相滲過去，沒有生硬的色帶
      vec3 spectrum(float h) { return .5 + .5 * cos(6.28318 * (h - vec3(0., .33, .67))); }
      void main() {
        // 往上流的細碎亂流：補上格子解析不到的細紋
        float up = clamp((uv.y - uBaseY) * 2.2, 0., 1.);
        vec2 q = vec2(uv.x * 11., uv.y * 6.5 - uTime * 2.1);
        vec2 w = vec2(fbm(q), fbm(q + 19.7)) - .5;
        vec2 p = uv + w * uDetail * (.25 + up);
        vec3 h = texture(uHeat, p).rgb;
        float T = h.r;
        float l = texture(uHeat, p - vec2(uTexel.x, 0.)).r;
        float r = texture(uHeat, p + vec2(uTexel.x, 0.)).r;
        float b = texture(uHeat, p - vec2(0., uTexel.y)).r;
        float t = texture(uHeat, p + vec2(0., uTexel.y)).r;
        float skin = clamp(length(vec2(r - l, t - b)) * 3.2, 0., 1.);
        // 細絲：火裡一縷縷往上的明暗
        float strand = fbm(vec2(p.x * 24., p.y * 6.5 - uTime * 3.2));
        T *= 1. - uStrand * .5 + uStrand * strand;
        // 火根：剛從炭裡冒出來的地方比較透
        T *= 1. - .92 * smoothstep(1.3, 1.75, (uv.y - uBaseY) * uSpan); // 竄出火環太高的碎火淡掉
        float root = uRoot > 0. ? smoothstep(uBaseY - .03, uBaseY + uRoot, uv.y) : 1.;
        T *= mix(.3, 1., root);
        float body = smoothstep(.035, .24, T);
        vec3 far = texture(uGlow, uv).rgb;
        float glow = far.r;
        float duo = uDuo * smoothstep(.3, .7, h.b);
        vec3 main1 = mix(uPrimary, uTwo[2], uDuo * smoothstep(.3, .7, far.b));
        vec3 color;
        float cover;
        if (uMode == 1) {
          // 黑火：火身是吞掉光的黑，只有燃燒面透出光
          float rim = pow(skin, .8) * smoothstep(.03, .16, T);
          float inner = smoothstep(.3, .8, T);
          color = mix(uSecondary, uPrimary, smoothstep(.05, .35, T)) * rim * (1.5 - inner);
          color += uLight * pow(rim, 3.) * .9 * (1. - inner);
          color += uSecondary * .1 * strand * inner;
          color = mix(color, ramp2(T) * rim * 1.4, duo);
          cover = smoothstep(.05, .22, T) * .96;
          color += main1 * glow * uGlowGain * (1. - cover);
        } else {
          // 厚薄：火的中間疊得厚，看起來亮而黃；邊緣與扯開的薄片又暗又紅、透得過去
          float thick = smoothstep(.04, uThick.z, glow);
          // 每一股火舌自己也有裡外：越靠近邊緣越暗越紅，往裡一路亮上去（不然整片同一個顏色，像剪紙）
          float inside = smoothstep(.34, .96, texture(uSoft, p).r / max(h.r, .07));
          float level = clamp(T * uExposure * mix(uThick.x, uThick.y, thick) * mix(uShade.x, uShade.y, inside), 0., 1.);
          vec3 c = mix(ramp(level), ramp2(level), duo);
          if (uMode == 2) {
            float drift = (uv.y - uBaseY) * uHueScale - uTime * uHueSpeed + (texture(uSoft, p).r - .4) * .16;
            vec3 band = spectrum(drift);
            c = mix(band * (.55 + .6 * level), mix(band, vec3(1.), .82), smoothstep(.55, 1., level));
          }
          // 像底片曝光：亮的地方往白熱靠，不會整塊死在同一個顏色
          color = c * body * (uShade.z + uShade.w * level * level) * uFill + c * skin * body * uSkin;
          color = 1. - exp(-color * uTone.x);
          color = max(mix(vec3(dot(color, vec3(.3, .59, .11))), color, uTone.y), 0.) * uTone.z; // 曝光會讓顏色變淡，補回來
          color += uRootColor * (1. - smoothstep(uBaseY, uBaseY + .13, uv.y)) * (skin * .9 + body * .25) * uRootGain;
          cover = body * (.3 + .55 * T) * min(uFill, 1.);
          color += (uMode == 2 ? c * .6 : main1) * glow * uGlowGain * (1. - body * .6);
        }
        float smoke = h.g * uSmokeGain * (1. - body);
        vec3 smokeColor = mix(vec3(.2, .185, .205), uSecondary, .12 + glow * .5) * (.5 + glow * 1.6);
        smokeColor = mix(smokeColor, mix(uPrimary, uLight, .6) * (.34 + glow * .9), uMist); // 寒氣
        color += smokeColor * smoke;
        cover = max(cover, smoke * .7);
        vec2 e = smoothstep(vec2(0.), vec2(.07), uv) * smoothstep(vec2(0.), vec2(.07), 1. - uv);
        float fade = e.x * e.y;
        color += (hash(gl_FragCoord.xy + fract(uTime)) - .5) / 255.; // 抖色：避免暗部一圈圈的色帶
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
      uniform float uTime, uBaseY, uSpan, uEmber, uShow, uFire, uCold;
      ${NOISE}
      ${COLORS}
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
        vec3 glowing = mix(uPrimary, uLight, .3) * uFire * (1.5 + 3.3 * middle);
        vec3 color = stone * (.2 + .75 * key) * (1. + 1.1 * uCold) + stone * glowing * key * 1.9;
        color += glowing * shine * .05 * (.4 + grain) * (1. - ash);
        // 火在炭裡慢慢走：有的地方亮、有的地方暗
        float walk = fbm(p * 7. + vec2(id * 9., -uTime * .11));
        float spot = smoothstep(.4, .74, walk + ember * .2);
        float under = smoothstep(.3, -.8, slope.y);
        float slitHot = crack * (.1 + .62 * spot + .22 * under);
        float faceHot = (spot * spot * (.16 + .5 * grain) + under * .18) * (1. - ash * .7);
        float hot = min(ember * (slitHot + faceHot), .68);
        return color + ramp(.06 + .82 * hot) * pow(hot, 1.15) * 1.9;
      }
      void main() {
        vec2 p = (uv - vec2(.5, uBaseY)) * uSpan;
        float ring = length(p - vec2(0., .6));
        if (p.y > .16 || ring > 1.) { o = vec4(0.); return; }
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
        vec3 color = vec3(.012, .009, .011) + ramp(.08 + .5 * deep) * pow(deep, 1.3) * 1.25;
        if (b.x < .99) { // 被上層蓋住的就不必算
          if (a.x > .01) color = mix(color, shade(p, a.y, qa, na, wide * breathA, middle) * .72, a.x);
          color *= 1. - .55 * coal(p + vec2(.014, .034), vec2(0.), 0., q0, n0).x; // 上層炭壓在下層上的影子
        }
        if (b.x > .01) color = mix(color, shade(p, b.y, qb, nb, wide * breathB, middle), b.x);
        float cover = max(max(a.x, b.x), fill);
        color *= mix(.12, 1., smoothstep(-.4, -.1, p.y)) * smoothstep(1., .93, ring);
        o = vec4(max(color, 0.), 1.) * cover * smoothstep(1., .985, ring) * uShow;
      }`,
    // 海：三層浪、月亮、碎在水上的月光
    sea: `${SCENE}
      uniform vec4 uWave[3]; // 高度、浪高、疏密、相位
      uniform float uFlood, uMoon;
      float crest(float a) { return 2. * pow(.5 + .5 * sin(a), 1.7) - 1.; }
      float wave(float x, vec4 w) {
        return w.x + w.y * (.62 * crest(x * w.z - w.w) + .26 * crest(x * w.z * 2.17 - w.w * 1.43 + 1.3) + .12 * sin(x * w.z * 4.3 - w.w * 2.2 + 4.1));
      }
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        vec2 m = vec2(.3, .5);
        float dm = length(p - m);
        // 夜空與月
        vec3 c = mix(uDark * .1, uSecondary * .13, smoothstep(.9, -.2, p.y));
        c += vec3(.8, .9, 1.) * stars(p, 13.) * .55 * smoothstep(-.1, .3, p.y);
        float cloud = fbm(vec2(p.x * 1.7 - uTime * .03, p.y * 4.5));
        c += mix(uSecondary, uPrimary, .4) * smoothstep(.5, .85, cloud) * .14 * smoothstep(-.1, .4, p.y);
        vec3 moon = mix(uLight, vec3(1.), .55);
        float face = smoothstep(.135, .128, dm);
        c = mix(c, moon * (.82 + .25 * fbm(p * 13.)), face * min(1., uMoon));
        c += moon * (exp(-dm * 6.5) * .3 + exp(-dm * 2.1) * .1) * uMoon;
        // 由遠到近三層
        for (int i = 0; i < 3; i++) {
          float f = float(i);
          float h = wave(p.x, uWave[i]);
          float d = h - p.y;
          float cover = smoothstep(-.004, .006, d);
          float depth = clamp(d * (2.6 - f * .5), 0., 1.);
          vec3 water = mix(uSecondary * (.34 + .1 * f), uDark * .12, smoothstep(0., .8, depth));
          // 浪峰的薄處透光
          float high = clamp((h - uWave[i].x) / max(uWave[i].y, 1e-3) * .5 + .5, 0., 1.);
          water += uPrimary * exp(-d * 17.) * (.18 + .6 * high * high) * (.55 + .6 * uFlood);
          // 水面橫向的波光
          float persp = 9. + 26. * depth;
          float ripple = vnoise(vec2(p.x * (7. + f * 3.) + sin(p.y * 24. + uTime) * .35, mix(d, uWave[i].x - p.y, .55) * persp * 2.6 + uTime * (.5 + f * .25)));
          water += uPrimary * pow(ripple, 5.) * (.42 - .28 * depth) * (.55 + .45 * uFlood);
          // 月光在水上碎成一條光路
          float lane = exp(-pow((p.x - m.x) / (.07 + (uWave[0].x + .1 - p.y) * .34), 2.));
          float glint = pow(vnoise(vec2((p.x - m.x) * 17., d * persp * 3.4 - uTime * 1.7 + f * 7.)), 5.5);
          water += moon * lane * glint * 2.3 * uMoon * (1.1 - .55 * uFlood);
          c = mix(c, water, cover);
          c += mix(uPrimary, uLight, .55) * exp(-abs(d) * 85.) * (.28 + .5 * high) * (.5 + .16 * f);
        }
        finish(c, 1., p);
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
    // 日出：太陽、雲與地平線
    sun: `${SCENE}
      uniform float uSunY, uSunR, uRise, uHorizon;
      void main() {
        vec2 p = (uv - .5) * uSpan;
        if (length(p) > 1.01) { o = vec4(0.); return; }
        float ground = uHorizon;
        vec2 s = p - vec2(0., uSunY);
        float d = length(s);
        float up = clamp((p.y - ground) / 1.5, 0., 1.);
        vec3 c = mix(uSecondary * (.16 + .5 * uRise), uDark * (.1 + .16 * uRise), smoothstep(0., .75, up));
        c = mix(c, vec3(.012, .012, .03), smoothstep(.35, 1.1, up) * (1. - uRise * .45));
        c += uPrimary * exp(-d * (3.6 - uRise)) * (.35 + .5 * uRise);
        // 光芒
        float ang = atan(s.y, s.x);
        float rays = pow(vnoise(vec2(ang * 5.5, uTime * .09)), 2.) * .75 + pow(vnoise(vec2(ang * 13. + 9., -uTime * .13)), 3.) * .6;
        c += mix(uPrimary, uLight, .4) * rays * exp(-d * 1.7) * uRise * smoothstep(uSunR, uSunR + .14, d) * .95;
        // 橫雲：下緣被太陽照亮
        float cl = fbm(vec2(p.x * 1.5 + uTime * .02, p.y * 9. + 3.));
        float cloud = smoothstep(.52, .78, cl) * smoothstep(0., .16, p.y - ground) * smoothstep(.85, .3, p.y - ground);
        c = mix(c, mix(uDark * .4, uPrimary, .55 * uRise + .25) * (.45 + 1.1 * exp(-d * 1.8)), cloud * .55);
        // 太陽
        float disc = smoothstep(uSunR + .008, uSunR - .008, d);
        vec3 face = mix(uLight, uWhite, .55 + .45 * smoothstep(uSunR, 0., d));
        c = mix(c, face, disc);
        // 地面與水光
        float below = ground - p.y;
        vec3 land = uDark * .08 + uSecondary * .1 * exp(-below * 6.);
        float lane = exp(-pow(p.x / (.09 + below * .75), 2.));
        float glint = pow(vnoise(vec2(p.x * 13., below * 46. + uTime * 1.2)), 3.);
        land += mix(uPrimary, uLight, .4) * lane * glint * (1.3 * uRise + .15);
        c = mix(c, land, smoothstep(-.003, .003, below));
        c += uLight * exp(-abs(below) * 60.) * (.18 + .55 * uRise) * exp(-abs(p.x) * 1.3);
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

  const SPLAT_VERTEX = `#version 300 es
    precision highp float;
    layout(location = 0) in vec4 aSpot;
    layout(location = 1) in vec3 aFlow;
    uniform float uRes;
    out vec4 vSpot;
    void main() {
      gl_Position = vec4(aSpot.xy * 2. - 1., 0., 1.);
      gl_PointSize = max(2., aSpot.z * 2. * uRes);
      vSpot = vec4(aSpot.w * (1. - aFlow.z), aSpot.w * aFlow.z, aFlow.xy * aSpot.w);
    }`;
  const SPLAT_FRAGMENT = `#version 300 es
    precision highp float;
    in vec4 vSpot;
    out vec4 o;
    void main() {
      vec2 d = gl_PointCoord * 2. - 1.;
      float w = 1. - dot(d, d);
      if (w <= 0.) discard;
      o = vSpot * (w * w);
    }`;

  // 火星：一顆佔兩格貼圖 A(x, y, vx, vy)、B(年齡, 壽命, 大小, 種類＋冷熱)
  // 種類 0 火星（受重力）、1 餘燼（隨風飄）、2 會閃的餘燼、3 星點、4 彩屑
  const SPARK_STEP = `#version 300 es
    precision highp float;
    precision highp sampler2D;
    uniform sampler2D uA, uB, uVel;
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
        bool heavy = kind < .5 || kind > 3.5;
        vec2 air = texture(uVel, a.xy).xy;
        float seed = dot(vec2(at), vec2(12.9, 78.2));
        vec2 drift = vec2(sin(uTime * 1.7 + seed + a.y * 21.), cos(uTime * 1.3 + seed * 1.7 + a.x * 23.)) * (heavy ? .03 : .06);
        a.zw += (air * (heavy ? .75 : .95) + drift - a.zw) * (1. - exp(-(heavy ? 1.5 : 2.6) * uDt));
        a.zw += uUp * (kind > 2.5 && kind < 3.5 ? 0. : heavy ? -.42 : .035) * uDt;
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
      if (kind > 2.5 && kind < 3.5) light = .55 + .45 * sin(uTime * 13. + seed * 50.);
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
      } else if (vInfo.y > 3.5) {
        c = mix(hue(vInfo.z * 1.02), vec3(1.), .25);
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
    function target(size, layers = 1) {
      const textures = Array.from({ length: layers }, () => makeTexture(size, layers > 1));
      const buffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      textures.forEach((texture, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, texture, 0));
      if (layers > 1) gl.drawBuffers(textures.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('framebuffer');
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      return { texture: textures[0], textures, buffer, size };
    }
    const pair = (size, layers = 1) => {
      let a = target(size, layers);
      let b = target(size, layers);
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
    let glow;
    let soft;
    let spark;
    let film = null;
    let coals = null; // 炭床變化慢，隔幾格才重畫一次
    let coalsAt = -1;
    let quadArray;
    let spotBuffer;
    let spotArray;
    let emptyArray;
    const CORE = ['velocity', 'curl', 'vorticity', 'divergence', 'pressure', 'project', 'fade', 'heat', 'copy', 'blur', 'flame', 'bed', 'finish'];
    function setup() {
      programs = Object.fromEntries(CORE.map((name) => [name, link(VERTEX, SHADERS[name])]));
      programs.splat = link(SPLAT_VERTEX, SPLAT_FRAGMENT);
      programs.sparkStep = link(VERTEX, SPARK_STEP);
      programs.sparkDraw = link(SPARK_VERTEX, SPARK_FRAGMENT);
      vel = pair(VEL_RES);
      prs = pair(VEL_RES);
      heat = pair(HEAT_RES);
      glow = pair(GLOW_RES);
      soft = pair(SOFT_RES);
      src = target(SRC_RES);
      div = target(VEL_RES);
      curl = target(VEL_RES);
      spark = pair(SPARK_SIDE, 2);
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
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, FLOATS * 4, 16);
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
      const name = ['sea', 'moon', 'galaxy', 'sun', 'aurora'].find((item) => !programs[item] && !failed.has(item));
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

    /** 跟不上的手機改用粗一點的格子算熱；換的時候把正在燒的火抄過去，畫面不會斷。 */
    function fitHeat() {
      const want = quality <= 0.6 ? HEAT_RES / 2 : quality >= 0.8 ? HEAT_RES : heat.read.size;
      if (want === heat.read.size) return;
      const next = pair(want);
      const u = use('copy');
      bindTexture(u, 'uTex', 0, heat.read.texture);
      blit(next.write);
      next.swap();
      heat.dispose();
      heat = next;
    }

    const texelV = 1 / VEL_RES;
    const texelH = 1.25 / HEAT_RES;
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
      /** 一顆火種：位置、半徑、速度都用畫布比例（0–1，y 向上）。 */
      add(x, y, radius, amount, vx, vy, tint = 0) {
        if (spotCount >= MAX_SPLATS || !(amount > 0.004)) return;
        const at = spotCount * FLOATS;
        spots[at] = x;
        spots[at + 1] = y;
        spots[at + 2] = radius;
        spots[at + 3] = amount;
        spots[at + 4] = vx;
        spots[at + 5] = vy;
        spots[at + 6] = tint;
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
      reset() {
        if (lost) return;
        gl.clearColor(0, 0, 0, 0);
        [vel, prs, heat, glow, soft, spark].forEach((item) => item.clear());
        born = 0;
        sparkUntil = 0;
        coalsAt = -1;
      },
      /** 往前燒一格並畫到 canvas。 */
      frame({ size, dt, time, colors, second: other = null, up = [0, 1], wind = [0, 0], pokes = [], params: p, bed = null, scene = null, span = 2.6, render = true }) {
        if (lost) return false;
        const pixels = Math.max(64, Math.min(960, Math.round(size * (0.55 + 0.45 * quality))));
        if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
        gl.disable(gl.BLEND);
        gl.clearColor(0, 0, 0, 0);
        fitHeat();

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
          let u = use('velocity');
          bindTexture(u, 'uVel', 0, vel.read.texture);
          bindTexture(u, 'uHeat', 1, heat.read.texture);
          bindTexture(u, 'uSrc', 2, src.texture);
          gl.uniform4fv(u.uPoke, poke);
          setValues(u, { uUp: up, uWind: wind, uDt: h, uLift: p.lift, uDamp: p.damp, uDrive: p.drive, uSmokeLift: p.smokeLift, uFloor: p.floor, uTime: time % 1000, uWild: p.wild, uStiff: p.stiff, uDraft: p.draft, uPokeR: radii });
          blit(vel.write);
          vel.swap();

          u = use('curl');
          bindTexture(u, 'uVel', 0, vel.read.texture);
          gl.uniform2f(u.uTexel, texelV, texelV);
          blit(curl);

          u = use('vorticity');
          bindTexture(u, 'uVel', 0, vel.read.texture);
          bindTexture(u, 'uCurl', 1, curl.texture);
          setValues(u, { uTexel: [texelV, texelV], uDt: h, uSwirl: p.swirl });
          blit(vel.write);
          vel.swap();

          u = use('divergence');
          bindTexture(u, 'uVel', 0, vel.read.texture);
          bindTexture(u, 'uSrc', 1, src.texture);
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
          bindTexture(u, 'uPrs', 0, prs.read.texture);
          bindTexture(u, 'uVel', 1, vel.read.texture);
          gl.uniform2f(u.uTexel, texelV, texelV);
          blit(vel.write);
          vel.swap();

          u = use('heat');
          bindTexture(u, 'uVel', 0, vel.read.texture);
          bindTexture(u, 'uHeat', 1, heat.read.texture);
          bindTexture(u, 'uSrc', 2, src.texture);
          setValues(u, { uDt: h, uCool: p.cool, uCoolK: p.coolHot, uCatch: p.catch, uSoot: p.soot, uSmokeFade: p.smokeFade, uBaseY: p.baseY, uSpan: span, uRes: heat.read.size, uTime: time % 1000, uMottle: p.mottle, uCrisp: p.crisp });
          blit(heat.write);
          heat.swap();
        }

        // 火星跟著同一陣氣流走
        sparkClock += dt;
        flushSparks();
        const sparking = sparkClock < sparkUntil + 0.1;
        if (sparking) {
          const u = use('sparkStep');
          bindTexture(u, 'uA', 0, spark.read.textures[0]);
          bindTexture(u, 'uB', 1, spark.read.textures[1]);
          bindTexture(u, 'uVel', 2, vel.read.texture);
          setValues(u, { uUp: up, uDt: dt, uTime: time % 1000 });
          blit(spark.write);
          spark.swap();
        }
        if (!render) return true;

        // 光暈
        let u = use('copy');
        bindTexture(u, 'uTex', 0, heat.read.texture);
        blit(soft.write);
        soft.swap();
        u = use('blur');
        for (const [x, y] of [[1, 0], [0, 1]]) {
          bindTexture(u, 'uTex', 0, soft.read.texture);
          gl.uniform2f(u.uStep, x / SOFT_RES, y / SOFT_RES);
          blit(soft.write);
          soft.swap();
        }
        u = use('copy');
        bindTexture(u, 'uTex', 0, soft.read.texture);
        blit(glow.write);
        glow.swap();
        u = use('blur');
        for (const [x, y] of [[1, 0], [0, 1], [2, 0], [0, 2]]) {
          bindTexture(u, 'uTex', 0, glow.read.texture);
          gl.uniform2f(u.uStep, x / GLOW_RES, y / GLOW_RES);
          blit(glow.write);
          glow.swap();
        }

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
            setValues(u, { uTime: time % 1000, uSpan: span, uBaseY: p.baseY, uShow: bed.show, uEmber: bed.ember, uFire: bed.fire, uCold: bed.cold });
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
          setValues(u, { ...shared, uShow: scene.show, ...scene.values });
          blit(film);
        }
        if (bedded) {
          u = use('copy');
          bindTexture(u, 'uTex', 0, coals.texture);
          blit(film);
        }
        u = use('flame');
        bindTexture(u, 'uHeat', 0, heat.read.texture);
        bindTexture(u, 'uGlow', 1, glow.read.texture);
        bindTexture(u, 'uSoft', 2, soft.read.texture);
        setColors(u, colors);
        if (other) {
          [other.white, other.light, other.primary, other.secondary, other.dark].forEach((rgb, i) => {
            for (let c = 0; c < 3; c += 1) second[i * 3 + c] = rgb[c] / 255;
          });
          gl.uniform3fv(u.uTwo, second);
        }
        gl.uniform1i(u.uMode, p.mode);
        setValues(u, {
          ...shared, uDuo: other ? 1 : 0, uTexel: [texelH, texelH], uDetail: p.detail, uGlowGain: p.glow, uSmokeGain: p.smoke, uExposure: p.exposure,
          uHueSpeed: p.hueSpeed, uHueScale: p.hueScale, uFill: p.fill, uSkin: p.skin, uRoot: p.root, uRootGain: p.rootGain,
          uRootColor: p.rootColor, uStrand: p.strand, uMist: p.mist, uThick: p.thick, uShade: p.shade, uTone: p.tone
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

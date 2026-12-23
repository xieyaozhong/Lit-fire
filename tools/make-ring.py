"""火環的圖：算出一個手工鍛打的鐵環（高度 → 法線 → 打光），輸出兩張透明圖。

  public/ring-iron.webp   冷的鐵環，只有一點月光
  public/ring-light.webp  環中央的火照在鐵上的光（只有透明度，顏色由頁面用火的顏色上）
  public/grain.png        頁面的細顆粒

用法：python3 tools/make-ring.py   （需要 numpy、Pillow、scipy）
座標：1 ＝ 點火圈的寬度。環內緣 0.400、外緣 0.496；圖比點火圈大 8%，四周留給影子。
"""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

OUT = Path(__file__).resolve().parent.parent / 'public'
SPAN = 1.08
SIZE = 1296  # 先畫大張，再縮小
FINAL = 864
rng = np.random.default_rng(20261224)

axis = (np.arange(SIZE) + 0.5) / SIZE * SPAN - SPAN / 2
X, Y = np.meshgrid(axis, axis)  # y 向下
R = np.hypot(X, Y)
A = np.arctan2(X, -Y)  # 從十二點鐘方向順時針
PX = SPAN / SIZE


def noise(scale, seed):
    """平滑雜訊，大約 -1～1；scale 是一個起伏的寬度。"""
    n = np.random.default_rng(seed).normal(size=(SIZE, SIZE)).astype(np.float32)
    n = gaussian_filter(n, scale / PX / 2.2, mode='wrap')
    return n / (n.std() * 2.2)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------- 高度 ----------
INNER, OUTER = 0.400, 0.496
wobble = noise(0.11, 1) * 0.0011 + noise(0.03, 2) * 0.0005  # 手工打的，邊緣不會完全圓
r = R + wobble
band = smooth(INNER - 0.0008, INNER + 0.0008, r) * smooth(OUTER + 0.0008, OUTER - 0.0008, r)
# 兩側捲起的邊、中間微微凹下的鐵面
lip = lambda at, half: np.sqrt(np.clip(1 - ((r - at) / half) ** 2, 0, None))
height = 0.0095 * lip(INNER + 0.0095, 0.0098) + 0.0125 * lip(OUTER - 0.0115, 0.0118)
plate = smooth(INNER + 0.012, INNER + 0.02, r) * smooth(OUTER - 0.016, OUTER - 0.024, r)
height = np.maximum(height, plate * (0.0062 + 0.9 * (r - 0.447) ** 2))
# 刻節奏的溝
GROOVE = 0.4475
groove = np.exp(-((r - GROOVE) / 0.0062) ** 4)
height -= groove * 0.0042 * plate
# 一秒一格的刻度（八格一圈）；十二點鐘的那一格最大
ticks = np.zeros_like(R)
for i in range(8):
    a = i * np.pi / 4
    d = np.angle(np.exp(1j * (A - a))) * R
    if i == 0:
        width = 0.0085 * np.clip((OUTER - 0.017 - r) / 0.022, 0, 1)
        ticks = np.maximum(ticks, smooth(0.0012, -0.0004, np.abs(d) - width) * smooth(0.4555, 0.4568, r) * smooth(0.4795, 0.4782, r))
    else:
        ticks = np.maximum(ticks, smooth(0.0026, 0.0012, np.abs(d)) * smooth(0.4585, 0.4600, r) * smooth(0.4755, 0.4740, r))
height -= ticks * 0.0032
# 鎚痕：一個個淺淺的凹面
points = []
while len(points) < 330:
    a, q = rng.uniform(-np.pi, np.pi), rng.uniform(INNER, OUTER)
    p = (np.sin(a) * q, -np.cos(a) * q)
    if all((p[0] - o[0]) ** 2 + (p[1] - o[1]) ** 2 > 0.0145 ** 2 for o in points):
        points.append(p)
points = np.array(points)
inside = band > 0.001
dist, near = cKDTree(points).query(np.stack([X[inside], Y[inside]], 1), k=1)
size = rng.uniform(0.016, 0.027, len(points))[near]
deep = rng.uniform(0.35, 1.0, len(points))[near]
dents = np.zeros_like(R)
dents[inside] = -np.clip(1 - (dist / size) ** 2, 0, None) * deep
quiet = 1 - 0.85 * groove - 0.6 * ticks
dents = gaussian_filter(dents, 0.0016 / PX)  # 鎚痕之間的稜線磨圓
height += dents * 0.0046 * quiet
# 鍛打後的氧化皮：細小的顆粒與順著圓周的刷痕
grain = noise(0.0045, 5) * 0.5 + noise(0.0022, 6) * 0.35 + noise(0.011, 7) * 0.5
angle_px = (A / (2 * np.pi) * 2600).astype(int)
streak_src = np.random.default_rng(9).normal(size=(4096, 240)).astype(np.float32)
streak_src = gaussian_filter(streak_src, (1.0, 0.9), mode='wrap')
ring_idx = np.clip(((r - INNER) / (OUTER - INNER) * 239).astype(int), 0, 239)
streak = gaussian_filter(np.random.default_rng(10).normal(size=(1400, 240)).astype(np.float32), (9, 0.7), mode='wrap')
streak /= streak.std()
streak = streak[((A + np.pi) / (2 * np.pi) * 1399).astype(int), ring_idx]
pits = np.clip(noise(0.006, 11) - 0.95, 0, None)
height += (grain * 0.00046 + streak * 0.00008 - pits * 0.0022) * quiet

# ---------- 法線 ----------
gy, gx = np.gradient(gaussian_filter(height, 0.8), PX)
nz = 1 / np.sqrt(1 + gx ** 2 + gy ** 2)
N = np.stack([-gx * nz, -gy * nz, nz])


def unit(v):
    v = np.asarray(v, dtype=np.float32)
    return v / np.linalg.norm(v)


def lit(direction):
    d = unit(direction)
    return np.clip(N[0] * d[0] + N[1] * d[1] + N[2] * d[2], 0, None)


def shine(direction, power):
    h = unit(unit(direction) + np.array([0, 0, 1.0]))
    return np.clip(N[0] * h[0] + N[1] * h[1] + N[2] * h[2], 0, None) ** power


# 凹處比較暗
around = gaussian_filter(height, 0.006 / PX)
shade = np.clip(1 + (height - around) * 240, 0.32, 1.25)

# ---------- 冷的鐵 ----------
patina = noise(0.05, 21) * 0.5 + 0.5
rust = np.clip(noise(0.024, 22) * 0.6 + noise(0.007, 23) * 0.4 - 0.28, 0, 1)
base = np.array([0.082, 0.075, 0.076])[:, None, None] * (0.72 + 0.45 * np.clip(patina, 0, 1))
base = base * (1 - 0.55 * rust) + np.array([0.120, 0.064, 0.038])[:, None, None] * 0.55 * rust
# 內緣長年被火燒過：藍紫色的燒色
burnt = smooth(INNER + 0.03, INNER + 0.004, r) * (0.55 + 0.35 * noise(0.04, 24))
base = base * (1 - 0.62 * np.clip(burnt, 0, 1)) + np.array([0.050, 0.054, 0.098])[:, None, None] * 0.62 * np.clip(burnt, 0, 1)
key, rim, top = (-0.42, -0.80, 0.42), (0.62, 0.55, 0.38), (0, -0.2, 1)
cool, warm = np.array([0.74, 0.82, 1.0])[:, None, None], np.array([1.0, 0.72, 0.52])[:, None, None]
rough = 0.55 + 0.45 * np.clip(noise(0.012, 25) * 0.5 + 0.5, 0, 1)
color = base * shade * (0.20 + 1.75 * lit(key) ** 1.25 * cool + 0.30 * lit(rim) * warm + 0.10 * lit(top))
color += cool * (0.060 * shine(key, 14) + 0.20 * shine(key, 46) + 0.34 * shine(key, 160)) * rough * np.clip(shade, 0, 1) ** 1.5
color += warm * 0.035 * shine(rim, 24) * rough
color *= 1 - 0.55 * groove * plate
color *= 1 - 0.45 * ticks
color = np.clip(color, 0, 1) ** (1 / 1.55)
# 影子：環浮在夜色上
shadow = 0.62 * np.exp(-np.clip(R - OUTER, 0, None) / 0.011) * smooth(INNER - 0.004, INNER, r)
inner_shadow = 0.55 * np.exp(-np.clip(INNER - R, 0, None) / 0.007)
alpha = np.maximum(band, np.where(R > 0.447, shadow, inner_shadow))
iron = np.concatenate([color * band / np.maximum(alpha, 1e-4), alpha[None]])

# ---------- 火照在鐵上的光 ----------
# 火心在環中央偏下，離鐵面有一點距離
light = np.zeros_like(R)
for (lx, ly, lz), gain in [((0, 0.10, 0.17), 1.0), ((0, -0.12, 0.14), 0.42)]:
    dx, dy, dz = lx - X, ly - Y, lz - height
    d = np.sqrt(dx ** 2 + dy ** 2 + dz ** 2)
    lx_, ly_, lz_ = dx / d, dy / d, dz / d
    diffuse = np.clip(N[0] * lx_ + N[1] * ly_ + N[2] * lz_, 0, None)
    hz = lz_ + 1
    hn = np.sqrt(lx_ ** 2 + ly_ ** 2 + hz ** 2)
    spec = np.clip((N[0] * lx_ + N[1] * ly_ + N[2] * hz) / hn, 0, None)
    fall = 1 / (0.12 + (d / 0.40) ** 3.4)
    light += gain * fall * (0.62 * diffuse ** 1.15 + 0.34 * spec ** 8 + 0.8 * spec ** 30 + 1.1 * spec ** 110) * (0.55 + 0.45 * rough)
light *= np.clip(shade, 0.25, 1.2) * (1 - 0.45 * groove * plate) * (1 - 0.4 * ticks)
light = (1 - np.exp(-light * 0.95)) * band
glow = np.stack([np.ones_like(R)] * 3 + [light])


def save(name, planes, quality):
    data = (np.clip(planes.transpose(1, 2, 0), 0, 1) * 255 + 0.5).astype(np.uint8)
    image = Image.fromarray(data, 'RGBA').resize((FINAL, FINAL), Image.LANCZOS)
    image.save(OUT / name, 'WEBP', quality=quality, alpha_quality=82, method=6)
    print(name, (OUT / name).stat().st_size // 1024, 'KB')
    return image


a = save('ring-iron.webp', iron, 84)
b = save('ring-light.webp', glow, 60)
# ---------- 頁面的細顆粒：蓋掉大片漸層的色帶，也讓黑底像霧面的鐵 ----------
dots = np.random.default_rng(31).normal(size=(144, 144))
dots = np.clip((dots - gaussian_filter(dots, 1.2, mode='wrap')) * 2.2 + 4, 0, 8).round().astype(np.uint8)  # 九階：前半黑、後半白
grain_image = Image.fromarray(dots, 'P')
grain_image.putpalette([v for i in range(9) for v in ([0] * 3 if i < 4 else [255] * 3)])
grain_image.save(OUT / 'grain.png', transparency=bytes(int(abs(i - 4) * (5.4 if i < 4 else 3.2)) for i in range(9)), optimize=True)
print('grain.png', (OUT / 'grain.png').stat().st_size // 1024, 'KB')

if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1:  # 預覽：冷的、照著橙光的、照著藍光的
        sheet = Image.new('RGB', (FINAL * 3, FINAL), (12, 10, 11))
        for i, tint in enumerate([None, (255, 150, 62), (105, 190, 255)]):
            sheet.paste(a, (i * FINAL, 0), a)
            if tint:
                layer = Image.new('RGBA', a.size, tint + (0,))
                layer.putalpha(b.getchannel('A'))
                sheet.paste(layer, (i * FINAL, 0), layer)
        sheet.save(sys.argv[1], quality=90)

"""標題與火名用的襯線字：從 Noto Serif CJK TC SemiBold 取出畫面上用得到的字，存成小小的 woff2。

用法：python3 tools/make-font.py   （需要 fonttools、brotli，以及系統裝有 Noto Serif CJK）
新增火焰、變體或標題後重跑一次；沒收進來的字會改用手機內建的宋體，不會變成空白。
"""
import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTCollection

ROOT = Path(__file__).resolve().parent.parent
SOURCE = '/usr/share/fonts/opentype/noto/NotoSerifCJK-SemiBold.ttc'
OUT = ROOT / 'public' / 'fire-serif.woff2'

# 火名與變體名稱直接從程式裡抓
rarity = (ROOT / 'public' / 'flame-rarity-engine-v3.js').read_text('utf8')
names = re.findall(r"^\s+'?[a-z-]+'?: \['([^']+)', '(?:common|rare|epic|special)'", rarity, re.M)
variants = re.findall(r"label: '([^']+)'", (ROOT / 'public' / 'flame-variant-system.js').read_text('utf8'))
server = re.findall(r"\['([^']{1,4})', 0\.\d+\]", (ROOT / 'server.js').read_text('utf8'))
assert len(names) >= 21 and len(variants) >= 54, (len(names), len(variants))

# 介面上用襯線字的句子
LINES = '''
傳火計畫 開始傳火 開始並接火 加入並接火 傳火 火譜 沉浸 熄滅 旅人 火印 怎麼傳火 換圖示 更換圖示
尚未點燃 用你的節奏敲亮炭火 再敲一下 再敲兩下 停手火就會成形 凝火 敲擊炭火 下 點火 先點火
常見 稀有 罕見 特殊 融合 融合火 變體 變回原本的火 新火入譜 已在譜中 黑暗之中
傳給 接到 的火 和 一起擦出了火 兩把火交融 擦出火了 各自分開 把火傳給了你 你的火還在燒 傳過 雙手 第一雙手
準備傳火 準備好了 準備接收火焰 只接火不融合 尚未擁有火焰 火已在你手中 等待另一支手機 感受到碰撞
按住熄滅 放開就停 正在熄滅 已熄滅 還沒遇見 初次點著 初次接到 初次擦出 初次融合 遇見的變體 怎麼點著
火還在炭裡 炭還是熱的 輕點一下，叫醒它 熄了 各自變回原本的火
全部 顏色 一二三四五六七八九十百千零兩 年月日 把傳出去 傳出 接下 餘溫 炭 灰 燼
'''
LATIN = ''.join(chr(c) for c in range(0x20, 0x7F)) + '・，。、：；「」『』（）！？／×—…～　％'
text = ''.join(names) + ''.join(variants) + ''.join(server) + LINES + LATIN
chars = sorted(set(text) - {'\n'})

font = next(f for f in TTCollection(SOURCE).fonts if f['name'].getDebugName(4).startswith('Noto Serif CJK TC'))
options = subset.Options()
options.flavor = 'woff2'
options.layout_features = ['kern', 'palt', 'halt', 'locl', 'ccmp', 'liga']
options.name_IDs = [0, 1, 2, 13, 14]
options.hinting = False
options.desubroutinize = False
options.notdef_outline = True
engine = subset.Subsetter(options)
engine.populate(text=''.join(chars))
engine.subset(font)
for record in font['name'].names:
    if record.nameID == 1:
        record.string = 'Fire Serif'
font.flavor = 'woff2'
font.save(OUT)
print(f'{len(chars)} 個字，{OUT.stat().st_size // 1024} KB')

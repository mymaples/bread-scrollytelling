# 改了 index.html 里的文字之后要重跑：python tools/font.py [NotoSerifSC 可变字体路径]
# 只留页面用到的字，标题和正文各一个字重。需要 pip install fonttools brotli
import io, re, sys
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

src = sys.argv[1] if len(sys.argv) > 1 else 'C:/Windows/Fonts/NotoSerifSC-VF.ttf'
body = re.search(r'<body>.*</body>', io.open('index.html', encoding='utf-8').read(), re.S).group()
chars = ''.join(sorted(set(re.sub(r'<[^>]+>|\s', '', body)) | {' ', '　'}))
for weight in (400, 600):
    f = TTFont(src)
    missing = [c for c in chars if ord(c) not in f.getBestCmap()]
    assert not missing, f'字体里没有：{missing}'
    s = Subsetter(Options(layout_features=['kern', 'palt', 'locl'], hinting=False, desubroutinize=True))
    s.populate(text=chars)
    s.subset(f)
    f = instantiateVariableFont(f, {'wght': weight})
    f.flavor = 'woff2'
    f.save(f'public/fonts/serif-{weight}.woff2')
io.open('tools/font-chars.txt', 'w', encoding='utf-8', newline='').write(chars)
print(len(chars), '个字')

# 打不开 3D 时用的静态图。改了画面之后要重跑（先 npm run dev）：
#   BARE=1 node tools/shot.mjs 1280x720 bench:0.12 bench:0.64 bench:0.84 oven:0.86 tear:0.8 dawn:1
#   python tools/stills.py
from PIL import Image
for name, shot in dict(flour='bench-0.12', proof='bench-0.64', score='bench-0.84', oven='oven-0.86', tear='tear-0.8', dawn='dawn-1').items():
    Image.open(f'tools/out/1280x720-{shot}.jpg').save(f'public/stills/{name}.webp', quality=78, method=6)

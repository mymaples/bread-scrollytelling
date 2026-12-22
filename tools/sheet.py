# 把多张截图拼成一张，省得一张张看：python tools/sheet.py out.jpg 列数 宽 图...
import sys
from PIL import Image
out,cols,w,*fs=sys.argv[1:]; cols=int(cols); w=int(w)
ims=[Image.open(f) for f in fs]; ims=[i.resize((w,round(i.height*w/i.width))) for i in ims]
h=ims[0].height; s=Image.new('RGB',(cols*w,h*((len(ims)+cols-1)//cols)))
for n,i in enumerate(ims): s.paste(i,(n%cols*w,n//cols*h))
s.save(out,quality=88)

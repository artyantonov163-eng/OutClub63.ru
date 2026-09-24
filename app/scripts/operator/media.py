"""Portable image derivatives and deployment ZIP; Python 3 + Pillow."""
import sys,json,hashlib,io,zipfile
from pathlib import Path
if sys.argv[1]=='zip':
 root=Path(sys.argv[2])
 with zipfile.ZipFile(sys.argv[3],'w',zipfile.ZIP_DEFLATED) as archive:
  for p in sorted(root.rglob('*')):
   if p.is_file(): archive.write(p,p.relative_to(root))
else:
 from PIL import Image,ImageOps
 source=Path(sys.argv[2]);out=Path(sys.argv[3]);out.mkdir(parents=True,exist_ok=True)
 im=ImageOps.exif_transpose(Image.open(source)).convert('RGB');variants=[]
 for width in sorted({min(im.width,w) for w in [480,960,1600]}):
  frame=im.resize((width,round(im.height*width/im.width)),Image.Resampling.LANCZOS)
  buf=io.BytesIO();frame.save(buf,'WEBP',quality=82,method=6);b=buf.getvalue();name=hashlib.sha256(b).hexdigest()+'.webp';(out/name).write_bytes(b)
  variants.append({'name':name,'width':width,'height':frame.height,'bytes':len(b)})
 print(json.dumps(variants))

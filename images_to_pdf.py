# -*- coding: utf-8 -*-
"""把上传的原卷图片（手机照片/JPG/PNG）整理成按页 PDF，处理 EXIF 旋转。用法: images_to_pdf.py <out.pdf> <img1> [img2 ...]"""
import sys, os, tempfile
from PIL import Image, ImageOps
import fitz

def main():
    out = sys.argv[1]; imgs = sys.argv[2:]
    if not imgs:
        raise SystemExit('no images')
    doc = fitz.open(); tmpdir = tempfile.mkdtemp(prefix='wb-paper-imgs-')
    for i, f in enumerate(imgs):
        im = ImageOps.exif_transpose(Image.open(f)).convert('RGB')
        w, h = im.size
        tmp = os.path.join(tmpdir, 'p%03d.png' % (i + 1))
        im.save(tmp, 'PNG')
        page = doc.new_page(width=w * 72.0 / 220.0, height=h * 72.0 / 220.0)
        page.insert_image(page.rect, filename=tmp)
    doc.save(out, garbage=3, deflate=True); doc.close()
    print('images to pdf', len(imgs), '->', out)

if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""图片后处理：裁掉右下角 AI 生成水印，居中正方形裁剪，缩放为 512x512 JPEG。

用法：python process_photo.py <源图片路径> <目标编号，如 MC-0082>
"""
import sys
from pathlib import Path
from PIL import Image

def process(src_path, code, quality=90):
    src = Path(src_path)
    dst = Path("static") / "dish_photos" / f"{code}.jpg"
    im = Image.open(src).convert("RGB")
    w, h = im.size
    # 裁掉底部水印带（约 9%），并从中间取正方形
    crop_h = int(h * 0.91)
    side = min(w, crop_h)
    left = (w - side) // 2
    top = 0
    im = im.crop((left, top, left + side, top + side))
    im = im.resize((512, 512), Image.LANCZOS)
    im.save(dst, "JPEG", quality=quality, optimize=True)
    print(f"OK {code}: {src.name} -> {dst} ({dst.stat().st_size} bytes)")

if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("用法: python process_photo.py <源图片> <编号>")
        sys.exit(1)
    process(sys.argv[1], sys.argv[2])

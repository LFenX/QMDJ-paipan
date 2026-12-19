"""生成软件图标。八扇门围着中五宫，右下角的开门（本位乾六宫）点亮。

改图形只改这里，需要 Pillow。运行 python assets/make_icon.py，
再按 client/README.md 的「图标」一节更新 exe 资源和网页里的同一组路径。
"""
import io
import math
from pathlib import Path
import struct

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
GROUND, IVORY, GOLD = "#c96442", "#faf9f5", "#f6c65b"
RADIUS = 7.5
# 外径、内径、门缝、中宫边长。小尺寸缝更宽，否则会糊成一圈。
NORMAL = 11.8, 7.2, 2.0, 6.6
SMALL = 12.8, 7.6, 2.8, 6.4
SIZES = 16, 20, 24, 32, 40, 48, 64, 128, 256


def gates(outer, inner, gap, _):
    half, cut = math.tan(math.pi / 8), gap / 2 / math.cos(math.pi / 8)
    for k in range(8):
        a = k * math.pi / 4
        yield [(16 + d * math.cos(a) - s * (d * half - cut) * math.sin(a),
                16 + d * math.sin(a) + s * (d * half - cut) * math.cos(a))
               for d, s in ((outer, -1), (outer, 1), (inner, 1), (inner, -1))]


def svg(shape):
    c = shape[3]
    parts = [f'<rect width="32" height="32" rx="{RADIUS}" fill="{GROUND}"/>']
    for color, picked in ((IVORY, lambda k: k != 1), (GOLD, lambda k: k == 1)):
        path = "".join("M" + "L".join(f"{x:.2f} {y:.2f}" for x, y in gate) + "Z"
                       for k, gate in enumerate(gates(*shape)) if picked(k))
        parts.append(f'<path d="{path}" fill="{color}"/>')
    parts.append(f'<rect x="{16 - c / 2:g}" y="{16 - c / 2:g}" width="{c:g}" height="{c:g}" rx="1" fill="{IVORY}"/>')
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' + "".join(parts) + "</svg>\n"


def render(size):
    shape = SMALL if size <= 24 else NORMAL
    k = size * 8 / 32
    image = Image.new("RGBA", (size * 8, size * 8), GROUND + "00")
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 0, size * 8 - 1, size * 8 - 1), RADIUS * k, GROUND)
    for i, gate in enumerate(gates(*shape)):
        draw.polygon([(x * k, y * k) for x, y in gate], GOLD if i == 1 else IVORY)
    a, b = (16 - shape[3] / 2) * k, (16 + shape[3] / 2) * k
    draw.rounded_rectangle((a, a, b, b), k, IVORY)
    data = io.BytesIO()
    image.resize((size, size), Image.Resampling.BOX).save(data, "PNG", optimize=True)
    return data.getvalue()


frames = [render(size) for size in SIZES]
offset = 6 + 16 * len(frames)
head = struct.pack("<3H", 0, 1, len(frames))
for size, data in zip(SIZES, frames):
    head += struct.pack("<4B2H2I", size % 256, size % 256, 0, 0, 1, 32, len(data), offset)
    offset += len(data)
(HERE / "qmdj.ico").write_bytes(head + b"".join(frames))
(HERE / "qmdj.png").write_bytes(frames[-1])
(HERE / "qmdj.svg").write_text(svg(NORMAL), "utf-8", newline="\n")

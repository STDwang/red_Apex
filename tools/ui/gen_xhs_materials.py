"""Regenerate the Xiaohongshu mini-app icon and cover from a real in-game capture.

Usage:
  python tools/ui/gen_xhs_materials.py              # uses materials/.raw-sunset.png
Outputs:
  minitool/materials/xhs-icon.png  (512x512)
  minitool/materials/xhs-cover.png (900x1200, 3:4)
The raw capture is produced with Playwright from minitool/dist at 900x1200,
deviceScaleFactor=2, URL: ?hud=0&w=sunset&q=high&bot=1
"""
from pathlib import Path
import math

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
MAT = ROOT / "minitool" / "materials"
FONTS = Path("C:/Windows/Fonts")

ORANGE = (255, 83, 38)
WHITE = (244, 246, 249)
NAVY = (5, 7, 11)


def mix(a, b, t):
    return tuple(int(round(x + (y - x) * t)) for x, y in zip(a, b))


def lerp_image(size, top, bottom, axis="y"):
    h, w = size[1], size[0]
    yy, xx = np.mgrid[0:h, 0:w]
    t = (yy / max(1, h - 1)) if axis == "y" else (xx / max(1, w - 1))
    t = np.clip(t, 0, 1)[..., None]
    a = np.array(top, dtype=float)[None, None, :]
    b = np.array(bottom, dtype=float)[None, None, :]
    return Image.fromarray(np.clip(a * (1 - t) + b * t, 0, 255).astype(np.uint8), "RGB")


def font(name, size):
    return ImageFont.truetype(str(FONTS / name), size)


# ---------------------------------------------------------------- icon
def make_icon():
    """A rear-view race car: wing, glowing tail lights, tyres and track dashes.
    Reads as a racing game even when the platform shrinks it to ~48px."""
    S = 4  # supersample
    N = 512 * S
    bg = lerp_image((N, N), (16, 28, 45), (3, 4, 8)).convert("RGBA")
    yy, xx = np.mgrid[0:N, 0:N]
    r = np.sqrt(((xx - N * 0.5) / (N * 0.85)) ** 2 + ((yy - N * 0.55) / (N * 0.65)) ** 2)
    warm = np.clip(1 - r, 0, 1) ** 1.6
    arr = np.zeros((N, N, 4), dtype=np.uint8)
    arr[..., :3] = (255, 88, 38)
    arr[..., 3] = (warm * 115).astype(np.uint8)
    bg = Image.alpha_composite(bg, Image.fromarray(arr, "RGBA"))

    # speed streaks
    streak = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    sd = ImageDraw.Draw(streak)
    for i in range(-4, 13):
        x = i * 95 * S // 4
        sd.line([(x, N), (x + N * 0.55, 0)], fill=(190, 215, 245, 16), width=4 * S)
    bg = Image.alpha_composite(bg, streak.filter(ImageFilter.GaussianBlur(3 * S)))

    # track with centre dashes
    track = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    td = ImageDraw.Draw(track)
    td.polygon([(0.24 * N, 0.68 * N), (0.76 * N, 0.68 * N), (N, N), (0, N)], fill=(36, 42, 50, 255))
    for y0, y1 in ((0.76, 0.84), (0.90, 0.99)):
        td.polygon([(0.494 * N, y0 * N), (0.506 * N, y0 * N), (0.53 * N, y1 * N), (0.47 * N, y1 * N)],
                   fill=(230, 236, 244, 235))
    bg = Image.alpha_composite(bg, track)

    # tail-light bloom
    bloom = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    bd = ImageDraw.Draw(bloom)
    for x0, x1 in ((0.13, 0.45), (0.55, 0.87)):
        bd.rounded_rectangle((x0 * N, 0.575 * N, x1 * N, 0.665 * N), radius=0.012 * N, fill=(255, 70, 30, 235))
    bloom = bloom.filter(ImageFilter.GaussianBlur(26 * S))
    bloom.putalpha(bloom.getchannel("A").point(lambda p: min(255, int(p * 0.85))))
    bg = Image.alpha_composite(bg, bloom)

    # car shadow
    sh = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse((0.10 * N, 0.78 * N, 0.90 * N, 0.93 * N), fill=(0, 0, 0, 190))
    bg = Image.alpha_composite(bg, sh.filter(ImageFilter.GaussianBlur(18 * S)))

    car = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    cd = ImageDraw.Draw(car)
    # tyres
    for x0, x1 in ((0.045, 0.17), (0.83, 0.955)):
        cd.rounded_rectangle((x0 * N, 0.615 * N, x1 * N, 0.865 * N), radius=0.035 * N, fill=(9, 9, 11, 255))
        cd.rounded_rectangle(((x0 + 0.022) * N, 0.665 * N, (x1 - 0.022) * N, 0.825 * N),
                             radius=0.022 * N, fill=(48, 50, 55, 255))
    # rear wing + stanchions
    cd.polygon([(0.255 * N, 0.325 * N), (0.30 * N, 0.325 * N), (0.29 * N, 0.50 * N), (0.26 * N, 0.50 * N)],
               fill=(158, 26, 18, 255))
    cd.polygon([(0.70 * N, 0.325 * N), (0.745 * N, 0.325 * N), (0.74 * N, 0.50 * N), (0.71 * N, 0.50 * N)],
               fill=(158, 26, 18, 255))
    cd.polygon([(0.16 * N, 0.285 * N), (0.84 * N, 0.285 * N), (0.83 * N, 0.345 * N), (0.17 * N, 0.345 * N)],
               fill=(226, 48, 30, 255))
    cd.line([(0.17 * N, 0.29 * N), (0.83 * N, 0.29 * N)], fill=(255, 140, 100, 220), width=4 * S)
    # rear glass
    cd.polygon([(0.34 * N, 0.35 * N), (0.66 * N, 0.35 * N), (0.72 * N, 0.495 * N), (0.28 * N, 0.495 * N)],
               fill=(10, 15, 22, 255))
    cd.polygon([(0.36 * N, 0.365 * N), (0.50 * N, 0.365 * N), (0.42 * N, 0.485 * N), (0.31 * N, 0.485 * N)],
               fill=(44, 60, 78, 120))
    # body with vertical gradient
    body = [(0.225 * N, 0.475 * N), (0.775 * N, 0.475 * N), (0.84 * N, 0.62 * N), (0.90 * N, 0.72 * N),
            (0.85 * N, 0.84 * N), (0.15 * N, 0.84 * N), (0.10 * N, 0.72 * N), (0.16 * N, 0.62 * N)]
    mask = Image.new("L", (N, N), 0)
    ImageDraw.Draw(mask).polygon(body, fill=255)
    car.paste(lerp_image((N, N), (255, 92, 48), (150, 20, 16)), (0, 0), mask)
    cd.line([(0.225 * N, 0.48 * N), (0.775 * N, 0.48 * N)], fill=(255, 160, 120, 180), width=5 * S)
    # centre grille
    cd.rounded_rectangle((0.455 * N, 0.575 * N, 0.545 * N, 0.735 * N), radius=0.01 * N, fill=(8, 8, 10, 255))
    for y in (0.60, 0.645, 0.69):
        cd.line([(0.462 * N, y * N), (0.538 * N, y * N)], fill=(70, 72, 78, 255), width=4 * S)
    # tail lights (sharp)
    for x0, x1 in ((0.135, 0.445), (0.555, 0.865)):
        cd.rounded_rectangle((x0 * N, 0.585 * N, x1 * N, 0.655 * N), radius=0.012 * N, fill=(255, 92, 40, 255))
        cd.line([(x0 * N + 8 * S, 0.592 * N), (x1 * N - 8 * S, 0.592 * N)], fill=(255, 185, 120, 230), width=4 * S)
    # diffuser
    cd.rectangle((0.19 * N, 0.775 * N, 0.81 * N, 0.845 * N), fill=(10, 10, 12, 255))
    for i in range(5):
        x = (0.24 + i * 0.13) * N
        cd.rectangle((x, 0.785 * N, x + 0.018 * N, 0.835 * N), fill=(55, 57, 62, 255))
    bg = Image.alpha_composite(bg, car)

    icon = bg.convert("RGB").resize((512, 512), Image.Resampling.LANCZOS)
    icon.save(MAT / "xhs-icon.png", optimize=True)


# ---------------------------------------------------------------- cover
def make_cover():
    raw = MAT / ".raw-sunset.png"
    if not raw.exists():
        raise SystemExit(f"missing raw capture: {raw}")
    S = 2
    W, H = 900 * S, 1200 * S
    im = Image.open(raw).convert("RGB").resize((W, H), Image.Resampling.LANCZOS)
    im = ImageEnhance.Contrast(im).enhance(1.06)
    im = ImageEnhance.Color(im).enhance(1.10)

    # top scrim for title legibility
    yy, xx = np.mgrid[0:H, 0:W]
    a_top = np.clip(1 - yy / (620 * S), 0, 1) ** 0.75 * 236
    a_bot = np.clip((yy - (960 * S)) / (240 * S), 0, 1) * 165
    alpha = np.clip(np.maximum(a_top, a_bot), 0, 255).astype(np.uint8)
    scrim = np.zeros((H, W, 4), dtype=np.uint8)
    scrim[..., :3] = NAVY
    scrim[..., 3] = alpha
    im = Image.alpha_composite(im.convert("RGBA"), Image.fromarray(scrim, "RGBA"))

    # vignette
    rr = np.sqrt(((xx - W * 0.5) / (W * 0.72)) ** 2 + ((yy - H * 0.5) / (H * 0.68)) ** 2)
    va = np.clip((rr - 0.55) / 0.75, 0, 1) * 85
    vig = np.zeros((H, W, 4), dtype=np.uint8)
    vig[..., :3] = (0, 0, 0)
    vig[..., 3] = va.astype(np.uint8)
    im = Image.alpha_composite(im, Image.fromarray(vig, "RGBA"))

    d = ImageDraw.Draw(im)
    # orange accent bar + double slash motif
    d.rounded_rectangle((60 * S, 88 * S, 72 * S, 292 * S), radius=6 * S, fill=ORANGE + (255,))
    d.polygon([(92 * S, 108 * S), (104 * S, 108 * S), (86 * S, 158 * S), (74 * S, 158 * S)],
              fill=(255, 122, 61, 230))
    d.polygon([(112 * S, 108 * S), (124 * S, 108 * S), (106 * S, 158 * S), (94 * S, 158 * S)],
              fill=ORANGE + (255,))

    d.text((140 * S, 92 * S), "极速之巅", font=font("msyhbd.ttc", 100 * S), fill=WHITE + (255,), anchor="lt")
    d.text((142 * S, 218 * S), "APEX VELOCITY", font=font("DINNextLTPro-Bold.ttf", 72 * S), fill=ORANGE + (255,), anchor="lt")
    d.text((144 * S, 318 * S), "漂移集气 · 氮气冲线", font=font("msyh.ttc", 33 * S), fill=(211, 220, 232, 255), anchor="lt")
    d.line([(144 * S, 382 * S), (606 * S, 382 * S)], fill=ORANGE + (150,), width=3 * S)

    d.text((62 * S, 1112 * S), "DRIFT / BOOST / RACE", font=font("DINNextLTPro-Bold.ttf", 27 * S), fill=(255, 138, 92, 255), anchor="lt")
    d.text((640 * S, 1114 * S), "小红书小游戏", font=font("msyh.ttc", 24 * S), fill=(205, 214, 226, 225), anchor="lt")

    cover = im.convert("RGB").resize((900, 1200), Image.Resampling.LANCZOS)
    cover.save(MAT / "xhs-cover.png", optimize=True)


if __name__ == "__main__":
    make_icon()
    make_cover()
    print("wrote", MAT / "xhs-icon.png", "and", MAT / "xhs-cover.png")

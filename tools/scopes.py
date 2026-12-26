#!/usr/bin/env python3
"""Draw a video-style waveform scope from the pixels of each project screenshot.

For every image column the distribution of pixel brightness is plotted vertically
(0 at the bottom, 100 at the top), coloured by the true colour of the pixels in that cell,
with density as alpha, on a transparent background. Output: site/assets/img/scope-<name>.webp
(440x330: about 1x on desktop, a little soft on purpose, to keep each file near 50 KB). The graticule and its numbers are drawn on the page, not baked in.

Usage: python3 tools/scopes.py   (PIL only, no numpy)
"""
import colorsys, os
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMG = os.path.join(ROOT, 'site/assets/img')
NAMES = ['finishit', 'rankero', 'synapse']
W, H = 800, 600          # drawn at 800x600, then softened and saved at OUT_W x OUT_H
OUT_W, OUT_H = 440, 330
BINS = 150               # brightness bins (4px each @2x), smoothed on resize
ROWS = 360               # sample rows per column


KERNEL = [(-4, .03), (-3, .08), (-2, .16), (-1, .24), (0, .30), (1, .24), (2, .16), (3, .08), (4, .03)]


def scope(name):
    src = Image.open(os.path.join(IMG, f'{name}-1600.webp')).convert('RGB').resize((W, ROWS), Image.LANCZOS)
    px = src.load()
    cnt = [[0.0] * BINS for _ in range(W)]
    rs = [[0.0] * BINS for _ in range(W)]
    gs = [[0.0] * BINS for _ in range(W)]
    bs = [[0.0] * BINS for _ in range(W)]
    for x in range(W):
        cx, rx, gx, bx = cnt[x], rs[x], gs[x], bs[x]
        for y in range(ROWS):
            r, g, b = px[x, y]
            l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0
            i = int(round(l * (BINS - 1)))
            for d, wgt in KERNEL:
                j = i + d
                if 0 <= j < BINS:
                    cx[j] += wgt; rx[j] += r * wgt; gx[j] += g * wgt; bx[j] += b * wgt
    flat = sorted(c for col in cnt for c in col if c > 0.05)
    ref = flat[int(len(flat) * 0.8)] if flat else 1.0
    out = Image.new('RGBA', (W, BINS), (0, 0, 0, 0))
    po = out.load()
    for x in range(W):
        for j in range(BINS):
            c = cnt[x][j]
            if c <= 0.05:
                continue
            r, g, b = rs[x][j] / c, gs[x][j] / c, bs[x][j] / c
            # keep the true hue and saturation but lift value so dark pixels still read on a dark page
            h, s, v = colorsys.rgb_to_hsv(r / 255, g / 255, b / 255)
            v = 0.6 + 0.4 * v
            r, g, b = [int(round(k * 255)) for k in colorsys.hsv_to_rgb(h, min(1, s * 1.1), v)]
            a = min(1.0, (c / ref)) ** 0.42
            po[x, BINS - 1 - j] = (r, g, b, int(a * 255 * 0.95))
    return out.resize((W, H), Image.BICUBIC)


if __name__ == '__main__':
    for n in NAMES:
        im = scope(n).filter(ImageFilter.GaussianBlur(1.0)).resize((OUT_W, OUT_H), Image.LANCZOS)
        p = os.path.join(IMG, f'scope-{n}.webp')
        im.save(p, 'WEBP', quality=45, method=6, alpha_quality=30)
        print(p, os.path.getsize(p))

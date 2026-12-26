#!/usr/bin/env python3
"""Draw the 35mm film strip (Education band) as inline SVG and write it into site/index.html.

135-format proportions: strip 35mm high, image 36 x 24mm, frame pitch 38mm = 8 perforations at 4.75mm,
perforation 1.98 x 2.79mm. Five countdown-leader frames (2013..2017, numeral 5..1) whose clock sweep
fills 1/5, 2/5 ... 5/5 of the circle, then blank frames that run off the edge.
Replaces everything between <!--strip:start--> and <!--strip:end--> in index.html.

Usage: python3 tools/strip.py
"""
import math, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = os.path.join(ROOT, 'site/index.html')
K = 4.9                       # px per mm
W = 1232
SH = 35 * K                   # strip height
TOP = 3                       # room above the strip
LAB = 30                      # room below for the year labels
H = round(TOP + SH + LAB)
PITCH = 38 * K
IMG_W, IMG_H = 36 * K, 24 * K
X0 = 26
YEARS = [2013, 2014, 2015, 2016, 2017]
ROSE = '#c48f95'


def f(v):
    return ('%.1f' % v).rstrip('0').rstrip('.')


def wedge(cx, cy, r, frac):
    if frac >= 0.999:
        return f'<circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" class="sw"/>'
    a = 2 * math.pi * frac
    x, y = cx + r * math.sin(a), cy - r * math.cos(a)
    large = 1 if frac > 0.5 else 0
    return f'<path class="sw" d="M{f(cx)} {f(cy)}V{f(cy - r)}A{f(r)} {f(r)} 0 {large} 1 {f(x)} {f(y)}Z"/>'


def row(o, y0, w, slots, lab_dy, splices):
    """One 35mm strip at y0, w wide. slots: list of leader indexes (0..4) or None for a blank frame."""
    o.append(f'<rect class="base" x="0" y="{f(y0)}" width="{f(w)}" height="{f(SH)}"/>')
    o.append(f'<path class="edge" d="M0 {f(y0 + .5)}H{f(w)}M0 {f(y0 + SH - .5)}H{f(w)}"/>')
    px = ''
    pw, ph = 1.98 * K, 2.79 * K
    n = int(w / (4.75 * K)) + 2
    for j in range(n):
        x = (X0 - 2.0 * K) + j * 4.75 * K
        for yy in (y0 + 2.0 * K, y0 + SH - 2.0 * K - ph):
            px += f'M{f(x + 1.4)} {f(yy)}h{f(pw - 2.8)}q1.4 0 1.4 1.4v{f(ph - 2.8)}q0 1.4 -1.4 1.4h-{f(pw - 2.8)}q-1.4 0 -1.4 -1.4v-{f(ph - 2.8)}q0 -1.4 1.4 -1.4z'
    o.append(f'<path class="perf" d="{px}"/>')
    iy = y0 + (35 - 24) / 2 * K
    for k, i in enumerate(slots):
        fx = X0 + k * PITCH
        cx, cy = fx + IMG_W / 2, iy + IMG_H / 2
        if i is not None:
            frac = (i + 1) / 5
            o.append(f'<g class="leader" data-year="{YEARS[i]}">')
            o.append(f'<rect class="win" x="{f(fx)}" y="{f(iy)}" width="{f(IMG_W)}" height="{f(IMG_H)}"/>')
            o.append(wedge(cx, cy, 52, frac))
            o.append(f'<circle class="ring" cx="{f(cx)}" cy="{f(cy)}" r="52"/><circle class="ring" cx="{f(cx)}" cy="{f(cy)}" r="38"/>')
            o.append(f'<path class="cross" d="M{f(fx)} {f(cy)}H{f(fx + IMG_W)}M{f(cx)} {f(iy)}V{f(iy + IMG_H)}"/>')
            a = 2 * math.pi * frac
            o.append(f'<path class="hand" d="M{f(cx)} {f(cy)}L{f(cx + 52 * math.sin(a))} {f(cy - 52 * math.cos(a))}"/>')
            o.append(f'<text class="num" x="{f(cx)}" y="{f(cy + 25)}" text-anchor="middle">{5 - i}</text>')
            o.append(f'<path class="tick" d="M{f(fx + 6)} {f(iy + 14)}V{f(iy + 6)}H{f(fx + 14)}M{f(fx + IMG_W - 14)} {f(iy + 6)}H{f(fx + IMG_W - 6)}V{f(iy + 14)}M{f(fx + 6)} {f(iy + IMG_H - 14)}V{f(iy + IMG_H - 6)}H{f(fx + 14)}M{f(fx + IMG_W - 14)} {f(iy + IMG_H - 6)}H{f(fx + IMG_W - 6)}V{f(iy + IMG_H - 14)}"/>')
            o.append(f'<text class="yr" x="{f(cx)}" y="{f(y0 + SH + lab_dy)}" text-anchor="middle">{YEARS[i]}</text>')
            o.append('</g>')
        else:
            o.append(f'<rect class="blank" x="{f(fx)}" y="{f(iy)}" width="{f(IMG_W)}" height="{f(IMG_H)}"/>')
        o.append(f'<path class="tri" d="M{f(fx + 8)} {f(iy + IMG_H + 3.5)}l7 0l-3.5 -5z"/>')
    for k in range(1, splices + 1):
        sx = X0 + k * PITCH - (PITCH - IMG_W) / 2
        o.append(f'<rect class="tape" x="{f(sx - 7)}" y="{f(y0)}" width="14" height="{f(SH)}"/>')
        o.append(f'<path class="cut" d="M{f(sx - 3)} {f(y0)}L{f(sx + 3)} {f(y0 + SH)}"/>')


ARIA = ('A strip of 35 millimeter film with five countdown leader frames labeled 2013 to 2017. '
        'The numeral counts down from 5 to 1 as the clock sweep fills the circle, followed by blank frames.')


def build():
    """Wide strip: one row, five leaders then blanks running off the edge."""
    o = [f'<svg class="strip strip-d" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-label="{ARIA}">']
    nfr = int((W - X0) / PITCH) + 2
    row(o, TOP, W, list(range(5)) + [None] * (nfr - 5), 22, 5)
    o.append('</svg>')
    return ''.join(o)


# phones and tablets: the same five frames wrapped into two rows (3 + 2 and a blank), year labels bigger
WM = round(X0 + 3 * PITCH + 8)
LABM = 40                       # room under each row for the larger year labels
ROWH = TOP + SH + LABM
GAP = 8
HM = round(2 * ROWH + GAP)


def build_mobile():
    o = [f'<svg class="strip strip-m" viewBox="0 0 {WM} {HM}" width="{WM}" height="{HM}" role="img" aria-label="{ARIA}">']
    row(o, TOP, WM, [0, 1, 2], 31, 2)
    row(o, ROWH + GAP + TOP, WM, [3, 4, None], 31, 2)
    o.append('</svg>')
    return ''.join(o)


if __name__ == '__main__':
    svg = build() + build_mobile()
    html = open(INDEX).read()
    new = re.sub(r'<!--strip:start-->.*?<!--strip:end-->', lambda m: '<!--strip:start-->' + svg + '<!--strip:end-->', html, flags=re.S)
    assert new != html or svg in html, 'markers missing in index.html'
    open(INDEX, 'w').write(new)
    print('strip', len(svg), 'bytes, viewBox', W, H, 'mobile', WM, HM)
    print('dim1 top 0 height %.1f%%, dim2 top %.1f%% height %.1f%%' % ((TOP + SH) / HM * 100, (ROWH + GAP) / HM * 100, (TOP + SH) / HM * 100))

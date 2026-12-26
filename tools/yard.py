#!/usr/bin/env python3
"""Draw the container yard: exactly 100 shipping containers in side elevation, plus a gantry crane.

Containers are true 1:2 (20ft : 40ft), 8.5ft high, stacked in uneven stacks along row ground lines.
One container (class "ctr lift") hangs from the crane. Writes two SVGs (presentation attributes only,
no style attributes, no text):
  site/assets/img/yard.svg         wide, three terraced rows (desktop/tablet)
  site/assets/img/yard-narrow.svg  taller, six rows plus the crane at the bottom (phones)

Usage: python3 tools/yard.py
"""
import os, random, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'site/assets/img')
LIGHT = 'light' in sys.argv[1:]            # `python3 tools/yard.py light` writes the Daylight variants (yard-light.svg, yard-light-medium.svg, yard-light-narrow.svg)
BG = (244, 238, 226) if LIGHT else (28, 28, 29)
GROUND, HATCH, CRANE, CAP = ('#b8ab90', '#d6cab2', '#4a4437', '#3a352b') if LIGHT else ('#4a4a4d', '#333336', '#bdbdb8', '#1c1c1d')
SUFFIX = '-light' if LIGHT else ''
TAN = ['#c4a15b', '#b9964f', '#cdb078', '#a98a47', '#d3ba86', '#b08f56', '#c9a869', '#9f8348']
TEAL = ['#5f93a3', '#4f8091', '#6c9fae']
ROSE = ['#c48f95', '#b57e86', '#cf9fa4']
GREY = ['#8a8a8d', '#707074', '#9a9a9c']
INK = '#c9c9c4'


def mix(hexc, f):
    r, g, b = [int(hexc[i:i + 2], 16) for i in (1, 3, 5)]
    return '#%02x%02x%02x' % tuple(int(round(BG[k] + (v - BG[k]) * f)) for k, v in enumerate((r, g, b)))


def shade(hexc, f):
    r, g, b = [int(hexc[i:i + 2], 16) for i in (1, 3, 5)]
    return '#%02x%02x%02x' % tuple(max(0, min(255, int(v * f))) for v in (r, g, b))


def build(spec, seed):
    rnd = random.Random(seed)
    s = spec['s']; H1 = 8.5 * s; W20 = 20 * s; W40 = 40 * s; W = spec['W']
    rows = []
    for r in spec['rows']:
        stacks = []
        x = 6.0
        prev = r['max']
        weights = [1.0] * r['max']
        for k in range(r['max']):
            weights[k] = r['w'][k]
        while True:
            L = W40 if rnd.random() < spec['p40'] else W20
            moved = True
            while moved:
                moved = False
                for a, b in r['blocked']:
                    if x < b and x + L > a:
                        x = b; moved = True
            if x + L > W - 6:
                L = W20
                for a, b in r['blocked']:
                    if x < b and x + L > a:
                        x = b
                if x + L > W - 6:
                    break
            prev = max(1, min(r['max'], prev + rnd.choice([-2, -1, -1, 0, 1, 1, 2, 2])))
            stacks.append([x, L, prev, False])
            x += L + 3
        rows.append(stacks)
    # the crane row carries one stack under the lift
    crow = spec['crane_row']
    lane = spec['lane']
    lw = W40 if spec['lift40'] else W20
    cx = (lane[0] + lane[1]) / 2
    rows[crow].append([cx - lw / 2, lw, 2, True])
    total = sum(st[2] for row in rows for st in row) + 1
    if total < 100:
        return None
    guard = 0
    while total > 100 and guard < 4000:
        guard += 1
        ri = rnd.randrange(len(rows)); row = rows[ri]
        if not row: continue
        st = rnd.choice(row)
        if st[3]: continue
        if st[2] > 1 and (ri != 0 or st[2] > 3 or rnd.random() < .5):
            st[2] -= 1; total -= 1
    return rows if total == 100 else None


def containers(spec, rows, rnd):
    items = []  # (x, y, w, h, row_index, lift)
    H1 = 8.5 * spec['s']
    for ri, row in enumerate(rows):
        g = spec['rows'][ri]['ground']
        for x, L, n, lane in row:
            for k in range(n):
                items.append([x, g - (k + 1) * H1, L, H1, ri, False])
    # lifted container
    lane = spec['lane']
    lw = 40 * spec['s'] if spec['lift40'] else 20 * spec['s']
    cx = (lane[0] + lane[1]) / 2
    g = spec['rows'][spec['crane_row']]['ground']
    items.append([cx - lw / 2, g - 2 * H1 - spec['lift_gap'] - H1, lw, H1, spec['crane_row'], True])
    # colours: a few teal, rose and grey among the tan
    idx = list(range(len(items))); rnd.shuffle(idx)
    cols = {}
    for n, i in enumerate(idx):
        if n < 7: cols[i] = rnd.choice(TEAL)
        elif n < 13: cols[i] = rnd.choice(ROSE)
        elif n < 22: cols[i] = rnd.choice(GREY)
        else: cols[i] = rnd.choice(TAN)
    return items, cols


def body(w, h, name):
    """One container body, drawn once and reused. Colour comes from currentColor."""
    o = [f'<g id="{name}">']
    o.append(f'<rect width="{w:.1f}" height="{h:.1f}" fill="currentColor"/>')
    o.append(f'<rect width="{w:.1f}" height="{h:.1f}" fill="url(#cor)"/>')
    o.append(f'<path d="M0 0H{w:.1f}V1.5H0ZM0 {h - 1.5:.1f}H{w:.1f}V{h:.1f}H0Z" fill="#000" fill-opacity="0.32"/>')
    o.append(f'<path d="M3.6 1.5v{h - 3:.1f}M{w - 3.6:.1f} 1.5v{h - 3:.1f}" stroke="#000" stroke-opacity="0.4" stroke-width="0.7"/>')
    if w < 3.5 * h:
        o.append(f'<path d="M{w * .27 - 2.5:.1f} {h - 3.6:.1f}h5M{w * .73 - 2.5:.1f} {h - 3.6:.1f}h5" stroke="#000" stroke-opacity="0.45" stroke-width="1"/>')
    else:
        o.append(f'<path d="M{w - 9:.1f} 2.6v{h - 5.2:.1f}M{w - 6.4:.1f} 2.6v{h - 5.2:.1f}" stroke="#000" stroke-opacity="0.4" stroke-width="0.7"/>')
    o.append(f'<path d="M0 0h3.4v2.6H0ZM{w - 3.4:.1f} 0h3.4v2.6h-3.4ZM0 {h - 2.6:.1f}h3.4v2.6H0ZM{w - 3.4:.1f} {h - 2.6:.1f}h3.4v2.6h-3.4Z" fill="{CAP}" fill-opacity="0.85"/>')
    o.append(f'<path d="M0 0.4H{w:.1f}" stroke="#fff" stroke-opacity="0.22" stroke-width="0.6"/>')
    o.append(f'<rect width="{w:.1f}" height="{h:.1f}" stroke="#141415" stroke-width="0.7"/>')
    o.append('</g>')
    return ''.join(o)


def ctr_svg(it, col, depth_f, spec):
    x, y, w, h, ri, lift = it
    ref = '#b40' if w > 3.5 * h else '#b20'
    if LIGHT: col = shade(col, 0.9)
    return f'<use class="ctr{" lift" if lift else ""}" href="{ref}" x="{x:.1f}" y="{y:.1f}" color="{mix(col, depth_f)}"/>'


def crane(spec, top, ground, lift_top, lw):
    l0, l1 = spec['lane']
    cx = (l0 + l1) / 2
    a, b = l0 + 6, l1 - 6          # leg centres
    k = CRANE
    o = ['<g fill="none" stroke="%s" stroke-width="1" stroke-linecap="square">' % k]
    gt = top + 4; gb = top + 17     # girder top/bottom
    over = 24
    # girder with truss
    o.append(f'<path d="M{a - over} {gt}H{b + over}M{a - over} {gb}H{b + over}"/>')
    n = int((b - a + 2 * over) / 14)
    pts = []
    for i in range(n + 1):
        px = a - over + i * (b - a + 2 * over) / n
        pts.append(f'{px:.1f} {gt if i % 2 == 0 else gb}')
    o.append('<path stroke-width="0.7" d="M' + 'L'.join(pts) + '"/>')
    o.append(f'<path d="M{a - over} {gt}V{gb}M{b + over} {gt}V{gb}"/>')
    # legs: two splayed lines each, zigzag braces, feet
    for lx, sgn in ((a, 1), (b, -1)):
        xt0, xt1 = lx - 5, lx + 5
        xb0, xb1 = lx - 8, lx + 8
        o.append(f'<path d="M{xt0} {gb}L{xb0} {ground - 7}M{xt1} {gb}L{xb1} {ground - 7}"/>')
        m = int((ground - 7 - gb) / 22)
        zz = []
        for i in range(m + 1):
            t = i / m
            yy = gb + t * (ground - 7 - gb)
            xx0 = xt0 + (xb0 - xt0) * t; xx1 = xt1 + (xb1 - xt1) * t
            zz.append(f'{xx0 if i % 2 == 0 else xx1:.1f} {yy:.1f}')
        o.append('<path stroke-width="0.7" d="M' + 'L'.join(zz) + '"/>')
        o.append(f'<path d="M{lx - 12} {ground - 7}H{lx + 12}V{ground - 3}H{lx - 12}Z"/>')
        o.append(f'<circle cx="{lx - 7}" cy="{ground - 1.6}" r="1.6"/><circle cx="{lx + 7}" cy="{ground - 1.6}" r="1.6"/>')
    # cab on the left leg
    o.append(f'<path d="M{a + 7} {gb + 24}h14v10h-14z"/>')
    # trolley, ropes, spreader
    tw = 30
    o.append(f'<path d="M{cx - tw / 2} {gb}v8h{tw}v-8"/>')
    sy = lift_top - 5
    o.append(f'<path stroke-width="0.8" d="M{cx - tw / 2 + 4} {gb + 8}L{cx - lw / 2 + 4} {sy}M{cx + tw / 2 - 4} {gb + 8}L{cx + lw / 2 - 4} {sy}M{cx - 4} {gb + 8}V{sy}M{cx + 4} {gb + 8}V{sy}"/>')
    o.append(f'<path d="M{cx - lw / 2} {sy}H{cx + lw / 2}V{lift_top}H{cx - lw / 2}Z"/>')
    o.append('</g>')
    return ''.join(o)


def render(spec, seed):
    rows = spec['builder'](spec, seed) if 'builder' in spec else build(spec, seed)
    if rows is None:
        return None
    rnd = random.Random(seed + 7)
    items, cols = containers(spec, rows, rnd)
    W, Hh = spec['W'], spec['H']
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {Hh}" width="{W}" height="{Hh}" fill="none">']
    out.append('<defs><pattern id="cor" width="3" height="10" patternUnits="userSpaceOnUse"><path d="M1 0v10" stroke="#000" stroke-opacity="0.2" stroke-width="0.8"/></pattern>' + body(20 * spec['s'], 8.5 * spec['s'], 'b20') + body(40 * spec['s'], 8.5 * spec['s'], 'b40') + '</defs>')
    # ground lines and hatching
    for ri, r in enumerate(spec['rows']):
        g = r['ground']
        # phone version: behind the crane the back rows' ground lines stop at the gantry lane
        cut = spec['lane'] if (spec.get('gap_ground') and ri != spec['crane_row']) else None
        if cut:
            out.append(f'<path d="M0 {g + .5}H{cut[0]}M{cut[1]} {g + .5}H{W}" stroke="{GROUND}" stroke-width="1"/>')
            hx = ''.join(f'M{x} {g + 1}l-4 4' for x in range(6, W, 12) if x < cut[0] or x > cut[1] + 4)
        else:
            out.append(f'<path d="M0 {g + .5}H{W}" stroke="{GROUND}" stroke-width="1"/>')
            hx = ''.join(f'M{x} {g + 1}l-4 4' for x in range(6, W, 12))
        out.append(f'<path d="{hx}" stroke="{HATCH}" stroke-width="0.8"/>')
    # draw back to front
    for ri in range(len(rows)):
        f = spec['rows'][ri]['dim']
        for it, i in zip(items, range(len(items))):
            if it[4] == ri and not it[5]:
                out.append(ctr_svg(it, cols[i], f, spec))
    lift = items[-1]
    out.append(ctr_svg(lift, cols[len(items) - 1], spec['rows'][spec['crane_row']]['dim'], spec))
    out.append(spec.get('crane_fn', crane)(spec, spec['crane_top'], spec['rows'][spec['crane_row']]['ground'], lift[1], lift[2]))
    out.append('</svg>')
    n = sum(1 for _ in items)
    assert n == 100, n
    return '\n'.join(out), rows


def wide():
    s = 2.8
    spec = dict(
        W=1232, H=302, s=s, p40=0.4, lift40=True, lift_gap=16,
        lane=(500, 740), crane_row=2, crane_top=2,
        rows=[
            dict(ground=127, max=5, w=[1, 2, 3, 5, 5], dim=0.7, blocked=[(480, 760)]),
            dict(ground=222, max=4, w=[1, 2, 4, 4], dim=0.86, blocked=[(480, 760)]),
            dict(ground=296, max=3, w=[2, 3, 3], dim=1.0, blocked=[(480, 760)]),
        ])
    return spec


def medium():
    s = 2.0
    h1 = 8.5 * s
    spec = dict(
        W=720, H=250, s=s, p40=0.4, lift40=True, lift_gap=12,
        lane=(262, 462), crane_row=2, crane_top=2,
        rows=[
            dict(ground=96, max=5, w=[1, 2, 3, 4, 5], dim=0.7, blocked=[(246, 478)]),
            dict(ground=172, max=4, w=[1, 2, 4, 4], dim=0.86, blocked=[(246, 478)]),
            dict(ground=244, max=3, w=[2, 3, 3], dim=1.0, blocked=[(246, 478)]),
        ])
    return spec


def fill_side(rnd, width, w20, w40, p40, gap, slack):
    """A random run of 20ft/40ft lengths that fills `width` to within `slack`; returns the lengths."""
    best = None
    for _ in range(400):
        seq = []; used = 0
        while True:
            L = w40 if rnd.random() < p40 else w20
            need = L + (gap if seq else 0)
            if used + need > width:
                L = w20; need = L + (gap if seq else 0)
                if used + need > width: break
            seq.append(L); used += need
        left = width - used
        if best is None or left < best[0]: best = (left, seq)
        if left <= slack: break
    return best[1]


def build_narrow(spec, seed):
    """Phone yard: every row has a left and a right run packed to the margins, and the gantry lane in the middle."""
    rnd = random.Random(seed)
    s = spec['s']; W = spec['W']; m = 6; gap = spec['gap']
    w20, w40 = 20 * s, 40 * s
    l0, l1 = spec['lane']
    rows = []
    for r in spec['rows']:
        stacks = []
        left = fill_side(rnd, l0 - m, w20, w40, spec['p40'], gap, 16)
        x = m
        for L in left:
            stacks.append([x, L, 0, False]); x += L + gap
        right = fill_side(rnd, (W - m) - l1, w20, w40, spec['p40'], gap, 16)
        x = W - m
        for L in reversed(right):
            x -= L; stacks.append([x, L, 0, False]); x -= gap
        stacks.sort(key=lambda t: t[0])
        prev = r['max']
        for st in stacks:
            prev = max(r['min'], min(r['max'], prev + rnd.choice([-1, 0, 0, 0, 1, 1])))
            if rnd.random() < 0.5: prev = r['max']
            st[2] = prev
        rows.append(stacks)
    crow = spec['crane_row']
    cx = (l0 + l1) / 2
    lw = 40 * s if spec['lift40'] else w20
    rows[crow].append([cx - lw / 2, lw, 2, True])
    total = sum(st[2] for row in rows for st in row) + 1
    guard = 0
    while total != 100 and guard < 4000:
        guard += 1
        ri = rnd.randrange(len(rows)); st = rnd.choice(rows[ri])
        if st[3]: continue
        mn, mx = spec['rows'][ri]['min'], spec['rows'][ri]['max']
        if total > 100 and st[2] > mn: st[2] -= 1; total -= 1
        elif total < 100 and st[2] < mx: st[2] += 1; total += 1
    return rows if total == 100 else None


def crane_n(spec, top, ground, lift_top, lw):
    """Gantry crane drawn at phone scale, straddling the lane (and the stack it is loading)."""
    l0, l1 = spec['lane']
    cx = (l0 + l1) / 2
    half = lw / 2 + 7
    a, b = cx - half, cx + half     # leg centres
    k = CRANE
    o = ['<g fill="none" stroke="%s" stroke-width="1" stroke-linecap="square">' % k]
    gt = top + 3; gb = top + 13
    over = 16
    o.append(f'<path d="M{a - over:.1f} {gt}H{b + over:.1f}M{a - over:.1f} {gb}H{b + over:.1f}"/>')
    n = int((b - a + 2 * over) / 10)
    pts = []
    for i in range(n + 1):
        px = a - over + i * (b - a + 2 * over) / n
        pts.append(f'{px:.1f} {gt if i % 2 == 0 else gb}')
    o.append('<path stroke-width="0.6" d="M' + 'L'.join(pts) + '"/>')
    o.append(f'<path d="M{a - over:.1f} {gt}V{gb}M{b + over:.1f} {gt}V{gb}"/>')
    fy = ground - 6
    for lx in (a, b):
        xt0, xt1 = lx - 3.5, lx + 3.5
        xb0, xb1 = lx - 6, lx + 6
        o.append(f'<path d="M{xt0:.1f} {gb}L{xb0:.1f} {fy}M{xt1:.1f} {gb}L{xb1:.1f} {fy}"/>')
        m = int((fy - gb) / 15)
        zz = []
        for i in range(m + 1):
            t = i / m
            yy = gb + t * (fy - gb)
            xx0 = xt0 + (xb0 - xt0) * t; xx1 = xt1 + (xb1 - xt1) * t
            zz.append(f'{xx0 if i % 2 == 0 else xx1:.1f} {yy:.1f}')
        o.append('<path stroke-width="0.6" d="M' + 'L'.join(zz) + '"/>')
        o.append(f'<path d="M{lx - 9:.1f} {fy}H{lx + 9:.1f}V{ground - 2}H{lx - 9:.1f}Z"/>')
        o.append(f'<circle cx="{lx - 5:.1f}" cy="{ground - 1}" r="1.2"/><circle cx="{lx + 5:.1f}" cy="{ground - 1}" r="1.2"/>')
    # machinery cab under the girder, on the left leg
    o.append(f'<path d="M{a + 6:.1f} {gb + 18}h10v8h-10z"/>')
    tw = 22
    o.append(f'<path d="M{cx - tw / 2:.1f} {gb}v7h{tw}v-7"/>')
    sy = lift_top - 4
    o.append(f'<path stroke-width="0.7" d="M{cx - tw / 2 + 3:.1f} {gb + 7}L{cx - lw / 2 + 3:.1f} {sy}M{cx + tw / 2 - 3:.1f} {gb + 7}L{cx + lw / 2 - 3:.1f} {sy}M{cx - 3:.1f} {gb + 7}V{sy}M{cx + 3:.1f} {gb + 7}V{sy}"/>')
    o.append(f'<path d="M{cx - lw / 2:.1f} {sy}H{cx + lw / 2:.1f}V{lift_top:.1f}H{cx - lw / 2:.1f}Z"/>')
    o.append('</g>')
    return ''.join(o)


def narrow():
    s = 1.5
    h1 = 8.5 * s
    gap = 8
    spec_rows = [(6, 4), (6, 4), (5, 3), (4, 2)]
    dims = [0.58, 0.72, 0.86, 1.0]
    rows = []
    y = 24.0
    for mx, mn in spec_rows:
        y += mx * h1
        rows.append(dict(ground=round(y, 1), max=mx, min=mn, dim=dims[len(rows)]))
        y += gap
    H = rows[-1]['ground'] + 8
    cx = 179
    return dict(W=358, H=round(H), s=s, p40=0.45, gap=2.5, lift40=True, lift_gap=9, lane=(cx - 46, cx + 46),
                crane_row=len(rows) - 1, crane_top=3, rows=rows, builder=build_narrow, crane_fn=crane_n, gap_ground=True, seed=4)


def write(name, spec):
    for seed in range(spec.get('seed', 1), 4000):
        r = render(spec, seed)
        if r:
            svg, rows = r
            p = os.path.join(OUT, name.replace('yard', 'yard' + SUFFIX, 1))
            open(p, 'w').write(svg)
            print(name, 'seed', seed, 'bytes', len(svg))
            return


if __name__ == '__main__':
    write('yard.svg', wide())
    write('yard-medium.svg', medium())
    write('yard-narrow.svg', narrow())

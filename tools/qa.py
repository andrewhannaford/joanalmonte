#!/usr/bin/env python3
"""QA for the site. Serves site/ with the CSP from deploy/nginx.conf, then checks it in headless Chromium.

Usage: python tools/qa.py   (needs playwright; set CHROME to a chromium binary if the default is missing)
"""
import glob, http.server, os, re, subprocess, sys, threading, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, 'site')
CSP = re.search(r'Content-Security-Policy "([^"]+)"', open(os.path.join(ROOT, 'deploy/nginx.conf')).read()).group(1)
_found = sorted(glob.glob(os.path.expanduser('~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell')))
CHROME = os.environ.get('CHROME') or (_found[-1] if _found else None)
PHONE_RE = re.compile(r'(?<!\d)\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)')
PORT = 8123
PDF = 'Joan_Almonte_Resume.pdf'
BASE = f'http://127.0.0.1:{PORT}/'
VIEWPORTS = [(1440, 900), (1920, 1080), (1024, 768), (820, 1180), (768, 1024), (390, 844), (360, 740)]
FORBIDDEN = ['—', 'passionate', 'leverage', 'seamless', 'Email is the best way', 'style="']
fails, passes = [], 0

def lum(c):
    f = lambda v: (v / 255 / 12.92) if v / 255 <= 0.03928 else (((v / 255) + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2])

def contrast(a, b):
    la, lb = sorted([lum(a), lum(b)], reverse=True)
    return (la + 0.05) / (lb + 0.05)

def rgb(s):
    return [float(x) for x in re.findall(r'[\d.]+', s)[:3]]


def check(cond, msg):
    global passes
    if cond: passes += 1
    else: fails.append(msg); print('FAIL', msg)

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=SITE, **k)
    def end_headers(s):
        s.send_header('Content-Security-Policy', CSP); s.send_header('Cache-Control', 'no-cache'); super().end_headers()
    def log_message(s, *a): pass

def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    html = open(os.path.join(SITE, 'index.html')).read()
    for f in ['index.html', '404.html', 'assets/style.css', 'assets/main.js', 'robots.txt', 'sitemap.xml']:
        t = open(os.path.join(SITE, f)).read()
        for w in FORBIDDEN:
            if f in ('assets/main.js', 'assets/style.css') and w == 'style="': continue
            check(w not in t, f'{f}: forbidden string {w!r}')
    for f in ['index.html', '404.html']:
        m = PHONE_RE.search(open(os.path.join(SITE, f)).read())
        check(not m, f'{f}: US phone number pattern found')
    check('style="' not in html, 'inline style attribute in index.html')
    check(not re.search(r'<script(?![^>]*(src=|application/ld\+json))', html), 'inline script present')
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME)
        for (w, h) in VIEWPORTS:
            tag = f'{w}x{h}'
            ctx = b.new_context(viewport={'width': w, 'height': h})
            pg = ctx.new_page()
            errs, failed = [], []
            pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') else None)
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('requestfailed', lambda r: failed.append(r.url))
            pg.on('response', lambda r: failed.append(f'{r.status} {r.url}') if r.status >= 400 else None)
            pg.goto(BASE); pg.wait_for_timeout(700)
            pg.evaluate("document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager')"); pg.wait_for_timeout(500)
            check(not errs, f'{tag}: console errors/CSP {errs}')
            check(not failed, f'{tag}: failed requests {failed}')
            ov = pg.evaluate('document.documentElement.scrollWidth - document.documentElement.clientWidth')
            check(ov <= 0, f'{tag}: horizontal body overflow {ov}px')
            check(pg.evaluate('document.body.scrollWidth <= window.innerWidth'), f'{tag}: body wider than viewport')
            pg.evaluate("window.scrollTo(0,0)")
            g = pg.evaluate('''()=>{const bg=e=>getComputedStyle(e).backgroundColor,q=s=>[...document.querySelectorAll(s)];
              const imgs=q('#projects .item img').map(i=>{const r=i.getBoundingClientRect();return [Math.round(r.width*10)/10,Math.round(r.height*10)/10]});
              const tl=document.querySelector('.tl-label'),sl=q('.sec-lab');
              return {bgs:[...new Set([bg(document.body),...q('.sec').map(bg),bg(document.querySelector('.foot'))])],imgs,
                order:q('main .sec').map(e=>e.id),h:document.documentElement.scrollHeight,
                tlR:tl.getBoundingClientRect().right,tlL:tl.getBoundingClientRect().left,secR:sl.map(e=>e.getBoundingClientRect().right),secL:sl.map(e=>e.getBoundingClientRect().left),
                labfit:[...q('.tl-label'),...q('.sec-lab h2')].filter(e=>e.scrollWidth>e.clientWidth+0.5).map(e=>e.textContent),
                gaInExp:document.getElementById('experience').textContent.includes('General Assembly'),
                gaHref:document.querySelector('.clip[data-id=ga]').dataset.href,
                links:q('#projects .item a').map(a=>a.getAttribute('href')),
                edu:q('#education .item').map(e=>e.id+':'+Math.round(e.getBoundingClientRect().width)),
                exp:q('#experience li').map(e=>Math.round(e.getBoundingClientRect().top)),
                ov:q('.item').filter(e=>e.getBoundingClientRect().right>innerWidth||e.getBoundingClientRect().left<0).length,
                sc:getComputedStyle(document.documentElement).scrollBehavior}}''')
            check(len(g['bgs']) == 1 and g['bgs'][0] == 'rgb(28, 28, 29)', f'{tag}: background colours differ {g["bgs"]}')
            check(g['order'] == ['projects', 'experience', 'education', 'skills', 'contact'], f'{tag}: section order {g["order"]}')
            check(len(g['imgs']) == 3 and len(set(map(tuple, g['imgs']))) == 1 and abs(g['imgs'][0][0] / g['imgs'][0][1] - 1.6) < 0.02, f'{tag}: project image sizes {g["imgs"]}')
            check(not g['labfit'], f'{tag}: label text clipped {g["labfit"]}')
            check(not g['gaInExp'] and g['gaHref'] == '#education-ga', f'{tag}: General Assembly still in Experience or wrong href')
            check(g['ov'] == 0, f'{tag}: items outside viewport')
            check(sum('Rankero_API' in l for l in g['links']) == 1 and len(g['links']) == 10, f'{tag}: project links {g["links"]}')
            check(g['sc'] == 'smooth', f'{tag}: scroll-behavior {g["sc"]}')
            if w >= 1100:
                check(all(abs(x - g['tlR']) <= 1 for x in g['secR']) and all(abs(x - g['tlL']) <= 1 for x in g['secL']), f'{tag}: label column not aligned timeline {g["tlL"]},{g["tlR"]} vs {g["secL"]},{g["secR"]}')
                ws = {k.split(':')[0]: int(k.split(':')[1]) for k in g['edu']}
                check(ws['education-ga'] > max(ws['education-csulb'], ws['education-lbcc']), f'{tag}: GA not widest {ws}')
                check(len(set(g['exp'])) == 1 and len(g['exp']) == 3, f'{tag}: UPS bullets not in three columns {g["exp"]}')
                im = pg.evaluate("[...document.querySelectorAll('#projects .item')].map(e=>Math.round(e.getBoundingClientRect().top)+':'+Math.round(e.querySelector('.links').getBoundingClientRect().bottom))")
                check(len(set(i.split(':')[0] for i in im)) == 1 and len(set(i.split(':')[1] for i in im)) == 1, f'{tag}: project cards not aligned {im}')
                ids = pg.evaluate("[...document.querySelectorAll('#projects .item')].map(e=>e.id)")
                check(ids == ['finish-it', 'rankero', 'synapse'], f'{tag}: project order {ids}')
                col = pg.evaluate("document.querySelector('#experience .item').getBoundingClientRect().width / document.querySelector('#projects .grid-proj').getBoundingClientRect().width")
                check(col > 0.98, f'{tag}: experience clip not full width')
            if w == 1440:
                print('PAGE HEIGHT 1440:', g['h'])
                pass
                chk = pg.evaluate("({tl:document.querySelector('.tl-scroll').getBoundingClientRect().bottom,mon:document.querySelector('.monitor').getBoundingClientRect().bottom,h1:document.querySelector('h1').getBoundingClientRect().bottom})")
                check(chk['tl'] <= 900 and chk['mon'] <= 900, f'first screen does not fit 1440x900 {chk}')
                # contrast of text/background pairs
                pairs = pg.evaluate('''()=>{const c=(s,b)=>{const e=document.querySelector(s),p=document.querySelector(b);return [s,getComputedStyle(e).color,getComputedStyle(p).backgroundColor]};
                  return [c('h1','body'),c('.lede','body'),c('.where','body'),c('.sec-lab h2','body'),c('.tl-label','body'),c('.item-text p','.item-body'),c('.item-text .tech','.item-body'),c('.links a','.item-body'),c('.cr dd','body'),c('.cr dt','body'),c('.art-cap','body'),c('.gl b','body'),c('.contact a','body'),c('.foot p','body'),c('.cap-line','.monitor'),
                  c('#projects .item-bar h3','#projects .item-bar'),c('#experience .item-bar h3','#experience .item-bar'),c('#education .item-bar h3','#education .item-bar'),c('.clip','.clip')]}''')
                for sel, fg, bgc in pairs:
                    cr = contrast(rgb(fg), rgb(bgc))
                    print(f'CONTRAST {cr:5.2f}  {sel}  {fg} on {bgc}')
                    check(cr >= 4.5, f'contrast {sel} {cr:.2f}')
            mon_h, tl_top = set(), set()
            cap_ok = []
            for zoom in ('full', 'recent'):
                pg.click(f'[data-zoom={zoom}]'); pg.wait_for_timeout(350)
                pg.evaluate("document.getElementById('tl-scroll').scrollLeft=0"); pg.wait_for_timeout(120)  # labels are checked unscrolled; scrolled clips slide their text instead
                vis = pg.evaluate('''()=>[...document.querySelectorAll('.clip')].filter(c=>c.style.display!=='none').map(c=>{const r=c.getBoundingClientRect(),t=c.closest('.track').dataset.track;return {id:c.dataset.id,t,l:r.left,r:r.right,top:r.top,b:r.bottom,sw:c.querySelector('.ct').scrollWidth,cw:c.querySelector('.ct').clientWidth,sw2:c.querySelector('.cd').scrollWidth,cw2:c.querySelector('.cd').clientWidth}})''')
                exp = {'full': 7, 'recent': 5}[zoom]
                check(len(vis) == exp, f'{tag} {zoom}: visible clips {len(vis)} expected {exp}')
                for i, a in enumerate(vis):
                    check(a['sw'] <= a['cw'] + 1 and a['sw2'] <= a['cw2'] + 1, f'{tag} {zoom}: label truncated on {a["id"]}')
                    for c in vis[i+1:]:
                        ov = a['l'] < c['r'] - 0.5 and c['l'] < a['r'] - 0.5 and a['top'] < c['b'] - 0.5 and c['top'] < a['b'] - 0.5
                        check(not ov, f'{tag} {zoom}: clips overlap {a["id"]}/{c["id"]}')
                ids = [c['id'] for c in vis]
                for cid in ids:
                    pg.click(f'.clip[data-id={cid}]'); pg.wait_for_timeout(60)
                    d = pg.evaluate('''(id)=>{const c=document.querySelector('.clip[data-id='+id+']');return {t:document.getElementById('cap-title').textContent,l:document.getElementById('cap-line').textContent,dt:document.getElementById('cap-dates').textContent,href:document.getElementById('cap-link').getAttribute('href'),imgHidden:document.getElementById('mon-img').hidden,cardHidden:document.getElementById('mon-card').hidden,src:document.getElementById('mon-img').getAttribute('src'),sel:c.classList.contains('is-selected'),cur:c.getAttribute('aria-current'),ph:document.getElementById('playhead').style.transform,tgt:!!document.querySelector(c.dataset.href)}}''', cid)
                    ok = d['sel'] and d['cur'] == 'true' and d['t'] and d['l'] and d['dt'] and d['tgt']
                    proj = cid in ('finish-it', 'rankero', 'synapse')
                    it = pg.evaluate('''(id)=>{const c=document.querySelector('.clip[data-id='+id+']');const t=document.querySelector(c.dataset.href);return {n:document.querySelectorAll('.item.is-selected').length,on:t.classList.contains('is-selected'),ring:getComputedStyle(t).boxShadow,item:t.classList.contains('item')}}''', cid)
                    check(it['n'] == 1 and it['on'] and it['item'] and 'rgb(255, 255, 255)' in it['ring'], f'{tag} {zoom}: matching section item not ringed for {cid} {it}')
                    ok = ok and (d['cardHidden'] and not d['imgHidden'] and cid.replace('-', '') in d['src'].replace('-', '') if proj else (not d['cardHidden'] and d['imgHidden']))
                    check(ok, f'{tag} {zoom}: select {cid} -> {d}')
                    m = pg.evaluate('''()=>{const g=s=>document.querySelector(s),vis=e=>{const r=e.getBoundingClientRect();return r.width>2&&r.height>2};const c=g('#cap');return {mh:g('.monitor').getBoundingClientRect().height,tt:g('.timeline').getBoundingClientRect().top+scrollY,clip:c.scrollHeight>c.clientHeight+0.5,dv:vis(g('#cap-dates')),lv:vis(g('#cap-line')),dt:g('#cap-dates').textContent.length>0&&g('#cap-line').textContent.length>0,tv:vis(g('#cap-title'))&&vis(g('#cap-link'))}}''')
                    mon_h.add(round(m['mh'], 2)); tl_top.add(round(m['tt'], 2))
                    check(not m['clip'] and m['dt'] and m['tv'], f'{tag} {zoom}: caption clipped/empty for {cid} {m}')
                    check(m['dv'] == m['lv'] == proj, f'{tag} {zoom}: caption dates/line visibility wrong for {cid} {m}')
                    # playhead x equals clip left (ignoring scroll)
                    pg.wait_for_timeout(300)
                    px = pg.evaluate('''(id)=>{const c=document.querySelector('.clip[data-id='+id+']').getBoundingClientRect().left;const p=document.getElementById('playhead').getBoundingClientRect();return Math.abs(p.left+1-c)}''', cid)
                    check(px < 3, f'{tag} {zoom}: playhead off clip {cid} by {px:.1f}px')
            check(len(mon_h) == 1, f'{tag}: monitor height varies across clips/zooms {sorted(mon_h)}')
            check(len(tl_top) == 1, f'{tag}: timeline shifts vertically {sorted(tl_top)}')
            # playhead stacking: below clips, above grid, below sticky labels
            z = pg.evaluate('''()=>{const z=e=>parseInt(getComputedStyle(e).zIndex)||0;return {ph:z(document.getElementById('playhead')),clips:[...document.querySelectorAll('.clip')].map(z),label:z(document.querySelector('.tl-label')),grid:Math.max(0,...[...document.querySelectorAll('.gridline,.tick')].map(z))}}''')
            check(all(z['ph'] < c for c in z['clips']), f'{tag}: playhead z-index {z["ph"]} not below clips {z["clips"]}')
            check(z['ph'] > z['grid'] and z['label'] > max(z['clips']), f'{tag}: stacking order wrong {z}')
            if w < 760:
                al = pg.evaluate('''()=>{const L=e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect().left};return [L(document.querySelector('.brand')),L(document.querySelector('.topbar nav a')),L(document.querySelector('h1'))]}''')
                check(max(al) - min(al) <= 1, f'{tag}: nav/brand/h1 left edges differ {al}')
            # selecting never scrolls the page; Details jumps with the target clear of the sticky bar
            pg.evaluate("window.scrollTo(0,0)")
            y0 = pg.evaluate("document.querySelector('.clip[data-id=synapse]').click(), scrollY")
            pg.wait_for_timeout(300)
            check(pg.evaluate("scrollY") == y0 == 0, f'{tag}: selecting scrolled the page')
            pg.evaluate("document.getElementById('cap-link').click()"); pg.wait_for_timeout(1500)
            ty = pg.evaluate("document.getElementById('synapse').getBoundingClientRect().top")
            check(52 <= ty <= 130, f'{tag}: Details target at {ty}')
            pg.evaluate("window.scrollTo(0,0)")
            # keyboard walk in full view
            pg.click('[data-zoom=full]'); pg.wait_for_timeout(200)
            pg.focus('.clip[data-id=csulb]'); pg.keyboard.press('Home'); seq = []
            for _ in range(7):
                seq.append(pg.evaluate("document.querySelector('.clip.is-selected').dataset.id")); pg.keyboard.press('ArrowRight')
            check(seq == ['csulb', 'lbcc', 'ups', 'ga', 'finish-it', 'rankero', 'synapse'], f'{tag}: arrow order {seq}')
            pg.keyboard.press('ArrowLeft'); check(pg.evaluate("document.querySelector('.clip.is-selected').dataset.id") == 'rankero', f'{tag}: ArrowLeft')
            check(pg.evaluate("document.activeElement.classList.contains('clip')"), f'{tag}: focus stays on clip')
            check(pg.evaluate("document.getElementById('cap').getAttribute('aria-live')") == 'polite', f'{tag}: aria-live')
            # targets on small screens
            if w < 760:
                small = pg.evaluate('''()=>[...document.querySelectorAll('a,button')].filter(e=>e.offsetParent&&!e.closest('.cap')).map(e=>{const r=e.getBoundingClientRect();return {t:e.textContent.trim().slice(0,20),h:r.height,w:r.width}}).filter(x=>x.h<43.5)''')
                check(not small, f'{tag}: touch targets <44px: {small}')
            # zoom transitions: playhead moves in ~250ms
            tr = pg.evaluate("getComputedStyle(document.getElementById('playhead')).transitionDuration")
            check(tr == '0.25s', f'{tag}: playhead transition {tr}')
            # artwork
            a = pg.evaluate("""()=>{const q=s=>[...document.querySelectorAll(s)];return {leaders:q('.leader').length,years:q('.leader').map(e=>e.dataset.year).join(','),
              caps:q('.art-cap').map(e=>e.textContent.trim()),scopes:q('.scope').map(e=>{const r=e.getBoundingClientRect();return [r.left,r.right]}),
              cards:q('#projects .item').map(e=>{const r=e.getBoundingClientRect();return [r.left,r.right]}),
              labs:q('.art svg[role=img],.art .scopes[role=img],.art picture img').map(e=>e.getAttribute('aria-label')||e.getAttribute('alt')),
              ids:q('.sec[data-track]').map(e=>e.id),h:document.documentElement.scrollHeight}}""")
            check(a['leaders'] == 5 and a['years'] == '2013,2014,2015,2016,2017', f'{tag}: leader frames {a["leaders"]} {a["years"]}')
            check(a['caps'] == ['Waveforms drawn from the pixels of the three screenshots above.', '100 containers. I track at least that many at any one time.', 'Film editing at Cal State Long Beach, 2013 to 2017.'], f'{tag}: captions {a["caps"]}')
            check(len(a['labs']) == 3 and all(a['labs']), f'{tag}: art labels {a["labs"]}')
            if w >= 1100:
                check(all(abs(s0[0] - c0[0]) <= 2 and abs(s0[1] - c0[1]) <= 2 for s0, c0 in zip(a['scopes'], a['cards'])) and len(a['scopes']) == 3, f'{tag}: scopes not aligned with cards {a["scopes"]} {a["cards"]}')
            # playhead scrolls with the band
            xs = []
            for sel in ('.art-scope', '.art-yard', '.art-strip'):
                pos = []
                for frac in (0.9, 0.5, 0.1):
                    pg.evaluate("(a)=>{const e=document.querySelector(a[0]).querySelector('.art-stage').getBoundingClientRect();window.scrollTo({top:scrollY+e.top-innerHeight*a[1]+e.height*(1-a[1]),behavior:'instant'})}", [sel, frac]); pg.wait_for_timeout(150)
                    pos.append(pg.evaluate("(s)=>{const h=document.querySelector(s).querySelector('.art-head');return [getComputedStyle(h).display,h.getBoundingClientRect().left]}", sel))
                check(all(p0[0] == 'block' for p0 in pos) and pos[0][1] < pos[1][1] < pos[2][1], f'{tag}: playhead does not travel in {sel} {pos}')
            pg.evaluate("window.scrollTo({top:0,behavior:'instant'})")
            if w == 1440:
                n = pg.evaluate("[...document.querySelectorAll('.art-yard img')][0].currentSrc")
                svg = urllib.request.urlopen(n).read().decode()
                check(len(re.findall(r'class="ctr[ "]', svg)) == 100, f'yard.svg containers {len(re.findall("class=.ctr", svg))}')
                for f in ('yard-narrow.svg', 'yard-medium.svg'):
                    t = urllib.request.urlopen(BASE + 'assets/img/' + f).read().decode()
                    check(len(re.findall(r'class="ctr[ "]', t)) == 100 and 'style=' not in t and '<text' not in t, f'{f}: 100 containers / no style / no text')
                check('style=' not in svg and '<text' not in svg, 'yard.svg style/text')
                for nm in ('finishit', 'rankero', 'synapse'):
                    sz = len(urllib.request.urlopen(BASE + f'assets/img/scope-{nm}.webp').read())
                    check(sz < 150000, f'scope-{nm}.webp {sz} bytes')
                print('ART HEIGHT 1440:', a['h'])
                check(3600 <= a['h'] <= 4600, f'{tag}: page height {a["h"]}')
            ctx.close()
        # reduced motion
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce'); pg = ctx.new_page(); pg.goto(BASE)
        check(pg.evaluate("getComputedStyle(document.getElementById('playhead')).transitionDuration") == '0s', 'reduced motion: playhead still animates')
        check(pg.evaluate("getComputedStyle(document.documentElement).scrollBehavior") == 'auto', 'reduced motion: smooth scroll on')
        check(pg.evaluate("[...document.querySelectorAll('.art-head,.art-dim')].every(e=>getComputedStyle(e).display==='none')"), 'reduced motion: playhead shown in art')
        ctx.close()
        # no JS
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, java_script_enabled=False); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(300)
        txt = pg.inner_text('body')
        for s in ['Rankero', 'Finish-It', 'Synapse', 'UPS Supply Chain Solutions', 'General Assembly', 'Long Beach City College', 'California State University', 'jalmontenunez@icloud.com', 'Front end', 'Tools and practice', '100+ active shipping containers']:
            check(s in txt, f'no-JS: missing {s!r}')
        check(not pg.is_visible('.zoom') and not pg.is_visible('#playhead'), 'no-JS: zoom/playhead visible')
        check(pg.evaluate("[...document.querySelectorAll('.art-head,.art-dim')].every(e=>getComputedStyle(e).display==='none')") and pg.evaluate("document.querySelectorAll('.leader').length") == 5, 'no-JS: art playhead shown or art missing')
        check(pg.is_visible('#mon-img') and 'Rankero' in pg.inner_text('#cap'), 'no-JS: default monitor')
        check(pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'no-JS: overflow')
        check(pg.evaluate("document.querySelectorAll('#projects .item').length") == 3 and pg.is_visible('#education-ga'), 'no-JS: items')
        ctx.close()
        # 404 page
        ctx = b.new_context(); pg = ctx.new_page(); pg.goto(BASE + '404.html'); check('not found' in pg.inner_text('body').lower(), '404 page')
        b.close()
    # resume PDF (the only allowed failure until the file is dropped into site/)
    try:
        r = urllib.request.urlopen(BASE + PDF); body = r.read()
        check(r.status == 200 and body[:4] == b'%PDF', 'resume PDF 200 and starts with %PDF')
        open('/tmp/_resume.pdf', 'wb').write(body)
        txt = subprocess.run(['pdftotext', '/tmp/_resume.pdf', '-'], capture_output=True, text=True).stdout
        check(not PHONE_RE.search(txt), 'resume PDF contains a phone number pattern')
    except Exception as e:
        check(False, f'resume PDF missing or unreadable: {e}')
    # links
    ext = sorted(set(re.findall(r'href="(https?://[^"]+)"', html)) - {'https://joanalmonte.com/'})
    for u in ext:
        try:
            code = subprocess.run(['curl', '-s', '-o', '/dev/null', '-L', '-m', '40', '-A', 'Mozilla/5.0', '-w', '%{http_code}', u], capture_output=True, text=True).stdout
        except Exception as e: code = str(e)
        print('LINK', code, u)
        check(code == '200' or (code == '999' and 'linkedin' in u), f'link {u} -> {code}')
    print(f'\n{passes} checks passed, {len(fails)} failed')
    for f in fails: print(' -', f)
    return 1 if fails else 0

if __name__ == '__main__':
    sys.exit(main())

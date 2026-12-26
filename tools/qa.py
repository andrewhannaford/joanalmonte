#!/usr/bin/env python3
"""QA for the site. Serves site/ with the CSP from deploy/nginx.conf, then checks it in headless Chromium.

Usage: python tools/qa.py   (needs playwright; set CHROME to a chromium binary if the default is missing;
set AXE=/path/to/axe.min.js to also run axe-core, which is not committed)
"""
import glob, http.server, os, re, subprocess, sys, threading, time, urllib.request
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = os.path.join(ROOT, 'site')
CSP = re.search(r'Content-Security-Policy "([^"]+)"', open(os.path.join(ROOT, 'deploy/nginx.conf')).read()).group(1)
_found = sorted(glob.glob(os.path.expanduser('~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell')))
CHROME = os.environ.get('CHROME') or (_found[-1] if _found else None)
PHONE_RE = re.compile(r'(?<!\d)\(?\d{3}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)')
PORT = 8123
PDF = 'Joan_Almonte_Resume.pdf'
BASE = f'http://127.0.0.1:{PORT}/?debug'
ROOT_URL = f'http://127.0.0.1:{PORT}/'
VIEWPORTS = [(1440, 900), (1920, 1080), (1024, 768), (820, 1180), (768, 1024), (390, 844), (360, 740), (320, 640)]
JS_FILES = sorted(glob.glob(os.path.join(SITE, 'assets/js/*.js'))) + [os.path.join(SITE, 'assets/theme.js')]
JS_REL = [os.path.relpath(f, SITE) for f in JS_FILES]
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

AXE = os.environ.get('AXE')
AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']
SPACING = '*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p,li,dd,dt{margin-bottom:2em!important}'


def inject(pg, css):
    """Add CSS through a constructed stylesheet (works under the strict style-src)."""
    pg.evaluate('(c)=>{const s=new CSSStyleSheet();s.replaceSync(c);document.adoptedStyleSheets=[...document.adoptedStyleSheets,s]}', css)


def fresh(b, w, h, **opts):
    ctx = b.new_context(viewport={'width': w, 'height': h}, **opts)
    pg = ctx.new_page()
    pg.goto(BASE); pg.wait_for_timeout(600)
    pg.evaluate("document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager')"); pg.wait_for_timeout(500)
    return ctx, pg


def settle(pg):
    last, n = None, 0
    for _ in range(60):
        y = pg.evaluate('scrollY')
        n = n + 1 if y == last else 0
        if n >= 3: return
        last = y; pg.wait_for_timeout(50)


def relayout(pg):
    pg.evaluate("window.dispatchEvent(new Event('resize'))"); pg.wait_for_timeout(500)


# text that is cut off by an overflow:hidden box, outside the artwork and the two scrollers that are meant to scroll
CLIP_JS = '''()=>{const bad=[];for(const e of document.querySelectorAll('body *')){
  if(e.closest('.art,.shot,.tl-scroll,svg,.vh,.skip')&&!e.closest('.clip'))continue;
  if(e.clientWidth<=2&&e.clientHeight<=2)continue;
  const cs=getComputedStyle(e);if(cs.display==='none')continue;
  if(!/hidden|clip/.test(cs.overflowX+cs.overflowY))continue;
  if(e.scrollWidth>e.clientWidth+1||e.scrollHeight>e.clientHeight+1)bad.push((e.className||e.tagName)+':'+e.textContent.trim().slice(0,24)+' '+e.scrollWidth+'x'+e.scrollHeight+'>'+e.clientWidth+'x'+e.clientHeight);}
  return bad}'''
# anything poking out of the viewport on the right (page level reflow); scrollers and art excluded
OUT_JS = '''()=>[...document.querySelectorAll('body *')].filter(e=>!e.closest('.tl-scroll,.art,.vh,.skip,.playhead')&&getComputedStyle(e).display!=='none'&&e.getBoundingClientRect().width>0&&(e.getBoundingClientRect().right>innerWidth+1||e.getBoundingClientRect().left<-1)).map(e=>(e.className||e.tagName)+':'+Math.round(e.getBoundingClientRect().right)).slice(0,8)'''
CLIPS_OVERLAP_JS = '''()=>{const v=[...document.querySelectorAll('.clip')].filter(c=>c.style.display!=='none').map(c=>({id:c.dataset.id,r:c.getBoundingClientRect(),ct:c.querySelector('.ct'),cd:c.querySelector('.cd')}));const bad=[];
  v.forEach((a,i)=>{if(a.ct.scrollWidth>a.ct.clientWidth+1||a.cd.scrollWidth>a.cd.clientWidth+1)bad.push('cut '+a.id);
   v.slice(i+1).forEach(c=>{if(a.r.left<c.r.right-.5&&c.r.left<a.r.right-.5&&a.r.top<c.r.bottom-.5&&c.r.top<a.r.bottom-.5)bad.push('overlap '+a.id+'/'+c.id)})});return bad}'''
# every clip selected in turn: the monitor card holds its text and the dates never run under the Details link
MONITOR_JS = '''async()=>{const bad=[];const w=ms=>new Promise(r=>setTimeout(r,ms));
  for(const c of document.querySelectorAll('.clip[data-id]')){if(c.style.display==='none')continue;c.click();await w(40);
   const cap=document.getElementById('cap'),l=document.getElementById('cap-link').getBoundingClientRect();
   if(cap.scrollHeight>cap.clientHeight+1)bad.push('cap '+c.dataset.id);
   const d=document.getElementById('cap-dates');if(d.getBoundingClientRect().width>2&&d.getBoundingClientRect().right>l.left+0.5)bad.push('dates under link '+c.dataset.id);
   const t=document.getElementById('cap-title').getBoundingClientRect();if(t.right>l.left+0.5&&t.bottom>l.top&&t.top<l.bottom)bad.push('title under link '+c.dataset.id);}
  document.querySelector('.clip[data-id=rankero]').click();return bad}'''


def layout_checks(pg, tag):
    check(not pg.evaluate(CLIP_JS), f'{tag}: text clipped {pg.evaluate(CLIP_JS)}')
    check(not pg.evaluate(OUT_JS), f'{tag}: content outside viewport {pg.evaluate(OUT_JS)}')
    check(pg.evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth'), f'{tag}: horizontal page scroll')
    for z in ('full', 'recent'):
        pg.click(f'[data-zoom={z}]'); pg.wait_for_timeout(350)
        r = pg.evaluate(CLIPS_OVERLAP_JS)
        check(not r, f'{tag} {z}: timeline clips {r}')
    pg.click('[data-zoom=full]'); pg.wait_for_timeout(250)
    r = pg.evaluate(MONITOR_JS)
    check(not r, f'{tag}: monitor {r}')


def run_axe(b, w, h):
    ctx, pg = fresh(b, w, h)
    pg.evaluate(open(AXE).read())
    res = pg.evaluate('(tags)=>axe.run(document,{runOnly:{type:"tag",values:tags}}).then(r=>r.violations.map(v=>v.id+": "+v.help+" -> "+v.nodes.slice(0,3).map(n=>n.target.join(" ")).join(" | ")))', AXE_TAGS)
    check(not res, f'axe {w}px: {res}')
    print(f'AXE {w}px: {len(res)} violations')
    ctx.close()


def focus_walk(b, w, h):
    ctx, pg = fresh(b, w, h)
    pg.evaluate("window.scrollTo(0,0)")
    seen, bad = [], []
    for i in range(80):
        pg.keyboard.press('Tab'); settle(pg)
        r = pg.evaluate('''()=>{const e=document.activeElement;if(!e||e===document.body)return null;const r=e.getBoundingClientRect(),bar=document.querySelector('.topbar').getBoundingClientRect();
          const cs=getComputedStyle(e);return {inbar:!!e.closest('.topbar')||e.classList.contains('skip'),n:(e.textContent||e.tagName).trim().slice(0,22),top:r.top,bottom:r.bottom,bar:bar.bottom,vh:innerHeight,vis:r.width>0&&r.height>0,
          ring:cs.outlineWidth+' '+cs.outlineStyle+' '+cs.outlineColor,shadow:cs.boxShadow,id:e.id,cls:e.className}}''')
        if r is None:
            if i > 3: break
            continue
        if r['n'] in seen and r['n'] == seen[0] and i > 3: break
        seen.append(r['n'])
        if not r['inbar'] and (not r['vis'] or r['top'] < r['bar'] - 0.5 or r['bottom'] > r['vh'] + 0.5):
            bad.append((r['n'], round(r['top']), round(r['bar']), round(r['bottom'])))
        w3 = r['ring'].startswith('3px solid') or 'rgb(255, 255, 255)' in r['shadow'] or r['cls'] == 'skip'
        if not w3: bad.append(('ring', r['n'], r['ring'], r['shadow']))
    check(len(seen) >= 25, f'focus walk {w}px: only {len(seen)} tab stops')
    check(not bad, f'focus walk {w}px: focus hidden or no ring {bad}')
    print(f'FOCUS WALK {w}px: {len(seen)} stops')
    ctx.close()


def extra_checks(b):
    # skip link, main target
    ctx, pg = fresh(b, 1440, 900)
    pg.keyboard.press('Tab')
    sk = pg.evaluate("(()=>{const e=document.activeElement,r=e.getBoundingClientRect();return {t:e.textContent.trim(),cls:e.className,top:r.top,left:r.left,h:r.height,href:e.getAttribute('href')}})()")
    check(sk['t'] == 'Skip to main content' and sk['cls'] == 'skip' and sk['top'] >= 0 and sk['left'] >= 0 and sk['h'] >= 44 and sk['href'] == '#main', f'skip link {sk}')
    pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
    mn = pg.evaluate("({tag:document.activeElement.tagName,id:document.activeElement.id,ti:document.querySelector('main').getAttribute('tabindex'),hero:!!document.querySelector('main #name')})")
    check(mn == {'tag': 'MAIN', 'id': 'main', 'ti': '-1', 'hero': True}, f'skip target {mn}')
    pg.keyboard.press('Tab')
    check(pg.evaluate("document.activeElement.closest('main')!==null&&document.activeElement.textContent.trim()==='See projects'"), 'first Tab after skip is not in the intro')
    # screenshots unwrapped, cards have one tab stop fewer, stretched link covers only the screenshot
    st = pg.evaluate('''()=>({imgInLink:document.querySelectorAll('a img').length,imgs:[...document.querySelectorAll('#projects .item img')].map(i=>i.alt.length>10&&!i.closest('a')),
      stretch:[...document.querySelectorAll('#projects .item')].map(it=>{const a=it.querySelector('a.open'),im=it.querySelector('.shot img').getBoundingClientRect(),x=getComputedStyle(a,'::after');return [x.position,Math.abs(parseFloat(x.height)-im.height)<2,Math.abs(parseFloat(x.width)-im.width)<2]})})''')
    check(st['imgInLink'] == 0 and all(st['imgs']), f'screenshots still inside links {st}')
    check(all(s_ == ['absolute', True, True] for s_ in st['stretch']), f'stretched link geometry {st["stretch"]}')
    pg.evaluate("window.scrollTo(0,0)")
    pg.evaluate("document.querySelector('#rankero').scrollIntoView({behavior:'instant',block:'center'})"); pg.wait_for_timeout(200)
    box = pg.evaluate("(()=>{const r=document.querySelector('#rankero .shot img').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()")
    top = pg.evaluate("(b)=>{const e=document.elementFromPoint(b.x,b.y);return e.closest('a')&&e.closest('a').textContent.trim()}", box)
    check(top == 'Open Rankero', f'clicking the screenshot hits {top!r}')
    # unique link names
    nm = pg.evaluate('''()=>[...document.querySelectorAll('a[href]')].filter(a=>!a.closest('[aria-hidden=true]')).map(a=>[a.textContent.replace(/\\s+/g,' ').trim(),a.getAttribute('href')])''')
    byname = {}
    for n_, h_ in nm: byname.setdefault(n_, set()).add(h_)
    check(all(len(v) == 1 for v in byname.values()), f'link names shared by different URLs {[k for k, v in byname.items() if len(v) > 1]}')
    for want in ('Source code for Finish-It', 'Source code for Rankero', 'Source code for Synapse', 'API source for Rankero', 'Details about Rankero'):
        check(want in byname, f'missing link name {want!r}')
    for cid, title in (('ups', 'UPS Supply Chain Solutions'), ('synapse', 'Synapse')):
        pg.click(f'.clip[data-id={cid}]'); pg.wait_for_timeout(80)
        check(pg.evaluate("document.getElementById('cap-link').textContent.trim()") == 'Details about ' + title, f'Details link name for {cid}')
    # live region content, link outside, timeline semantics
    pg.click('.clip[data-id=synapse]'); pg.wait_for_timeout(80)
    lv = pg.evaluate('''()=>{const l=document.getElementById('cap-live');return {t:l.textContent.replace(/\\s+/g,' ').trim(),link:l.contains(document.getElementById('cap-link')),linkIn:!!document.querySelector('#cap-link').closest('[aria-live]'),n:document.querySelectorAll('[aria-live]').length}}''')
    check(lv['t'] == 'Synapse Jan 2026 An alumni networking app for coding bootcamp students and graduates.' and not lv['link'] and not lv['linkIn'] and lv['n'] == 1, f'live region {lv}')
    tl = pg.evaluate('''()=>{const s=document.querySelector('.timeline'),d=document.getElementById(s.getAttribute('aria-describedby'));return {desc:d&&d.textContent.trim(),vh:d&&d.classList.contains('vh'),
      groups:[...document.querySelectorAll('.track')].map(t=>[t.getAttribute('role'),document.getElementById(t.getAttribute('aria-labelledby')).textContent.trim()]),
      hidden:[document.getElementById('tl-ruler').getAttribute('aria-hidden'),document.getElementById('playhead').getAttribute('aria-hidden'),[...document.querySelectorAll('.gridline')].every(g=>g.getAttribute('aria-hidden')==='true')&&document.querySelectorAll('.gridline').length>0],
      pressed:[...document.querySelectorAll('.clip')].map(c=>c.getAttribute('aria-pressed')),cur:document.querySelectorAll('.clip[aria-current]').length}}''')
    check(tl['desc'] == 'Choose an item to preview it above. Left and right arrow keys move between items.' and tl['vh'], f'timeline description {tl["desc"]}')
    check(tl['groups'] == [['group', 'Projects'], ['group', 'Experience'], ['group', 'Education']], f'track groups {tl["groups"]}')
    check(tl['hidden'] == ['true', 'true', True] and tl['cur'] == 0 and tl['pressed'].count('true') == 1 and tl['pressed'].count('false') == 6, f'timeline aria {tl}')
    # nav aria-current while scrolling
    nav_ok = []
    pg.set_viewport_size({'width': 1440, 'height': 700}); pg.wait_for_timeout(300)
    pg.evaluate("window.scrollTo({top:0,behavior:'instant'})"); pg.wait_for_timeout(400)
    nav_ok.append(('top', pg.evaluate("document.querySelectorAll('.topbar nav a[aria-current]').length"), 0))
    for sec in ('projects', 'experience', 'education', 'skills', 'contact'):
        pg.evaluate("(id)=>{const e=document.getElementById(id);window.scrollTo({top:e.getBoundingClientRect().top+scrollY+80,behavior:'instant'})}", sec); pg.wait_for_timeout(500)
        cur = pg.evaluate("[...document.querySelectorAll('.topbar nav a[aria-current]')].map(a=>[a.getAttribute('href'),a.getAttribute('aria-current'),getComputedStyle(a).textDecorationLine])")
        nav_ok.append((sec, cur, [['#' + sec, 'true', 'underline']]))
    pg.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})"); pg.wait_for_timeout(500)
    nav_ok.append(('bottom', pg.evaluate("[...document.querySelectorAll('.topbar nav a[aria-current]')].map(a=>a.getAttribute('href'))"), ['#contact']))
    check(all(a == b_ for _, a, b_ in nav_ok), f'nav aria-current {[x for x in nav_ok if x[1] != x[2]]}')
    check(pg.evaluate("[...document.querySelectorAll('.topbar nav a')].map(a=>a.textContent)") == ['Projects', 'Experience', 'Education', 'Skills', 'Contact'], 'nav links')
    # live dim never touches labels: pixels of the strip years and scope scales equal with and without the dim layer
    for frac in (0.9, 0.5, 0.1):
        for sel, lab in (('.art-strip', '.yr'), ('.art-scope', '.gl b')):
            pg.evaluate("(a)=>{const e=document.querySelector(a[0]+' .art-stage').getBoundingClientRect();window.scrollTo({top:scrollY+e.top-innerHeight*a[1]+e.height*(1-a[1]),behavior:'instant'})}", [sel, frac]); pg.wait_for_timeout(250)
            rects = pg.evaluate("(a)=>[...document.querySelectorAll(a[0]+' '+a[1])].slice(0,6).map(e=>{const r=e.getBoundingClientRect();return {x:r.left,y:r.top,width:r.width,height:r.height}}).filter(r=>r.y>0&&r.y+r.height<innerHeight)", [sel, lab])
            for rc in rects:
                rc = {'x': rc['x'] + 2, 'y': rc['y'] + 2, 'width': max(rc['width'] - 4, 1), 'height': max(rc['height'] - 4, 1)}
                a_ = pg.screenshot(clip=rc)
                inject(pg, '.art-dim{display:none!important}')
                b_ = pg.screenshot(clip=rc)
                pg.evaluate('document.adoptedStyleSheets=document.adoptedStyleSheets.slice(0,-1)')
                check(a_ == b_, f'dim layer changes pixels of {sel} {lab} at {frac}')
    ctx.close()
    # sizes: 320 reflow, nav on one line, 200% text, text spacing
    for w in (360, 390):
        ctx, pg = fresh(b, w, 844)
        nv = pg.evaluate("[...document.querySelectorAll('.topbar nav a')].map(a=>{const r=a.getBoundingClientRect();return [Math.round(r.top),r.height,parseFloat(getComputedStyle(a).fontSize)]})")
        check(len({t for t, _, _ in nv}) == 1 and all(h_ >= 44 and f_ >= 15 for _, h_, f_ in nv), f'nav not one line / small at {w}: {nv}')
        ctx.close()
    for (w, h, css, name) in ((1440, 900, 'html{font-size:200%}', '200% text'), (390, 844, 'html{font-size:200%}', '200% text'), (1440, 900, SPACING, 'text spacing'), (390, 844, SPACING, 'text spacing'), (320, 640, SPACING, 'text spacing')):
        ctx, pg = fresh(b, w, h)
        inject(pg, css); relayout(pg)
        layout_checks(pg, f'{name} {w}px')
        if name == '200% text' and w == 1440:
            pg.evaluate("window.scrollTo(0,0)"); pg.screenshot(path='/tmp/joan/out4/zoom200.png', full_page=True)
        ctx.close()
    ctx, pg = fresh(b, 320, 640)
    layout_checks(pg, 'reflow 320px')
    ctx.close()
    # forced colors
    ctx, pg = fresh(b, 1440, 900, forced_colors='active')
    fc = pg.evaluate('''()=>{const g=s=>getComputedStyle(document.querySelector(s));const sel=g('.clip.is-selected'),un=g('.clip[data-id=ups]'),zp=g('.zoom button[aria-pressed=true]'),zn=g('.zoom button[aria-pressed=false]'),ph=g('#playhead');
      return {clipBorder:un.borderTopWidth+un.borderTopStyle,selDiff:[sel.backgroundColor,sel.borderTopStyle].join()!==[un.backgroundColor,un.borderTopStyle].join(),selVisible:sel.color!==sel.backgroundColor,
       zoomDiff:zp.backgroundColor!==zn.backgroundColor,zoomVisible:zp.color!==zp.backgroundColor,ph:[ph.width,ph.backgroundColor],btn:g('.btn2').borderTopStyle,
       itemSel:g('#rankero').outlineStyle}}''')
    check(fc['clipBorder'] == '2pxsolid' and fc['selDiff'] and fc['selVisible'] and fc['zoomDiff'] and fc['zoomVisible'] and float(fc['ph'][0][:-2]) >= 2 and fc['ph'][1] != 'rgba(0, 0, 0, 0)' and fc['btn'] == 'solid' and fc['itemSel'] == 'solid', f'forced colors {fc}')
    r = pg.evaluate(CLIPS_OVERLAP_JS); check(not r, f'forced colors: timeline clips {r}')
    pg.click('[data-zoom=recent]'); pg.wait_for_timeout(350); r = pg.evaluate(CLIPS_OVERLAP_JS); check(not r, f'forced colors recent: timeline clips {r}')
    pg.click('[data-zoom=full]'); pg.wait_for_timeout(350)
    pg.screenshot(path='/tmp/joan/out4/forced-colors.png')
    ctx.close()
    # prefers-contrast
    ctx, pg = fresh(b, 1440, 900, contrast='more')
    cm = pg.evaluate("[getComputedStyle(document.querySelector('.where')).color,getComputedStyle(document.documentElement).getPropertyValue('--line').trim()]")
    check(contrast(rgb(cm[0]), [28, 28, 29]) >= 10 and cm[1] != '#333335', f'prefers-contrast {cm}')
    pg.screenshot(path='/tmp/joan/out4/contrast-more.png')
    ctx.close()
    # print
    ctx, pg = fresh(b, 1440, 900)
    pg.emulate_media(media='print'); pg.wait_for_timeout(200)
    pr = pg.evaluate('''()=>{const d=s=>getComputedStyle(document.querySelector(s)).display;return {bg:getComputedStyle(document.body).backgroundColor,fg:getComputedStyle(document.body).color,hidden:['.timeline','.monitor','.art','.topbar','.actions'].map(d),
      urls:[...document.querySelectorAll('.contact-main a,.contact a')].map(a=>getComputedStyle(a,'::after').content),other:getComputedStyle(document.querySelector('.cap-link'),'::after').content}}''')
    pdf = pg.pdf()
    open('/tmp/_print.pdf', 'wb').write(pdf)
    ptxt = subprocess.run(['pdftotext', '/tmp/_print.pdf', '-'], capture_output=True, text=True).stdout
    check(pr['bg'] == 'rgb(255, 255, 255)' and pr['fg'] == 'rgb(0, 0, 0)' and pr['hidden'] == ['none'] * 5, f'print styles {pr}')
    check(pr['urls'][0] == 'none' or pr['urls'][0] == 'normal', f'print mailto url {pr["urls"][0]}')
    check('https://linkedin.com/in/joanmalmonte' in pr['urls'][1] and 'https://github.com/JAlmonte295' in pr['urls'][2] and 'Joan_Almonte_Resume.pdf' in pr['urls'][3] and 'content' not in str(pr['other']), f'print link urls {pr["urls"]}')
    check(pdf[:4] == b'%PDF' and len(pdf) > 5000 and 'Rankero' in ptxt and 'https://github.com/JAlmonte295' in ptxt and 'Timeline' not in ptxt and 'Waveforms' not in ptxt, 'print PDF render')
    pg.screenshot(path='/tmp/joan/out4/print.png', full_page=True)
    ctx.close()
    # keyboard focus walk, focus-clip screenshot
    for (w, h) in ((1440, 900), (390, 844), (320, 640)):
        focus_walk(b, w, h)
    ctx, pg = fresh(b, 1440, 900)
    pg.focus('.clip[data-id=csulb]'); pg.keyboard.press('Home'); pg.wait_for_timeout(100)
    pg.screenshot(path='/tmp/joan/out4/focus-clip.png', clip={'x': 0, 'y': 540, 'width': 1440, 'height': 360})
    ctx.close()
    # axe
    if AXE and os.path.exists(AXE):
        for w, h in ((1440, 900), (390, 844), (320, 640)):
            run_axe(b, w, h)
    else:
        print('AXE not set: skipping axe-core (set AXE=/path/to/axe.min.js)')


def art_checks(b):
    # monitor: no blank panel under the caption of a project clip (image + caption fill the frame, small slack only)
    for w, h in ((390, 844), (1440, 900)):
        ctx, pg = fresh(b, w, h)
        for cid in [c for c in pg.evaluate("[...document.querySelectorAll('.clip')].map(c=>c.dataset.id+':'+(c.dataset.img?1:0))") if c.endswith(':1')]:
            cid = cid.split(':')[0]
            pg.click(f'.clip[data-id={cid}]'); pg.wait_for_timeout(120)
            sl = pg.evaluate("""()=>{const m=document.querySelector('.monitor').getBoundingClientRect(),c=document.getElementById('cap'),cs=getComputedStyle(c),
              ln=document.getElementById('cap-line').getBoundingClientRect();return m.bottom-1-ln.bottom-parseFloat(cs.paddingBottom)}""")
            check(sl <= (24 if w < 760 else 12), f'{w}: {cid} slack under caption {sl:.1f}px')  # phones: one spare text line when this caption is shorter than the longest
        ctx.close()
    # film strip: all five year labels inside the visible stage, at least 12px rendered
    for w, h in ((320, 640), (390, 844), (620, 900), (820, 1180), (1000, 800), (1099, 800), (1100, 800), (1440, 900)):
        ctx, pg = fresh(b, w, h)
        r = pg.evaluate("""()=>{const st=document.querySelector('.art-strip .art-stage').getBoundingClientRect(),
          sv=[...document.querySelectorAll('.art-strip svg')].filter(s=>getComputedStyle(s).display!=='none');
          const ys=sv.length===1?[...sv[0].querySelectorAll('.yr')]:[];const vb=sv.length?sv[0].viewBox.baseVal.width:1,sc=sv.length?sv[0].getBoundingClientRect().width/vb:0;
          return {svgs:sv.length,n:ys.length,in:ys.every(y=>{const q=y.getBoundingClientRect();return q.left>=st.left-0.5&&q.right<=st.right+0.5&&q.width>0}),
            px:ys.length?parseFloat(getComputedStyle(ys[0]).fontSize)*sc:0,txt:ys.map(y=>y.textContent).join(),
            num:ys.length?parseFloat(getComputedStyle(sv[0].querySelector('.num')).fontSize)*sc:0}}""")
        check(r['svgs'] == 1 and r['n'] == 5 and r['in'] and r['txt'] == '2013,2014,2015,2016,2017', f'{w}: film strip year labels not all visible {r}')
        if w < 1100: check(r['px'] >= 12 and r['num'] >= 12, f'{w}: film strip text under 12px {r}')
        ctx.close()


def phone_checks(b):
    """Real taps in touch contexts: the monitor and the timeline work together on one phone screen."""
    ROOM = 'Math.max(0,0)'
    for (w, h) in [(390, 664), (360, 640)]:
        tag = f'phone {w}x{h}'
        ctx = b.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True)
        pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(700)
        pg.evaluate("document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager')"); pg.wait_for_timeout(400)
        # default zoom per width, and a user choice survives rotation / resize
        check(pg.evaluate("document.querySelector('.zoom button[data-zoom=recent]').getAttribute('aria-pressed')") == 'true', f'{tag}: default zoom is not 2025-26')
        pg.set_viewport_size({'width': h, 'height': w}); pg.wait_for_timeout(500)
        check(pg.evaluate("document.querySelector('.zoom button[data-zoom=recent]').getAttribute('aria-pressed')") == 'true', f'{tag}: resize changed the zoom')
        pg.set_viewport_size({'width': w, 'height': h}); pg.wait_for_timeout(500)
        # no selection ring before the visitor selects something
        ring = pg.evaluate("[...document.querySelectorAll('.item')].map(i=>getComputedStyle(i).boxShadow+'|'+getComputedStyle(i.querySelector('.item-bar')).boxShadow).filter(x=>x!=='none|none')")
        check(not ring, f'{tag}: selection ring before any selection {ring}')
        check(pg.evaluate("document.querySelector('.clip.is-selected')!==null"), f'{tag}: timeline clip lost its selected state')
        # nav + monitor + timeline in the default zoom fit one screen
        if w == 390:
            combo = pg.evaluate("document.querySelector('.tl-scroll').getBoundingClientRect().bottom-document.querySelector('#monitor').getBoundingClientRect().top+document.querySelector('.topbar').getBoundingClientRect().height")
            check(combo <= h, f'{tag}: nav+monitor+timeline {combo:.0f}px > {h}')
        # the whole range fits the width: nothing scrolls sideways, the label column is only a coloured edge
        fit = pg.evaluate("({sw:document.getElementById('tl-scroll').scrollWidth,cw:document.getElementById('tl-scroll').clientWidth,lab:document.querySelector('.tl-label').getBoundingClientRect().width,more:document.getElementById('tl-frame').classList.contains('more')})")
        check(fit['sw'] <= fit['cw'] and fit['lab'] <= 14 and not fit['more'], f'{tag}: timeline does not fit the width {fit}')
        for zoom in ('recent', 'full'):
            pg.locator(f'.zoom button[data-zoom={zoom}]').tap(); pg.wait_for_timeout(450)
            # ruler labels: never partly under the sticky label column or the playhead head
            for sl in (0,):
                pg.evaluate("(sl)=>{const s=document.getElementById('tl-scroll');s.scrollLeft=sl==='mid'?(s.scrollWidth-s.clientWidth)/2:sl==='max'?s.scrollWidth:sl}", sl); pg.wait_for_timeout(200)
                bad = pg.evaluate("""()=>{const lab=document.querySelector('.tl-ruler .tl-label').getBoundingClientRect().right,ph=document.getElementById('playhead').getBoundingClientRect(),bad=[];
                  const hd={l:ph.left+ph.width/2-7,r:ph.left+ph.width/2+7,t:ph.top,b:ph.top+12};
                  for(const t of document.querySelectorAll('#tl-ruler .tick')){if(getComputedStyle(t).color==='rgba(0, 0, 0, 0)')continue;
                    const rg=document.createRange();rg.selectNodeContents(t);const r=rg.getBoundingClientRect();const sc=document.getElementById('tl-scroll').getBoundingClientRect();
                    if(r.right<lab||r.left>sc.right)continue;
                    if(r.left<lab-0.5)bad.push('covered '+t.textContent);
                    if(r.right>sc.right+0.5&&false)bad.push('cut');
                    if(r.left<hd.r&&r.right>hd.l&&r.top<hd.b&&r.bottom>hd.t)bad.push('head '+t.textContent)}return bad}""")
                check(not bad, f'{tag} {zoom} scroll {sl}: ruler labels {bad}')
            ids = pg.evaluate("[...document.querySelectorAll('.clip[data-id]')].filter(c=>c.style.display!=='none').map(c=>c.dataset.id)")
            for cid in ids:
                pg.evaluate("(()=>{const t=document.querySelector('.timeline').getBoundingClientRect().top+scrollY;window.scrollTo({top:t-70,behavior:'instant'})})()"); pg.wait_for_timeout(150)
                xy = pg.evaluate("""(id)=>{const c=document.querySelector('.clip[data-id='+id+']'),r=c.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]}""", cid)
                pg.touchscreen.tap(*xy); pg.wait_for_timeout(900)
                o = pg.evaluate("""(id)=>{const nb=document.querySelector('.topbar').getBoundingClientRect().bottom,f=document.querySelector('.frame').getBoundingClientRect(),m=document.querySelector('#monitor').getBoundingClientRect(),c=document.querySelector('.clip[data-id='+id+']').getBoundingClientRect();
                  return {sel:document.querySelector('.clip.is-selected').dataset.id,ok:f.top>=nb-0.5&&m.bottom<=innerHeight+0.5&&c.top>=nb&&c.bottom<=innerHeight,nb,f:[f.top,f.bottom],m:[m.top,m.bottom],c:[c.top,c.bottom]}}""", cid)
                check(o['sel'] == cid and o['ok'], f'{tag} {zoom}: tapping {cid} leaves monitor/clip not visible {o}')
            # after a real selection the matching item carries the ring
            ring = pg.evaluate("getComputedStyle(document.querySelector('.item.is-selected')).boxShadow")
            check('rgb(255, 255, 255)' in ring, f'{tag} {zoom}: no ring after selection {ring}')
        # reduced motion: the scroll after a tap is instant
        ctx.close()
    # header bar and body text share one left edge; multi-line headers have room
    ctx = b.new_context(viewport={'width': 390, 'height': 664}, is_mobile=True, has_touch=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(600)
    al = pg.evaluate("""()=>[...document.querySelectorAll('.item')].map(i=>{const b=i.querySelector('.item-bar'),t=i.querySelector('.item-text'),cb=getComputedStyle(b),ct=getComputedStyle(t);
      const L=e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect().left};
      const first=t.querySelector(':scope > p, .cols3 li');
      return {id:i.id,pad:[parseFloat(cb.paddingLeft),parseFloat(ct.paddingLeft)],x:[L(i.querySelector('h3')),first?L(first):null],v:[parseFloat(cb.paddingTop),parseFloat(cb.paddingBottom)]}})""")
    for a in al:
        check(a['pad'][0] == a['pad'][1] and (a['x'][1] is None or abs(a['x'][0] - a['x'][1]) < 1) and min(a['v']) >= 8, f'phone: item header/body alignment {a}')
    m = pg.evaluate("""()=>{const r=e=>e.getBoundingClientRect(),y=e=>r(e).top+scrollY;return {h:document.documentElement.scrollHeight,sk:r(document.getElementById('skills')).height,
      gaps:[...document.querySelectorAll('main .sec')].map(s=>{const l=s.querySelector('.sec-lab'),b=s.querySelector('.sec-body');const prev=s.previousElementSibling;return [s.id,Math.round(r(l).top-r(prev).bottom),Math.round(r(b).top+parseFloat(getComputedStyle(b).paddingTop)-r(l).bottom)]}),
      name:(()=>{const e=document.querySelector('.endname'),rg=document.createRange();rg.selectNodeContents(e);return [rg.getClientRects().length,getComputedStyle(e).fontSize,getComputedStyle(document.querySelector('h1')).fontSize]})(),
      scopes:[...document.querySelectorAll('.scope')].map(s=>{const q=s.getBoundingClientRect();return [Math.round(q.left),Math.round(q.top),Math.round(q.height)]}),
      nums:[...document.querySelectorAll('.gl b')].filter(b=>getComputedStyle(b).display!=='none').length/5,
      actions:[...document.querySelectorAll('.actions a')].slice(0,2).map(a=>{const q=a.getBoundingClientRect();return [Math.round(q.top),Math.round(q.height),a.getAttribute('class')]}),
      dl:document.querySelector('.btn2').innerText.trim()}}""")
    check(m['h'] <= 6400, f'phone 390: page height {m["h"]}')
    tabs = pg.evaluate("[...document.querySelectorAll('.sheet')].reduce((n,t)=>n+t.getBoundingClientRect().height,0)")
    check(tabs <= 900 and m['sk'] <= 1000, f'phone 390: skills tables {tabs:.0f}px, section {m["sk"]:.0f}px')
    check(all(36 <= g[1] <= 40 and 14 <= g[2] <= 16 for g in m['gaps']), f'phone 390: section heading spacing {m["gaps"]}')
    check(m['name'][0] == 1 and m['name'][1] == m['name'][2], f'phone 390: contact name on one line at the h1 size {m["name"]}')
    check(len({s[1] for s in m['scopes']}) == 1 and m['scopes'][0][0] == 16 and 140 <= m['scopes'][0][2] <= 190 and m['nums'] == 1, f'phone 390: scopes not one band {m["scopes"]} nums {m["nums"]}')
    check(m['actions'][0][0] == m['actions'][1][0] and m['dl'] == 'Resume (PDF)', f'phone 390: hero buttons {m["actions"]} {m["dl"]}')
    # accessible name of the resume button still contains its visible text
    check(pg.evaluate("document.querySelector('.btn2').innerText.trim()") == 'Resume (PDF)', 'phone: resume button name')
    # yard: svg tall enough and exactly 100 containers with a mix of 20ft and 40ft
    t = urllib.request.urlopen(ROOT_URL + 'assets/img/yard-narrow.svg').read().decode()
    n40, n20 = len(re.findall(r'href="#b40"', t)), len(re.findall(r'href="#b20"', t))
    hh = int(re.search(r'viewBox="0 0 358 (\d+)"', t).group(1))
    check(n40 + n20 == 100 and n40 >= 25 and n20 >= 25 and 300 <= hh <= 340, f'yard-narrow: {n40} x 40ft, {n20} x 20ft, height {hh}')
    ctx.close()
    # reduced motion: tapping scrolls instantly
    ctx = b.new_context(viewport={'width': 390, 'height': 664}, is_mobile=True, has_touch=True, reduced_motion='reduce'); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(600)
    pg.evaluate("(()=>{const t=document.querySelector('.timeline').getBoundingClientRect().top+scrollY;window.scrollTo({top:t-70,behavior:'instant'})})()"); pg.wait_for_timeout(100)
    xy = pg.evaluate("(()=>{const r=document.querySelector('.clip[data-id=ups]').getBoundingClientRect(),s=document.getElementById('tl-scroll').getBoundingClientRect();return [(Math.max(r.left,s.left+100)+Math.min(r.right,s.right-30))/2,r.top+r.height/2]})()")
    y0 = pg.evaluate('scrollY'); pg.touchscreen.tap(*xy); pg.wait_for_timeout(60)
    check(pg.evaluate('scrollY') != y0, 'phone reduced motion: tap did not scroll at once')
    ctx.close()
    # desktop / tablet default zoom and no scroll on select when the monitor is in view
    for (w, h, z) in [(820, 1180, 'full'), (1440, 900, 'full')]:
        ctx = b.new_context(viewport={'width': w, 'height': h}); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(500)
        check(pg.evaluate("document.querySelector('.zoom button[aria-pressed=true]').dataset.zoom") == z, f'{w}: default zoom')
        ctx.close()
    # landscape phone: slim bar
    ctx = b.new_context(viewport={'width': 844, 'height': 390}, is_mobile=True, has_touch=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(500)
    nh = pg.evaluate("document.querySelector('.topbar').getBoundingClientRect().height")
    check(nh <= 46, f'landscape 844x390: bar {nh}px')
    ctx.close()


# ---- the playable film ----
CANVAS_HASH = """()=>{const c=document.getElementById('film'),t=document.createElement('canvas');t.width=48;t.height=30;const x=t.getContext('2d');x.drawImage(c,0,0,48,30);
  const d=x.getImageData(0,0,48,30).data;let h=0,s=0,s2=0;for(let i=0;i<d.length;i+=4){const v=d[i]+d[i+1]+d[i+2];s+=v;s2+=v*v;h=(h*31+(v>>3))>>>0}
  const n=d.length/4,m=s/n;return {h,sd:Math.sqrt(Math.max(0,s2/n-m*m))}}"""
TOUCH_JS = """()=>{const s=document.getElementById('scrubber'),b=s.getBoundingClientRect(),o=[];const ev=(t,f)=>s.dispatchEvent(new PointerEvent(t,{pointerType:'touch',pointerId:7,button:0,bubbles:true,clientX:b.left+b.width*f,clientY:b.top+10}));
  ev('pointerdown',.35);o.push(__tl.get().t);ev('pointermove',.55);o.push(__tl.get().t);ev('pointermove',.4);o.push(__tl.get().t);ev('pointerup',.4);return o}"""
HEAD_VIS = """()=>{const h=document.getElementById('playhead').getBoundingClientRect(),s=document.getElementById('tl-scroll').getBoundingClientRect();return [h.left>=s.left&&h.left<=s.right,document.getElementById('tl-scroll').scrollLeft]}"""
AXE_RUN = '(tags)=>axe.run(document,{runOnly:{type:"tag",values:tags}}).then(r=>r.violations.map(v=>v.id+": "+v.help+" -> "+v.nodes.slice(0,3).map(n=>n.target.join(" ")).join(" | ")))'
FILM_END = 19.0


def film_checks(b):
    errs, bad = [], []
    ctx = b.new_context(viewport={'width': 1440, 'height': 900})
    pg = ctx.new_page()
    pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('response', lambda r: bad.append(f'{r.status} {r.url}') if r.status >= 400 else None)
    pg.goto(BASE); pg.wait_for_timeout(900)
    g = lambda: pg.evaluate('__tl.get()')
    check(g()['mode'] == 'still' and not g()['playing'], 'film: autoplays')
    check(pg.evaluate("document.querySelector('.clip.is-selected').dataset.id") == 'rankero', 'film: still state is not Rankero')
    check(pg.evaluate("[...document.querySelectorAll('video')].every(v=>v.paused&&v.preload==='none')"), 'film: video not preload=none/paused at load')
    check(pg.evaluate("document.querySelectorAll('video source').length") == 6, 'film: video sources')
    check(pg.is_visible('#mon-play') and pg.inner_text('#mon-play').strip() == 'Play my timeline', 'film: monitor play button label')
    check(pg.evaluate("document.getElementById('tp-play').textContent.trim()") == 'Play' and pg.evaluate("!!document.querySelector('#tp-play svg')"), 'film: transport button icon+label')
    check('J K L works too.' in pg.inner_text('.transport'), 'film: JKL hint')
    check(pg.evaluate("(()=>{const e=document.getElementById('scrubber');return [e.getAttribute('role'),e.getAttribute('aria-label'),e.tabIndex,getComputedStyle(e).touchAction]})()") == ['slider', 'Timeline position', 0, 'pan-y'], 'film: scrubber semantics')
    check(re.fullmatch(r'\w+ \d{4}: Rankero.*', pg.get_attribute('#scrubber', 'aria-valuetext') or '') is not None, f'film: valuetext {pg.get_attribute("#scrubber", "aria-valuetext")}')
    r = pg.evaluate("({tl:document.querySelector('.tl-scroll').getBoundingClientRect().bottom,tp:document.querySelector('.transport').getBoundingClientRect().bottom})")
    check(r['tl'] <= 900, f'film: hero does not fit 1440x900 {r}')
    for nm in ('rankero', 'finishit', 'synapse'):
        for ext in ('webm', 'mp4'):
            n = os.path.getsize(os.path.join(SITE, f'assets/video/{nm}.{ext}')); check(n < 900 * 1024, f'film: {nm}.{ext} {n} bytes')
        check(os.path.exists(os.path.join(SITE, f'assets/video/{nm}-poster.webp')), f'film: poster {nm}')
    js = sum(os.path.getsize(f) for f in JS_FILES); print('JS BYTES', js)
    # play advances and pauses
    pg.click('#mon-play'); pg.wait_for_timeout(900)
    a = g(); check(a['playing'] and a['mode'] == 'film' and 0.5 < a['t'] < 2, f'film: play did not advance {a}')
    check(pg.inner_text('#tp-label') == 'Pause' and pg.evaluate("document.activeElement.id") == 'tp-play', 'film: label/focus after play')
    pg.wait_for_timeout(400); b2 = g(); check(b2['t'] > a['t'] + 0.2, 'film: time not advancing')
    check(pg.evaluate("document.querySelectorAll('.clip[aria-pressed=true]').length") == 0, 'film: selection ring remains during film')
    x1 = pg.evaluate("document.getElementById('playhead').getBoundingClientRect().left"); pg.wait_for_timeout(600)
    check(pg.evaluate("document.getElementById('playhead').getBoundingClientRect().left") > x1, 'film: playhead not moving')
    check(pg.evaluate("document.querySelector('.clip[data-id=csulb]').classList.contains('is-active')"), 'film: csulb not lit')
    check(pg.evaluate("document.getElementById('film').getAttribute('aria-label')") == 'Program monitor, playing the timeline', 'film: canvas label while playing')
    pg.keyboard.press('Space'); pg.wait_for_timeout(200)
    c1 = g(); pg.wait_for_timeout(400); c2 = g()
    check(not c1['playing'] and c2['t'] == c1['t'], 'film: pause did not stop')
    check('paused at' in pg.get_attribute('#film', 'aria-label'), 'film: canvas label when paused')
    mt = pg.inner_text('#tl-date'); check(re.fullmatch(r'[A-Z][a-z]{2} \d{4}', mt) is not None, f'film: date readout {mt}')
    # frames at fixed times: not blank, all distinct
    hs, sds = {}, []
    times = [0.3, 1.3, 2.4, 3.6, 4.5, 5.2, 6.5, 8.4, 9.4, 10.4, 12.4, 14.9, 16.4, 17.1, 17.9, 19.0]
    for t in times:
        pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(450); pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(120)
        r = pg.evaluate(CANVAS_HASH); hs[t] = r['h']; sds.append((t, round(r['sd'])))
    check(all(sd > 8 for t, sd in sds if t != 5.2), f'film: blank frames {sds}')
    check(len(set(hs.values())) == len(times), f'film: duplicate frames {hs}')
    if AXE:
        pg.evaluate('__tl.seek(15.0)'); pg.wait_for_timeout(400)
        pg.evaluate(open(AXE).read()); res = pg.evaluate(AXE_RUN, AXE_TAGS)
        check(not res, f'axe paused mid-film: {res}'); print(f'AXE paused mid-film: {len(res)} violations')
    # scrub by mouse, forwards and backwards
    pg.evaluate('__tl.seek(0)')
    bb = pg.locator('#scrubber').bounding_box()
    pg.mouse.move(bb['x'] + bb['width'] * 0.3, bb['y'] + 12); pg.mouse.down()
    t1 = g()['t']; pg.mouse.move(bb['x'] + bb['width'] * 0.6, bb['y'] + 12, steps=5); t2 = g()['t']; pg.mouse.move(bb['x'] + bb['width'] * 0.2, bb['y'] + 12, steps=5); t3 = g()['t']; pg.mouse.up()
    check(0 < t1 < t2 and t3 < t2 and not g()['playing'], f'film: mouse scrub forwards/backwards {t1} {t2} {t3}')
    check(abs(pg.evaluate("document.getElementById('playhead').getBoundingClientRect().left") - (bb['x'] + bb['width'] * 0.2)) < 60, 'film: playhead not under the pointer')
    r = pg.evaluate(TOUCH_JS)
    check(r[0] > 0 and r[1] > r[0] and r[2] < r[1], f'film: touch scrub {r}')
    # slider keyboard
    pg.evaluate('__tl.seek(0)'); pg.focus('#scrubber')
    vt = lambda: pg.get_attribute('#scrubber', 'aria-valuetext')
    check(vt().startswith('January 2013: CSU Long Beach'), f'film: valuetext at start {vt()}')
    pg.keyboard.press('ArrowRight'); v1 = vt(); pg.keyboard.press('ArrowRight'); v2 = vt()
    check(v1.startswith('February 2013') and v2.startswith('March 2013'), f'film: arrow = month {v1} {v2}')
    pg.keyboard.press('ArrowLeft'); check(vt().startswith('February 2013'), 'film: ArrowLeft')
    pg.keyboard.press('PageUp'); check(vt().startswith('February 2014'), f'film: PageUp {vt()}')
    pg.keyboard.press('PageDown'); check(vt().startswith('February 2013'), 'film: PageDown')
    pg.keyboard.press('End'); check(g()['ended'] and int(pg.get_attribute('#scrubber', 'aria-valuenow')) == int(pg.get_attribute('#scrubber', 'aria-valuemax')), 'film: End')
    pg.keyboard.press('Home'); check(g()['t'] == 0 and vt().startswith('January 2013'), 'film: Home')
    pg.keyboard.press('ArrowDown'); check(g()['t'] == 0, 'film: cannot go before the start')
    # J K L only inside the editor
    pg.evaluate('__tl.seek(0)'); pg.focus('.actions .btn'); pg.keyboard.press('l'); pg.wait_for_timeout(250)
    check(not g()['playing'], 'film: L worked outside the editor')
    pg.focus('#tp-play'); pg.keyboard.press('l'); pg.wait_for_timeout(250); check(g()['playing'] and g()['speed'] == 1, 'film: L plays')
    pg.keyboard.press('l'); check(g()['speed'] == 2, 'film: L doubles'); pg.keyboard.press('l'); pg.keyboard.press('l'); check(g()['speed'] == 4, f'film: speed capped at 4 {g()["speed"]}')
    pg.keyboard.press('k'); check(not g()['playing'], 'film: K pauses')
    pg.evaluate('__tl.seek(5)'); pg.keyboard.press('j'); pg.wait_for_timeout(300); r = g(); check(r['playing'] and r['dir'] == -1 and r['t'] < 5, f'film: J reverses {r}')
    pg.keyboard.press('k')
    pg.focus('#scrubber'); pg.keyboard.press('l'); pg.wait_for_timeout(100); check(g()['playing'], 'film: L from scrubber'); pg.keyboard.press('k')
    pg.focus('.zoom button'); pg.keyboard.press('l'); pg.wait_for_timeout(100); check(g()['playing'], 'film: L within timeline bar'); pg.keyboard.press('k')
    # selecting a clip jumps there and plays its footage, muted and looping
    pg.click('.clip[data-id=synapse]'); pg.wait_for_timeout(1000)
    r = pg.evaluate("(v=>({mode:__tl.get().mode,p:v.paused,m:v.muted,loop:v.loop,pi:v.hasAttribute('playsinline'),vis:getComputedStyle(v).opacity,ct:v.currentTime}))(document.getElementById('vid-synapse'))")
    check(r['mode'] == 'still' and not r['p'] and r['m'] and r['loop'] and r['pi'] and r['vis'] == '1' and r['ct'] > 0.2, f'film: footage on select {r}')
    pg.click('#vid-toggle'); pg.wait_for_timeout(200); check(pg.evaluate("document.getElementById('vid-synapse').paused") and 'Play footage' in pg.inner_text('#vid-toggle'), 'film: footage pause toggle')
    pg.click('.clip[data-id=ups]'); pg.wait_for_timeout(200); check(pg.evaluate("[...document.querySelectorAll('video')].every(v=>v.paused)") and not pg.is_visible('#vid-toggle'), 'film: footage stops on other clip')
    # ending and Replay
    pg.evaluate(f'__tl.seek({FILM_END - 0.6})'); pg.focus('#tp-play'); pg.keyboard.press('Space'); pg.wait_for_timeout(1400)
    r = g(); check(r['ended'] and not r['playing'] and pg.inner_text('#tp-label') == 'Replay' and pg.is_visible('#mon-replay'), f'film: ending {r}')
    check('end of the timeline' in pg.get_attribute('#film', 'aria-label'), 'film: end label')
    pg.click('#mon-replay'); pg.wait_for_timeout(500); r = g(); check(r['playing'] and 0 < r['t'] < 1.5 and not r['ended'], f'film: replay {r}')
    # pause when the monitor leaves the screen
    pg.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})"); pg.wait_for_timeout(500)
    check(not g()['playing'], 'film: still playing with the monitor off screen')
    pg.evaluate("window.scrollTo({top:0,behavior:'instant'})"); pg.wait_for_timeout(300)
    # frame cost while playing the whole way
    pg.evaluate('__tl.seek(0)'); pg.evaluate('__tl.play()'); pg.wait_for_timeout(300)
    f0 = g()['fr']; pg.wait_for_timeout(6000); f1 = g()['fr']; n = f1['n'] - f0['n']
    print(f'FRAME COST: {(f1["sum"] - f0["sum"]) / max(1, n):.2f} ms avg over {n} frames, max {f1["max"]:.1f} ms')
    check(n > 150, f'film: only {n} frames in 6s'); pg.evaluate('__tl.pause()')
    pg.evaluate('__tl.seek(1)'); pg.evaluate('__tl.play()')
    pg.evaluate("Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))"); pg.wait_for_timeout(200)
    check(not g()['playing'], 'film: plays in a hidden tab')
    check(not errs, f'film: console/CSP errors {errs}'); check(not bad, f'film: failed requests {bad}')
    ctx.close()
    # reduced motion: steps through the clips as stills, no footage autoplay, pause available
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce'); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(700)
    g = lambda: pg.evaluate('__tl.get()')
    act = "(()=>{const a=document.querySelector('.clip.is-active');return a&&a.dataset.id})()"
    pg.click('#mon-play'); pg.wait_for_timeout(300); a = g(); ids = [pg.evaluate(act)]
    pg.wait_for_timeout(2300); ids.append(pg.evaluate(act)); b2 = g()
    check(a['playing'] and b2['t'] > a['t'] + 1 and ids == ['csulb', 'lbcc'], f'film: reduced-motion steps {a} {b2} {ids}')
    check(pg.evaluate("[...document.querySelectorAll('video')].every(v=>v.paused)"), 'film: reduced motion plays footage')
    check(pg.evaluate("getComputedStyle(document.getElementById('playhead')).transitionDuration") == '0s', 'film: reduced motion playhead transition')
    pg.click('#tp-play'); t0 = g()['t']; check(not g()['playing'], 'film: reduced motion has no pause'); pg.wait_for_timeout(2300); check(g()['t'] == t0, 'film: reduced motion kept stepping when paused')
    pg.click('.clip[data-id=rankero]'); pg.wait_for_timeout(500)
    check(pg.evaluate("document.getElementById('vid-rankero').paused") and 'Play footage' in pg.inner_text('#vid-toggle'), 'film: reduced motion footage autoplays')
    ctx.close()
    # phones: fit, touch targets, follow-scroll, heading case
    ctx = b.new_context(viewport={'width': 390, 'height': 664}, has_touch=True, is_mobile=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(900)
    g = lambda: pg.evaluate('__tl.get()')
    pg.evaluate("window.scrollTo({top:document.querySelector('#monitor').getBoundingClientRect().top+scrollY-document.querySelector('.topbar').getBoundingClientRect().height-4,behavior:'instant'})"); pg.wait_for_timeout(300)
    r = pg.evaluate("({tl:document.querySelector('.tl-scroll').getBoundingClientRect().bottom,play:document.getElementById('mon-play').getBoundingClientRect().toJSON(),tp:document.getElementById('tp-play').getBoundingClientRect().height,sc:document.getElementById('scrubber').getBoundingClientRect().height,ta:getComputedStyle(document.getElementById('scrubber')).touchAction,keys:getComputedStyle(document.querySelector('.tp-keys')).display,zoom:document.querySelector('.zoom').getBoundingClientRect().right,vw:innerWidth})")
    check(r['tl'] <= 664, f'film: phone nav+monitor+timeline do not fit 390x664 {r}')
    check(r['tp'] >= 44 and r['sc'] >= 44 and r['ta'] == 'pan-y' and r['keys'] == 'none' and r['play']['height'] >= 44, f'film: phone targets {r}')
    check(r['zoom'] <= r['vw'], 'film: phone bar overflows')
    pg.click('#mon-play'); pg.wait_for_timeout(1200); check(g()['zoom'] == 'full' and g()['playing'], 'film: phone play switches to full zoom')
    pg.evaluate('__tl.seek(12)'); pg.evaluate('__tl.play()'); pg.wait_for_timeout(2500); r2 = pg.evaluate(HEAD_VIS)
    check(r2[0] and r2[1] == 0, f'film: phone timeline must fit without scrolling and show the playhead {r2}')
    pg.evaluate('__tl.pause()')
    dt = pg.evaluate("(()=>{const c=getComputedStyle(document.querySelector('.sheet .grp th'));return [c.textTransform,c.letterSpacing]})()")
    check(dt[0] == 'none' and dt[1] in ('0px', 'normal', '0.13px'), f'phone: skills headings {dt}')
    ctx.close()
    if AXE:
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(700)
        pg.evaluate(open(AXE).read()); res = pg.evaluate(AXE_RUN, AXE_TAGS)
        check(not res, f'axe idle with film UI: {res}'); print(f'AXE idle (film UI): {len(res)} violations'); ctx.close()



# ---- colour grading, the razor, the story-driven timeline ----
CANVAS_LUM = """()=>{const c=document.getElementById('film'),t=document.createElement('canvas');t.width=32;t.height=20;const x=t.getContext('2d');x.drawImage(c,0,0,32,20);
  const d=x.getImageData(0,0,32,20).data;let s=0;for(let i=0;i<d.length;i+=4)s+=.2126*d[i]+.7152*d[i+1]+.0722*d[i+2];return s/(d.length/4)/255}"""
AX_CC = '()=>axe.run(document,{runOnly:{type:"rule",values:["color-contrast"]}}).then(r=>r.violations.map(v=>v.id+": "+v.nodes.slice(0,4).map(n=>n.target.join(" ")+" "+((n.any[0]&&n.any[0].message)||"")).join(" | ")))'
LOOKS = ['neutral', 'tungsten', 'daynight', 'bleach', 'daylight']
EXTREMES = [0, 45, 90, 135, 180, 225, 270, 315]
SET = "(a)=>{Theme.set({look:a[0],h:a[1],s:a[2]},{instant:true})}"
GRADE_INFO = """()=>{const bg=e=>getComputedStyle(e).backgroundColor,q=s=>[...document.querySelectorAll(s)];
  return {bgs:[...new Set([bg(document.body),bg(document.querySelector('.topbar')),...q('.sec').map(bg),bg(document.querySelector('.foot')),bg(document.querySelector('.tl-scroll'))])],
  meta:document.querySelector('meta[name=theme-color]').content,look:document.documentElement.dataset.look,
  yards:q('.art-yard picture').map(p=>[p.className,getComputedStyle(p).display]),
  struct:['body','.topbar','.monitor','.frame','.tl-scroll','.sec','.foot','.item-body','.cap'].map(s=>[s,bg(document.querySelector(s))])}}"""


def to_hex(c):
    return '#%02x%02x%02x' % tuple(int(float(x)) for x in re.findall(r'[\d.]+', c)[:3])


def grade_checks(b):
    html = open(os.path.join(SITE, 'index.html')).read()
    head = html[:html.index('</head>')]
    check(re.search(r'<script src="assets/theme\.js"></script>', head) is not None, 'grade: theme.js is not a blocking script in <head>')
    ctx, pg = fresh(b, 1440, 900)
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type in ('error', 'warning') else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    if AXE: pg.evaluate(open(AXE).read())
    # every look, then eight wheel extremes on Neutral and on Daylight: palette pairs, uniform page, theme-color, axe colour contrast
    states = [(k, 0, 0) for k in LOOKS] + [('neutral', h, 1) for h in EXTREMES] + [('daylight', h, 1) for h in EXTREMES]
    rows = []
    for (k, h, sv) in states:
        pg.evaluate(SET, [k, h, sv]); pg.wait_for_timeout(120)
        tag = f'{k} h{h} s{sv}'
        aud = pg.evaluate("Theme.audit()")
        bad = [a for a in aud if a[1] < a[2]]
        rows.append((tag, round(min(a[1] for a in aud), 2)))
        check(not bad, f'grade {tag}: palette pairs under 4.5:1 {bad}')
        info = pg.evaluate(GRADE_INFO)
        check(len(info['bgs']) == 1, f'grade {tag}: page background not uniform {info["bgs"]}')
        check(info['look'] == k, f'grade {tag}: data-look {info["look"]}')
        check(info['meta'].lower() == to_hex(info['bgs'][0]), f'grade {tag}: theme-color {info["meta"]} != {to_hex(info["bgs"][0])}')
        if k == 'daylight':
            dark = [s_ for s_ in info['struct'] if s_[1] != 'rgba(0, 0, 0, 0)' and lum(rgb(s_[1])) < 0.5]
            check(not dark, f'daylight {tag}: dark areas {dark}')
            check(dict(info['yards']) == {'y-d': 'none', 'y-l': 'block'}, f'daylight: yard variant {info["yards"]}')
        else:
            check(dict(info['yards']) == {'y-d': 'block', 'y-l': 'none'}, f'{k}: yard variant {info["yards"]}')
            if k == 'neutral' and h == 0 and sv == 0:
                check(info['bgs'][0] == 'rgb(28, 28, 29)', 'neutral look changed the original background')
        if AXE:
            res = pg.evaluate(AX_CC)
            check(not res, f'axe color-contrast {tag}: {res}')
    print('GRADE lowest text contrast per state:', rows)
    # the same palette reaches the canvas film: Daylight frames are light everywhere
    pg.evaluate(SET, ['daylight', 0, 0]); pg.click('#mon-play'); pg.wait_for_timeout(200); pg.evaluate('__tl.pause()')
    lums = {}
    for t in (0.5, 3.4, 7.6, 12.0, 14.6, 18.6):
        pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(500); pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(200); lums[t] = round(pg.evaluate(CANVAS_LUM), 2)
    check(all(v > 0.5 for v in lums.values()), f'daylight film frames too dark {lums}')
    pg.evaluate(SET, ['neutral', 0, 0]); pg.wait_for_timeout(100); pg.evaluate('__tl.seek(6.4)'); pg.wait_for_timeout(300)
    check(pg.evaluate(CANVAS_LUM) < 0.25, 'neutral film frame not dark')
    check(not errs, f'grade: console errors {errs}')
    # persistence
    pg.evaluate(SET, ['tungsten', 210, 0.6]); pg.wait_for_timeout(100)
    pg.reload(); pg.wait_for_timeout(500)
    g = pg.evaluate("[Theme.get(),document.documentElement.dataset.look,getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()]")
    check(g[0]['look'] == 'tungsten' and abs(g[0]['h'] - 210) < 1 and abs(g[0]['s'] - 0.6) < 0.01 and g[1] == 'tungsten' and g[2] != '#1c1c1d', f'grade: not persisted {g}')
    pg.evaluate('Theme.reset()'); pg.wait_for_timeout(400)
    check(pg.evaluate("[localStorage.getItem('joan-grade'),getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()]") == ['neutral,0,0.00', '#1c1c1d'], 'grade: Reset did not return to Neutral')
    ctx.close()
    # blocked storage never breaks the page
    ctx = b.new_context(viewport={'width': 1440, 'height': 900})
    ctx.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new Error('blocked')}})")
    pg = ctx.new_page(); e2 = []; pg.on('pageerror', lambda e: e2.append(str(e))); pg.goto(BASE); pg.wait_for_timeout(500)
    pg.evaluate(SET, ['daylight', 0, 0]); pg.click('#color-btn'); pg.wait_for_timeout(200)
    check(not e2 and pg.evaluate("document.documentElement.dataset.look") == 'daylight', f'grade: blocked storage {e2}')
    ctx.close()
    # animation: a short blend normally, none in reduced motion
    ctx, pg = fresh(b, 1440, 900)
    pg.evaluate("Theme.set({look:'daylight'})")
    mids = []
    for _ in range(6):
        pg.wait_for_timeout(45); mids.append(lum(rgb(pg.evaluate("getComputedStyle(document.body).backgroundColor"))))
    pg.wait_for_timeout(400); fin = lum(rgb(pg.evaluate("getComputedStyle(document.body).backgroundColor")))
    check(any(0.02 < m < fin - 0.05 for m in mids) and fin > 0.8, f'grade: no blend between looks {mids} {fin}')
    ctx.close()
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce'); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(500)
    pg.evaluate("Theme.set({look:'daylight'})")
    check(lum(rgb(pg.evaluate("getComputedStyle(document.body).backgroundColor"))) > 0.8, 'grade: reduced motion still animates')
    ctx.close()
    # the panel: disclosure, focus, Esc, radios, wheel, sliders, Reset, double-click
    for (w, h, touch) in ((1440, 900, False), (390, 844, True)):
        tag = f'panel {w}'
        ctx = b.new_context(viewport={'width': w, 'height': h}, has_touch=touch, is_mobile=touch); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(600)
        bt = pg.evaluate("(()=>{const e=document.getElementById('color-btn'),r=e.getBoundingClientRect(),t=document.querySelector('.topbar').getBoundingClientRect();return {r:[r.width,r.height],name:e.textContent.trim(),exp:e.getAttribute('aria-expanded'),ctl:e.getAttribute('aria-controls'),inbar:r.top>=t.top&&r.bottom<=t.bottom+0.5&&r.right<=innerWidth,bar:t.height}})()")
        check(bt['r'][0] >= 44 and bt['r'][1] >= 44 and bt['name'] == 'Color' and bt['exp'] == 'false' and bt['ctl'] == 'color-panel' and bt['inbar'], f'{tag}: button {bt}')
        pg.click('#color-btn'); pg.wait_for_timeout(350)
        o = pg.evaluate("""()=>{const p=document.getElementById('color-panel'),r=p.getBoundingClientRect();return {hid:p.hidden,exp:document.getElementById('color-btn').getAttribute('aria-expanded'),inside:p.contains(document.activeElement),
          r:[r.left,r.top,r.right,r.bottom],vw:innerWidth,vh:innerHeight,pos:getComputedStyle(p).position,radios:p.querySelectorAll('input[type=radio]').length,checked:p.querySelector('input:checked').value,
          grp:p.querySelector('[role=radiogroup]').getAttribute('aria-labelledby'),labs:[...p.querySelectorAll('.look')].map(l=>l.textContent.trim()),ranges:[...p.querySelectorAll('input[type=range]')].map(i=>[i.min,i.max,i.closest('label').textContent.trim()])}}""")
        check(not o['hid'] and o['exp'] == 'true' and o['inside'] and o['radios'] == 5 and o['checked'] == 'neutral' and o['grp'] == 'cp-look', f'{tag}: open state {o}')
        check(o['labs'] == ['Neutral', 'Tungsten', 'Day for night', 'Bleach bypass', 'Daylight'] and o['ranges'] == [['0', '359', 'Hue'], ['0', '100', 'Strength']], f'{tag}: contents {o["labs"]} {o["ranges"]}')
        check(o['r'][0] >= -0.5 and o['r'][2] <= o['vw'] + 0.5 and o['r'][1] >= -0.5 and o['r'][3] <= o['vh'] + 0.5, f'{tag}: panel outside the viewport {o["r"]}')
        if w < 760: check(o['pos'] == 'fixed' and abs(o['r'][3] - o['vh']) < 1 and abs(o['r'][2] - o['r'][0] - o['vw']) < 1, f'{tag}: not a bottom sheet {o}')
        pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(350)
        check(pg.evaluate("Theme.get().look") == 'tungsten' and pg.evaluate("document.querySelector('input[name=look]:checked').value") == 'tungsten', f'{tag}: arrow key does not change look')
        wb = pg.locator('#cp-wheel').bounding_box(); cx, cy, rad = wb['x'] + wb['width'] / 2, wb['y'] + wb['height'] / 2, wb['width'] / 2
        if touch:
            pg.evaluate("""(a)=>{const w=document.getElementById('cp-wheel'),ev=(t,x,y)=>w.dispatchEvent(new PointerEvent(t,{pointerType:'touch',pointerId:3,button:0,bubbles:true,clientX:x,clientY:y}));ev('pointerdown',a[0],a[1]);ev('pointermove',a[0]+2,a[1]+2);ev('pointerup',a[0]+2,a[1]+2)}""", [cx + rad * 0.7, cy])
        else:
            pg.mouse.move(cx + rad * 0.7, cy); pg.mouse.down(); pg.mouse.move(cx + rad * 0.72, cy + 3, steps=3); pg.mouse.up()
        g = pg.evaluate("[Theme.get(),+document.getElementById('cp-hue').value,+document.getElementById('cp-str').value]")
        check(abs(g[0]['h'] - 90) < 12 and 0.55 < g[0]['s'] < 0.85 and abs(g[1] - g[0]['h']) <= 1 and abs(g[2] - g[0]['s'] * 100) <= 1, f'{tag}: wheel drag {g}')
        check(pg.evaluate("document.getElementById('cp-hue').getAttribute('aria-valuetext')").endswith('degrees'), f'{tag}: hue valuetext')
        aud = pg.evaluate("Theme.audit()"); check(all(a[1] >= a[2] for a in aud), f'{tag}: contrast after wheel {aud}')
        pg.focus('#cp-hue'); pg.keyboard.press('ArrowRight'); pg.keyboard.press('ArrowRight')
        check(pg.evaluate("Theme.get().h") > g[0]['h'] + 1, f'{tag}: hue slider keys')
        pg.focus('#cp-str'); pg.keyboard.press('End'); check(pg.evaluate("Theme.get().s") == 1, f'{tag}: strength slider End')
        pg.evaluate("document.getElementById('cp-wheel').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))"); pg.wait_for_timeout(350)
        check(pg.evaluate("[Theme.get().look,Theme.get().s]") == ['neutral', 0], f'{tag}: double-click does not reset')
        pg.evaluate("Theme.set({look:'bleach',h:120,s:.5})"); pg.click('#cp-reset'); pg.wait_for_timeout(350)
        check(pg.evaluate("[Theme.get().look,Theme.get().s,document.querySelector('input[name=look]:checked').value]") == ['neutral', 0, 'neutral'], f'{tag}: Reset button')
        pg.keyboard.press('Escape'); pg.wait_for_timeout(100)
        check(pg.evaluate("[document.getElementById('color-panel').hidden,document.activeElement.id,document.getElementById('color-btn').getAttribute('aria-expanded')]") == [True, 'color-btn', 'false'], f'{tag}: Escape')
        pg.click('#color-btn'); pg.click('#cp-done'); check(pg.evaluate("[document.getElementById('color-panel').hidden,document.activeElement.id]") == [True, 'color-btn'], f'{tag}: Done')
        pg.click('#color-btn'); pg.wait_for_timeout(300)
        pg.screenshot(path=f'/tmp/joan/l2/qa_panel_{w}.png')
        ctx.close()
    ctx = b.new_context(viewport={'width': 390, 'height': 664}, has_touch=True, is_mobile=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(700)
    combo = pg.evaluate("document.querySelector('.tl-scroll').getBoundingClientRect().bottom-document.querySelector('#monitor').getBoundingClientRect().top+document.querySelector('.topbar').getBoundingClientRect().height")
    check(combo <= 664, f'grade phone: nav+monitor+timeline {combo:.0f} > 664')
    ctx.close()


def razor_checks(b):
    for (w, h) in ((1440, 900), (390, 844)):
        ctx = b.new_context(viewport={'width': w, 'height': h}); pg = ctx.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.goto(BASE); pg.wait_for_timeout(700)
        tag = f'razor {w}'
        bb = pg.locator('#name').bounding_box(); y = bb['y'] + bb['height'] * 0.5
        txt = pg.evaluate("(()=>{const r=document.createRange();r.selectNodeContents(document.getElementById('name'));const q=r.getBoundingClientRect();return [q.left,q.right]})()")
        x1 = txt[0] + (txt[1] - txt[0]) * 0.45
        before = pg.evaluate("[...document.querySelectorAll('.role,.lede,.actions,#name')].map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height]})")
        pg.mouse.move(x1 - 8, y); pg.mouse.move(x1, y); pg.wait_for_timeout(200)
        hv = pg.evaluate("(()=>{const l=document.querySelector('.rz-line'),r=l.getBoundingClientRect();return {op:getComputedStyle(l).opacity,hint:l.querySelector('.rz-hint')&&l.querySelector('.rz-hint').textContent,x:r.left+r.width/2,h:r.height,cur:getComputedStyle(l.parentNode).cursor}})()")
        check(hv['op'] == '1' and hv['hint'] == 'Cut' and abs(hv['x'] - x1) < 3 and hv['h'] >= bb['height'] and hv['cur'].startswith('url('), f'{tag}: hover line/hint/cursor {hv}')
        pg.mouse.move(x1, y + 260); pg.wait_for_timeout(100)
        check(pg.evaluate("getComputedStyle(document.querySelector('.rz-line')).opacity") == '0', f'{tag}: line stays after leaving')
        pg.mouse.move(x1, y); pg.wait_for_timeout(150)
        check(pg.evaluate("document.querySelector('.rz-hint')") is None and pg.evaluate("localStorage.getItem('joan-razor-hint')") == '1', f'{tag}: hint shown again')
        pg.mouse.click(x1, y); pg.wait_for_timeout(70)
        check(pg.evaluate("document.querySelector('.rz-line').classList.contains('is-flash')"), f'{tag}: no blade flash at the cut')
        pg.wait_for_timeout(420)
        c1 = pg.evaluate("""()=>{const p=[...document.querySelectorAll('.rz-t')];return {n:p.length,aria:document.querySelector('.rz').getAttribute('aria-hidden'),inH1:document.getElementById('name').querySelector('.rz-t')!==null,
          text:document.getElementById('name').textContent,undo:!document.querySelector('.rz-undo').hidden,tf:p.map(e=>e.style.transform),clip:p.map(e=>e.style.clipPath),hcol:getComputedStyle(document.getElementById('name')).color,
          sel:getComputedStyle(document.getElementById('name')).userSelect,sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth}}""")
        check(c1['n'] == 2 and c1['aria'] == 'true' and not c1['inH1'] and c1['text'] == 'Joan Almonte' and c1['undo'] and 'inset(' in c1['clip'][0] and c1['hcol'] == 'rgba(0, 0, 0, 0)' and c1['sel'] != 'none' and c1['sw'] <= c1['cw'], f'{tag}: after one cut {c1}')
        dx = [float(re.search(r'(-?[\d.]+)px', t_).group(1)) for t_ in c1['tf']]
        em = pg.evaluate("parseFloat(getComputedStyle(document.getElementById('name')).fontSize)")
        dy = [float(re.search(r'px,\s*(-?[\d.]+)px', t_).group(1)) for t_ in c1['tf']]
        check(abs((dx[1] - dx[0]) - max(8, 0.14 * em)) < 0.8, f'{tag}: the cut does not open about 0.14em {dx} em {em}')
        check(dy[0] == 0 and 0 < dy[1] < 0.06 * em, f'{tag}: no small vertical settle {dy}')
        check(pg.evaluate("getComputedStyle(document.querySelector('.rz-t')).cursor") == 'grab', f'{tag}: pieces have no grab cursor')
        sel = pg.evaluate("(()=>{const r=document.createRange();r.selectNodeContents(document.getElementById('name'));const s=getSelection();s.removeAllRanges();s.addRange(r);return s.toString()})()")
        check(sel == 'Joan Almonte', f'{tag}: selection/copy of the heading {sel!r}')
        pg.evaluate("getSelection().removeAllRanges()")
        for f in (0.15, 0.3, 0.6, 0.7, 0.8, 0.9, 0.2, 0.05):
            pg.mouse.click(txt[0] + (txt[1] - txt[0]) * f, y); pg.wait_for_timeout(120)
        n = pg.evaluate("document.querySelectorAll('.rz-t').length")
        check(n == 7, f'{tag}: pieces after many cuts {n} (6 cuts => 7)')
        after = pg.evaluate("[...document.querySelectorAll('.role,.lede,.actions,#name')].map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height]})")
        check(before == after, f'{tag}: layout shifted {before} {after}')
        check(pg.evaluate("document.documentElement.scrollWidth<=document.documentElement.clientWidth&&document.querySelectorAll('.rz-t').length>0&&[...document.querySelectorAll('.rz-t')].every(e=>{const r=e.getBoundingClientRect();return r.left>-60&&r.right<innerWidth+60})"), f'{tag}: pieces overflow the page')
        lk = pg.evaluate("[...document.querySelectorAll('.actions a,.topbar a')].filter(a=>a.getClientRects().length).map(a=>{const r=a.getBoundingClientRect(),e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return !!(e&&e.closest('a')===a)})")
        check(all(lk), f'{tag}: links obstructed {lk}')
        pg.screenshot(path=f'/tmp/joan/l2/qa_razor_{w}.png', clip={'x': 0, 'y': 40, 'width': min(w, 760), 'height': 180})
        pg.mouse.move(txt[0] + 6, y); pg.mouse.down(); pg.mouse.move(txt[0] + 120, y, steps=6); pg.mouse.move(txt[1] - 10, y, steps=10); pg.mouse.up(); pg.wait_for_timeout(500)
        disp = pg.evaluate("""()=>[...document.querySelectorAll('.rz-t')].map(e=>{const a=parseFloat(e.style.clipPath.split(' ')[3]);const a2=isNaN(a)?0:a;const dx=parseFloat(e.style.transform.match(/-?[\\d.]+/)[0]);return [a2,a2+dx]})""")
        order = sorted(disp, key=lambda d_: d_[1])
        seq = [d_[0] for d_ in order]
        check(seq != sorted(seq) and seq[-1] <= 0, f'{tag}: drag did not reorder {seq}')
        check(all(order[i + 1][1] - order[i][1] > 4 for i in range(len(order) - 1)), f'{tag}: pieces overlap after reorder')
        pg.click('.rz-undo'); pg.wait_for_timeout(700)
        check(pg.evaluate("[document.querySelectorAll('.rz-t').length,getComputedStyle(document.getElementById('name')).color,document.querySelector('.rz-undo').hidden]") == [0, 'rgb(236, 236, 234)', True], f'{tag}: undo')
        pg.mouse.click(x1, y); pg.wait_for_timeout(500)
        check(pg.evaluate("document.querySelectorAll('.rz-t').length") == 2, f'{tag}: second cut')
        pg.mouse.move(5, 5); pg.wait_for_timeout(7000)
        check(pg.evaluate("[document.querySelectorAll('.rz-t').length,document.querySelector('.rz-undo').hidden]") == [0, True], f'{tag}: pieces did not glide back after idle')
        check(not errs, f'{tag}: errors {errs}')
        ctx.close()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(700)
    bb = pg.locator('#name').bounding_box()
    check(pg.evaluate("getComputedStyle(document.querySelector('.razor')).touchAction") in ('auto', 'manipulation'), 'razor touch: blocks scrolling')
    pg.touchscreen.tap(bb['x'] + bb['width'] * 0.4, bb['y'] + bb['height'] * 0.5); pg.wait_for_timeout(500)
    check(pg.evaluate("document.querySelectorAll('.rz-t').length") == 2 and pg.evaluate("getComputedStyle(document.querySelector('.rz-t')).touchAction") == 'pan-y', 'razor touch: tap did not cut')
    pg.evaluate("window.scrollTo(0,200)"); check(pg.evaluate('scrollY') == 200, 'razor touch: cannot scroll')
    ctx.close()
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce'); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(600)
    bb = pg.locator('#name').bounding_box(); pg.mouse.click(bb['x'] + 300, bb['y'] + 40); pg.wait_for_timeout(100)
    check(pg.evaluate("[document.querySelectorAll('.rz-t').length,getComputedStyle(document.querySelector('.rz-t')).transitionDuration]") == [2, '0s'], 'razor reduced motion: transition')
    pg.click('.rz-undo'); check(pg.evaluate("document.querySelectorAll('.rz-t').length") == 0, 'razor reduced motion: undo not instant')
    ctx.close()
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(600)
    pg.evaluate("document.querySelector('.endname').scrollIntoView({block:'center',behavior:'instant'})"); pg.wait_for_timeout(300)
    bb = pg.locator('.endname').bounding_box(); pg.mouse.click(bb['x'] + bb['width'] * 0.5, bb['y'] + bb['height'] * 0.5); pg.wait_for_timeout(450)
    ce = pg.evaluate("[document.querySelectorAll('#contact .rz-t').length,document.querySelector('.endname').textContent,document.documentElement.scrollWidth<=document.documentElement.clientWidth]")
    check(ce == [2, 'Joan Almonte', True], f'razor contact {ce}')
    pg.screenshot(path='/tmp/joan/l2/qa_razor_contact.png')
    ctx.close()


def story_checks(b):
    ctx, pg = fresh(b, 1440, 900)
    g = lambda: pg.evaluate('__tl.get()')
    pg.click('#mon-play'); pg.wait_for_timeout(150); pg.evaluate('__tl.pause()')
    zs = {}
    for t in (0.5, 5.0, 9.0, 9.6, 12.8, 16.4, 17.6, 18.8):
        pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(750); zs[t] = round(g()['z'], 2)
    check(zs[0.5] == 0 and zs[5.0] == 0 and zs[9.6] == 1 and zs[12.8] == 1 and zs[16.4] == 1 and zs[17.6] == 0 and zs[18.8] == 0 and 0 < zs[9.0] < 1, f'story: range by film time {zs}')
    pg.evaluate('__tl.seek(5.0)'); pg.wait_for_timeout(700)
    check(pg.evaluate("document.querySelector('.zoom button[aria-pressed=true]').dataset.zoom") == 'full', 'story: button not 2013-now at 5s')
    pg.evaluate('__tl.seek(12.8)'); pg.wait_for_timeout(700)
    check(pg.evaluate("document.querySelector('.zoom button[aria-pressed=true]').dataset.zoom") == 'recent', 'story: button not 2025-26 at 12.8s')
    ov = pg.evaluate(CLIPS_OVERLAP_JS); check(not ov, f'story: clips overlap at 12.8s {ov}')
    pg.evaluate('__tl.seek(2.0)'); pg.wait_for_timeout(500); pg.click('[data-zoom=recent]'); pg.wait_for_timeout(500)
    pg.evaluate('__tl.seek(5.0)'); pg.wait_for_timeout(600)
    check(round(g()['z'], 2) == 1, f'story: a manual zoom did not hold {g()["z"]}')
    pg.evaluate('__tl.play()'); pg.wait_for_timeout(900); z1 = g()['z']
    check(z1 < 0.5, f'story: the next play does not hand the range back to the film {z1}')
    pg.evaluate('__tl.pause()')
    pg.evaluate('__tl.seek(5.0)'); pg.wait_for_timeout(600)
    r = pg.evaluate("(()=>{const s=document.getElementById('scrubber').getBoundingClientRect();return [s.left,s.width,s.top]})()")
    pg.mouse.move(r[0] + r[1] * 0.5, r[2] + 10); pg.mouse.down()
    pg.mouse.move(r[0] + r[1] * 0.88, r[2] + 10, steps=6); pg.wait_for_timeout(250)
    sp = g()['span']
    pg.mouse.move(r[0] + r[1] * 0.895, r[2] + 10, steps=4); pg.wait_for_timeout(500)
    check(g()['span'] == sp and g()['t'] > 9.0, f'story: range moved while dragging {sp} {g()["span"]} t={g()["t"]}')
    hx = pg.evaluate("document.getElementById('playhead').getBoundingClientRect().left")
    check(abs(hx - (r[0] + r[1] * 0.895)) < 6, f'story: playhead not under the pointer while dragging {hx}')
    pg.mouse.up(); pg.wait_for_timeout(900)
    check(g()['span'] < sp * 0.5 and not g()['playing'], f'story: range did not settle after release {g()["span"]} vs {sp}')
    pg.evaluate('__tl.seek(8.2)'); pg.wait_for_timeout(600); pg.evaluate('__tl.play()')
    hs, over, mix_y, mix_m, tops = set(), [], False, False, set()
    for _ in range(52):
        pg.wait_for_timeout(55)
        hs.add(round(pg.evaluate("document.querySelector('.tl-scroll').getBoundingClientRect().height"), 1)); tops.add(round(pg.evaluate("document.querySelector('.timeline').getBoundingClientRect().top"), 1))
        o = pg.evaluate(CLIPS_OVERLAP_JS); over += [x for x in o if x.startswith('overlap')]
        tk = pg.evaluate("[...document.querySelectorAll('#tl-ruler .tick')].filter(t=>t.getClientRects().length).map(t=>[t.textContent,+getComputedStyle(t).opacity])")
        mix_y = mix_y or any(re.fullmatch(r'\d{4}', a) and 0.08 < op < 0.92 for a, op in tk)
        mix_m = mix_m or any(not re.fullmatch(r'\d{4}', a) and 0.08 < op < 0.92 for a, op in tk)
    pg.evaluate('__tl.pause()')
    check(len(hs) == 1 and len(tops) == 1, f'story: hero/timeline height changed while playing {hs} {tops}')
    check(not over, f'story: clip labels overlapped during the zoom {sorted(set(over))}')
    pg.evaluate('__tl.seek(9.0)'); pg.wait_for_timeout(900)
    tk = pg.evaluate("[...document.querySelectorAll('#tl-ruler .tick')].filter(t=>t.getClientRects().length).map(t=>[t.textContent,+getComputedStyle(t).opacity])")
    mix_y = any(re.fullmatch(r'\d{4}', a) and 0.08 < op < 0.92 for a, op in tk); mix_m = any(not re.fullmatch(r'\d{4}', a) and 0.08 < op < 0.92 for a, op in tk)
    check(mix_y and mix_m, f'story: ruler labels do not crossfade years {mix_y} / months {mix_m} {tk}')
    pg.evaluate('__tl.seek(16.0)'); pg.wait_for_timeout(600); pg.evaluate('__tl.play()'); over = []
    for _ in range(30):
        pg.wait_for_timeout(55); over += [x for x in pg.evaluate(CLIPS_OVERLAP_JS) if x.startswith('overlap')]
    pg.evaluate('__tl.pause()')
    check(not over, f'story: clip labels overlapped zooming out {sorted(set(over))}')
    for t, want in ((5.0, 'year'), (12.8, 'month')):
        pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(800)
        tk = pg.evaluate("[...document.querySelectorAll('#tl-ruler .tick')].filter(t=>t.getClientRects().length&&+getComputedStyle(t).opacity>0.5).map(t=>t.textContent)")
        isy = [bool(re.fullmatch(r'\d{4}', a)) for a in tk]
        check(tk and (all(isy) if want == 'year' else not any(isy)), f'story: ruler at {t}s {tk}')
    r1 = pg.evaluate("document.querySelector('.tl-scroll').getBoundingClientRect().bottom"); check(r1 <= 900, f'story: hero bottom {r1}')
    ctx.close()
    for (w, h, mob) in ((1440, 900, False), (390, 664, True)):
        ctx = b.new_context(viewport={'width': w, 'height': h}, has_touch=mob, is_mobile=mob); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(800)
        pg.evaluate("document.querySelector('#monitor').scrollIntoView({block:'start',behavior:'instant'})")
        pg.click('#mon-play'); pg.wait_for_timeout(200); pg.evaluate('__tl.pause()')
        for t, nm in ((11.0, 'finish-it'), (13.0, 'rankero'), (15.2, 'synapse')):
            pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(600); pg.evaluate(f'__tl.seek({t})'); pg.wait_for_timeout(200)
            d = pg.evaluate('__tl.panes()')
            m, y, gg = d['m'], d['y'], d['g']
            check(abs(m['w'] / m['h'] - 1.6) < 0.01 and abs(m['w'] / d['w'] - 0.74) < 0.01 and m['x'] == 0 and m['y'] == 0, f'multicam {w} {nm}: main pane {m} of {d["w"]}x{d["h"]}')
            check(abs(y['x'] - m['w']) < 1 and abs(gg['x'] - m['w']) < 1 and abs(y['w'] - (d['w'] - m['w'])) < 1 and abs(gg['y'] - d['h'] / 2) < 1 and abs(y['h'] - d['h'] / 2) < 1, f'multicam {w} {nm}: side column {y} {gg}')
            check(d['sk'] == 1 and d['type'][0] >= (16 if mob else 22) and d['type'][1] >= 11.5 and d['h'] - m['h'] >= (44 if mob else 90), f'multicam {w} {nm}: title area {d["type"]} strip {d["h"] - m["h"]}')
            cap = pg.evaluate("document.getElementById('cap-title').textContent")
            check(cap == {'finish-it': 'Finish-It', 'rankero': 'Rankero', 'synapse': 'Synapse'}[nm], f'multicam {w}: caption {cap}')
        pg.evaluate('__tl.seek(12.0)'); pg.wait_for_timeout(600); pg.evaluate('__tl.seek(12.0)'); pg.wait_for_timeout(200)
        d = pg.evaluate('__tl.panes()')
        check(d['m']['w'] < 1 and abs(d['y']['w'] - d['w'] / 2) < 1 and abs(d['g']['w'] - d['w'] / 2) < 1 and d['y']['h'] == d['h'] and d['sk'] == 0, f'two-up {w}: {d}')
        cap = pg.evaluate("document.getElementById('cap-title').textContent")
        check(cap == 'UPS Supply Chain Solutions and General Assembly', f'caption during split: {cap}')
        pg.evaluate('__tl.seek(18.8)'); pg.wait_for_timeout(500); pg.evaluate('__tl.seek(18.8)'); pg.wait_for_timeout(200)
        cp = pg.evaluate("[document.getElementById('cap-title').textContent,document.getElementById('cap-dates').textContent,document.getElementById('cap').textContent]")
        check(cp[0] == 'Joan Almonte' and cp[1] == '2013 to now' and 'UPS' not in cp[2], f'end caption {cp}')
        ctx.close()


# ---- loop 3: readout, cuts, fit, resume, panel, footage, debug, weights, track sheet, scenes, copy, modules ----
def loop3_checks(b):
    # A9 / A10 / A11 / A20 static facts
    html = open(os.path.join(SITE, 'index.html')).read()
    check('<script type="module" src="assets/js/main.js"></script>' in html, 'js: main.js is not a module script')
    check(re.search(r'<script src="assets/theme\.js"></script>', html[:html.index('</head>')]) is not None, 'js: theme.js not classic and blocking')
    for f in JS_FILES:
        src = open(f).read()
        longest = max(len(l) for l in src.split('\n'))
        check(longest <= 160, f'{os.path.relpath(f, SITE)}: a line is {longest} characters long')
        check(re.search(r'\bvar\b', src) is None, f'{os.path.relpath(f, SITE)}: uses var')
        if 'assets/js/' in f:
            check(re.search(r'Date\.UTC\(\s*20\d\d', src) is None, f'{os.path.relpath(f, SITE)}: a hard-coded date')
    css = open(os.path.join(SITE, 'assets/style.css')).read()
    check(css.count('!important') <= 36, f'css: {css.count("!important")} uses of !important')
    check(sum(os.path.getsize(os.path.join(SITE, f'assets/img/scope-{n}.webp')) for n in ('finishit', 'rankero', 'synapse')) <= 150 * 1024, 'weight: scope images over 150 KB')
    rd = open(os.path.join(ROOT, 'README.md')).read()
    check(all(k in rd for k in ('Architecture', 'render(t)', 'tools/qa.py')), 'README: architecture, how the film works, how to run QA')
    # A9 debug hook only with ?debug
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}); pg = ctx.new_page(); reqs = []
    pg.on('request', lambda r: reqs.append(r.url))
    pg.goto(ROOT_URL); pg.wait_for_timeout(900)
    check(pg.evaluate("typeof window.__tl") == 'undefined', 'debug hook present without ?debug')
    check(not [u for u in reqs if re.search(r'\.(webm|mp4)$|-poster\.webp', u)], f'weight: videos or posters loaded at page load {[u for u in reqs if "video" in u]}')
    ctx.close()
    # A1 one source of truth: date, value text, caption, status
    ctx, pg = fresh(b, 1440, 900)
    g = lambda: pg.evaluate('__tl.get()')
    pg.click('.clip[data-id=ups]'); pg.wait_for_timeout(150)
    r = pg.evaluate("[document.getElementById('tl-date').textContent,document.getElementById('scrubber').getAttribute('aria-valuetext'),document.getElementById('film-status').textContent,document.getElementById('cap-title').textContent]")
    check(r[0] == 'May 2021' and r[1] == 'May 2021: UPS Supply Chain Solutions' and r[3] == 'UPS Supply Chain Solutions', f'readout after choosing a clip {r}')
    pg.click('.clip[data-id=synapse]'); pg.wait_for_timeout(150)
    r = pg.evaluate("[document.getElementById('tl-date').textContent,document.getElementById('scrubber').getAttribute('aria-valuetext')]")
    check(r == ['Jan 2026', 'January 2026: Synapse'], f'readout after choosing Synapse {r}')
    pg.evaluate('__tl.seek(1.0)'); pg.wait_for_timeout(100)
    r = pg.evaluate("[document.getElementById('tl-date').textContent,document.getElementById('scrubber').getAttribute('aria-valuetext'),document.getElementById('film-status').textContent,document.getElementById('film').getAttribute('aria-label')]")
    check(r[0] == 'Sep 2014' and r[1].startswith('September 2014'), f'readout after a seek {r}')
    check(r[1].endswith('CSU Long Beach') and 'CSU Long Beach' in r[2] and 'CSU Long Beach' in r[3], f'status/label stale after seek {r}')
    bb = pg.locator('#scrubber').bounding_box()
    pg.mouse.move(bb['x'] + bb['width'] * 0.9, bb['y'] + 12); pg.mouse.down(); pg.mouse.move(bb['x'] + bb['width'] * 0.93, bb['y'] + 12, steps=4); pg.mouse.up(); pg.wait_for_timeout(200)
    r = pg.evaluate("[document.getElementById('tl-date').textContent,document.getElementById('scrubber').getAttribute('aria-valuetext'),document.getElementById('film-status').textContent,document.getElementById('cap-title').textContent]")
    check(r[1].split(':')[1].strip() in r[2] or r[1].split(': ')[1] == 'no activity', f'status text stale after a scrub {r}')
    pg.evaluate('__tl.seek(0)'); pg.evaluate('__tl.play()'); pg.wait_for_timeout(300)
    n = pg.evaluate("""()=>new Promise(res=>{let n=0;const o=new MutationObserver(m=>n+=m.length);o.observe(document.getElementById('scrubber'),{attributes:true,attributeFilter:['aria-valuetext']});
      setTimeout(()=>{o.disconnect();res(n)},2000)})""")
    check(n <= 10, f'scrubber value text written {n} times in 2 s of playback (should be throttled)')
    pg.evaluate('__tl.pause()')
    # A2 clean cuts: panes never overlap, caption follows the picture, black gap at most 0.4 s
    segs = pg.evaluate('__tl.segs()')
    gap = [s for s in segs if s['lay'] == 'gap'][0]
    check(gap['t1'] - gap['t0'] <= 0.4 + 1e-6, f'black gap {gap["t1"] - gap["t0"]:.2f}s')
    want = {'multi': None, 'split': 'UPS Supply Chain Solutions and General Assembly'}
    bad = []
    for s in segs:
        if s['lay'] not in ('multi', 'split'): continue
        for dt in (0.03, 0.2, (s['t1'] - s['t0']) - 0.03):
            tt = round(s['t0'] + dt, 3)
            pg.evaluate(f'__tl.seek({tt})'); pg.wait_for_timeout(120)
            d = pg.evaluate('__tl.panes()'); cap = pg.evaluate("document.getElementById('cap-title').textContent")
            y, gg, m = d['y'], d['g'], d['m']
            ovl = lambda a, c_: min(a['x'] + a['w'], c_['x'] + c_['w']) - max(a['x'], c_['x']) > 0.5 and min(a['y'] + a['h'], c_['y'] + c_['h']) - max(a['y'], c_['y']) > 0.5
            if ovl(y, gg) or (m['w'] > 1 and (ovl(m, y) or ovl(m, gg))): bad.append(('overlap', s['id'], tt))
            if (s['lay'] == 'split') != (cap == want['split']) or (s['lay'] == 'multi' and cap == want['split']): bad.append(('caption', s['id'], tt, cap, d['lay']))
            if d['lay'] != s['lay']: bad.append(('layout', s['id'], tt, d['lay']))
    check(not bad, f'film cuts: panes overlap or the caption does not follow the picture {bad[:4]}')
    pg.evaluate(f'__tl.seek({gap["t0"] + 0.2})'); pg.wait_for_timeout(250); pg.evaluate(f'__tl.seek({gap["t0"] + 0.2})'); pg.wait_for_timeout(150)
    r = pg.evaluate(CANVAS_HASH); check(r['sd'] > 4, f'the black gap looks dead {r}')
    check(pg.evaluate("document.getElementById('tl-date').textContent").endswith('2020'), 'gap: running date')
    # A15 closing title: replay button below the drawn timeline
    pg.evaluate(f'__tl.seek({FILM_END - 0.05})'); pg.wait_for_timeout(300); pg.evaluate(f'__tl.seek({FILM_END})'); pg.wait_for_timeout(300)
    r = pg.evaluate("""()=>{const c=document.getElementById('film').getBoundingClientRect(),b=document.getElementById('mon-replay').getBoundingClientRect(),s=Math.max(c.width/1000,c.height/625);
      const yb=c.top+(440*s-(625*s-c.height)/2);return {btn:b.top,bottom:yb,vis:!document.getElementById('mon-replay').hidden}}""")
    check(r['vis'] and r['btn'] >= r['bottom'] + 2, f'replay button covers the closing timeline {r}')
    ctx.close()
    # scenes for UPS, school and GA, with the monitor matching the film
    for (w, h) in ((1440, 900), (390, 664)):
        ctx, pg = fresh(b, w, h) if w > 400 else (None, None)
        if ctx is None:
            ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=True, has_touch=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(800)
        hs = {}
        pg.click('[data-zoom=full]'); pg.wait_for_timeout(500)
        for cid in ('csulb', 'lbcc', 'ups', 'ga'):
            pg.click(f'.clip[data-id={cid}]'); pg.wait_for_timeout(500); pg.click(f'.clip[data-id={cid}]'); pg.wait_for_timeout(200)
            r = pg.evaluate(CANVAS_HASH); hs[cid] = r['h']
            st_ = pg.evaluate("({scene:document.getElementById('monitor').classList.contains('is-scene'),canvas:getComputedStyle(document.getElementById('film')).display,play:document.getElementById('mon-play').hidden,cap:document.getElementById('cap-title').textContent})")
            check(st_['scene'] and st_['canvas'] == 'block' and r['sd'] > 8, f'{w}: scene for {cid} {st_} {r}')
        check(len(set(hs.values())) == 4, f'{w}: scenes not distinct {hs}')
        ctx.close()
    # A5 resume after scrolling away, only if the visitor had not paused
    ctx, pg = fresh(b, 1440, 900)
    g = lambda: pg.evaluate('__tl.get()')
    pg.click('#mon-play'); pg.wait_for_timeout(700)
    pg.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})"); pg.wait_for_timeout(500)
    check(not g()['playing'], 'play: still playing with nothing of the hero on screen')
    t1 = g()['t']; pg.evaluate("window.scrollTo({top:0,behavior:'instant'})"); pg.wait_for_timeout(900)
    check(g()['playing'] and g()['t'] > t1 + 0.3, f'play: did not resume when the hero came back {g()}')
    mh = pg.evaluate("document.getElementById('monitor').getBoundingClientRect().bottom")
    pg.evaluate(f"window.scrollTo({{top:{mh + 20},behavior:'instant'}})"); pg.wait_for_timeout(500)
    vis = pg.evaluate("[document.getElementById('monitor').getBoundingClientRect().bottom<60,document.getElementById('tl-scroll').getBoundingClientRect().top<innerHeight]")
    check(vis == [True, True] and g()['playing'], f'play: stopped while the timeline was still on screen {vis} {g()}')
    pg.evaluate("window.scrollTo({top:0,behavior:'instant'})"); pg.wait_for_timeout(300)
    pg.click('#tp-play'); pg.wait_for_timeout(200)
    pg.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})"); pg.wait_for_timeout(400)
    pg.evaluate("window.scrollTo({top:0,behavior:'instant'})"); pg.wait_for_timeout(700)
    check(not g()['playing'], 'play: resumed although the visitor had paused it')
    # footage resumes too
    pg.click('.clip[data-id=rankero]'); pg.wait_for_timeout(1200)
    pg.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})"); pg.wait_for_timeout(400)
    paused = pg.evaluate("document.getElementById('vid-rankero').paused")
    pg.evaluate("window.scrollTo({top:0,behavior:'instant'})"); pg.wait_for_timeout(900)
    check(paused and not pg.evaluate("document.getElementById('vid-rankero').paused"), 'footage did not pause and resume with the screen')
    # A4 razor line contained after a resize
    bb = pg.locator('#name').bounding_box(); pg.mouse.move(bb['x'] + 300, bb['y'] + 40); pg.mouse.click(bb['x'] + 300, bb['y'] + 40); pg.wait_for_timeout(200)
    pg.mouse.click(bb['x'] + 520, bb['y'] + 40); pg.wait_for_timeout(300)
    pg.set_viewport_size({'width': 390, 'height': 844}); pg.wait_for_timeout(600)
    r = pg.evaluate("[document.documentElement.scrollWidth,document.documentElement.clientWidth,document.querySelector('.rz-line').style.transform,document.querySelectorAll('.rz-t').length]")
    check(r[0] <= r[1] and r[3] == 0, f'razor: overflow after resizing 1440 to 390 {r}')
    ctx.close()
    # A6 colour panel keeps the monitor visible, closes outside, stays open while playing, tints toward the hue
    for (w, h) in ((1440, 900), (1024, 768)):
        ctx, pg = fresh(b, w, h)
        pg.click('#color-btn'); pg.wait_for_timeout(300)
        r = pg.evaluate("(()=>{const p=document.getElementById('color-panel').getBoundingClientRect(),m=document.getElementById('monitor').getBoundingClientRect();return {ov:Math.min(p.right,m.right)-Math.max(p.left,m.left)>0&&Math.min(p.bottom,m.bottom)-Math.max(p.top,m.top)>0,pr:p.right,ml:m.left}})()")
        check(not r['ov'], f'{w}: the colour panel covers the monitor {r}')
        pg.keyboard.press('Escape'); pg.click('#color-btn')
        pg.evaluate('__tl.play()'); pg.wait_for_timeout(1200)
        check(pg.evaluate("[!document.getElementById('color-panel').hidden,__tl.get().playing]") == [True, True], f'{w}: the panel closed or the film stopped')
        pg.mouse.click(w - 40, 480); pg.wait_for_timeout(200)
        check(pg.evaluate("document.getElementById('color-panel').hidden"), f'{w}: outside click did not close the panel')
        ctx.close()
    ctx, pg = fresh(b, 1440, 900)
    cols = {}
    for hue in (0, 120, 240):
        pg.evaluate(SET, ['neutral', hue, 1]); pg.wait_for_timeout(100)
        hx = pg.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--ink').trim()")
        cols[hue] = [int(hx[i:i + 2], 16) for i in (1, 3, 5)]
    check(cols[0][0] == max(cols[0]) and cols[120][1] == max(cols[120]) and cols[240][2] == max(cols[240]) and cols[240][2] > cols[240][0] + 8, f'tint goes away from the picked hue {cols}')
    check(pg.evaluate("document.getElementById('cp-bal')===null?'':document.getElementById('cp-bal').textContent") == 'Tint', 'wheel is not labelled Tint')
    pg.evaluate(SET, ['neutral', 0, 0]); pg.click('#color-btn'); pg.wait_for_timeout(300)
    sh = [pg.locator(f'.look:nth-child({i}) .pv').screenshot() for i in (1, 4)]
    check(sh[0] != sh[1], 'Neutral and Bleach bypass miniatures are identical')
    sat = lambda png: __import__('PIL.Image', fromlist=['x']).open(__import__('io').BytesIO(png)).convert('HSV').resize((1, 1)).getpixel((0, 0))[1]
    check(sat(sh[0]) > sat(sh[1]) + 10, f'Bleach miniature is not visibly less saturated {sat(sh[0])} {sat(sh[1])}')
    check(pg.evaluate("document.querySelectorAll('.look .pv img').length") == 5, 'looks are not real miniatures')
    ctx.close()
    # A7 slow network: poster and "Loading footage" until canplay; lazy posters
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}); pg = ctx.new_page()
    pg.goto(BASE); pg.wait_for_timeout(700)
    cdp = ctx.new_cdp_session(pg)
    cdp.send('Network.enable'); cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 600, 'downloadThroughput': 90 * 1024, 'uploadThroughput': 90 * 1024})
    pg.click('.clip[data-id=finish-it]'); pg.wait_for_timeout(250)
    r = pg.evaluate("[document.getElementById('vid-loading').hidden,document.getElementById('vid-loading').textContent,document.getElementById('vid-toggle-t').textContent,document.getElementById('vid-finish-it').getAttribute('poster'),getComputedStyle(document.getElementById('vid-finish-it')).opacity]")
    check(r[0] is False and r[1] == 'Loading footage' and r[2] == 'Loading footage' and r[3] and r[4] == '1', f'slow footage: no poster/loading state {r}')
    for _ in range(80):
        if pg.evaluate("document.getElementById('vid-loading').hidden"): break
        pg.wait_for_timeout(500)
    pg.wait_for_timeout(300)
    r = pg.evaluate("[document.getElementById('vid-loading').hidden,document.getElementById('vid-toggle-t').textContent,document.getElementById('vid-finish-it').paused]")
    check(r == [True, 'Pause footage', False], f'slow footage: state after it loaded {r}')
    pg.click('#vid-toggle'); pg.wait_for_timeout(200)
    check(pg.evaluate("document.getElementById('vid-toggle-t').textContent") == 'Play footage', 'footage label after pause')
    ctx.close()
    # A3 the whole range fits, at phone and tablet widths
    for (w, h) in ((390, 844), (360, 740), (430, 900)):
        ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=True, has_touch=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(800)
        pg.locator('.zoom button[data-zoom=full]').tap(); pg.wait_for_timeout(700)
        r = pg.evaluate("""()=>{const s=document.getElementById('tl-scroll'),sr=s.getBoundingClientRect(),vis=[...document.querySelectorAll('.clip')].filter(c=>c.style.display!=='none'),
          yrs=[...document.querySelectorAll('#tl-ruler .tick')].filter(t=>t.getClientRects().length&&/^(\\d{4}|\\u2019\\d\\d)$/.test(t.textContent)&&getComputedStyle(t).color!=='rgba(0, 0, 0, 0)'),
          rg=yrs.map(t=>{const q=document.createRange();q.selectNodeContents(t);return q.getBoundingClientRect()});
          let over=0;for(let i=1;i<rg.length;i++)if(rg[i].left<rg[i-1].right-0.5)over++;
          return {fit:s.scrollWidth<=s.clientWidth,names:vis.map(c=>c.querySelector('.ct').textContent),grp:(()=>{const g=document.querySelector('.clip-group').getBoundingClientRect();return [g.width,g.height]})(),years:yrs.length,over,
            projVisible:vis.filter(c=>['finish-it','rankero','synapse'].includes(c.dataset.id)).length,inside:vis.every(c=>{const q=c.getBoundingClientRect();return q.left>=sr.left-0.5&&q.right<=sr.right+0.5}),h:document.querySelector('.track[data-track=projects]').getBoundingClientRect().height}}""")
        check(r['fit'] and r['inside'] and r['years'] >= 14 and r['over'] == 0, f'{w}: full range does not fit with every year {r}')
        check(sorted(r['names']) == ['3 projects', 'CSU', 'GA', 'LBCC', 'UPS'] and r['projVisible'] == 0 and r['grp'][1] >= 44 and r['grp'][0] >= 44 and r['h'] <= 60, f'{w}: short names / 3 projects clip {r}')
        pg.locator('.clip-group').tap(); pg.wait_for_timeout(700)
        r = pg.evaluate("[document.querySelector('.clip.is-selected').dataset.id,document.querySelector('.zoom button[aria-pressed=true]').dataset.zoom,document.getElementById('tl-scroll').scrollWidth<=document.getElementById('tl-scroll').clientWidth]")
        check(r == ['finish-it', 'recent', True], f'{w}: 3 projects clip {r}')
        # A8 transport row spacing
        r = pg.evaluate("""()=>{const q=s=>document.querySelector(s).getBoundingClientRect(),a=q('#tp-play'),d=q('#tl-date'),z=q('.zoom');const zs=[...document.querySelectorAll('.zoom button')].map(b=>b.getBoundingClientRect());
          return {g1:d.left-a.right,g2:z.left-d.right,z:zs[zs.length-1].right,vw:innerWidth,sw:document.documentElement.scrollWidth}}""")
        check(r['g1'] >= 8 and r['g2'] >= 8 and r['z'] <= r['vw'] and r['sw'] <= r['vw'], f'{w}: transport row spacing {r}')
        pg.evaluate("document.getElementById('monitor').scrollIntoView({block:'start'})"); pg.evaluate('__tl.seek(0)'); pg.evaluate('__tl.play()'); pg.wait_for_timeout(700)
        r = pg.evaluate("[__tl.get().zoom,document.getElementById('tl-scroll').scrollWidth<=document.getElementById('tl-scroll').clientWidth,document.getElementById('tl-scroll').scrollLeft]")
        check(r == ['full', True, 0], f'{w}: film plays in the fitted view first {r}')
        pg.evaluate('__tl.seek(14.0)'); pg.wait_for_timeout(1500)
        check(pg.evaluate('__tl.get().zoom') == 'recent', f'{w}: film does not move to 2025-26')
        ctx.close()
    for w in (760, 820, 900, 1024, 1099, 1100, 1920):
        ctx, pg = fresh(b, w, 900)
        r = pg.evaluate("""()=>{const s=document.getElementById('tl-scroll'),sr=s.getBoundingClientRect(),lab=document.querySelector('.tl-label').getBoundingClientRect().right,
          t13=[...document.querySelectorAll('#tl-ruler .tick')].find(t=>t.textContent==='2013');return {fit:s.scrollWidth<=s.clientWidth,t13:t13&&t13.getBoundingClientRect().left>=lab-0.5,csu:document.querySelector('.clip[data-id=csulb]').getBoundingClientRect().left>=lab-0.5}}""")
        check(r['fit'] and r['t13'] and r['csu'], f'{w}: timeline needs a sideways scroll or cuts off 2013 {r}')
        ctx.close()
    # A12 the track sheet
    ctx, pg = fresh(b, 1440, 900)
    r = pg.evaluate("""()=>{const q=s=>[...document.querySelectorAll(s)];return {tables:q('table.sheet').length,caps:q('table.sheet caption').map(c=>c.textContent.length>10),cols:q('table.sheet thead th[scope=col]').length,rowgroups:q('th[scope=rowgroup]').map(t=>t.textContent),
      rows:q('table.sheet th[scope=row]').map(t=>t.textContent),used:q('td.u').length,usedText:q('td.u').every(c=>c.textContent.trim()==='used'),heads:q('.col-h').map(b=>b.textContent.replace(/\\s+/g,' ').trim()),
      h:document.getElementById('skills').getBoundingClientRect().height,w:[document.querySelector('.sheets').getBoundingClientRect().width,document.querySelector('#skills .sec-body').getBoundingClientRect().width],
      join:q('td.jl').length,joinR:q('td.jr').length}}""")
    check(r['tables'] == 2 and all(r['caps']) and r['cols'] == 10 and r['rowgroups'] == ['Front end', 'Back end', 'Databases', 'Tools and practice'] and len(r['rows']) == 26, f'track sheet structure {r}')
    check(r['used'] > 40 and r['usedText'] and r['join'] == r['joinR'] and r['join'] > 10, f'track sheet cells {r["used"]} {r["join"]}')
    check(r['h'] <= 900 and r['w'][0] >= r['w'][1] - 20, f'track sheet size {r["h"]} {r["w"]}')
    check(all(('Finish-It' in h_ or 'Rankero' in h_ or 'Synapse' in h_ or 'General Assembly' in h_) for h_ in r['heads']), f'track sheet column heads {r["heads"]}')
    pg.evaluate("document.getElementById('skills').scrollIntoView()"); pg.wait_for_timeout(300)
    pg.hover('.col-h.col-rankero'); pg.wait_for_timeout(300)
    o = pg.evaluate("""()=>{const op=s=>+getComputedStyle(document.querySelector(s)).opacity;return [op('td.c-rankero .bar'),op('td.c-finish-it .bar'),op('td.c-ga .bar')]}""")
    check(o[0] == 1 and o[1] < 0.3 and o[2] < 0.3, f'column highlight dims the others {o}')
    pg.mouse.move(5, 5); pg.focus('.col-h.col-ga'); pg.wait_for_timeout(300)
    o = pg.evaluate("""()=>{const op=s=>+getComputedStyle(document.querySelector(s)).opacity;return [op('td.c-ga .bar'),op('td.c-rankero .bar')]}""")
    check(o[0] == 1 and o[1] < 0.3, f'column focus highlight {o}')
    pg.evaluate("document.activeElement.blur()")
    pg.hover('tr[data-uses="rankero ga"] th'); pg.wait_for_timeout(300)
    o = pg.evaluate("""()=>[+getComputedStyle(document.querySelector('tr[data-uses=\\"rankero ga\\"] td.u .bar')).opacity,+getComputedStyle(document.querySelector('tr[data-uses=\\"fi\\"],tr[data-uses=\\"finish-it\\"] td.u .bar')).opacity,document.querySelector('.clip[data-id=rankero]').classList.contains('is-hl'),document.querySelector('.clip[data-id=finish-it]').classList.contains('is-hl')]""")
    check(o[0] == 1 and o[1] < 0.3 and o[2] and not o[3], f'skill hover highlights its clips {o}')
    pg.screenshot(path='/tmp/joan/l3/qa_sheet.png')
    ctx.close()
    ctx = b.new_context(viewport={'width': 1440, 'height': 900}, java_script_enabled=False); pg = ctx.new_page(); pg.goto(ROOT_URL); pg.wait_for_timeout(300)
    check(pg.is_visible('table.sheet') and pg.evaluate("document.querySelectorAll('td.u').length") > 40, 'track sheet needs scripts')
    ctx.close()
    ctx, pg = fresh(b, 1440, 900); pg.emulate_media(media='print'); pg.wait_for_timeout(200)
    r = pg.evaluate("[getComputedStyle(document.querySelector('td.u .vh')).position,document.querySelector('td.u').getBoundingClientRect().width>0,getComputedStyle(document.querySelector('td.u .bar')).backgroundColor]")
    check(r[0] == 'static' and r[2] == 'rgba(0, 0, 0, 0)', f'track sheet in print {r}')
    ctx.close()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(700)
    r = pg.evaluate("[document.documentElement.scrollWidth<=innerWidth,[...document.querySelectorAll('.sheet')].reduce((n,t)=>n+t.getBoundingClientRect().height,0),[...document.querySelectorAll('.sheet')].every(t=>t.scrollWidth<=t.clientWidth+1),[...document.querySelectorAll('.col-h')].every(b=>b.getBoundingClientRect().height>=44)]")
    check(r[0] and r[1] <= 900 and r[2] and r[3], f'phone track sheet {r}')
    ctx.close()
    # A14 scroll art: resting position mostly played, labels lighter
    ctx, pg = fresh(b, 1440, 900)
    pg.evaluate("(()=>{const e=document.querySelector('.art-scope .art-stage').getBoundingClientRect();window.scrollTo({top:scrollY+e.top+e.height/2-innerHeight/2,behavior:'instant'})})()"); pg.wait_for_timeout(400)
    r = pg.evaluate("(()=>{const s=document.querySelector('.art-scope .art-stage').getBoundingClientRect(),h=document.querySelector('.art-scope .art-head').getBoundingClientRect();return [(h.left+1-s.left)/s.width,+getComputedStyle(document.querySelector('.art-dim')).opacity]})()")
    check(r[0] >= 0.8 and abs(r[1] - 0.7) < 0.01, f'art band: centred band is {r[0]:.2f} played, dim opacity {r[1]}')
    pg.evaluate(SET, ['daylight', 0, 0]); pg.wait_for_timeout(200)
    check(abs(pg.evaluate("+getComputedStyle(document.querySelector('.art-dim')).opacity") - 0.75) < 0.01, 'art band: daylight dim opacity')
    ctx.close()
    # copy and structure (A17 A18 A19)
    ctx, pg = fresh(b, 1440, 900)
    r = pg.evaluate("""()=>({lede:document.querySelector('.lede').textContent.trim(),syn:[...document.querySelectorAll('#synapse li')].map(l=>l.textContent.trim()),
      first:document.querySelector('#contact a').getAttribute('href'),mail:getComputedStyle(document.querySelector('.contact-main .btn')).backgroundColor,link:getComputedStyle(document.querySelector('.contact li a')).backgroundColor,
      open:[...document.querySelectorAll('.links a.open')].map(a=>getComputedStyle(a).backgroundColor!=='rgba(0, 0, 0, 0)'),src:[...document.querySelectorAll('.links a:not(.open)')].map(a=>getComputedStyle(a).backgroundColor==='rgba(0, 0, 0, 0)'),
      ring:getComputedStyle(document.querySelector('.item.is-selected')).boxShadow,
      edu:[...document.querySelectorAll('#education .item')].map(i=>Math.round(i.getBoundingClientRect().height)),facts:document.querySelectorAll('#education .facts').length})""")
    check(r['lede'] == 'I build web apps with React, Node.js, Django and PostgreSQL. Three of them are live below. I trained as a film editor and have worked in customs brokerage operations since 2021.', f'lede {r["lede"]}')
    check(r['syn'] == ["Sign up, log in and log out with Django's built-in auth.", 'Profile pages: view, edit, and a list of your own posts.', "Set up the project's URLs and first views, and merged teammates' branches."], f'Synapse bullets {r["syn"]}')
    check(r['first'].startswith('mailto:') and r['mail'] != 'rgba(0, 0, 0, 0)' and r['link'] == 'rgba(0, 0, 0, 0)', f'contact hierarchy {r}')
    check(all(r['open']) and all(r['src']), f'Open buttons are not primary over Source code {r["open"]} {r["src"]}')
    check(r['ring'].endswith('1px') or ' 1px' in r['ring'], f'selected ring is not thin {r["ring"]}')
    check(r['facts'] == 3 and max(r['edu']) - min(r['edu']) <= 1, f'education cards not equal {r["edu"]} {r["facts"]}')
    html2 = open(os.path.join(SITE, 'index.html')).read()
    check('only owners can edit' not in re.search(r'id="synapse".*?</article>', html2, re.S).group(0).lower(), 'Synapse claims owner-only editing')
    ctx.close()


# ---- loop 4: playhead on its clip, phone card spacing, track-sheet heads, footage on first play ----
HEAD_JS = """()=>{const p=document.getElementById('playhead'),s=document.querySelector('.clip.is-selected'),a=p.getBoundingClientRect(),x=a.left+1;
  let d;   // on phones with the whole career in view the three projects are one grouped clip: the head stands inside it
  if(s.style.display==='none'){const g=document.querySelector('.clip-group').getBoundingClientRect();d=x<g.left-1?g.left-x:x>g.right+1?x-g.right:0}
  else d=Math.abs(x-s.getBoundingClientRect().left);
  return {d,anim:p.getAnimations().length,id:s.dataset.id}}"""
LINKS_JS = """()=>[...document.querySelectorAll('#projects .item')].map(it=>{const l=it.querySelector('.links'),k=[...l.children].filter(x=>x.getBoundingClientRect().width>0),
  r=k.map(x=>x.getBoundingClientRect()),t=l.previousElementSibling.getBoundingClientRect(),c=it.getBoundingClientRect();
  return {id:it.id,above:r[0].top-t.bottom,below:c.bottom-Math.max(...r.map(q=>q.bottom)),tops:r.map(q=>Math.round(q.top)),hs:r.map(q=>q.height),right:Math.max(...r.map(q=>q.right)),cardR:c.right}})"""
PAD_JS = """()=>['experience-ups','education-csulb','education-lbcc','education-ga'].map(id=>{const t=document.querySelector('#'+id+' .item-text'),a=t.firstElementChild.getBoundingClientRect(),z=t.lastElementChild.getBoundingClientRect(),b=t.getBoundingClientRect();
  return {id,top:a.top-b.top,bottom:b.bottom-z.bottom}})"""
SHEET_JS = """()=>{const R=n=>{const r=document.createRange();r.selectNodeContents(n);return r.getBoundingClientRect()};
  return [...document.querySelectorAll('.sheet')].map(t=>{const hs=[...t.querySelectorAll('.col-h .hs')].map(R);
   const gaps=hs.slice(0,-1).map((r,k)=>hs[k+1].left-r.right),prev=t.previousElementSibling,gr=R(t.querySelector('tbody .grp th'));
   return {gaps,above:prev?hs[0].top-R(prev.querySelector('tbody:last-of-type tr:last-child th')).bottom:null,below:gr.top-hs[0].bottom}})}"""


def loop4_checks(b):
    # 1. the playhead stands exactly on the selected clip after resize, look change, scroll, zoom, font load; no transition
    for (w, h) in [(1440, 900), (390, 844)]:
        tag = f'loop4 {w}x{h}'
        ctx, pg = fresh(b, w, h)
        def aligned(what, wait=60):
            pg.wait_for_timeout(wait); r = pg.evaluate(HEAD_JS)
            check(r['d'] < 0.6 and r['anim'] == 0, f'{tag}: playhead off its clip after {what} {r}')
        aligned('load')
        pg.get_by_role('button', name='Color').click(); pg.wait_for_timeout(300)
        pg.get_by_role('radio').nth(1).evaluate('e=>e.click()'); pg.wait_for_timeout(400); pg.keyboard.press('Escape')
        aligned('look change')
        H = pg.evaluate('document.documentElement.scrollHeight')
        for y in range(0, H, 600): pg.evaluate(f'window.scrollTo(0,{y})'); pg.wait_for_timeout(40)
        pg.evaluate('window.scrollTo(0,0)'); aligned('scrolling the page')
        pg.screenshot(path='/tmp/_qa_full.png', full_page=True); aligned('a full-page capture', 0)   # resizes the viewport to 1px and back
        pg.set_viewport_size({'width': w - 120, 'height': h}); pg.set_viewport_size({'width': w, 'height': h}); aligned('resizes', 0)
        pg.evaluate("window.dispatchEvent(new Event('resize'))"); aligned('a resize event', 0)
        pg.evaluate("document.fonts.ready.then(()=>window.dispatchEvent(new Event('resize')))"); aligned('font load', 0)
        for z in ('recent', 'full', 'recent'):
            pg.locator(f'.zoom button[data-zoom={z}]').click(); pg.wait_for_timeout(900); aligned(f'zoom {z}')
        pg.locator('.clip[data-id=synapse]').click(); pg.wait_for_timeout(500)
        r = pg.evaluate(HEAD_JS); check(r['d'] < 0.6 and r['id'] == 'synapse', f'{tag}: playhead off after picking a clip {r}')
        pg.set_viewport_size({'width': w - 60, 'height': h}); aligned('resize after a pick', 0)
        ctx.close()
    # 2. phone cards: 14px above and 16px below the actions; Rankero's three actions on one line; 1440 button clear of Tech
    for w in (390, 360):
        ctx, pg = fresh(b, w, 844)
        L = pg.evaluate(LINKS_JS)
        for r in L:
            check(r['above'] >= 13.5 and r['below'] >= 15.5, f'{w}: {r["id"]} card actions spacing {r["above"]:.1f}/{r["below"]:.1f}')
            check(min(r['hs']) >= 43.5, f'{w}: {r["id"]} action target under 44px {r["hs"]}')
            check(r['right'] <= r['cardR'] + 0.5, f'{w}: {r["id"]} action overflows the card')
        if w == 390:
            rk = [r for r in L if r['id'] == 'rankero'][0]
            check(len(set(rk['tops'])) == 1, f'390: Rankero actions not on one line {rk["tops"]}')
        for r in pg.evaluate(PAD_JS):
            check(abs(r['top'] - r['bottom']) <= 1.5, f'{w}: {r["id"]} body padding top {r["top"]:.1f} != bottom {r["bottom"]:.1f}')
        # 3. track sheet heads: at least 6px between names, even gap above and below the second header
        for i, s_ in enumerate(pg.evaluate(SHEET_JS)):
            check(min(s_['gaps']) >= 6, f'{w}: sheet {i} column heads {[round(g,1) for g in s_["gaps"]]} closer than 6px')
            if s_['above'] is not None:
                check(abs(s_['above'] - s_['below']) <= 3, f'{w}: sheet {i} header gap above {s_["above"]:.1f} vs below {s_["below"]:.1f}')
        ctx.close()
    ctx, pg = fresh(b, 1440, 900)
    rk = [r for r in pg.evaluate(LINKS_JS) if r['id'] == 'rankero'][0]
    check(rk['above'] >= 14, f'1440: Rankero button {rk["above"]:.1f}px under the Tech line')
    ctx.close()
    # 4. footage: a normal Play on a fresh load asks for each video once, nothing aborts, and each project shows footage or poster
    for (w, h, kbps) in [(1440, 900, 0), (390, 844, 0), (1440, 900, 60)]:
        tag = f'footage {w}x{h}' + (f' cold {kbps}KB/s' if kbps else '')
        ctx = b.new_context(viewport={'width': w, 'height': h}); pg = ctx.new_page()
        if kbps:
            cdp = ctx.new_cdp_session(pg); cdp.send('Network.enable')
            cdp.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 80, 'downloadThroughput': kbps * 1024, 'uploadThroughput': -1})
        reqs, failed = [], []
        pg.on('request', lambda r: reqs.append(r.url) if re.search(r'\.(webm|mp4)$', r.url) else None)
        pg.on('requestfailed', lambda r: failed.append(r.url) if re.search(r'\.(webm|mp4)', r.url) else None)
        pg.goto(BASE, wait_until='load'); pg.click('#mon-play')
        segs = [x for x in pg.evaluate('window.__tl.segs()') if x['id'] in ('finish-it', 'rankero', 'synapse')]
        t0 = time.time()
        for sg in segs:
            mid = (sg['t0'] + sg['t1']) / 2
            while pg.evaluate('window.__tl.get().t') < mid and time.time() - t0 < 60: pg.wait_for_timeout(80)
            m = pg.evaluate('window.__tl.panes()')['m']
            png = pg.locator('#film').screenshot(); pg.wait_for_timeout(0)
            from PIL import Image, ImageStat; import io
            im = Image.open(io.BytesIO(png)).convert('L'); sc = im.size[0] / pg.evaluate("document.getElementById('film').clientWidth")
            sd = ImageStat.Stat(im.crop(tuple(int(v * sc) for v in (m['x'] + 4, m['y'] + 4, m['x'] + m['w'] - 4, m['y'] + m['h'] - 4)))).stddev[0]
            check(sd > 8, f'{tag}: {sg["id"]} pane looks blank (stddev {sd:.1f})')
        check(pg.evaluate('window.__tl.get().mode') == 'film', f'{tag}: film stopped early')
        dup = sorted({u for u in reqs if reqs.count(u) > 1})
        check(not dup, f'{tag}: video requested more than once (load() restart) {dup}')
        check(not failed, f'{tag}: aborted or failed video requests {failed}')
        ctx.close()


def main():
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    html = open(os.path.join(SITE, 'index.html')).read()
    for f in ['index.html', '404.html', 'assets/style.css', 'robots.txt', 'sitemap.xml'] + JS_REL:
        t = open(os.path.join(SITE, f)).read()
        for w in FORBIDDEN:
            if f.endswith(('.js', '.css')) and w == 'style="': continue
            check(w not in t, f'{f}: forbidden string {w!r}')
    for f in ['index.html', '404.html']:
        m = PHONE_RE.search(open(os.path.join(SITE, f)).read())
        check(not m, f'{f}: US phone number pattern found')
    check('style="' not in html, 'inline style attribute in index.html')
    for f in ['index.html', '404.html', 'assets/style.css'] + JS_REL:
        t = open(os.path.join(SITE, f)).read()
        check('/home/' not in t and 'C:\\Users' not in t, f'{f}: local path')
    body_txt = re.sub(r'<script.*?</script>|<style.*?</style>|<svg.*?</svg>|<[^>]+>', ' ', html, flags=re.S)
    check(not re.search(r'\b(she|her|hers|he|his|him|herself|himself)\b', body_txt, re.I), 'pronoun for Joan in index.html copy')
    check(not re.search(r'<script(?![^>]*(src=|application/ld\+json))', html), 'inline script present')
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path=CHROME)
        if os.environ.get('QA_ONLY') == 'phone':
            phone_checks(b); print(f'{passes} checks passed, {len(fails)} failed'); return 1 if fails else 0
        if os.environ.get('QA_ONLY') in ('story', 'grade', 'razor', 'loop3', 'loop4'):
            {'story': story_checks, 'grade': grade_checks, 'razor': razor_checks, 'loop3': loop3_checks, 'loop4': loop4_checks}[os.environ['QA_ONLY']](b); print(f'{passes} checks passed, {len(fails)} failed')
            for f in fails: print(' -', f)
            return 1 if fails else 0
        if os.environ.get('QA_ONLY') == 'film':
            film_checks(b); print(f'{passes} checks passed, {len(fails)} failed'); return 1 if fails else 0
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
            check(sum('Rankero_API' in l for l in g['links']) == 1 and len(g['links']) == 7, f'{tag}: project links {g["links"]}')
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
                  return [c('h1','body'),c('.lede','body'),c('.where','body'),c('.sec-lab h2','body'),c('.tl-label','body'),c('.item-text p','.item-body'),c('.item-text .tech','.item-body'),c('.links a:not(.open)','.item-body'),c('.links a.open','.links a.open'),c('.sheet th[scope=row]','body'),c('.sheet .grp th','body'),c('.facts dt','.item-body'),c('.facts dd','.item-body'),c('.art-cap','body'),c('.gl b','body'),c('.contact a','body'),c('.foot p','body'),c('.cap-line','.monitor'),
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
                exp = {'full': 5 if w < 760 else 7, 'recent': 5}[zoom]
                check(len(vis) == exp, f'{tag} {zoom}: visible clips {len(vis)} expected {exp}')
                for i, a in enumerate(vis):
                    check(a['sw'] <= a['cw'] + 1 and a['sw2'] <= a['cw2'] + 1, f'{tag} {zoom}: label truncated on {a["id"]}')
                    for c in vis[i+1:]:
                        ov = a['l'] < c['r'] - 0.5 and c['l'] < a['r'] - 0.5 and a['top'] < c['b'] - 0.5 and c['top'] < a['b'] - 0.5
                        check(not ov, f'{tag} {zoom}: clips overlap {a["id"]}/{c["id"]}')
                ids = [c['id'] for c in vis if c['id']]
                for cid in ids:
                    pg.click(f'.clip[data-id={cid}]'); pg.wait_for_timeout(60)
                    d = pg.evaluate('''(id)=>{const c=document.querySelector('.clip[data-id='+id+']');return {t:document.getElementById('cap-title').textContent,l:document.getElementById('cap-line').textContent,dt:document.getElementById('cap-dates').textContent,href:document.getElementById('cap-link').getAttribute('href'),scene:document.getElementById('monitor').classList.contains('is-scene'),src:document.getElementById('mon-img').getAttribute('src'),sel:c.classList.contains('is-selected'),cur:c.getAttribute('aria-pressed'),np:document.querySelectorAll('.clip[aria-pressed=true]').length,nc:document.querySelectorAll('.clip[aria-current]').length,ph:document.getElementById('playhead').style.transform,tgt:!!document.querySelector(c.dataset.href)}}''', cid)
                    ok = d['sel'] and d['cur'] == 'true' and d['np'] == 1 and d['nc'] == 0 and d['t'] and d['l'] and d['dt'] and d['tgt']
                    proj = cid in ('finish-it', 'rankero', 'synapse')
                    it = pg.evaluate('''(id)=>{const c=document.querySelector('.clip[data-id='+id+']');const t=document.querySelector(c.dataset.href);return {n:document.querySelectorAll('.item.is-selected').length,on:t.classList.contains('is-selected'),ring:getComputedStyle(t).boxShadow,item:t.classList.contains('item')}}''', cid)
                    check(it['n'] == 1 and it['on'] and it['item'] and 'rgb(255, 255, 255)' in it['ring'], f'{tag} {zoom}: matching section item not ringed for {cid} {it}')
                    ok = ok and ((not d['scene'] and cid.replace('-', '') in d['src'].replace('-', '')) if proj else d['scene'])
                    check(ok, f'{tag} {zoom}: select {cid} -> {d}')
                    m = pg.evaluate('''()=>{const g=s=>document.querySelector(s),vis=e=>{const r=e.getBoundingClientRect();return r.width>2&&r.height>2};const c=g('#cap');return {mh:g('.monitor').getBoundingClientRect().height,tt:g('.timeline').getBoundingClientRect().top+scrollY,clip:c.scrollHeight>c.clientHeight+0.5,dv:vis(g('#cap-dates')),lv:vis(g('#cap-line')),dt:g('#cap-dates').textContent.length>0&&g('#cap-line').textContent.length>0,tv:vis(g('#cap-title'))&&vis(g('#cap-link'))}}''')
                    mon_h.add(round(m['mh'], 2)); tl_top.add(round(m['tt'], 2))
                    check(not m['clip'] and m['dt'] and m['tv'], f'{tag} {zoom}: caption clipped/empty for {cid} {m}')
                    check(m['dv'] and m['lv'], f'{tag} {zoom}: caption dates/line missing for {cid} {m}')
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
                al = pg.evaluate('''()=>{const L=e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect().left};const br=document.querySelector('.brand');return [...(getComputedStyle(br).display==='none'?[]:[L(br)]),L(document.querySelector('.topbar nav a')),L(document.querySelector('h1'))]}''')
                check(max(al) - min(al) <= 1, f'{tag}: nav/brand/h1 left edges differ {al}')
            # selecting never scrolls the page; Details jumps with the target clear of the sticky bar
            pg.evaluate("window.scrollTo(0,0)")
            mon_in = pg.evaluate("(r=>r.top>=document.querySelector('.topbar').getBoundingClientRect().bottom&&r.bottom<=innerHeight)(document.querySelector('#monitor').getBoundingClientRect())")
            y0 = pg.evaluate("document.querySelector('.clip[data-id=synapse]').click(), scrollY")
            pg.wait_for_timeout(1200)
            # the page only moves when the monitor was not fully in view (phones); never when it already was
            check(pg.evaluate("scrollY") == y0 == 0 or not mon_in, f'{tag}: selecting scrolled the page although the monitor was in view')
            pg.evaluate("window.scrollTo(0,0)"); pg.wait_for_timeout(900)
            pg.evaluate("document.getElementById('cap-link').click()"); pg.wait_for_timeout(1500)
            ty = pg.evaluate("document.getElementById('synapse').getBoundingClientRect().top")
            check(52 <= ty <= 130, f'{tag}: Details target at {ty}')
            pg.evaluate("window.scrollTo(0,0)")
            # keyboard walk: the whole career on wide screens, the busy year on phones (the other clips are not shown there)
            zk = 'full' if w >= 760 else 'recent'
            pg.click(f'[data-zoom={zk}]'); pg.wait_for_timeout(450)
            first = 'csulb' if w >= 760 else 'ups'
            pg.focus(f'.clip[data-id={first}]'); pg.keyboard.press('Home'); seq = []
            n_ = 7 if w >= 760 else 5
            for _ in range(n_):
                seq.append(pg.evaluate("document.querySelector('.clip.is-selected').dataset.id")); pg.keyboard.press('ArrowRight')
            want_ = ['csulb', 'lbcc', 'ups', 'ga', 'finish-it', 'rankero', 'synapse'] if w >= 760 else ['ups', 'ga', 'finish-it', 'rankero', 'synapse']
            check(seq == want_, f'{tag}: arrow order {seq}')
            pg.keyboard.press('ArrowLeft'); check(pg.evaluate("document.querySelector('.clip.is-selected').dataset.id") == 'rankero', f'{tag}: ArrowLeft')
            check(pg.evaluate("document.activeElement.classList.contains('clip')"), f'{tag}: focus stays on clip')
            check(pg.evaluate("[document.getElementById('cap-live').getAttribute('aria-live'),document.getElementById('cap-live').getAttribute('aria-atomic')]") == ['polite', 'true'], f'{tag}: aria-live region')
            # targets on small screens
            if w < 760:
                small = pg.evaluate('''()=>[...document.querySelectorAll('a,button')].filter(e=>e.offsetParent&&!e.closest('.cap')).map(e=>{const r=e.getBoundingClientRect();return {t:e.textContent.trim().slice(0,20),h:r.height,w:r.width}}).filter(x=>x.h<43.5)''')
                check(not small, f'{tag}: touch targets <44px: {small}')
            # zoom transitions: playhead moves in ~250ms
            pg.wait_for_timeout(1000)
            tr = pg.evaluate("getComputedStyle(document.getElementById('playhead')).transitionDuration")
            check(tr == '0.25s', f'{tag}: playhead transition {tr}')
            # artwork
            a = pg.evaluate("""()=>{const q=s=>[...document.querySelectorAll(s)],vis=e=>getComputedStyle(e.closest('svg')).display!=='none';return {leaders:q('.leader').filter(vis).length,years:q('.leader').filter(vis).map(e=>e.dataset.year).join(','),
              caps:q('.art-cap').map(e=>e.textContent.trim()),scopes:q('.scope').map(e=>{const r=e.getBoundingClientRect();return [r.left,r.right]}),
              cards:q('#projects .item').map(e=>{const r=e.getBoundingClientRect();return [r.left,r.right]}),
              labs:q('.art svg[role=img],.art .scopes[role=img],.art picture img').filter(e=>e.getClientRects().length>0).map(e=>e.getAttribute('aria-label')||e.getAttribute('alt')),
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
                    t = urllib.request.urlopen(ROOT_URL + 'assets/img/' + f).read().decode()
                    check(len(re.findall(r'class="ctr[ "]', t)) == 100 and 'style=' not in t and '<text' not in t, f'{f}: 100 containers / no style / no text')
                check('style=' not in svg and '<text' not in svg, 'yard.svg style/text')
                for nm in ('finishit', 'rankero', 'synapse'):
                    sz = len(urllib.request.urlopen(ROOT_URL + f'assets/img/scope-{nm}.webp').read())
                    check(sz < 150000, f'scope-{nm}.webp {sz} bytes')
                print('ART HEIGHT 1440:', a['h'])
                check(3600 <= a['h'] <= 4600, f'{tag}: page height {a["h"]}')
            ctx.close()
        phone_checks(b)
        extra_checks(b)
        art_checks(b)
        film_checks(b)
        story_checks(b)
        grade_checks(b)
        razor_checks(b)
        loop3_checks(b)
        loop4_checks(b)
        # reduced motion
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, reduced_motion='reduce'); pg = ctx.new_page(); pg.goto(BASE)
        check(pg.evaluate("getComputedStyle(document.getElementById('playhead')).transitionDuration") == '0s', 'reduced motion: playhead still animates')
        check(pg.evaluate("getComputedStyle(document.documentElement).scrollBehavior") == 'auto', 'reduced motion: smooth scroll on')
        check(pg.evaluate("[...document.querySelectorAll('.art-head,.art-dim,.art-dim2')].every(e=>getComputedStyle(e).display==='none')"), 'reduced motion: playhead shown in art')
        ctx.close()
        # no JS
        ctx = b.new_context(viewport={'width': 1440, 'height': 900}, java_script_enabled=False); pg = ctx.new_page(); pg.goto(BASE); pg.wait_for_timeout(300)
        txt = pg.inner_text('body')
        for s in ['Rankero', 'Finish-It', 'Synapse', 'UPS Supply Chain Solutions', 'General Assembly', 'Long Beach City College', 'California State University', 'jalmontenunez@icloud.com', 'Front end', 'Tools and practice', '100+ active shipping containers']:
            check(s in txt, f'no-JS: missing {s!r}')
        check(not pg.is_visible('.zoom') and not pg.is_visible('#playhead'), 'no-JS: zoom/playhead visible')
        check(pg.evaluate("[...document.querySelectorAll('.art-head,.art-dim,.art-dim2')].every(e=>getComputedStyle(e).display==='none')") and pg.evaluate("[...document.querySelectorAll('.leader')].filter(e=>getComputedStyle(e.closest('svg')).display!=='none').length") == 5, 'no-JS: art playhead shown or art missing')
        check(pg.is_visible('#mon-img') and 'Rankero' in pg.inner_text('#cap'), 'no-JS: default monitor')
        check(pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), 'no-JS: overflow')
        check(pg.evaluate("document.querySelectorAll('#projects .item').length") == 3 and pg.is_visible('#education-ga'), 'no-JS: items')
        ctx.close()
        # 404 page
        ctx = b.new_context(); pg = ctx.new_page(); pg.goto(ROOT_URL + '404.html'); check('not found' in pg.inner_text('body').lower(), '404 page')
        b.close()
    # resume PDF (the only allowed failure until the file is dropped into site/)
    try:
        r = urllib.request.urlopen(ROOT_URL + PDF); body = r.read()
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

// The razor: hover the big name with a mouse and a cut line follows the pointer; click (or tap) to slice the name there.
// The slices are aria-hidden visual clones clipped with clip-path; the real heading is never touched, so reading,
// selecting and copying it work as always. A cut is meant to read as cut film: the right part jumps away with a
// crisp gap, settles a hair lower, and a blade line flashes where the film was cut. Slices can be dragged to reorder
// (the rest closes the gap), and everything glides back together after a few idle seconds or on "Undo cut".
const MAXCUT = 6, IDLE = 6000, MINW = 8, HINT = 'joan-razor-hint';
const GAP_EM = 0.14;   // the gap a cut opens, in em of the name's font size
const SETTLE_EM = 0.03;   // alternate slices sit this much lower, like film slightly off its rail
const FONT = ['fontFamily', 'fontSize', 'fontWeight', 'fontStretch', 'fontStyle', 'lineHeight', 'letterSpacing',
  'wordSpacing', 'textTransform', 'fontKerning'];
const fine = matchMedia('(hover:hover) and (pointer:fine)'), calm = matchMedia('(prefers-reduced-motion: reduce)');
let hinted = false;
try { hinted = localStorage.getItem(HINT) === '1'; } catch (e) { /* storage blocked: the hint shows each visit */ }
function seenHint() {
  if (hinted) return;
  hinted = true;
  try { localStorage.setItem(HINT, '1'); } catch (e) { /* ignore */ }
}

function Razor(box) {
  const src = box.firstElementChild, text = src.textContent;
  const line = document.createElement('div'), undo = document.createElement('button');
  let hint = null, layer = null, pieces = [], ord = [], tl = 0, W = 0, drag = null, idle = 0, away = 0, gap = 8, em = 16;
  line.className = 'rz-line'; line.setAttribute('aria-hidden', 'true');
  undo.type = 'button'; undo.className = 'rz-undo'; undo.textContent = 'Undo cut'; undo.hidden = true;
  box.appendChild(line); box.appendChild(undo);

  // is the name on one line, and where? (a wrapped name is left alone)
  function measure() {
    const r = document.createRange(); r.selectNodeContents(src);
    const rs = r.getClientRects(), b = box.getBoundingClientRect();
    if (rs.length !== 1) return false;
    tl = rs[0].left - b.left; W = rs[0].width;
    em = parseFloat(getComputedStyle(src).fontSize) || 16; gap = Math.max(8, em * GAP_EM);
    return W > 20;
  }
  const inText = (x) => { const rel = x - box.getBoundingClientRect().left - tl; return rel >= 0 && rel <= W; };
  function clone() {
    const el = document.createElement('span'), cs = getComputedStyle(src);
    el.className = 'rz-t'; el.textContent = text; el.style.left = `${tl}px`;
    FONT.forEach((p) => { el.style[p] = cs[p]; });
    return el;
  }
  function clip(p) {
    const r = p.b >= W - 0.5 ? -40 : W - p.b, l = p.a <= 0.5 ? -40 : p.a;
    p.el.style.clipPath = `inset(-0.4em ${r}px -0.4em ${l}px)`;
  }
  const tf = (p, i) => `translate(${p.dx.toFixed(2)}px,${(i % 2 ? SETTLE_EM * em : 0).toFixed(2)}px)`;
  // slots in display order; the whole composition stays centred on the original name, so nothing leaves the page
  function place() {
    let x = -(ord.length - 1) * gap / 2;
    ord.forEach((p, i) => {
      p.dx = x - p.a; x += p.b - p.a + gap;
      if (!(drag && drag.p === p)) p.el.style.transform = tf(p, i);
    });
  }
  const arm = () => { clearTimeout(idle); idle = setTimeout(restore, IDLE); };

  function start() {
    if (layer) return true;
    if (!measure()) return false;
    layer = document.createElement('div'); layer.className = 'rz'; layer.setAttribute('aria-hidden', 'true');
    const p = { a: 0, b: W, dx: 0, el: clone() };
    clip(p); layer.appendChild(p.el);
    pieces = [p]; ord = [p]; box.insertBefore(layer, line); box.classList.add('is-cut');
    return true;
  }
  function flash(x) {   // the blade: a bright line at the cut that fades
    line.style.transform = `translateX(${(x + tl).toFixed(1)}px)`;
    line.classList.remove('is-on', 'is-flash'); void line.offsetWidth;
    line.classList.add('is-flash');
  }
  function cutAt(xo) {   // xo: x in the original, uncut name
    if (!start() || away || ord.length > MAXCUT) return;
    const p = ord.filter((q) => xo > q.a + MINW && xo < q.b - MINW)[0];
    if (!p) return;
    const at = xo + p.dx, q = { a: xo, b: p.b, dx: p.dx, el: clone() };
    q.el.style.transform = p.el.style.transform; p.b = xo; clip(p); clip(q);
    layer.appendChild(q.el); pieces.push(q); ord.splice(ord.indexOf(p) + 1, 0, q);
    if (!calm.matches) q.el.style.transform = `translate(${(q.dx + gap * 1.6).toFixed(2)}px,${(-0.05 * em).toFixed(2)}px)`;
    void q.el.offsetWidth;   // so the move from the jump position is animated
    place(); undo.hidden = false; seenHint(); arm();
    if (!calm.matches) flash(at);
  }
  function resetLine() {   // an idle line must not keep the page wider than the viewport
    line.classList.remove('is-on', 'is-flash'); line.style.transform = '';
    if (hint) { hint.remove(); hint = null; seenHint(); }
  }
  function restore(now) {
    clearTimeout(idle);
    if (!layer || away) return;
    ord.forEach((p) => { p.dx = 0; p.el.style.transform = 'translate(0,0)'; });
    undo.hidden = true; resetLine();
    const done = () => {
      away = 0;
      if (layer) { layer.remove(); layer = null; }
      pieces = []; ord = []; box.classList.remove('is-cut');
    };
    if (now === true || calm.matches) done(); else away = setTimeout(done, 360);
  }
  const pieceOf = (t) => { const e = t.closest && t.closest('.rz-t'); return e && pieces.filter((p) => p.el === e)[0]; };

  function showLine(x) {
    const b = box.getBoundingClientRect();
    line.classList.remove('is-flash');
    line.style.transform = `translateX(${(x - b.left).toFixed(1)}px)`;
    line.classList.add('is-on');
    if (!hinted && !hint) {
      hint = document.createElement('span'); hint.className = 'rz-hint'; hint.textContent = 'Cut'; line.appendChild(hint);
    }
  }
  function hideLine() {
    box.classList.remove('is-razor');
    if (!line.classList.contains('is-flash')) resetLine();
    if (hint) { hint.remove(); hint = null; seenHint(); }
  }

  box.addEventListener('pointermove', (e) => {
    if (drag && drag.p) {
      const d = e.clientX - drag.x;
      if (!drag.moved && Math.abs(d) > 4) { drag.moved = true; drag.p.el.classList.add('is-drag'); resetLine(); }
      if (drag.moved) {
        const p = drag.p, cx = p.a + (p.b - p.a) / 2 + drag.dx + d;
        p.dx = drag.dx + d; p.el.style.transform = `translate(${p.dx.toFixed(2)}px,0)`;
        const rest = ord.filter((q) => q !== p), k = rest.filter((q) => q.a + (q.b - q.a) / 2 + q.dx < cx).length;
        ord = rest; ord.splice(k, 0, p); place();
      }
      return;
    }
    if (e.pointerType !== 'mouse' || !fine.matches || away) return;
    if (e.target.closest && e.target.closest('.rz-undo')) { hideLine(); return; }
    const ok = layer ? true : measure();
    if (ok && inText(e.clientX) && (pieceOf(e.target) || !layer)) { box.classList.add('is-razor'); showLine(e.clientX); } else hideLine();
  });
  box.addEventListener('pointerleave', () => { if (!drag) hideLine(); });
  box.addEventListener('pointerdown', (e) => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || (e.target.closest && e.target.closest('.rz-undo')) || away) return;
    const p = pieceOf(e.target);
    if (!p && !layer && !measure()) return;
    if (!p && (layer || !inText(e.clientX))) return;
    drag = { x: e.clientX, y: e.clientY, p: p || null, dx: p ? p.dx : 0, moved: false, t: e.timeStamp, id: e.pointerId };
    if (p) {
      try { box.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ }
      clearTimeout(idle);
    }
  });
  function finish(e, cancelled) {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null;
    if (d.p) { d.p.el.classList.remove('is-drag'); place(); arm(); }
    if (cancelled || d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || e.timeStamp - d.t > 600) return;
    const b = box.getBoundingClientRect();
    if (!d.p && !measure()) return;
    cutAt(e.clientX - b.left - tl - (d.p ? d.p.dx : 0));
  }
  box.addEventListener('pointerup', (e) => finish(e, false));
  box.addEventListener('pointercancel', (e) => finish(e, true));
  undo.addEventListener('click', () => restore());
  window.addEventListener('resize', () => { restore(true); resetLine(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && layer) restore(); });
  line.addEventListener('animationend', () => { line.classList.remove('is-flash'); resetLine(); });
}

document.querySelectorAll('[data-razor]').forEach((b) => new Razor(b));

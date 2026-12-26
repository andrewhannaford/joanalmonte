// The timeline: a ruler, three tracks of clips and a playhead. Everything on it is a function of the range
// (start and span in ms). The range is a function of film time while the film plays, and of the visitor's zoom
// choice otherwise. Ticks, grid lines and clips are created once and only transformed afterwards; the only layout
// reads happen in measure().
import { $, $$, clamp, lerp, smooth, easeInOut, MONTHS } from './util.js';
import { YEAR, buildRanges } from './data.js';

const Z_MANUAL = 3.6;   // a zoom button is quicker than the film's own easing
const Z_RATE = 2.2;     // the range moves at most this fast while the film plays (1 = the whole zoom per second)
const FIT_PPY = 34;     // below this many px per year the ruler uses two-digit years

export function initTimeline(app) {
  const { clips, tracks, phoneMQ, motionMQ, st } = app;
  const scroller = $('tl-scroll'), inner = $('tl-inner'), ruler = $('tl-ruler'), playhead = $('playhead'), grid = $('tl-grid');
  const group = $$('.clip-group', inner)[0];
  const zoomBtns = $$('.zoom button');
  const ZOOMS = buildRanges();
  const ticks = [];
  let plotW = 0, labelW = 0, laneH = 0, zc = 0, zoomKey = 'full', manual = false, raf = 0, last = 0, fitNow = false;
  const view = { start: 0, end: 1, span: 1 };
  const fullView = rangeOf(0), recentView = rangeOf(1);

  const ease = (z) => easeInOut(clamp(z, 0, 1));
  function rangeOf(z, o = {}) {
    const a = ZOOMS.full, b = ZOOMS.recent;
    o.start = lerp(a.start, b.start, z); o.end = lerp(a.end, b.end, z); o.span = o.end - o.start;
    return o;
  }
  const setView = (z) => rangeOf(z, view);
  const laneHeight = () => (phoneMQ.matches ? 44 : 40);

  /* ---- ruler ---- */
  function addTick(t, label, kind, level) {
    const a = document.createElement('div'), g = document.createElement('div');
    a.className = 'tick'; a.textContent = label; a.style.display = 'none';
    g.className = 'gridline'; g.setAttribute('aria-hidden', 'true'); g.style.display = 'none';
    ruler.appendChild(a); grid.appendChild(g);
    ticks.push({ t, kind, level, a, g, label, on: false, x: 0, short: false, w: 0, over: false });
  }
  function buildTicks() {
    const y0 = new Date(ZOOMS.full.start).getUTCFullYear(), y1 = new Date().getUTCFullYear();
    for (let y = y0; y <= y1; y++) addTick(Date.UTC(y, 0, 1), String(y), 'y');
    // months, with a little margin either side of the recent range for the moments the range is still moving
    const r = ZOOMS.recent, s = new Date(r.start);
    for (let i = -3; ; i++) {
      const d = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + i, 1)), m = d.getUTCMonth();
      if (d.getTime() >= r.end + 90 * 86400000) break;
      const year = m === 0 || d.getTime() === r.start ? ` ${d.getUTCFullYear()}` : '';
      addTick(d.getTime(), MONTHS[m] + year, 'm', m % 3 ? 2 : 1);
    }
  }

  /* ---- measuring ---- */
  const textW = (n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().width; };
  function labelOf(c) { return c.querySelector('.ct'); }
  function measure() {
    labelW = inner.querySelector('.tl-label').getBoundingClientRect().width;
    inner.style.width = '';
    plotW = scroller.clientWidth - labelW;
    inner.classList.remove('is-fit'); setFitText(false);
    let maxH = 0;
    clips.concat(group ? [group] : []).forEach((c) => {
      c.style.display = ''; c.style.width = 'auto'; c.style.height = 'auto';
      maxH = Math.max(maxH, Math.ceil(c.offsetHeight));
      c._tw = Math.ceil(Math.max(textW(c.firstChild), textW(c.lastChild)));   // natural width from the text itself
      c._bw = c.offsetWidth - c.clientWidth; c._vis = true; c._cut = null; c._y = null;
    });
    inner.classList.add('is-fit'); setFitText(true);
    clips.concat(group ? [group] : []).forEach((c) => { c._ts = Math.ceil(textW(labelOf(c))); });
    inner.classList.remove('is-fit'); setFitText(false);
    // Only at extreme text sizes does a label outgrow the width; then, and only then, the timeline scrolls sideways.
    const widest = Math.max(...clips.map((c) => c._tw + 10 + 10 + c._bw + 2));
    const need = labelW + widest + 4;
    inner.style.width = need > scroller.clientWidth ? `${need}px` : '';
    plotW = (need > scroller.clientWidth ? need : scroller.clientWidth) - labelW;
    laneH = Math.max(laneHeight(), maxH);   // lane height follows the tallest clip, so large text never clips a label
    tracks.forEach((tr) => { tr._h = null; });
  }
  // phones show short names (CSU, LBCC, UPS, GA) while the whole career is in view
  function setFitText(on) {
    clips.forEach((c) => {
      const s = c.dataset.short;
      if (s) labelOf(c).textContent = on ? s : c._long;
    });
  }

  /* ---- geometry ---- */
  // x and width of a clip in a given range; the label's own width is the floor. A clip that would run off the
  // right edge slides left instead, so nothing ever needs a sideways scroll.
  function geom(c, v, fit) {
    const x0 = (c._s - v.start) / v.span * plotW, x2 = Math.min(plotW, (c._e - v.start) / v.span * plotW);
    const cut = x0 < 0, tw = fit ? (c._ts || c._tw) : c._tw;
    const nat = tw + (cut ? 14 : 10) + 10 + c._bw + 2;
    let x = Math.max(0, x0), w = Math.max(x2 - x - 2, cut ? 0 : nat);
    if (x + w > plotW) { w = Math.max(plotW - x, nat); if (x + w > plotW) x = Math.max(0, plotW - w); }
    const inRange = c._e > v.start && c._s < v.end;
    const shown = c === group ? fit : !(fit && c._proj);
    return { vis: inRange && shown, x, w, cut, nat };
  }
  // Lanes, left to right: a clip sits one lane below the lowest clip it runs into. A clip never skips a neighbour's
  // lane, so moving between lanes (which is animated) never carries a label across another label.
  function lanesFor(list, key) {
    const done = [];
    list.sort((p, q) => p.c._s - q.c._s).forEach((o) => {   // by date, so clips slid left to fit keep their order
      let lane = 0;
      done.forEach((d) => { if (d.g.x + d.g.w + 2 > o.g.x) lane = Math.max(lane, d.c[key] + 1); });
      o.c[key] = lane; done.push(o);
    });
  }
  function laneCount(tr, v, fit) {
    const all = [];
    tr._clips.forEach((c) => { const g = geom(c, v, fit); if (g.vis) all.push({ c, g }); });
    lanesFor(all, '_fl');
    return all.reduce((n, o) => Math.max(n, o.c._fl + 1), 0);
  }

  function tickText(tk, short) {
    if (tk.kind !== 'y' || tk.short === short) return;
    tk.short = short; tk.w = 0; tk.a.textContent = short ? `’${tk.label.slice(2)}` : tk.label;
  }
  // ruler, grid and clips for the current range. dt is 0 for a snap; tv is the range the zoom is heading for.
  // A clip takes the lower of its lanes in the current and the target range, so labels never run over each
  // other while the range moves.
  function applyView(dt, tv) {
    const px = (t) => (t - view.start) / view.span * plotW;
    const ppy = plotW / (view.span / YEAR), ppm = ppy / 12, ya = 1 - smooth((ppy - 200) / 200);
    const fit = phoneMQ.matches && ease(zc) < 0.5;
    if (fit !== fitNow) { fitNow = fit; inner.classList.toggle('is-fit', fit); setFitText(fit); }
    ticks.forEach((tk) => {
      const x = px(tk.t);
      const al = tk.kind === 'y' ? ya : tk.level === 1 ? smooth((ppm - 14) / 16) : smooth((ppm - 30) / 14);
      const on = al > 0.02 && x > -1 && x < plotW;
      tk.x = x;
      tickText(tk, ppy < FIT_PPY);
      if (on !== tk.on) { tk.a.style.display = on ? '' : 'none'; tk.g.style.display = on ? '' : 'none'; }
      if (on) {
        const tf = `translate3d(${x.toFixed(2)}px,0,0)`;
        tk.a.style.transform = tf; tk.g.style.transform = tf;
        tk.a.style.opacity = al.toFixed(3); tk.g.style.opacity = al.toFixed(3);
        if (!tk.w) tk.w = textW(tk.a);
        const over = x + 7 + tk.w > plotW - 1;   // a label that would run past the right edge is hidden, its line stays
        if (over !== tk.over) { tk.over = over; tk.a.classList.toggle('is-covered', over); }
      }
      tk.on = on;
    });
    const chase = dt ? 1 - Math.exp(-dt * 30) : 1, hchase = dt ? 1 - Math.exp(-dt * 14) : 1;
    const gap = phoneMQ.matches ? 2 : 4, padY = phoneMQ.matches ? 1 : 6;
    let moving = false;
    tracks.forEach((tr) => {
      const now = [], then = [];
      tr._clips.forEach((c) => {
        const g = geom(c, view, fit);
        if (g.vis !== c._vis) { c._vis = g.vis; c.style.display = g.vis ? '' : 'none'; }
        c._tl = 0;
        if (tv) { const h = geom(c, tv, fit); if (h.vis) then.push({ c, g: h }); }
        if (!g.vis) return;
        if (g.cut !== c._cut) { c._cut = g.cut; c.classList.toggle('is-cut-l', g.cut); }
        c._x = g.x; c._w = g.w; c._nat = g.nat; now.push({ c, g });
      });
      lanesFor(then, '_tl'); lanesFor(now, '_lane');
      let n = 0;
      if (app.reserve) {   // while the film plays the track keeps the height of its busiest range, so the page never moves
        n = Math.max(laneCount(tr, fullView, phoneMQ.matches), laneCount(tr, recentView, false));
      }
      now.forEach((o) => {
        const c = o.c, lane = Math.max(c._lane, c._tl), ty = padY + lane * (laneH + gap);
        n = Math.max(n, lane + 1);
        if (c._y === null || ty > c._y) c._y = ty;   // dropping below a neighbour is instant, rising back up is eased
        else { const d = ty - c._y; c._y = Math.abs(d) < 0.3 ? ty : c._y + d * chase; if (c._y !== ty) moving = true; }
        c.style.transform = `translate3d(${c._x.toFixed(2)}px,${c._y.toFixed(2)}px,0)`;
        if (c._sw !== c._w) { c._sw = c._w; c.style.width = `${c._w.toFixed(2)}px`; }
        if (c._sh !== laneH) { c._sh = laneH; c.style.height = `${laneH}px`; }
      });
      const th = Math.max(n, 1) * (laneH + gap) - gap + padY * 2;
      if (tr._h === null || th > tr._h) tr._h = th;   // a track grows at once (its clips drop at once), and shrinks eased
      else { const dh = th - tr._h; tr._h = Math.abs(dh) < 0.3 ? th : tr._h + dh * hchase; if (tr._h !== th) moving = true; }
      if (tr._sh !== tr._h) { tr._sh = tr._h; tr.style.height = `${tr._h.toFixed(2)}px`; }
    });
    placePlayhead();
    return moving;
  }

  function layout() {
    measure();
    tracks.forEach((tr) => { tr._sh = null; });
    clips.forEach((c) => { c._sw = null; c._sh = null; });
    if (group) { group._sw = null; group._sh = null; }
    fitNow = null;
    setView(ease(zc)); applyView(0);
  }

  /* ---- what the range wants to be: steered by the film while it plays or is scrubbed, else by the visitor ---- */
  function zWant() {
    if (st.mode === 'film' && !manual && app.F) return app.F.zoomAt(st.t);
    return zoomKey === 'recent' ? 1 : 0;
  }
  function syncZoomBtns() {
    const key = zWant() >= 0.5 ? 'recent' : 'full';
    zoomBtns.forEach((b) => {
      const on = b.dataset.zoom === key ? 'true' : 'false';
      if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
    });
  }
  // one step of the range: slew toward what it wants (frozen while the visitor drags the scrubber), then position
  function step(dt) {
    if (st.drag) return false;
    const want = zWant(), d = want - zc, was = zc;
    const m = (motionMQ.matches ? 9 : (st.mode === 'film' && !manual ? Z_RATE : Z_MANUAL)) * dt;
    zc = Math.abs(d) <= m ? want : zc + (d > 0 ? m : -m);
    const moved = zc !== was;
    if (moved) { setView(ease(zc)); playhead.classList.add('is-zooming'); }
    const busy = applyView(dt, rangeOf(ease(want))) || zc !== want;
    if (!busy) playhead.classList.remove('is-zooming');
    syncZoomBtns();
    return busy;
  }
  function loop(ts) {
    raf = 0;
    if (st.playing) return;   // the film's own frame loop steps the range
    const dt = Math.min(0.1, Math.max(0, (ts - last) / 1000)); last = ts;
    if (step(dt)) raf = requestAnimationFrame(loop);
  }
  function kick() { if (raf || st.playing) return; last = performance.now(); raf = requestAnimationFrame(loop); }
  function snap() { zc = zWant(); setView(ease(zc)); applyView(0); syncZoomBtns(); }

  /* ---- playhead ---- */
  function headX() {
    if (st.mode === 'film') return clamp((app.headDate - view.start) / view.span * plotW, 0, plotW);
    const s = app.selected;
    if (s && s.style.display !== 'none') return s._x;
    return clamp((app.headDate - view.start) / view.span * plotW, 0, plotW);
  }
  // The playhead glides only when the visitor picks a clip (glide = true). Every other placement (resize, layout,
  // zoom, font load) is exact and immediate: any running glide is cancelled, so it never shows a stale position.
  function placePlayhead(glide) {
    const x = headX();
    if (x === null) return;
    playhead.classList.toggle('is-glide', !!glide && !motionMQ.matches);
    if (!glide) playhead.getAnimations().forEach((a) => a.cancel());
    playhead.style.transform = `translate3d(${labelW + x}px,0,0)`;
  }

  // the zoom buttons are the visitor's choice: it wins over the film until the next play
  function setZoom(key, o = {}) {
    zoomKey = key; manual = true;
    const z = ZOOMS[key], s = app.selected;
    if (st.mode !== 'film' && s && !(s._e > z.start && s._s < z.end)) {
      const vis = app.order.filter((c) => c._e > z.start && c._s < z.end);
      let best = vis[0];
      vis.forEach((c) => { if (Math.abs(c._s - s._s) < Math.abs(best._s - s._s)) best = c; });
      snap(); app.select(best); return;
    }
    if (o.snap) snap();
    syncZoomBtns(); kick();
  }
  function releaseToFilm() { manual = false; }
  function keepRange() { zoomKey = zWant() >= 0.5 ? 'recent' : 'full'; manual = true; }

  // light the clips that are playing at date ms (a group clip lights when any of its projects does)
  function setActive(ms, on) {
    let key = '';
    clips.forEach((c) => { c._on = on && c._s <= ms && ms <= c._e; if (c._on) key += c.dataset.id; });
    if (key === st.act) return;
    st.act = key;
    clips.forEach((c) => c.classList.toggle('is-active', !!c._on));
    if (group) group.classList.toggle('is-active', clips.some((c) => c._on && c._proj));
  }

  function init() {
    clips.forEach((c) => { c._long = labelOf(c).textContent; c._proj = c.closest('.track').dataset.track === 'projects'; });
    if (group) {
      group._s = ZOOMS.projectsSpan.start; group._e = ZOOMS.projectsSpan.end;
      group._proj = false; group.style.display = 'none';
    }
    tracks.forEach((tr) => { tr._clips = $$('.clip', tr); });
    const def = document.documentElement.dataset.defaultZoom || (phoneMQ.matches ? 'recent' : 'full');
    zoomKey = def; zc = def === 'recent' ? 1 : 0;
    buildTicks(); layout(); syncZoomBtns();
    let rz = 0;
    window.addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(layout); });
    zoomBtns.forEach((b) => b.addEventListener('click', () => setZoom(b.dataset.zoom)));
  }

  return {
    init, layout, step, kick, snap, setZoom, releaseToFilm, keepRange, setActive, placePlayhead, syncZoomBtns,
    zWant, headX, view, group, ease: () => ease(zc),
    get plotW() { return plotW; }, get zc() { return zc; }
  };
}

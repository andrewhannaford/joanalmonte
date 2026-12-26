// Choosing a clip: the clip, its section card further down the page, the monitor, the playhead and the readout.
import { $, $$ } from './util.js';

export function initSelection(app) {
  const { clips, st, motionMQ } = app;
  const monitor = $('monitor');

  // the matching card lower on the page carries the same selection mark
  function markItem(c) {
    $$('.item.is-selected').forEach((i) => i.classList.remove('is-selected'));
    const t = c.dataset.href ? document.querySelector(c.dataset.href) : null;
    if (t) t.classList.add('is-selected');
  }
  // After a tap or key press, bring the monitor back under the sticky bar when it is (partly) out of view, but never
  // at the cost of moving the chosen clip out of view.
  function showMonitor(c, byKey) {
    const bar = document.querySelector('.topbar'), top = bar ? bar.getBoundingClientRect().bottom : 0;
    const vh = window.innerHeight, m = monitor.getBoundingClientRect();
    if (m.top >= top - 0.5 && m.bottom <= vh + 0.5) return;
    const cr = c.getBoundingClientRect();
    let delta = m.top - top - 6;
    delta = Math.max(delta, cr.bottom + 4 - vh);
    if (Math.abs(delta) < 2) return;
    if (byKey && (cr.top - delta < top || cr.bottom - delta > vh)) return;
    const y = Math.max(0, window.pageYOffset + delta);
    if (motionMQ.matches) window.scrollTo(0, y); else window.scrollTo({ top: y, left: 0, behavior: 'smooth' });
  }

  function select(c, o = {}) {
    if (c.style.display === 'none') return;
    if (o.user) document.documentElement.classList.add('picked');
    clips.forEach((x) => { x.classList.remove('is-selected'); x.setAttribute('aria-pressed', 'false'); });
    c.classList.add('is-selected'); c.setAttribute('aria-pressed', 'true');
    app.selected = c;
    if (st.mode === 'film') app.pl.exitFilm();
    st.t = app.F ? app.F.dateToTime(c._s) : 0;
    if (o.user) st.touched = true;
    app.headDate = c._s;
    app.mon.update(c, !!o.user);
    markItem(c);
    app.tl.placePlayhead(!!o.user);
    app.readout.settle();
    app.pl.syncUI();
    if (o.focus) c.focus({ preventScroll: true });
    if (o.user) showMonitor(c, !!o.focus);
  }

  function init() {
    clips.forEach((c) => c.addEventListener('click', () => select(c, { user: true })));
    const g = app.tl.group;
    if (g) {   // phones, whole career in view: the three projects are one clip that opens the busy year
      g.addEventListener('click', () => {
        app.tl.setZoom('recent', { snap: true });
        select(app.byId['finish-it'], { user: true });
      });
    }
    $('tl-inner').addEventListener('keydown', (e) => {
      const c = e.target.closest ? e.target.closest('.clip[data-id]') : null;
      if (!c) return;
      const vis = app.order.filter((x) => x.style.display !== 'none'), i = vis.indexOf(c);
      let n = null;
      if (e.key === 'ArrowRight') n = vis[Math.min(i + 1, vis.length - 1)];
      else if (e.key === 'ArrowLeft') n = vis[Math.max(i - 1, 0)];
      else if (e.key === 'Home') n = vis[0];
      else if (e.key === 'End') n = vis[vis.length - 1];
      if (n) { e.preventDefault(); select(n, { focus: true, user: true }); }
    });
    markItem(app.selected);
  }
  return { init, select, markItem };
}

// One source of truth for what the page says about "where we are": the transport date, the scrubber's value text,
// the caption under the monitor, the canvas label and the status line. Everything is derived from the film time
// (while the film runs) or the selected clip (while it does not). While the film plays the spoken parts are
// throttled, so a screen reader is never flooded; every other change updates at once.
import { $, longDate } from './util.js';
import { CAPS, capData } from './monitor.js';

const SLOW = 250;   // ms between spoken updates while playing

export function initReadout(app) {
  const { st, F } = app;
  const tpDate = $('tl-date'), scrub = $('scrubber'), status = $('film-status'), cv = $('film');
  const firstYear = new Date(F.SEGS[0].d0).getUTCFullYear();
  let shownDate = '', lastSlow = 0;

  const monthIndex = (ms) => { const d = new Date(ms); return (d.getUTCFullYear() - firstYear) * 12 + d.getUTCMonth(); };
  function captionFor(id) {
    if (app.byId[id]) return capData(app.byId[id]);
    if (id === 'gap') return { ...CAPS.gap, title: F.fmt(app.headDate) };
    return CAPS[id];
  }
  const filmCaptionId = () => F.capAt(st.t);
  // the one item in front: the selected clip, or what the picture shows at this film time
  function foreground() {
    if (st.mode !== 'film') return app.selected.dataset.title;
    const id = filmCaptionId();
    return id === 'gap' ? 'no activity' : captionFor(id).name;
  }
  function canvasLabel() {
    if (st.playing) return 'Program monitor, playing the timeline';
    if (st.mode !== 'film') return 'Program monitor';
    if (st.ended) return 'Program monitor, end of the timeline: Joan Almonte, Full-stack software engineer';
    return `Program monitor, paused at ${longDate(app.headDate)}: ${foreground()}`;
  }

  function update(force) {
    if (!app.film) return;
    const f = F.fmt(app.headDate);
    if (f !== shownDate) { shownDate = f; tpDate.textContent = f; }
    if (st.mode === 'film') {
      const id = filmCaptionId();
      if (id !== st.cap || id === 'gap') { st.cap = id; app.mon.setCaption(captionFor(id)); }
    }
    const ts = performance.now();
    if (!force && st.playing && ts - lastSlow < SLOW) return;
    lastSlow = ts;
    const text = `${longDate(app.headDate)}: ${foreground()}`;
    const now = String(monthIndex(app.headDate));
    if (scrub.getAttribute('aria-valuenow') !== now) scrub.setAttribute('aria-valuenow', now);
    if (scrub.getAttribute('aria-valuetext') !== text) scrub.setAttribute('aria-valuetext', text);
    const lab = canvasLabel();
    if (cv.getAttribute('aria-label') !== lab) cv.setAttribute('aria-label', lab);
  }
  // spoken line for the status region: while playing only caption changes are announced
  function announce(id) {
    if (st.playing) {
      if (st.ann[id]) return;
      st.ann[id] = 1;
    }
    const d = captionFor(id);
    status.textContent = id === 'gap' ? `${F.fmt(app.headDate)}, no activity` : `${d.name}${d.dates ? `, ${d.dates}` : ''}`;
  }
  // paused, scrubbed, selected or ended: say where we are, once
  function settle() {
    update(true);
    if (st.ended) { status.textContent = 'End of the timeline. Replay is available.'; return; }
    if (st.mode === 'film') announce(filmCaptionId()); else status.textContent = '';
  }
  return { update, settle, announce, monthIndex, foreground, reset: () => { shownDate = ''; st.cap = null; } };
}

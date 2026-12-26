// Entry point. Builds the shared `app` object, wires the modules together and starts them.
//   timeline.js   range, ruler and clips        selection.js  choosing a clip
//   monitor.js    caption, screenshots, footage  player.js     the film: transport, scrubber, frame loop
//   readout.js    date / value text / status     film.js       draws the film (render(t))
//   art.js, nav.js, skills.js, razor.js, color.js: the rest of the page
import { $, $$ } from './util.js';
import { parseDate } from './data.js';
import { Film } from './film.js';
import { initTimeline } from './timeline.js';
import { initMonitor, capData } from './monitor.js';
import { initReadout } from './readout.js';
import { initSelection } from './selection.js';
import { initPlayer } from './player.js';
import { initArt } from './art.js';
import { initBar, initNav } from './nav.js';
import { initSkills } from './skills.js';
import './razor.js';
import './color.js';

document.documentElement.classList.add('js');

function makeApp() {
  const clips = $$('.clip[data-id]');
  return {
    clips, byId: {}, order: [], F: Film, film: null, debug: /[?&]debug\b/.test(location.search),
    tracks: $$('#tl-inner .track'), selected: null, headDate: 0, reserve: false,
    phoneMQ: matchMedia('(max-width: 759px)'), motionMQ: matchMedia('(prefers-reduced-motion: reduce)'),
    st: {
      t: 0, playing: false, dir: 1, speed: 1, mode: 'still', ended: false, last: 0, raf: 0, touched: false, step: 0,
      timer: 0, drag: false, ann: {}, cap: null, act: '', stepMode: false, userPaused: false, autoPaused: false,
      autoFootage: false, fr: { n: 0, sum: 0, max: 0 }
    }
  };
}

// the debug hook (and its frame timer) exist only with ?debug in the URL; the QA uses it
function exposeDebug(app) {
  const { st } = app;
  window.__tl = {
    panes: () => app.film.dbg, seek: (t) => app.pl.seek(t), play: () => app.pl.play(), pause: () => app.pl.pause(true),
    D: Film.D, segs: () => Film.SEGS.map((s) => ({ id: s.id, t0: s.t0, t1: s.t1, lay: s.lay })),
    get: () => ({
      t: st.t, mode: st.mode, playing: st.playing, ended: st.ended, speed: st.speed, dir: st.dir,
      zoom: app.tl.zWant() >= 0.5 ? 'recent' : 'full', z: app.tl.ease(), span: app.tl.view.span, fr: st.fr
    })
  };
}

function boot() {
  const app = makeApp();
  initBar(); initArt(); initNav();
  if (!$('tl-scroll') || !$('playhead')) return;
  app.clips.forEach((c) => { c._s = parseDate(c.dataset.start); c._e = parseDate(c.dataset.end); app.byId[c.dataset.id] = c; });
  app.order = app.clips.slice().sort((a, b) => a._s - b._s);
  app.selected = document.querySelector('.clip.is-selected') || app.clips[0];
  initSkills(app);

  const canFilm = !!($('film') && $('film').getContext && 'IntersectionObserver' in window);
  if (canFilm) {
    const vids = { 'finish-it': $('vid-finish-it'), rankero: $('vid-rankero'), synapse: $('vid-synapse') };
    const posters = {};
    Object.keys(vids).forEach((k) => { posters[k] = `assets/video/${k.replace('-', '')}-poster.webp`; });
    app.film = Film.create($('film'), vids, posters);
  }
  app.tl = initTimeline(app);
  app.mon = initMonitor(app);
  const none = { update() {}, settle() {}, reset() {}, announce() {}, syncUI() {}, exitFilm() {} };
  app.readout = canFilm ? initReadout(app) : none;
  const sel = initSelection(app);
  app.select = sel.select;
  app.pl = canFilm ? initPlayer(app) : none;

  app.tl.init(); app.mon.init(); sel.init();
  if (canFilm) app.pl.init();
  app.mon.fitCap();
  app.headDate = app.selected._s;
  app.st.t = Film.dateToTime(app.headDate);
  app.mon.update(app.selected);
  app.tl.placePlayhead();
  app.readout.settle(); app.pl.syncUI();
  window.addEventListener('resize', () => {
    app.mon.fitCap();
    if (app.st.mode === 'still') app.mon.setCaption(capData(app.selected));
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => { app.tl.layout(); app.mon.fitCap(); app.mon.renderScene(); });
  }
  if (app.debug && canFilm) exposeDebug(app);
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

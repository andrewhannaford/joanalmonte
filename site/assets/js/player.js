// The film's player: transport, scrubber, J K L keys and the frame loop. Time is st.t (seconds of film);
// everything on screen is derived from it by Film.render(t) and the readout.
import { $, $$, clamp } from './util.js';

export function initPlayer(app) {
  const { clips, st, F, motionMQ } = app;
  const monitor = $('monitor'), inner = $('tl-inner'), playhead = $('playhead'), cv = $('film');
  const tpPlay = $('tp-play'), tpLabel = $('tp-label'), transport = $('transport'), scrub = $('scrubber');
  const monPlay = $('mon-play'), monReplay = $('mon-replay'), capLive = $('cap-live');
  const film = app.film;
  const seen = { monitor: true, timeline: true, tab: true };   // what part of the hero is on screen

  /* ---- drawing one frame ---- */
  function frameUI() {
    app.headDate = F.timeToDate(st.t);
    app.tl.placePlayhead();
    app.tl.setActive(app.headDate, true);
    app.readout.update(false);
    if (st.playing) app.readout.announce(F.capAt(st.t));
  }
  function render() {
    if (st.mode !== 'film') return;
    const t0 = app.debug ? performance.now() : 0;
    film.render(st.t, { playing: st.playing && !st.stepMode, dir: st.dir, speed: st.speed, still: motionMQ.matches });
    if (app.debug) {
      const d = performance.now() - t0;
      st.fr.n++; st.fr.sum += d; if (d > st.fr.max) st.fr.max = d;
    }
    frameUI();
  }

  /* ---- the transport's own state ---- */
  function syncUI() {
    const inFilm = st.mode === 'film';
    tpLabel.textContent = st.playing ? 'Pause' : (st.ended ? 'Replay' : 'Play');
    transport.classList.toggle('is-playing', st.playing);
    monPlay.hidden = inFilm || monitor.classList.contains('is-vid') || monitor.classList.contains('is-scene');
    monReplay.hidden = !(inFilm && st.ended && !st.playing);
    const sp = !st.playing || (st.speed === 1 && st.dir === 1) ? '' : `${st.dir < 0 ? 'Reverse ' : ''}${st.speed}x`;
    if ($('tp-speed').textContent !== sp) $('tp-speed').textContent = sp;
  }

  /* ---- entering and leaving the film ---- */
  function enterFilm() {
    if (st.mode === 'film') return;
    st.mode = 'film';
    app.mon.stopFootage();
    monitor.classList.remove('is-scene');
    clips.forEach((x) => { x.classList.remove('is-selected'); x.setAttribute('aria-pressed', 'false'); });
    $$('.item.is-selected').forEach((i) => i.classList.remove('is-selected'));
    monitor.classList.add('is-film'); inner.classList.add('is-film'); playhead.classList.add('is-live'); app.reserve = true;
    film.resize(); film.warm();
    syncUI();
  }
  function exitFilm() {
    app.tl.keepRange();   // leaving the film keeps the range where it is
    st.mode = 'still'; st.ended = false; st.act = ''; st.cap = null;
    stopLoop();
    monitor.classList.remove('is-film'); inner.classList.remove('is-film', 'is-playing'); playhead.classList.remove('is-live');
    app.reserve = false; app.tl.kick();
    clips.forEach((c) => c.classList.remove('is-active'));
    if (app.tl.group) app.tl.group.classList.remove('is-active');
    film.pause();
    app.readout.reset();
  }
  function stopLoop() {
    st.playing = false; st.speed = 1; st.dir = 1;
    cancelAnimationFrame(st.raf); st.raf = 0; clearTimeout(st.timer);
    film.pause();
    capLive.setAttribute('aria-live', 'polite');
    inner.classList.remove('is-playing');
    app.tl.kick();
  }
  function pause(byUser) {
    const was = st.playing;
    if (byUser) st.userPaused = true;
    stopLoop();
    if (st.mode === 'film') { if (was) render(); app.readout.settle(); }
    syncUI();
  }

  /* ---- playing ---- */
  function loop(ts) {
    st.raf = 0;
    if (!st.playing) return;
    const dt = Math.min(0.1, Math.max(0, (ts - st.last) / 1000));
    st.last = ts;
    st.t += st.dir * st.speed * dt;
    if (st.t >= F.D) { st.t = F.D; finish(); return; }
    if (st.dir < 0 && st.t <= 0) { st.t = 0; pause(true); return; }
    app.tl.step(dt);
    render();
    st.raf = requestAnimationFrame(loop);
  }
  function finish() {
    stopLoop(); st.ended = true; render(); app.readout.settle(); syncUI();
  }
  function stepPlay() {   // reduced motion: one still per clip, two seconds each
    if (!st.playing) return;
    st.t = F.STEPS[st.step].t; render(); app.tl.snap();
    if (st.step >= F.STEPS.length - 1) { finish(); return; }
    st.timer = setTimeout(() => { st.step++; stepPlay(); }, 2000);
  }
  function begin(dir, speed) {
    enterFilm();
    app.tl.releaseToFilm();   // the film steers the range again
    st.ended = false; st.playing = true; st.userPaused = false; st.autoPaused = false;
    st.last = performance.now(); st.dir = dir; st.speed = speed;
    capLive.setAttribute('aria-live', 'off'); inner.classList.add('is-playing');
  }
  function play(fromStart) {
    const again = fromStart || st.ended || (st.mode === 'still' && !st.touched);
    if (st.mode === 'film' && st.playing) return;
    if (again) { st.t = 0; st.ann = {}; st.ended = false; st.touched = true; }
    begin(1, st.speed || 1);
    st.stepMode = motionMQ.matches;
    if (st.stepMode) {
      st.step = 0;
      while (st.step < F.STEPS.length - 1 && F.STEPS[st.step].t < st.t - 0.01) st.step++;
      stepPlay();
    } else { render(); st.raf = requestAnimationFrame(loop); }
    syncUI();
  }
  function resumeDir() {   // J (reverse) or L at speed
    const d = st.dir, s = st.speed;
    if (st.ended && d > 0) { play(true); return; }
    enterFilm();
    if (d > 0 && !st.touched) st.t = 0;
    st.touched = true; begin(d, s); st.stepMode = false;
    render(); st.raf = requestAnimationFrame(loop);
  }
  function seek(t, quiet) {
    enterFilm(); stopLoop();
    st.touched = true; st.autoPaused = false; st.t = clamp(t, 0, F.D); st.ended = st.t >= F.D;
    render(); syncUI();
    if (!quiet) app.readout.settle();
  }
  const toggle = () => { if (st.playing) pause(true); else play(); };

  /* ---- scrubber ---- */
  function dateAt(x) {
    const r = scrub.getBoundingClientRect(), f = clamp((x - r.left) / r.width, 0, 1);
    return app.tl.view.start + f * app.tl.view.span;
  }
  function drop() {   // the range settles on release
    if (!st.drag) return;
    st.drag = false; capLive.setAttribute('aria-live', 'polite');
    app.readout.settle(); app.tl.kick();
  }
  function bindScrubber() {
    scrub.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      scrub.focus({ preventScroll: true });
      try { scrub.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ }
      st.drag = true; capLive.setAttribute('aria-live', 'off');
      seek(F.dateToTime(dateAt(e.clientX)), true);
    });
    scrub.addEventListener('pointermove', (e) => { if (st.drag) seek(F.dateToTime(dateAt(e.clientX)), true); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((n) => scrub.addEventListener(n, drop));
    scrub.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key, cur = st.mode === 'film' ? st.t : F.dateToTime(app.headDate);
      let m = 0, t = null;
      if (k === 'ArrowRight' || k === 'ArrowUp') m = 1;
      else if (k === 'ArrowLeft' || k === 'ArrowDown') m = -1;
      else if (k === 'PageUp') m = 12;
      else if (k === 'PageDown') m = -12;
      else if (k === 'Home') t = 0;
      else if (k === 'End') t = F.D;
      else return;
      e.preventDefault();
      if (t === null) {
        const d = new Date(F.timeToDate(cur));
        t = F.dateToTime(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, Math.min(d.getUTCDate(), 28)));
        if (m > 0 && t <= cur) t = Math.min(F.D, cur + 0.001);
      }
      seek(t);
    });
  }

  // J K L: reverse, pause, play; repeated J or L doubles the speed up to 4x. Only while focus is inside the editor.
  function jkl(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const tg = e.target;
    if (tg && tg.closest && tg.closest('input,textarea,select,[contenteditable="true"]')) return;
    const k = (e.key || '').toLowerCase();
    if (k !== 'j' && k !== 'k' && k !== 'l') return;
    e.preventDefault();
    if (k === 'k') { pause(true); return; }
    if (motionMQ.matches) {
      if (k === 'l') play();
      else {
        st.step = Math.max(0, st.step - (st.playing ? 2 : 1)); pause(true); enterFilm();
        st.t = F.STEPS[st.step].t; render(); app.tl.snap(); app.readout.settle();
      }
      return;
    }
    const dir = k === 'l' ? 1 : -1;
    if (st.playing && st.dir === dir) st.speed = Math.min(4, st.speed * 2);
    else {
      stopLoop(); st.dir = dir; st.speed = 1;
      if (dir < 0 && st.mode !== 'film') st.t = F.dateToTime(app.headDate);
      if (dir < 0 && st.t <= 0) { syncUI(); return; }
      resumeDir();
    }
    syncUI();
  }

  /* ---- leaving and returning to the screen ---- */
  // Playback stops when no useful part of the monitor or the timeline is visible (or the tab is hidden) and
  // starts again when it returns, unless the visitor had paused it themselves.
  function checkVisible() {
    const on = (seen.monitor || seen.timeline) && seen.tab;
    if (!on) {
      if (st.playing) { st.autoPaused = true; pause(false); }
      if (app.mon.pauseFootage()) st.autoFootage = true;
    } else {
      if (st.autoPaused && !st.userPaused && st.mode === 'film' && !st.playing) {
        st.autoPaused = false;
        if (st.dir < 0) resumeDir(); else play();
      }
      if (st.autoFootage) { st.autoFootage = false; app.mon.resumeFootage(); }
    }
  }
  function bindVisibility() {
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => { seen[e.target === monitor ? 'monitor' : 'timeline'] = e.isIntersecting && e.intersectionRatio >= 0.08; });
      checkVisible();
    }, { rootMargin: '-60px 0px 0px 0px', threshold: [0, 0.08, 0.5] });
    io.observe(monitor); io.observe($('tl-scroll'));
    document.addEventListener('visibilitychange', () => { seen.tab = !document.hidden; checkVisible(); });
    new ResizeObserver(() => { if (film.resize() && st.mode === 'film') render(); }).observe(monitor.querySelector('.frame'));
    motionMQ.addEventListener && motionMQ.addEventListener('change', () => { if (st.playing) pause(true); });
  }

  function init() {
    transport.hidden = false;
    $('scrubber').setAttribute('aria-valuemax', String(app.readout.monthIndex(F.NOW)));
    film.onNeed = () => { if (st.mode === 'film' && !st.playing) render(); else app.mon.renderScene(); };
    bindScrubber(); bindVisibility();
    tpPlay.addEventListener('click', toggle);
    monPlay.addEventListener('click', () => { play(true); tpPlay.focus({ preventScroll: true }); });
    monReplay.addEventListener('click', () => { play(true); tpPlay.focus({ preventScroll: true }); });
    [tpPlay, monPlay].forEach((b) => {
      ['pointerenter', 'focus', 'touchstart'].forEach((ev) => b.addEventListener(ev, () => film.warm(), { passive: true }));
    });
    monitor.addEventListener('keydown', jkl);
    $('tl-frame').parentNode.addEventListener('keydown', jkl);
    if (window.Theme) window.Theme.on(() => { if (st.mode === 'film' && !st.playing) render(); else app.mon.renderScene(); });
    cv.setAttribute('aria-label', 'Program monitor');
  }

  return { init, play, pause, seek, syncUI, render, exitFilm, enterFilm, toggle };
}

(function () {
  'use strict';
  document.documentElement.classList.add('js');

  var DAY = 86400000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var YEAR = 365.25 * DAY;
  var ZOOMS = {
    full: { start: Date.UTC(2013, 0, 1), end: Date.UTC(2027, 3, 1) },
    recent: { start: Date.UTC(2025, 3, 1), end: Date.UTC(2026, 2, 1) }
  };
  var Z_MANUAL = 3.6;                         // a zoom button is quicker than the film's own easing
  var Z_RATE = 2.2;                           // the timeline's range moves at most this fast (1 = the whole zoom per second)
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function sm(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function eio(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  function parse(s) {
    if (s === 'now') { var n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); }
    var p = s.split('-');
    return Date.UTC(+p[0], +p[1] - 1, +p[2]);
  }

  function init() {
    var scroller = document.getElementById('tl-scroll');
    var inner = document.getElementById('tl-inner');
    var tlFrame = document.getElementById('tl-frame');
    var phoneMQ = window.matchMedia('(max-width: 759px)');
    var motionMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
    var ruler = document.getElementById('tl-ruler');
    var playhead = document.getElementById('playhead');
    if (!scroller || !inner || !ruler || !playhead) return;

    var clips = Array.prototype.slice.call(inner.querySelectorAll('.clip'));
    clips.forEach(function (c) { c._s = parse(c.dataset.start); c._e = parse(c.dataset.end); });
    var order = clips.slice().sort(function (a, b) { return a._s - b._s; });
    var tracks = Array.prototype.slice.call(inner.querySelectorAll('.track'));
    tracks.forEach(function (tr) { tr._clips = Array.prototype.slice.call(tr.querySelectorAll('.clip')); });
    var zoomBtns = Array.prototype.slice.call(document.querySelectorAll('.zoom button'));

    var img = document.getElementById('mon-img');
    var card = document.getElementById('mon-card');
    var monitor = document.getElementById('monitor');
    var el = function (id) { return document.getElementById(id); };
    var colors = { projects: 'projects', experience: 'experience', education: 'education' };

    var zoomKey = 'full', manual = false, zc = 0, tlRaf = 0, tlLast = 0;   // zoomKey: the visitor's range; manual: it beats the film until the next play; zc: the range now (0 = 2013-now, 1 = 2025-26)
    var F = window.Film, headDate = 0;
    var st = { t: 0, playing: false, dir: 1, speed: 1, mode: 'still', ended: false, last: 0, raf: 0, touched: false, step: 0, timer: 0, drag: false, ann: {}, cap: null, fr: { n: 0, sum: 0, max: 0 } };
    var selected = document.querySelector('.clip.is-selected') || clips[0];
    var plotW = 0, labelW = 0, laneH = 0, view = { start: 0, span: 1, end: 1 };

    function laneHeight() { return phoneMQ.matches ? 44 : 40; }

    /* ---- the timeline range. Everything here is a function of the range (start and span); the range is a function of film time. ----
       Ticks, grid lines and clips are created once and only transformed afterwards; the only reads happen in measure(). */
    var ticks = [], grid = el('tl-grid'), reserve = false, FULL = viewOf0();
    function viewOf0() { return { start: ZOOMS.full.start, end: ZOOMS.full.end, span: ZOOMS.full.end - ZOOMS.full.start }; }
    function addTick(t, label, kind, lv) {
      var a = document.createElement('div'), g = document.createElement('div');
      a.className = 'tick'; a.textContent = label; a.style.display = 'none';
      g.className = 'gridline'; g.setAttribute('aria-hidden', 'true'); g.style.display = 'none';
      ruler.appendChild(a); grid.appendChild(g);
      ticks.push({ t: t, k: kind, lv: lv, a: a, g: g, on: false, x: 0 });
    }
    function buildTicks() {
      for (var y = 2013; y <= 2026; y++) addTick(Date.UTC(y, 0, 1), String(y), 'y');
      for (var m = 0; m < 24; m++) {
        var d = new Date(Date.UTC(2025, m, 1)), lbl = MONTHS[d.getUTCMonth()];
        if (m === 3 || d.getUTCMonth() === 0) lbl += ' ' + d.getUTCFullYear();
        addTick(d.getTime(), lbl, 'm', d.getUTCMonth() % 3 ? 2 : 1);
      }
    }
    function textW(n) {
      var r = document.createRange();
      r.selectNodeContents(n);
      return r.getBoundingClientRect().width;
    }
    function measure() {
      var avail = scroller.clientWidth;
      var rs = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
      var total = Math.max(avail, 1100 * Math.max(1, rs));
      inner.style.width = total + 'px';
      labelW = inner.querySelector('.tl-label').getBoundingClientRect().width;
      plotW = total - labelW;
      var maxH = 0;
      clips.forEach(function (c) {
        c.style.display = ''; c.style.width = 'auto'; c.style.height = 'auto'; c.style.paddingLeft = '';
        maxH = Math.max(maxH, Math.ceil(c.offsetHeight));
        c._tw = Math.ceil(Math.max(textW(c.firstChild), textW(c.lastChild)));      // natural width from the text itself
        c._bw = c.offsetWidth - c.clientWidth; c._vis = true; c._cut = null; c._y = null;
      });
      laneH = Math.max(laneHeight(), maxH);                 // lane height follows the tallest clip, so larger text or text spacing never clips a label
      tracks.forEach(function (tr) { tr._h = null; });
    }
    function viewOf(z, o) {
      var a = ZOOMS.full, b = ZOOMS.recent;
      o = o || {}; o.start = lerp(a.start, b.start, z); o.end = lerp(a.end, b.end, z); o.span = o.end - o.start; return o;
    }
    function setView(z) { viewOf(z, view); }
    // x and width of a clip in a given range (the label's own width is the floor)
    function geom(c, v) {
      var x0 = (c._s - v.start) / v.span * plotW, x1 = Math.max(0, x0), x2 = Math.min(plotW, (c._e - v.start) / v.span * plotW), cut = x0 < 0;
      var nat = c._tw + (cut ? 14 : 10) + 10 + c._bw + 2, w = Math.max(x2 - x1 - 2, cut ? 0 : nat);   // a clip running off the left edge may shrink to its true length (its label truncates) rather than push its neighbour down
      if (x1 + w > plotW) w = Math.max(plotW - x1, nat);
      return { vis: c._e > v.start && c._s < v.end, x: x1, w: w, cut: cut, nat: nat };
    }
    // Lanes, left to right: a clip sits one lane below the lowest clip it runs into. Because a clip never skips over a neighbour's lane,
    // moving between lanes (which is animated) can never carry a label across another label.
    function lanesFor(list, key) {
      var done = [];
      list.sort(function (p, q) { return p.g.x - q.g.x; }).forEach(function (o) {
        var lane = 0;
        done.forEach(function (d) { if (d.g.x + d.g.w + 2 > o.g.x) lane = Math.max(lane, d.c[key] + 1); });
        o.c[key] = lane; done.push(o);
      });
    }
    // ruler, grid and clips for the current range. dt is 0 for a snap; tv is the range the zoom is heading for.
    // A clip takes the lower of its lanes in the current and the target range, so labels never run over each other while the range moves.
    function applyView(dt, tv) {
      var px = function (t) { return (t - view.start) / view.span * plotW; };
      var ppy = plotW / (view.span / YEAR), ppm = ppy / 12, ya = 1 - sm((ppy - 200) / 200);   // years fade out as months fade in: quarters first, then every month
      ticks.forEach(function (tk) {
        var x = px(tk.t), al = tk.k === 'y' ? ya : tk.lv === 1 ? sm((ppm - 14) / 16) : sm((ppm - 30) / 14), on = al > 0.02 && x > -1 && x < plotW;
        tk.x = x;
        if (on !== tk.on) { tk.a.style.display = on ? '' : 'none'; tk.g.style.display = on ? '' : 'none'; }
        if (on) {
          var tf = 'translate3d(' + x.toFixed(2) + 'px,0,0)';
          tk.a.style.transform = tf; tk.g.style.transform = tf;
          tk.a.style.opacity = al.toFixed(3); tk.g.style.opacity = al.toFixed(3);
        }
        tk.on = on;
      });
      var chase = dt ? 1 - Math.exp(-dt * 30) : 1, hchase = dt ? 1 - Math.exp(-dt * 14) : 1, moving = false;
      var gap = phoneMQ.matches ? 2 : 4, padY = phoneMQ.matches ? 1 : 6;
      tracks.forEach(function (tr) {
        var now = [], then = [];
        tr._clips.forEach(function (c) {
          var g = geom(c, view);
          if (g.vis !== c._vis) { c._vis = g.vis; c.style.display = g.vis ? '' : 'none'; }
          c._tl = 0;
          if (tv) { var h = geom(c, tv); if (h.vis) then.push({ c: c, g: h }); }
          if (!g.vis) return;
          if (g.cut !== c._cut) { c._cut = g.cut; c.classList.toggle('is-cut-l', g.cut); }
          c._x = g.x; c._w = g.w; c._nat = g.nat; now.push({ c: c, g: g });
        });
        lanesFor(then, '_tl'); lanesFor(now, '_lane');
        var n = 0;
        if (reserve) {                                   // while the film plays the track keeps the height it has in the whole-career range, so the page below never moves
          var all = [];
          tr._clips.forEach(function (c) { var g = geom(c, FULL); if (g.vis) all.push({ c: c, g: g }); });
          lanesFor(all, '_fl'); all.forEach(function (o) { n = Math.max(n, o.c._fl + 1); });
        }
        now.forEach(function (o) {
          var c = o.c, lane = Math.max(c._lane, c._tl), ty = padY + lane * (laneH + gap);
          n = Math.max(n, lane + 1);
          if (c._y === null || ty > c._y) c._y = ty;                     // dropping below a neighbour is instant, rising back up is eased
          else { var d = ty - c._y; c._y = Math.abs(d) < 0.3 ? ty : c._y + d * chase; if (c._y !== ty) moving = true; }
          c.style.transform = 'translate3d(' + c._x.toFixed(2) + 'px,' + c._y.toFixed(2) + 'px,0)';
          if (c._sw !== c._w) { c._sw = c._w; c.style.width = c._w.toFixed(2) + 'px'; }
          if (c._sh !== laneH) { c._sh = laneH; c.style.height = laneH + 'px'; }
        });
        var th = Math.max(n, 1) * (laneH + gap) - gap + padY * 2;
        if (tr._h === null) tr._h = th; else { var dh = th - tr._h; tr._h = Math.abs(dh) < 0.3 ? th : tr._h + dh * hchase; if (tr._h !== th) moving = true; }
        if (tr._sh !== tr._h) { tr._sh = tr._h; tr.style.height = tr._h.toFixed(2) + 'px'; }
      });
      placePlayhead();
      stickyText();
      return moving;
    }
    function layout() {
      measure();
      tracks.forEach(function (tr) { tr._sh = null; });
      clips.forEach(function (c) { c._sw = null; c._sh = null; });
      setView(ease(zc)); applyView(0);
      fitCap(); edge();
    }
    function ease(z) { return eio(clamp(z, 0, 1)); }
    // where the range wants to be: steered by the film while it plays or is scrubbed, else by the visitor's zoom choice
    function zWant() { return st.mode === 'film' && !manual && F ? F.zoomAt(st.t) : (zoomKey === 'recent' ? 1 : 0); }
    function syncZoomBtns() {
      var key = zWant() >= 0.5 ? 'recent' : 'full';
      zoomBtns.forEach(function (b) { var on = b.dataset.zoom === key ? 'true' : 'false'; if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on); });
    }
    // one step of the range: slew toward what it wants (frozen while the visitor drags the scrubber), then position everything
    function tlStep(dt) {
      if (st.drag) return false;
      var want = zWant(), d = want - zc, m = motionMQ.matches ? 9 : (st.mode === 'film' && !manual ? Z_RATE : Z_MANUAL) * dt, was = zc;
      zc = Math.abs(d) <= m ? want : zc + (d > 0 ? m : -m);
      var moved = zc !== was;
      if (moved) { setView(ease(zc)); playhead.classList.add('is-zooming'); }
      var busy = applyView(dt, viewOf(ease(want))) || zc !== want;
      if (moved && st.mode === 'film' && scroller.scrollWidth > scroller.clientWidth) follow(0, true);   // keep the playhead where it is on screen while the range moves
      if (!busy) playhead.classList.remove('is-zooming');
      syncZoomBtns();
      return busy;
    }
    function tlLoop(ts) {
      tlRaf = 0;
      if (st.playing) return;                            // the film's own frame loop steps the range
      var dt = Math.min(0.1, Math.max(0, (ts - tlLast) / 1000)); tlLast = ts;
      if (tlStep(dt)) tlRaf = requestAnimationFrame(tlLoop);
    }
    function kickView() { if (tlRaf || st.playing) return; tlLast = performance.now(); tlRaf = requestAnimationFrame(tlLoop); }
    function snapView() { zc = zWant(); setView(ease(zc)); applyView(0); syncZoomBtns(); }

    // Captions are plain data so the film can show ones that belong to no single clip (UPS and GA together, the closing title).
    var CAPS = {
      end: { title: 'Joan Almonte', dates: '2013 to now', line: 'Full-stack software engineer', href: '#contact', name: 'Joan Almonte', img: true },
      split: { title: 'UPS Supply Chain Solutions and General Assembly', dates: '', line: '', href: '#experience', name: 'UPS Supply Chain Solutions and General Assembly', img: true }
    };
    function capData(c) { var d = c.dataset; return { title: d.title, dates: d.dates, line: d.line, href: d.href, name: d.title, img: !!d.img }; }
    // Keep the monitor the same height for every caption: measure each in a hidden copy (so the live region is
    // never touched) and reserve the tallest.
    function captionFor(root, d) {
      root.querySelector('.js-title').textContent = d.title;
      root.querySelector('.js-dates').textContent = d.dates;
      root.querySelector('.js-line').textContent = d.line;
      root.querySelector('.js-dates').classList.toggle('vh', !d.img);
      root.querySelector('.js-line').classList.toggle('vh', !d.img);
    }
    function fitCap() {
      var cap = el('cap'), probe = cap.cloneNode(true);
      Array.prototype.forEach.call(probe.querySelectorAll('[id]'), function (n) { n.removeAttribute('id'); });
      Array.prototype.forEach.call(probe.querySelectorAll('[aria-live]'), function (n) { n.removeAttribute('aria-live'); n.removeAttribute('aria-atomic'); });
      probe.removeAttribute('id');
      probe.setAttribute('aria-hidden', 'true');
      probe.style.cssText = 'position:absolute;left:0;right:0;top:0;visibility:hidden;pointer-events:none;min-height:0';
      cap.parentNode.appendChild(probe);
      var max = 0, maxCard = 0;
      var wasCard = monitor.classList.contains('is-card');
      monitor.classList.remove('is-card');
      monitor.style.height = '';
      probe.style.width = cap.getBoundingClientRect().width + 'px';
      clips.map(capData).concat([CAPS.end, CAPS.split]).forEach(function (d) {
        captionFor(probe, d);
        var ph = Math.ceil(probe.getBoundingClientRect().height);
        if (d.img) max = Math.max(max, ph); else maxCard = Math.max(maxCard, ph);
      });
      cap.parentNode.removeChild(probe);
      monitor.style.setProperty('--cap-min', max + 'px');
      // fixed total height: 16:10 image area plus the tallest caption, so card clips fill the same box
      monitor.style.height = '';
      // a card clip needs its text to fit too (larger text sizes): the frame is the taller of 16:10 and the tallest card
      var frame = monitor.querySelector('.frame'), cp = card.cloneNode(true), cardH = 0;
      Array.prototype.forEach.call(cp.querySelectorAll('[id]'), function (n) { n.removeAttribute('id'); });
      cp.hidden = false;
      cp.setAttribute('aria-hidden', 'true');
      cp.style.cssText = 'position:absolute;left:0;right:0;top:0;bottom:auto;height:auto;visibility:hidden;pointer-events:none';
      frame.appendChild(cp);
      clips.forEach(function (c) {
        if (c.dataset.img) return;
        cp.querySelector('.card-title').textContent = c.dataset.title;
        cp.querySelector('.card-sub').textContent = c.dataset.sub || '';
        cp.querySelector('.card-dates').textContent = c.dataset.dates;
        cp.querySelector('.card-line').textContent = c.dataset.line;
        cardH = Math.max(cardH, Math.ceil(cp.getBoundingClientRect().height));
      });
      frame.removeChild(cp);
      // total = the taller of (16:10 picture + tallest project caption) and (tallest card + tallest card caption)
      var total = Math.max(frame.getBoundingClientRect().height + max, cardH + maxCard);
      monitor.style.height = Math.round((total + 2) * 100) / 100 + 'px';
      monitor.classList.toggle('is-card', wasCard);
    }

    function headX() {
      if (st.mode === 'film') return Math.max(0, Math.min(plotW, (headDate - view.start) / view.span * plotW));
      return selected && selected.style.display !== 'none' ? selected._x : null;
    }
    function placePlayhead() {
      var x = headX();
      if (x === null) return;
      playhead.style.transform = 'translate3d(' + (labelW + x) + 'px,0,0)';
    }

    function reveal() {
      var left = labelW + selected._x;
      var right = left + selected._w;
      var vis0 = scroller.scrollLeft + labelW, vis1 = scroller.scrollLeft + scroller.clientWidth;
      if (left < vis0) scroller.scrollLeft = Math.max(0, left - labelW - 12);
      else if (right > vis1) scroller.scrollLeft = phoneMQ.matches ? Math.max(0, left - labelW - 12) : right - scroller.clientWidth + 12;
      stickyText();
      edge();
    }

    function updateMonitor(c, footage) {
      var d = c.dataset;
      stopFootage();
      setCaption(capData(c));
      if (d.img) {
        img.setAttribute('srcset', 'assets/img/' + d.img + '-800.webp 800w, assets/img/' + d.img + '-1600.webp 1600w');
        img.setAttribute('src', 'assets/img/' + d.img + '-800.webp');
        img.setAttribute('alt', d.alt || d.title);
        img.hidden = false;
        card.hidden = true;
        monitor.classList.remove('is-card');
        if (footage) showFootage(c);
      } else {
        el('card-title').textContent = d.title;
        el('card-sub').textContent = d.sub || '';
        el('card-dates').textContent = d.dates;
        el('card-line').textContent = d.line;
        var tk = colors[c.closest('.track').dataset.track];
        card.style.setProperty('--card-color', 'var(--c-' + tk + ')'); card.style.setProperty('--card-text', 'var(--c-' + tk + '-t)');
        img.hidden = true;
        card.hidden = false;
        monitor.classList.add('is-card');
      }
    }

    // the matching clip lower on the page carries the same selection ring
    function markItem(c) {
      Array.prototype.forEach.call(document.querySelectorAll('.item.is-selected'), function (i) { i.classList.remove('is-selected'); });
      var t = c.dataset.href ? document.querySelector(c.dataset.href) : null;
      if (t) t.classList.add('is-selected');
    }

    // After a tap or key press, bring the monitor back under the sticky bar when it is (partly) out of view,
    // but never at the cost of moving the chosen clip out of view.
    function showMonitor(c, byKey) {
      var bar = document.querySelector('.topbar');
      var top = bar ? bar.getBoundingClientRect().bottom : 0;
      var vh = window.innerHeight;
      var m = monitor.getBoundingClientRect();
      if (m.top >= top - 0.5 && m.bottom <= vh + 0.5) return;
      var cr = c.getBoundingClientRect();
      var delta = m.top - top - 6;
      delta = Math.max(delta, cr.bottom + 4 - vh);
      if (Math.abs(delta) < 2) return;
      if (byKey && (cr.top - delta < top || cr.bottom - delta > vh)) return;
      var y = Math.max(0, window.pageYOffset + delta);
      if (motionMQ.matches) window.scrollTo(0, y);
      else window.scrollTo({ top: y, left: 0, behavior: 'smooth' });
    }

    function select(c, opts) {
      opts = opts || {};
      if (c.style.display === 'none') return;
      if (opts.user) document.documentElement.classList.add('picked');
      clips.forEach(function (x) { x.classList.remove('is-selected'); x.setAttribute('aria-pressed', 'false'); });
      c.classList.add('is-selected');
      c.setAttribute('aria-pressed', 'true');
      selected = c;
      if (st.mode === 'film') exitFilm();
      st.t = F ? F.dateToTime(c._s) : 0;
      if (opts.user) st.touched = true;
      headDate = c._s;
      updateMonitor(c, !!opts.user);
      markItem(c);
      placePlayhead();
      syncAria();
      syncUI();
      reveal();
      if (opts.focus) c.focus({ preventScroll: true });
      if (opts.user) showMonitor(c, !!opts.focus);
    }

    // the zoom buttons are the visitor's choice: it wins over the film until the next play
    function setZoom(key) {
      zoomKey = key; manual = true;
      var z = ZOOMS[key];
      if (st.mode !== 'film' && !(selected._e > z.start && selected._s < z.end)) {
        var vis = order.filter(function (c) { return c._e > z.start && c._s < z.end; }), best = vis[0];
        vis.forEach(function (c) { if (Math.abs(c._s - selected._s) < Math.abs(best._s - selected._s)) best = c; });
        scroller.scrollLeft = 0; snapView(); select(best); return;
      }
      if (st.mode === 'film') scroller.scrollLeft = Math.min(scroller.scrollLeft, Math.max(0, scroller.scrollWidth - scroller.clientWidth));
      syncZoomBtns(); kickView();
    }

    /* ---- the film: transport, scrubber and playback. Time is st.t (seconds of film); everything on screen is derived from it. ---- */
    var FULLM = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var cv = el('film'), vids = {}, posters = {}, vfile = { 'finish-it': 'finishit', rankero: 'rankero', synapse: 'synapse' };
    var tpPlay = el('tp-play'), tpLabel = el('tp-label'), tpDate = el('tl-date'), transport = el('transport'), scrub = el('scrubber');
    var monPlay = el('mon-play'), monReplay = el('mon-replay'), vt = el('vid-toggle'), vtText = el('vid-toggle-t'), status = el('film-status'), capLive = el('cap-live');
    var film = null, byId = {}, inView = true, lastDate = '', MAXM = 0, PRI = { projects: 0, education: 1, experience: 2 };
    clips.forEach(function (c) { byId[c.dataset.id] = c; });
    Object.keys(vfile).forEach(function (k) { vids[k] = el('vid-' + k); posters[k] = 'assets/video/' + vfile[k] + '-poster.webp'; });

    function fullDate(ms) { var d = new Date(ms); return FULLM[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }
    function monthIndex(ms) { var d = new Date(ms); return (d.getUTCFullYear() - 2013) * 12 + d.getUTCMonth(); }
    function names(ms) {
      var a = clips.filter(function (c) { return c._s <= ms && ms <= c._e; }).sort(function (x, y) { return PRI[x.closest('.track').dataset.track] - PRI[y.closest('.track').dataset.track]; });
      return a.length ? a.map(function (c) { return c.dataset.title; }).join(', ') : 'no activity';
    }
    function syncAria() {
      scrub.setAttribute('aria-valuenow', String(monthIndex(headDate)));
      scrub.setAttribute('aria-valuetext', fullDate(headDate) + ': ' + names(headDate));
    }
    function setCanvasLabel() {
      if (!film) return;
      var txt = 'Program monitor, playing the timeline';
      if (!st.playing) {
        txt = st.ended ? 'Program monitor, end of the timeline: Joan Almonte, Full-stack software engineer'
          : 'Program monitor, paused at ' + fullDate(headDate) + ': ' + names(headDate);
      }
      cv.setAttribute('aria-label', txt);
    }
    function setCaption(d) {
      captionFor(el('cap'), d);
      el('cap-link').setAttribute('href', d.href);
      el('cap-link-vh').textContent = ' about ' + d.name;
    }
    function syncUI() {
      if (!film) return;
      var inFilm = st.mode === 'film';
      tpLabel.textContent = st.playing ? 'Pause' : (st.ended ? 'Replay' : 'Play');
      transport.classList.toggle('is-playing', st.playing);
      monPlay.hidden = inFilm || monitor.classList.contains('is-vid') || monitor.classList.contains('is-card');
      monReplay.hidden = !(inFilm && st.ended && !st.playing);
      var sp = !st.playing || (st.speed === 1 && st.dir === 1) ? '' : (st.dir < 0 ? 'Reverse ' : '') + st.speed + 'x';
      if (el('tp-speed').textContent !== sp) el('tp-speed').textContent = sp;
    }
    function setActive(ms, on) {
      var key = '';
      clips.forEach(function (c) { c._on = on && c._s <= ms && ms <= c._e; if (c._on) key += c.dataset.id; });
      if (key === st.act) return;
      st.act = key;
      clips.forEach(function (c) { c.classList.toggle('is-active', !!c._on); });
    }
    function frameUI() {
      headDate = F.timeToDate(st.t);
      placePlayhead();
      var f = F.fmt(headDate);
      if (f !== lastDate) { lastDate = f; tpDate.textContent = f; }
      setActive(headDate, true);
      var id = F.capAt(st.t), d = id && (byId[id] ? capData(byId[id]) : CAPS[id]);
      if (d && id !== st.cap) { st.cap = id; setCaption(d); }
      if (d && st.playing && !st.ann[id]) { st.ann[id] = 1; status.textContent = d.name + (d.dates ? ', ' + d.dates : ''); }
    }
    function render() {
      if (!film || st.mode !== 'film') return;
      var t0 = performance.now();
      film.render(st.t, { playing: st.playing && !st.stepMode, dir: st.dir, speed: st.speed, still: motionMQ.matches });
      var d = performance.now() - t0;
      st.fr.n++; st.fr.sum += d; if (d > st.fr.max) st.fr.max = d;
      frameUI();
    }

    function enterFilm() {
      if (st.mode === 'film') return;
      st.mode = 'film';
      stopFootage();
      clips.forEach(function (x) { x.classList.remove('is-selected'); x.setAttribute('aria-pressed', 'false'); });
      Array.prototype.forEach.call(document.querySelectorAll('.item.is-selected'), function (i) { i.classList.remove('is-selected'); });
      monitor.classList.add('is-film'); inner.classList.add('is-film'); playhead.classList.add('is-live'); reserve = true;
      film.resize(); film.warm();
      syncUI();
    }
    function exitFilm() {
      zoomKey = zWant() >= 0.5 ? 'recent' : 'full'; manual = true;     // leaving the film keeps the range where it is
      st.mode = 'still'; st.ended = false; st.act = ''; st.cap = null;
      stopLoop();
      monitor.classList.remove('is-film'); inner.classList.remove('is-film', 'is-playing'); playhead.classList.remove('is-live'); reserve = false; kickView();
      clips.forEach(function (c) { c.classList.remove('is-active'); });
      if (film) film.pause();
      lastDate = ''; tpDate.textContent = F.fmt(headDate);
    }
    function stopLoop() {
      st.playing = false; st.speed = 1; st.dir = 1;
      cancelAnimationFrame(st.raf); st.raf = 0; clearTimeout(st.timer);
      if (film) film.pause();
      capLive.setAttribute('aria-live', 'polite');
      inner.classList.remove('is-playing');
      kickView();
    }
    function pause() {
      if (!film) return;
      var was = st.playing;
      stopLoop();
      if (st.mode === 'film') { if (was) render(); setCanvasLabel(); syncAria(); }
      syncUI();
    }
    function ensureVisible(snap) {
      var max = scroller.scrollWidth - scroller.clientWidth;
      if (max <= 0) return;
      var vw = scroller.clientWidth - labelW, rel = labelW + headX() - scroller.scrollLeft - labelW;
      if (!snap && rel > vw * 0.12 && rel < vw * 0.7) return;
      scroller.scrollLeft = Math.max(0, Math.min(max, labelW + headX() - labelW - vw * 0.3));
    }
    function follow(dt, snap) {
      var max = scroller.scrollWidth - scroller.clientWidth;
      if (max <= 0) return;
      var vw = scroller.clientWidth - labelW, rel = headX() - scroller.scrollLeft;
      if (!snap && rel > vw * 0.12 && rel < vw * 0.62) return;
      var want = Math.max(0, Math.min(max, headX() - vw * 0.3));
      scroller.scrollLeft = snap ? want : scroller.scrollLeft + (want - scroller.scrollLeft) * Math.min(1, dt * 5);
    }
    function loop(ts) {
      st.raf = 0;
      if (!st.playing) return;
      var dt = Math.min(0.1, Math.max(0, (ts - st.last) / 1000));
      st.last = ts;
      st.t += st.dir * st.speed * dt;
      if (st.t >= F.D) { st.t = F.D; finish(); return; }
      if (st.dir < 0 && st.t <= 0) { st.t = 0; pause(); return; }
      tlStep(dt);
      render();
      follow(dt);
      st.raf = requestAnimationFrame(loop);
    }
    function finish() {
      stopLoop(); st.ended = true; render(); follow(0, true); syncUI(); setCanvasLabel(); syncAria();
      status.textContent = 'End of the timeline. Replay is available.';
    }
    function stepPlay() {
      if (!st.playing) return;
      var s = F.STEPS[st.step];
      st.t = s.t; render(); snapView(); ensureVisible(true);
      if (st.step >= F.STEPS.length - 1) { finish(); return; }
      st.timer = setTimeout(function () { st.step++; stepPlay(); }, 2000);
    }
    function play(fromStart) {
      if (!film) return;
      var again = fromStart || st.ended || (st.mode === 'still' && !st.touched);
      if (st.mode === 'film' && st.playing) return;
      if (again) { st.t = 0; st.ann = {}; st.ended = false; st.touched = true; }
      enterFilm();
      manual = false;                                    // the film steers the range again
      st.ended = false; st.playing = true; st.last = performance.now(); st.speed = st.speed || 1;
      capLive.setAttribute('aria-live', 'off'); inner.classList.add('is-playing');
      cv.setAttribute('aria-label', 'Program monitor, playing the timeline');
      st.stepMode = motionMQ.matches;
      if (st.stepMode) {
        st.step = 0;
        while (st.step < F.STEPS.length - 1 && F.STEPS[st.step].t < st.t - 0.01) st.step++;
        stepPlay();
      } else { render(); st.raf = requestAnimationFrame(loop); }
      follow(0, true); syncUI();
    }
    function seek(t, keepFocusLive) {
      if (!film) return;
      enterFilm(); stopLoop();
      st.touched = true; st.t = Math.max(0, Math.min(F.D, t)); st.ended = st.t >= F.D;
      render(); ensureVisible(false); syncUI();
      if (!keepFocusLive) { setCanvasLabel(); syncAria(); }
    }
    function toggle() { if (st.playing) pause(); else play(); }

    function dateAt(x) {
      var r = scrub.getBoundingClientRect(), f = Math.max(0, Math.min(1, (x - r.left) / r.width));
      return view.start + f * view.span;
    }
    scrub.addEventListener('pointerdown', function (e) {
      if (!film || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      scrub.focus({ preventScroll: true });
      try { scrub.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ }
      st.drag = true; capLive.setAttribute('aria-live', 'off');
      seek(F.dateToTime(dateAt(e.clientX)), true);
    });
    scrub.addEventListener('pointermove', function (e) { if (st.drag) seek(F.dateToTime(dateAt(e.clientX)), true); });
    function drop() { if (!st.drag) return; st.drag = false; capLive.setAttribute('aria-live', 'polite'); setCanvasLabel(); syncAria(); kickView(); }   // the range settles on release
    scrub.addEventListener('pointerup', drop);
    scrub.addEventListener('pointercancel', drop);
    scrub.addEventListener('lostpointercapture', drop);
    scrub.addEventListener('keydown', function (e) {
      if (!film || e.ctrlKey || e.metaKey || e.altKey) return;
      var k = e.key, cur = st.mode === 'film' ? st.t : F.dateToTime(headDate), m = 0, t = null;
      if (k === 'ArrowRight' || k === 'ArrowUp') m = 1;
      else if (k === 'ArrowLeft' || k === 'ArrowDown') m = -1;
      else if (k === 'PageUp') m = 12;
      else if (k === 'PageDown') m = -12;
      else if (k === 'Home') t = 0;
      else if (k === 'End') t = F.D;
      else return;
      e.preventDefault();
      if (t === null) { var d = new Date(F.timeToDate(cur)); t = F.dateToTime(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, Math.min(d.getUTCDate(), 28))); if (m > 0 && t <= cur) t = Math.min(F.D, cur + 0.001); }
      seek(t);
    });
    tpPlay.addEventListener('click', toggle);
    monPlay.addEventListener('click', function () { play(true); tpPlay.focus({ preventScroll: true }); });
    monReplay.addEventListener('click', function () { play(true); tpPlay.focus({ preventScroll: true }); });
    [tpPlay, monPlay].forEach(function (b) {
      ['pointerenter', 'focus', 'touchstart'].forEach(function (ev) { b.addEventListener(ev, function () { if (film) film.warm(); }, { passive: true }); });
    });

    // J K L: reverse, pause, play; repeated J or L doubles the speed up to 4x. Only while focus is inside the editor.
    function jkl(e) {
      if (!film || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      var tg = e.target;
      if (tg && tg.closest && tg.closest('input,textarea,select,[contenteditable="true"]')) return;
      var k = (e.key || '').toLowerCase();
      if (k !== 'j' && k !== 'k' && k !== 'l') return;
      e.preventDefault();
      if (k === 'k') { pause(); return; }
      if (motionMQ.matches) {
        if (k === 'l') play();
        else { st.step = Math.max(0, st.step - (st.playing ? 2 : 1)); pause(); enterFilm(); st.t = F.STEPS[st.step].t; render(); snapView(); syncAria(); setCanvasLabel(); }
        return;
      }
      var dir = k === 'l' ? 1 : -1;
      if (st.playing && st.dir === dir) st.speed = Math.min(4, st.speed * 2);
      else {
        stopLoop(); st.dir = dir; st.speed = 1;
        if (dir < 0 && st.mode !== 'film') st.t = F.dateToTime(headDate);
        if (dir < 0 && st.t <= 0) { syncUI(); return; }
        resume();
      }
      syncUI();
    }
    function resume() {
      var d = st.dir, s = st.speed;
      if (st.ended && d > 0) { play(true); return; }
      st.ended = false; enterFilm();
      if (d > 0 && !st.touched) st.t = 0;
      st.touched = true; st.dir = d; st.speed = s; st.playing = true; st.last = performance.now(); st.stepMode = false;
      capLive.setAttribute('aria-live', 'off'); inner.classList.add('is-playing');
      cv.setAttribute('aria-label', 'Program monitor, playing the timeline');
      render(); st.raf = requestAnimationFrame(loop);
    }
    monitor.addEventListener('keydown', jkl);
    tlFrame.parentNode.addEventListener('keydown', jkl);

    // footage of the selected project, played in the monitor
    function syncVt() {
      var v = vids[(selected && selected.dataset.id) || ''];
      var on = v && !v.paused && !v.ended;
      vt.classList.toggle('is-playing', !!on);
      vtText.textContent = on ? 'Pause footage' : 'Play footage';
    }
    function stopFootage() {
      monitor.classList.remove('is-vid');
      Object.keys(vids).forEach(function (k) { vids[k].classList.remove('on'); if (!vids[k].paused) vids[k].pause(); });
      vt.hidden = true;
    }
    function showFootage(c) {
      var v = vids[c.dataset.id];
      if (!v || !film) return;
      monitor.classList.add('is-vid'); v.classList.add('on'); vt.hidden = false;
      v.preload = 'auto';
      if (!motionMQ.matches) { var p = v.play(); if (p && p.catch) p.catch(syncVt); }
      syncVt(); syncUI();
    }
    Object.keys(vids).forEach(function (k) {
      var v = vids[k];
      ['play', 'pause'].forEach(function (e) { v.addEventListener(e, function () { if (monitor.classList.contains('is-vid')) syncVt(); }); });
      var srcs = v.querySelectorAll('source');
      if (srcs.length) srcs[srcs.length - 1].addEventListener('error', function () { if (monitor.classList.contains('is-vid')) { stopFootage(); syncUI(); } });
    });
    vt.addEventListener('click', function () {
      var v = vids[selected.dataset.id];
      if (!v) return;
      if (v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () { }); } else v.pause();
    });

    if (F && cv && cv.getContext && 'IntersectionObserver' in window) {
      film = F.create(cv, vids, posters);
      film.onNeed = function () { if (st.mode === 'film' && !st.playing) render(); };
      transport.hidden = false;
      MAXM = monthIndex(F.NOW);
      scrub.setAttribute('aria-valuemax', String(MAXM));
      new IntersectionObserver(function (es) {
        inView = es[es.length - 1].isIntersecting;
        if (!inView) { pause(); stopFootagePlayback(); }
      }, { rootMargin: '-60px 0px 0px 0px' }).observe(monitor);
      document.addEventListener('visibilitychange', function () { if (document.hidden) { pause(); stopFootagePlayback(); } });
      new ResizeObserver(function () { if (film.resize() && st.mode === 'film') render(); }).observe(el('monitor').querySelector('.frame'));
      motionMQ.addEventListener && motionMQ.addEventListener('change', function () { if (st.playing) { pause(); } });
      window.__tl = {
        panes: function () { return film.dbg; }, seek: function (t) { seek(t); }, play: function () { play(); }, pause: pause, D: F.D,
        get: function () { return { t: st.t, mode: st.mode, playing: st.playing, ended: st.ended, speed: st.speed, dir: st.dir, zoom: zWant() >= 0.5 ? 'recent' : 'full', z: ease(zc), span: view.span, fr: st.fr }; }
      };
    }
    if (window.Theme) window.Theme.on(function () { if (film && st.mode === 'film' && !st.playing) render(); });
    function stopFootagePlayback() { Object.keys(vids).forEach(function (k) { if (!vids[k].paused) vids[k].pause(); }); syncVt(); }

    clips.forEach(function (c) {
      c.addEventListener('click', function () { select(c, { user: true }); });
    });
    zoomBtns.forEach(function (b) { b.addEventListener('click', function () { setZoom(b.dataset.zoom); }); });

    inner.addEventListener('keydown', function (e) {
      var c = e.target.closest ? e.target.closest('.clip') : null;
      if (!c) return;
      var vis = order.filter(function (x) { return x.style.display !== 'none'; });
      var i = vis.indexOf(c), n = null;
      if (e.key === 'ArrowRight') n = vis[Math.min(i + 1, vis.length - 1)];
      else if (e.key === 'ArrowLeft') n = vis[Math.max(i - 1, 0)];
      else if (e.key === 'Home') n = vis[0];
      else if (e.key === 'End') n = vis[vis.length - 1];
      if (n) { e.preventDefault(); select(n, { focus: true, user: true }); }
    });

    // a soft edge on the right while the timeline has more to scroll
    function edge() {
      if (!tlFrame) return;
      tlFrame.classList.toggle('more', scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2);
    }

    function stickyText() {
      var sl = scroller.scrollLeft;
      // ruler text that would sit partly under the sticky label column is hidden instead of cut
      ticks.forEach(function (tk) { tk.a.classList.toggle('is-covered', tk.on && tk.x + 7 < sl + 2); });
      clips.forEach(function (c) {
        if (c.style.display === 'none') return;
        var hidden = Math.max(0, Math.min(sl - c._x, c._w - c._nat));
        c.style.paddingLeft = (hidden + (c.classList.contains('is-cut-l') ? 14 : 10)) + 'px';
      });
    }
    var sraf = 0;
    scroller.addEventListener('scroll', function () {
      cancelAnimationFrame(sraf); sraf = requestAnimationFrame(function () { stickyText(); edge(); });
    });

    var raf = 0, lastW = scroller.clientWidth;
    window.addEventListener('resize', function () {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        lastW = scroller.clientWidth; layout();
      });
    });

    // reserve the width of the Details link so the dates never run under it, at any text size
    if (window.ResizeObserver) {
      new ResizeObserver(function () {
        monitor.style.setProperty('--dw', el('cap-link').getBoundingClientRect().width + 'px');
      }).observe(el('cap-link'));
    }

    var def = (document.documentElement.dataset.defaultZoom) || (phoneMQ.matches ? 'recent' : 'full');
    zoomKey = def; zc = def === 'recent' ? 1 : 0;
    buildTicks();
    layout(); syncZoomBtns();
    reveal();
    markItem(selected);
    updateMonitor(selected);
    headDate = selected._s; st.t = F ? F.dateToTime(headDate) : 0;
    syncAria(); syncUI();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { layout(); reveal(); render(); });
  }

  // The artwork bands: a copy of the timeline playhead travels across each band as it scrolls through the
  // viewport (0 as it enters at the bottom, 1 as it leaves at the top). Left of it the art is at full strength,
  // right of it dimmed. Only transforms are written; reduced motion or no JS leaves the art plain.
  function initArt() {
    var bands = Array.prototype.slice.call(document.querySelectorAll('[data-art]')).map(function (b) {
      return { b: b, stage: b.querySelector('.art-stage'), dim: Array.prototype.slice.call(b.querySelectorAll('.art-dim')), head: b.querySelector('.art-head'), x: -1 };
    });
    if (!bands.length) return;
    var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    var pending = false;

    function frame() {
      pending = false;
      if (mq.matches) return;
      var vh = window.innerHeight;
      bands.forEach(function (o) {
        var r = o.stage.getBoundingClientRect();
        var p = (vh - r.top) / (vh + r.height);
        p = p < 0 ? 0 : p > 1 ? 1 : p;
        var x = Math.round(p * r.width * 2) / 2;
        if (x === o.x) return;
        o.x = x;
        var t = 'translate3d(' + x + 'px,0,0)';
        o.dim.forEach(function (d) { d.style.transform = t; });
        o.head.style.transform = t;
      });
    }
    function request() {
      if (pending) return;
      pending = true;
      requestAnimationFrame(frame);
    }
    function apply() {
      bands.forEach(function (o) { o.b.classList.toggle('is-live', !mq.matches); o.x = -1; });
      if (!mq.matches) frame();
    }
    window.addEventListener('scroll', request, { passive: true });
    window.addEventListener('resize', request, { passive: true });
    if (mq.addEventListener) mq.addEventListener('change', apply);
    apply();
  }

  // The sticky bar can wrap on narrow screens; scroll-padding follows its real height so focus is never hidden under it.
  function initBar() {
    var bar = document.querySelector('.topbar');
    if (!bar) return;
    function set() { document.documentElement.style.setProperty('--bar', Math.ceil(bar.getBoundingClientRect().height) + 'px'); }
    set();
    if (window.ResizeObserver) new ResizeObserver(set).observe(bar);
    else window.addEventListener('resize', set);
  }

  // Mark the section in view in the nav (aria-current plus an underline). A thin band at 40% of the viewport
  // decides; the footer in view means the last section.
  function initNav() {
    if (!('IntersectionObserver' in window)) return;
    var links = Array.prototype.slice.call(document.querySelectorAll('.topbar nav a[href^="#"]'));
    var secs = links.map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
    var foot = document.querySelector('.foot');
    var inBand = {}, footIn = false;
    function show() {
      var cur = -1;
      secs.forEach(function (sec, i) { if (sec && inBand[sec.id] && cur < 0) cur = i; });
      if (footIn) cur = links.length - 1;
      links.forEach(function (a, i) {
        if (i === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      });
    }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { inBand[e.target.id] = e.isIntersecting; });
      show();
    }, { rootMargin: '-40% 0px -59% 0px' });
    secs.forEach(function (sec) { if (sec) io.observe(sec); });
    if (foot) {
      new IntersectionObserver(function (es) { footIn = es[es.length - 1].isIntersecting; show(); }).observe(foot);
    }
  }

  function boot() { initBar(); init(); initArt(); initNav(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();

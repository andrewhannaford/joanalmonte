(function () {
  'use strict';
  document.documentElement.classList.add('js');

  var DAY = 86400000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var ZOOMS = {
    full: { start: Date.UTC(2013, 0, 1), end: Date.UTC(2027, 3, 1), minWidth: 1100, phone: 1100 },
    recent: { start: Date.UTC(2025, 3, 1), end: Date.UTC(2026, 2, 1), minWidth: 1000, phone: 820 }
  };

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
    var zoomBtns = Array.prototype.slice.call(document.querySelectorAll('.zoom button'));

    var img = document.getElementById('mon-img');
    var card = document.getElementById('mon-card');
    var monitor = document.getElementById('monitor');
    var el = function (id) { return document.getElementById(id); };
    var colors = { projects: 'var(--c-projects)', experience: 'var(--c-experience)', education: 'var(--c-education)' };

    var zoomKey = 'full';
    var selected = document.querySelector('.clip.is-selected') || clips[0];
    var plotW = 0, labelW = 0;

    function textW(n) {
      var r = document.createRange();
      r.selectNodeContents(n);
      return r.getBoundingClientRect().width;
    }
    function laneHeight() { return phoneMQ.matches ? 44 : 40; }

    function layout() {
      var z = ZOOMS[zoomKey];
      var avail = scroller.clientWidth;
      var rs = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
      var total = Math.max(avail, (phoneMQ.matches ? z.phone : z.minWidth) * Math.max(1, rs));
      inner.style.width = total + 'px';
      labelW = inner.querySelector('.tl-label').getBoundingClientRect().width;
      plotW = total - labelW;
      var span = z.end - z.start;
      var px = function (t) { return (t - z.start) / span * plotW; };
      var gap = phoneMQ.matches ? 2 : 4, padY = phoneMQ.matches ? 2 : 6;

      // ruler and grid
      ruler.textContent = '';
      Array.prototype.forEach.call(inner.querySelectorAll('.gridline'), function (g) { g.remove(); });
      var ticks = [];
      if (zoomKey === 'full') {
        for (var y = 2013; y <= 2026; y++) ticks.push({ t: Date.UTC(y, 0, 1), label: String(y) });
      } else {
        for (var m = 0; m < 12; m++) {
          var d = new Date(Date.UTC(2025, 3 + m, 1));
          if (d.getTime() >= z.end) break;
          var lbl = MONTHS[d.getUTCMonth()];
          if (m === 0 || d.getUTCMonth() === 0) lbl += ' ' + d.getUTCFullYear();
          ticks.push({ t: d.getTime(), label: lbl });
        }
      }
      ticks.forEach(function (tk) {
        var x = px(tk.t);
        var t = document.createElement('div');
        t.className = 'tick';
        t.style.left = x + 'px';
        t._x = x;
        t.textContent = tk.label;
        ruler.appendChild(t);
      });
      tracks.forEach(function (tr) {
        var plot = tr.querySelector('.tl-plot');
        ticks.forEach(function (tk) {
          var g = document.createElement('div');
          g.className = 'gridline';
          g.setAttribute('aria-hidden', 'true');
          g.style.left = px(tk.t) + 'px';
          plot.insertBefore(g, plot.firstChild);
        });
      });

      // clips
      var maxH = 0, lh = laneHeight();
      tracks.forEach(function (tr) {
        var items = [];
        Array.prototype.forEach.call(tr.querySelectorAll('.clip'), function (c) {
          var visible = c._e > z.start && c._s < z.end;
          c.hidden = !visible;
          c.style.display = visible ? '' : 'none';
          if (!visible) return;
          var x1 = Math.max(0, px(c._s));
          var x2 = Math.min(plotW, px(c._e));
          c.style.width = 'auto';
          c.style.height = 'auto';
          maxH = Math.max(maxH, Math.ceil(c.offsetHeight));
          // natural width from the text itself (independent of the box it currently sits in)
          var natural = Math.ceil(Math.max(textW(c.firstChild), textW(c.lastChild))) + (px(c._s) < 0 ? 14 : 10) + 10 + (c.offsetWidth - c.clientWidth) + 2;
          var w = Math.max(x2 - x1 - 2, natural);
          if (x1 + w > plotW) w = Math.max(plotW - x1, natural);
          c.classList.toggle('is-cut-l', px(c._s) < 0);
          c._x = x1; c._w = w; c._nat = natural;
          items.push(c);
        });
        items.sort(function (a, b) { return a._x - b._x; });
        tr._items = items;
      });
      // lane height follows the tallest clip, so larger text or text spacing never clips a label
      lh = Math.max(lh, maxH);
      tracks.forEach(function (tr) {
        var items = tr._items;
        var lanes = [];
        items.forEach(function (c) {
          var lane = 0;
          while (lanes[lane] !== undefined && lanes[lane] + 2 > c._x) lane++;
          lanes[lane] = c._x + c._w;
          c._lane = lane;
          c.style.left = c._x + 'px';
          c.style.width = c._w + 'px';
          c.style.top = (padY + lane * (lh + gap)) + 'px';
          c.style.height = lh + 'px';
        });
        var n = Math.max(lanes.length, 1);
        tr.style.height = (n * (lh + gap) - gap + padY * 2) + 'px';
      });
      placePlayhead(false);
      stickyText();
      fitCap();
      edge();
    }

    // Keep the monitor the same height for every clip: measure the caption of each clip in a
    // hidden copy (so the live region is never touched) and reserve the tallest.
    function captionFor(root, c) {
      var d = c.dataset, isCard = !d.img;
      root.querySelector('.js-title').textContent = d.title;
      root.querySelector('.js-dates').textContent = d.dates;
      root.querySelector('.js-line').textContent = d.line;
      root.querySelector('.js-dates').classList.toggle('vh', isCard);
      root.querySelector('.js-line').classList.toggle('vh', isCard);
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
      clips.forEach(function (c) {
        captionFor(probe, c);
        var ph = Math.ceil(probe.getBoundingClientRect().height);
        if (c.dataset.img) max = Math.max(max, ph); else maxCard = Math.max(maxCard, ph);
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

    function placePlayhead() {
      if (!selected || selected.style.display === 'none') return;
      playhead.style.transform = 'translateX(' + (labelW + selected._x) + 'px)';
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

    function updateMonitor(c) {
      var d = c.dataset;
      captionFor(el('cap'), c);
      el('cap-link').setAttribute('href', d.href);
      el('cap-link-vh').textContent = ' about ' + d.title;
      if (d.img) {
        img.setAttribute('srcset', 'assets/img/' + d.img + '-800.webp 800w, assets/img/' + d.img + '-1600.webp 1600w');
        img.setAttribute('src', 'assets/img/' + d.img + '-800.webp');
        img.setAttribute('alt', d.alt || d.title);
        img.hidden = false;
        card.hidden = true;
        monitor.classList.remove('is-card');
      } else {
        el('card-title').textContent = d.title;
        el('card-sub').textContent = d.sub || '';
        el('card-dates').textContent = d.dates;
        el('card-line').textContent = d.line;
        card.style.setProperty('--card-color', colors[c.closest('.track').dataset.track]);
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
      updateMonitor(c);
      markItem(c);
      placePlayhead();
      reveal();
      if (opts.focus) c.focus({ preventScroll: true });
      if (opts.user) showMonitor(c, !!opts.focus);
    }

    function setZoom(key) {
      zoomKey = key;
      zoomBtns.forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.zoom === key ? 'true' : 'false'); });
      scroller.scrollLeft = 0;
      layout();
      if (selected.style.display === 'none') {
        var vis = order.filter(function (c) { return c.style.display !== 'none'; });
        var best = vis[0];
        vis.forEach(function (c) { if (Math.abs(c._s - selected._s) < Math.abs(best._s - selected._s)) best = c; });
        select(best);
      } else {
        placePlayhead();
        reveal();
      }
    }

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
      Array.prototype.forEach.call(ruler.children, function (t) {
        t.classList.toggle('is-covered', labelW + t._x + 7 < sl + labelW + 2);
      });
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
    zoomKey = def;
    zoomBtns.forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.zoom === zoomKey ? 'true' : 'false'); });
    layout();
    reveal();
    markItem(selected);
    updateMonitor(selected);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { layout(); reveal(); });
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

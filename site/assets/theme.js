/* Colour grading: five looks, a colour-balance wheel, persistence. Loaded blocking in <head> so the grade is
   painted before the first frame. Everything is written as CSS custom properties on <html>; the canvas film and
   the colour panel read the same palette through Theme.pal() and Theme.on(). */
(function () {
  'use strict';
  let root = document.documentElement, KEY = 'joan-grade', subs = [], shown = null, raf = 0, calm = false;
  let NO_FILTER = [0, 0, 1, 1, 1];            // sepia, hue (deg), saturate, brightness, contrast for screenshots and footage

  // base palettes: bg panel line ink mute hi | projects experience education | playhead | screenshot filter
  let LOOKS = {
    neutral: {
      n: 'Neutral', bg: '#1c1c1d', panel: '#262627', line: '#333335', ink: '#ececea', mute: '#adadab', hi: '#ffffff',
      p: '#6a9fb0', e: '#c4a15b', d: '#c48f95', red: '#e5372f', f: NO_FILTER, m: [1, 1, 1]
    },
    tungsten: {
      n: 'Tungsten', bg: '#17110c', panel: '#221810', line: '#3b2b1b', ink: '#f3e2c4', mute: '#c3ab84',
      hi: '#fff3d9', p: '#a7bba2', e: '#eaa93d', d: '#dd8b69', red: '#f2502b', f: [0.3, -4, 1.06, 0.97, 1.03],
      m: [1, 0.93, 0.78]
    },
    daynight: {
      n: 'Day for night', bg: '#10151c', panel: '#18202b', line: '#273241', ink: '#d1dbe9', mute: '#97a7bd',
      hi: '#eef3fb', p: '#6f9fd8', e: '#b3ab8c', d: '#aa97bc', red: '#e0584d', f: [0, 14, 0.7, 0.92, 1],
      m: [0.8, 0.9, 1.06]
    },
    bleach: {
      n: 'Bleach bypass', bg: '#111111', panel: '#1b1b1b', line: '#3a3a3a', ink: '#f2f2f2', mute: '#b5b5b5',
      hi: '#ffffff', p: '#a6b2b9', e: '#dadad5', d: '#a39d9f', red: '#dc5a52', f: [0, 0, 0.3, 1, 1.28], m: [1, 1, 1]
    },
    daylight: { n: 'Daylight',      bg: '#f4eee2', panel: '#fbf7ee', line: '#d9cdb5', ink: '#211e19', mute: '#5d5547', hi: '#0f0d0a',
      p: '#8cbdcc', e: '#e7c375', d: '#e3aeb4', red: '#c8281f', f: NO_FILTER, m: [1, 1, 1] }
  };
  let ORDER = ['neutral', 'tungsten', 'daynight', 'bleach', 'daylight'];
  let COLS = ['bg', 'panel', 'line', 'ink', 'mute', 'hi', 'p', 'e', 'd', 'red'];

  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function rgb(h) { let n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function hex(c) { return '#' + c.map(function (v) { return ('0' + Math.round(clamp(v, 0, 255)).toString(16)).slice(-2); }).join(''); }
  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function lum(c) {
    let f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function ratio(a, b) { let x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // move fg away from every bg (towards white or black, whichever way it already leans) until it reads at min
  function push(fg, bgs, min) {
    for (let pass = 0; pass < 2; pass++) bgs.forEach(function (bg) {
      let to = lum(fg) > lum(bg) ? [255, 255, 255] : [0, 0, 0], t = 0, c = fg;
      while (ratio(c, bg) < min && t < 1) { t += 0.03; c = mix(fg, to, t); }
      fg = c;
    });
    return fg;
  }
  // Direction of the wheel's hue relative to grey, each channel in about -.67..+.67. The channels are those of the
  // pure colour at that hue (red at 0, green at 120, blue at 240), so tinting "toward blue" really adds blue.
  function hue(h) {
    const x = (((h % 360) + 360) % 360) / 60;
    const c = [clamp(Math.abs(x - 3) - 1, 0, 1), clamp(2 - Math.abs(x - 2), 0, 1), clamp(2 - Math.abs(x - 4), 0, 1)];
    const m = (c[0] + c[1] + c[2]) / 3;
    return [c[0] - m, c[1] - m, c[2] - m];
  }

  // state {look, h, s} -> the full palette (arrays of numbers) with the wheel applied and every text pair guaranteed
  function build(st) {
    let L = LOOKS[st.look] || LOOKS.neutral, P = {}, v = hue(st.h), s = clamp(st.s, 0, 1);
    COLS.forEach(function (k) { P[k] = rgb(L[k]); });
    ['bg', 'panel', 'line', 'ink', 'mute', 'hi'].forEach(function (k) {     // balance: shadows and highlights lean toward the hue
      let c = P[k], l = (c[0] + c[1] + c[2]) / 765, a = s * (20 * (1 - l) + 27 * l);
      P[k] = [c[0] + v[0] * a, c[1] + v[1] * a, c[2] + v[2] * a].map(function (x) { return clamp(x, 0, 255); });
    });
    let light = lum(P.bg) > 0.4, grounds = [P.bg, P.panel];
    if (matchMedia('(prefers-contrast: more)').matches) { P.mute = mix(P.mute, P.ink, 0.7); P.line = mix(P.line, P.ink, 0.5); }
    P.ink = push(P.ink, grounds, 7); P.mute = push(P.mute, grounds, 4.8); P.hi = push(P.hi, grounds, 7);
    P.pt = push(P.p, grounds, 4.6); P.et = push(P.e, grounds, 4.6); P.dt = push(P.d, grounds, 4.6);
    P.ph = mix(P.p, [255, 255, 255], 0.14); P.eh = mix(P.e, [255, 255, 255], 0.14); P.dh = mix(P.d, [255, 255, 255], 0.14);
    let clips = [P.p, P.e, P.d, P.ph, P.eh, P.dh];
    P.cink = push(rgb('#141414'), clips, 5);
    P.btn = push(light ? P.bg : rgb('#111111'), [P.ink, P.hi], 4.8);
    P.blk = light ? mix(P.bg, P.ink, 0.07) : mix(P.bg, [0, 0, 0], 0.72);
    [0.04, 0.16, 0.22, 0.31, 0.4, 0.5].forEach(function (f, i) { P['n' + i] = mix(P.bg, P.ink, f); });
    P.f = L.f.slice(); P.m = L.m.slice();
    P.light = light ? 1 : 0;
    return P;
  }
  function lerpP(a, b, t) {
    let o = {};
    Object.keys(b).forEach(function (k) {
      let x = a[k], y = b[k];
      o[k] = typeof y === 'number' ? y : x.map(function (n, i) { return n + (y[i] - n) * t; });
    });
    return o;
  }

  let MAP = { bg: 'bg', panel: 'panel', line: 'line', ink: 'ink', mute: 'mute', hi: 'hi', 'c-projects': 'p', 'c-experience': 'e',
    'c-education': 'd',
    'c-projects-t': 'pt', 'c-experience-t': 'et', 'c-education-t': 'dt', 'c-projects-h': 'ph', 'c-experience-h': 'eh',
      'c-education-h': 'dh',
    playhead: 'red', 'clip-ink': 'cink', 'btn-fg': 'btn', blk: 'blk', 'c-neutral': 'n4', n0: 'n0', n1: 'n1', n2: 'n2', n3: 'n3', n4: 'n4',
      n5: 'n5' };
  function setVars(el, P) {
    let s = el.style;
    Object.keys(MAP).forEach(function (n) { s.setProperty('--' + n, hex(P[MAP[n]])); });
    s.setProperty('--f-sepia', P.f[0]); s.setProperty('--f-hue', P.f[1] + 'deg'); s.setProperty('--f-sat', P.f[2]);
    s.setProperty('--f-bri', P.f[3]); s.setProperty('--f-con', P.f[4]);
  }
  function paint(P) {
    shown = P; setVars(root, P);
    root.classList.toggle('graded', P.f.some(function (n, i) { return Math.abs(n - NO_FILTER[i]) > 0.001; }));
    root.style.colorScheme = lum(P.bg) > 0.4 ? 'light' : 'dark';
    let m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', hex(P.bg));
    subs.forEach(function (f) { f(); });
  }

  let state = { look: 'neutral', h: 0, s: 0 };
  function load() {
    try {
      let a = (localStorage.getItem(KEY) || '').split(',');
      if (LOOKS[a[0]]) state = { look: a[0], h: clamp(+a[1] || 0, 0, 360), s: clamp(+a[2] || 0, 0, 1) };
    } catch (e) { /* storage blocked: stay neutral */ }
  }
  function save() { try { localStorage.setItem(KEY,
    [state.look, Math.round(state.h), state.s.toFixed(2)].join(',')); } catch (e) { /* ignore */ } }
  function set(next, o) {
    o = o || {};
    if (next.look !== undefined && LOOKS[next.look]) state.look = next.look;
    if (next.h !== undefined) state.h = ((+next.h % 360) + 360) % 360;
    if (next.s !== undefined) state.s = clamp(+next.s, 0, 1);
    root.setAttribute('data-look', state.look);
    if (o.save !== false) save();
    let to = build(state), from = shown;
    cancelAnimationFrame(raf);
    if (!from || o.instant || calm || matchMedia('(prefers-reduced-motion: reduce)').matches) { paint(to); return; }
    let t0 = performance.now(), dur = 260;
    (function step(now) {
      let k = clamp((now - t0) / dur, 0, 1), e = k * k * (3 - 2 * k);
      paint(k >= 1 ? to : lerpP(from, to, e));
      if (k < 1) raf = requestAnimationFrame(step);
    })(t0);
  }
  function hexes() {
    let o = {};
    ['bg', 'panel', 'line', 'ink', 'mute', 'hi', 'p', 'e', 'd', 'red', 'cink', 'blk', 'n0', 'n1', 'n2', 'n3', 'n4',
      'n5'].forEach(function (k) { o[k] = hex(shown[k]); });
    o.f = shown.f.slice(); o.m = shown.m.slice(); o.light = shown.light; return o;
  }
  // every text pair the page uses, for the QA: [name, ratio, minimum]
  function audit(st) {
    let P = build(st || state), g = [P.bg, P.panel], o = [];
    [['ink', P.ink], ['mute', P.mute], ['hi', P.hi], ['projects', P.pt], ['experience', P.et], ['education', P.dt]].forEach(function (c) {
      g.forEach(function (b, i) { o.push([c[0] + '/' + (i ? 'panel' : 'bg'), ratio(c[1], b), 4.5]); });
    });
    [['p', P.p], ['e', P.e], ['d', P.d], ['p:hover', P.ph], ['e:hover', P.eh],
      ['d:hover', P.dh]].forEach(function (c) { o.push(['clip ' + c[0], ratio(P.cink, c[1]), 4.5]); });
    o.push(['button/ink', ratio(P.btn, P.ink), 4.5], ['button/hi', ratio(P.btn, P.hi), 4.5]);
    return o;
  }

  load();
  root.setAttribute('data-look', state.look);
  paint(build(state));
  window.Theme = {
    LOOKS: LOOKS, ORDER: ORDER, get: function () { return { look: state.look, h: state.h, s: state.s }; }, set: set, pal: hexes,
      audit: audit,
    on: function (f) { subs.push(f); },
    reset: function () { set({ look: 'neutral', h: 0, s: 0 }); },
    paintEl: function (el, look) { setVars(el, build({ look: look, h: 0, s: 0 })); },
    still: function (on) { calm = !!on; }
  };
})();

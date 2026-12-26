/* The Color panel: a disclosure in the top bar with five looks (radio group of preview frames) and one colour-balance wheel.
   All the grading itself lives in theme.js; this file is only the controls. */
(function () {
  'use strict';
  var T = window.Theme, bar = document.querySelector('.topbar');
  if (!T || !bar) return;

  var NAMES = [[15, 'Red'], [45, 'Orange'], [75, 'Yellow'], [105, 'Lime'], [150, 'Green'], [195, 'Cyan'], [225, 'Sky blue'], [255, 'Blue'], [285, 'Violet'], [315, 'Magenta'], [345, 'Rose'], [361, 'Red']];
  function hueName(h) { for (var i = 0; i < NAMES.length; i++) if (h < NAMES[i][0]) return NAMES[i][1]; return 'Red'; }

  // the same still for every look: page, name, monitor with a yard, three timeline clips and the playhead
  function still() {
    return '<svg class="pv" viewBox="0 0 96 60" aria-hidden="true" focusable="false">' +
      '<rect class="a" width="96" height="60"/><rect class="c" width="96" height="6"/>' +
      '<rect class="e" x="52" y="2.2" width="8" height="1.6" rx=".8"/><rect class="e" x="63" y="2.2" width="8" height="1.6" rx=".8"/><rect class="e" x="74" y="2.2" width="8" height="1.6" rx=".8"/>' +
      '<rect class="d" x="5" y="11" width="21" height="5.5" rx="1"/><rect class="d" x="5" y="18.5" width="30" height="5.5" rx="1"/>' +
      '<rect class="e" x="5" y="27" width="34" height="1.8" rx=".9"/><rect class="e" x="5" y="31" width="26" height="1.8" rx=".9"/>' +
      '<rect class="b" x="50" y="9" width="40" height="26" rx="1.5"/>' +
      '<rect class="x" x="53" y="26" width="9" height="6"/><rect class="x" x="63" y="22" width="9" height="10"/><rect class="q" x="73" y="26" width="9" height="6"/><rect class="p" x="63" y="15" width="9" height="6"/><rect class="x" x="73" y="19.5" width="9" height="6"/>' +
      '<rect class="p" x="62" y="40" width="9" height="4.5" rx=".6"/><rect class="x" x="22" y="46" width="52" height="4.5" rx=".6"/><rect class="q" x="8" y="52" width="24" height="4.5" rx=".6"/><rect class="q" x="68" y="52" width="14" height="4.5" rx=".6"/>' +
      '<rect class="r" x="69.2" y="37" width="1.6" height="22"/></svg>';
  }

  var btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'color-btn'; btn.id = 'color-btn';
  btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'color-panel');
  btn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1.8a6.2 6.2 0 0 1 0 12.4z"/></svg><span>Color</span>';

  var panel = document.createElement('section');
  panel.id = 'color-panel'; panel.className = 'cpanel'; panel.hidden = true; panel.setAttribute('aria-labelledby', 'cp-h');
  var html = '<div class="cp-top"><h2 class="cp-h" id="cp-h">Color grade</h2></div><div class="cp-l" id="cp-look">Look</div><div class="looks" role="radiogroup" aria-labelledby="cp-look">';
  T.ORDER.forEach(function (k) {
    html += '<label class="look"><input type="radio" name="look" value="' + k + '">' + still() + '<span class="ln">' + T.LOOKS[k].n + '</span></label>';
  });
  html += '</div><div class="cp-l" id="cp-bal">Balance</div><div class="bal"><div class="wheel" id="cp-wheel" aria-hidden="true"><div class="puck" id="cp-puck"></div></div>' +
    '<div class="sliders"><label class="sl sl-h">Hue<input type="range" id="cp-hue" min="0" max="359" step="1" value="0"></label>' +
    '<label class="sl sl-s">Strength<input type="range" id="cp-str" min="0" max="100" step="1" value="0"></label></div></div>' +
    '<div class="cp-foot"><button type="button" class="cp-btn" id="cp-reset">Reset</button><button type="button" class="cp-btn is-main" id="cp-done">Done</button></div>';
  panel.innerHTML = html;
  bar.appendChild(btn); bar.appendChild(panel);

  var radios = Array.prototype.slice.call(panel.querySelectorAll('input[type=radio]'));
  var wheel = panel.querySelector('#cp-wheel'), puck = panel.querySelector('#cp-puck'), hue = panel.querySelector('#cp-hue'), str = panel.querySelector('#cp-str');
  Array.prototype.forEach.call(panel.querySelectorAll('svg.pv'), function (svg, i) { T.paintEl(svg, T.ORDER[i]); });

  function sync() {
    var g = T.get(), R = wheel.clientWidth / 2 - 3;
    radios.forEach(function (r) { r.checked = r.value === g.look; });
    hue.value = Math.round(g.h); str.value = Math.round(g.s * 100);
    hue.setAttribute('aria-valuetext', g.s > 0 ? hueName(g.h) + ', ' + Math.round(g.h) + ' degrees' : Math.round(g.h) + ' degrees, no tint yet');
    str.setAttribute('aria-valuetext', g.s > 0 ? Math.round(g.s * 100) + ' percent' : 'Off');
    var a = g.h * Math.PI / 180;
    puck.style.transform = 'translate(' + (Math.sin(a) * g.s * R).toFixed(1) + 'px,' + (-Math.cos(a) * g.s * R).toFixed(1) + 'px)';
  }

  radios.forEach(function (r) { r.addEventListener('change', function () { if (r.checked) { T.set({ look: r.value }); sync(); } }); });
  hue.addEventListener('input', function () { T.set({ h: +hue.value }, { instant: true }); sync(); });
  str.addEventListener('input', function () { T.set({ s: str.value / 100 }, { instant: true }); sync(); });

  // the wheel: angle from the top is the hue, distance from the centre is the strength
  var dragging = false;
  function fromPointer(e) {
    var r = wheel.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2), rad = r.width / 2 - 3;
    T.set({ h: (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360, s: Math.min(1, Math.hypot(dx, dy) / rad) }, { instant: true });
    sync();
  }
  wheel.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault(); dragging = true;
    try { wheel.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ }
    fromPointer(e);
  });
  wheel.addEventListener('pointermove', function (e) { if (dragging) fromPointer(e); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { wheel.addEventListener(n, function () { dragging = false; }); });
  wheel.addEventListener('dblclick', function () { T.reset(); sync(); });
  panel.querySelector('#cp-reset').addEventListener('click', function () { T.reset(); sync(); });

  function open() {
    panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); sync();
    var cur = radios.filter(function (r) { return r.checked; })[0] || radios[0];
    cur.focus({ preventScroll: true });
  }
  function close(refocus) {
    if (panel.hidden) return;
    panel.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus({ preventScroll: true });
  }
  btn.addEventListener('click', function () { if (panel.hidden) open(); else close(true); });
  panel.querySelector('#cp-done').addEventListener('click', function () { close(true); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); close(true); } });
  // the panel never holds the page hostage: a look picked here is the look everywhere, and a late resize keeps the puck in place
  window.addEventListener('resize', function () { if (!panel.hidden) sync(); });
  sync();
})();

// The Color panel: a disclosure in the top bar with five looks (a radio group of real miniatures) and one tint wheel.
// All the grading itself lives in theme.js; this file is only the controls.
const T = window.Theme, bar = document.querySelector('.topbar');

const NAMES = [[15, 'Red'], [45, 'Orange'], [75, 'Yellow'], [105, 'Lime'], [150, 'Green'], [195, 'Cyan'], [225, 'Sky blue'],
  [255, 'Blue'], [285, 'Violet'], [315, 'Magenta'], [345, 'Rose'], [361, 'Red']];
const hueName = (h) => (NAMES.find((n) => h < n[0]) || NAMES[0])[1];

// The same miniature for every look: a real screenshot, graded by that look's filter, over a three-clip timeline
// in that look's colours. Neutral and Bleach bypass differ because the screenshot itself does.
const miniature = () => '<span class="pv" aria-hidden="true"><img src="assets/img/rankero-800.webp" alt="" width="800" height="500">' +
  '<span class="pv-tl"><i class="p"></i><i class="x"></i><i class="q"></i><i class="r"></i></span></span>';

function build() {
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'color-btn'; btn.id = 'color-btn';
  btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'color-panel');
  btn.innerHTML = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6.2" ' +
    'fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1.8a6.2 6.2 0 0 1 0 12.4z"/></svg><span>Color</span>';

  const panel = document.createElement('section');
  panel.id = 'color-panel'; panel.className = 'cpanel'; panel.hidden = true; panel.setAttribute('aria-labelledby', 'cp-h');
  const looks = T.ORDER.map((k) => `<label class="look"><input type="radio" name="look" value="${k}">${miniature()}` +
    `<span class="ln">${T.LOOKS[k].n}</span></label>`).join('');
  panel.innerHTML = '<div class="cp-top"><h2 class="cp-h" id="cp-h">Color grade</h2></div>' +
    `<div class="cp-l" id="cp-look">Look</div><div class="looks" role="radiogroup" aria-labelledby="cp-look">${looks}</div>` +
    '<div class="cp-l" id="cp-bal">Tint</div><div class="bal"><div class="wheel" id="cp-wheel" aria-hidden="true">' +
    '<div class="puck" id="cp-puck"></div></div><div class="sliders">' +
    '<label class="sl sl-h">Hue<input type="range" id="cp-hue" min="0" max="359" step="1" value="0"></label>' +
    '<label class="sl sl-s">Strength<input type="range" id="cp-str" min="0" max="100" step="1" value="0"></label></div></div>' +
    '<div class="cp-foot"><button type="button" class="cp-btn" id="cp-reset">Reset</button>' +
    '<button type="button" class="cp-btn is-main" id="cp-done">Done</button></div>';
  bar.appendChild(btn); bar.appendChild(panel);
  return { btn, panel };
}

function start() {
  const { btn, panel } = build();
  const radios = Array.from(panel.querySelectorAll('input[type=radio]'));
  const wheel = panel.querySelector('#cp-wheel'), puck = panel.querySelector('#cp-puck');
  const hue = panel.querySelector('#cp-hue'), str = panel.querySelector('#cp-str');
  panel.querySelectorAll('.pv').forEach((el, i) => T.paintEl(el, T.ORDER[i]));

  function sync() {
    const g = T.get(), R = wheel.clientWidth / 2 - 3;
    radios.forEach((r) => { r.checked = r.value === g.look; });
    hue.value = Math.round(g.h); str.value = Math.round(g.s * 100);
    hue.setAttribute('aria-valuetext', g.s > 0 ? `${hueName(g.h)}, ${Math.round(g.h)} degrees`
      : `${Math.round(g.h)} degrees, no tint yet`);
    str.setAttribute('aria-valuetext', g.s > 0 ? `${Math.round(g.s * 100)} percent` : 'Off');
    const a = g.h * Math.PI / 180;
    puck.style.transform = `translate(${(Math.sin(a) * g.s * R).toFixed(1)}px,${(-Math.cos(a) * g.s * R).toFixed(1)}px)`;
  }
  radios.forEach((r) => r.addEventListener('change', () => { if (r.checked) { T.set({ look: r.value }); sync(); } }));
  hue.addEventListener('input', () => { T.set({ h: +hue.value }, { instant: true }); sync(); });
  str.addEventListener('input', () => { T.set({ s: str.value / 100 }, { instant: true }); sync(); });

  // the wheel: the angle from the top is the hue (the picture is tinted toward it), the distance from the centre is the strength
  let dragging = false;
  function fromPointer(e) {
    const r = wheel.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    T.set({ h: (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360, s: Math.min(1, Math.hypot(dx, dy) / (r.width / 2 - 3)) }, { instant: true });
    sync();
  }
  wheel.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault(); dragging = true;
    try { wheel.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ }
    fromPointer(e);
  });
  wheel.addEventListener('pointermove', (e) => { if (dragging) fromPointer(e); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((n) => wheel.addEventListener(n, () => { dragging = false; }));
  wheel.addEventListener('dblclick', () => { T.reset(); sync(); });
  panel.querySelector('#cp-reset').addEventListener('click', () => { T.reset(); sync(); });

  function open() {
    panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); sync();
    (radios.find((r) => r.checked) || radios[0]).focus({ preventScroll: true });
  }
  function close(refocus) {
    if (panel.hidden) return;
    panel.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (refocus) btn.focus({ preventScroll: true });
  }
  btn.addEventListener('click', () => { if (panel.hidden) open(); else close(true); });
  panel.querySelector('#cp-done').addEventListener('click', () => close(true));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { e.preventDefault(); close(true); } });
  // a click or tap anywhere else closes it (the film keeps playing underneath)
  document.addEventListener('pointerdown', (e) => { if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) close(false); });
  window.addEventListener('resize', () => { if (!panel.hidden) sync(); });
  sync();
}

if (T && bar) start();

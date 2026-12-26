/* The program monitor's film: a pure function render(t) that draws Joan's career into a canvas.
 Time map (playtime <-> date), scenes, pane layouts and footage sync live here; timeline.js owns the timeline. */
import { readDates, DAY } from './data.js';

// the grade: colours come from assets/theme.js (Theme.pal), so every look re-colours the whole film
let BG, INK, MUTE, HI, TEAL, TAN, ROSE, RED, DARK, BLK, FILT = null, TINT = [1, 1, 1], BGRGB = [28, 28, 29], PID = '';
let NEUTRAL = { bg: '#1c1c1d', ink: '#ececea', mute: '#adadab', hi: '#ffffff', p: '#6a9fb0', e: '#c4a15b', d: '#c48f95', red: '#e5372f',
  cink: '#141414', blk: '#080809', f: [0, 0, 1, 1, 1], m: [1, 1, 1] };
function setPal(p) {
  BG = p.bg; INK = p.ink; MUTE = p.mute; HI = p.hi; TEAL = p.p; TAN = p.e; ROSE = p.d; RED = p.red; DARK = p.cink; BLK = p.blk;
  FILT = p.f; TINT = p.m || TINT; BGRGB = rgbOf(p.bg);
  let id = [p.bg, p.ink, p.p, p.e, p.d, p.f.join(), (p.m || []).join()].join();
  if (id !== PID) { PID = id; SPR = {}; }
}
function rgbOf(h) { let n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function hexOf(c) { return '#' + c.map(function (v) { return ('0' + Math.round(v).toString(16)).slice(-2); }).join(''); }
// a neutral between the page background and ink
function N(f) { let a = BGRGB, b = rgbOf(INK); return hexOf([lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f)]); }
// the look's grade applied to a fixed colour (the containers keep their own palette but follow the look)
function gr(h) {
  let c = rgbOf(h), l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return hexOf(c.map(function (v,
    i) { v = (l + (v - l) * FILT[2]) * TINT[i]; return clamp((v - 128) * FILT[4] * FILT[3] + 128 * FILT[3], 0, 255); }));
}
function A(h, a) { let c = rgbOf(h); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
function ACC(i) { return [ROSE, TEAL, TAN][i]; }
let DW = 1000, DH = 625, TW = 0.3;
let MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function sm(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
function eio(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
function eout(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
function eback(t) { t = clamp(t, 0, 1); return 1 + 2.4 * Math.pow(t - 1, 3) + 1.4 * Math.pow(t - 1, 2); }
function rng(s) { return function () { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15,
  1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function fnt(c, wt, px,
  st) { c.font = wt + ' ' + px + 'px Archivo,system-ui,sans-serif'; if ('fontStretch' in c) c.fontStretch = st || 'normal'; }
function rr(c, x, y, w, h, r) { c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h); }
function mix(hex, f) {
  let n = parseInt(hex.slice(1), 16), b = BGRGB, o = [];
  for (let i = 0; i < 3; i++) o.push(Math.round(b[i] + (((n >> (16 - 8 * i)) & 255) - b[i]) * f));
  return 'rgb(' + o.join(',') + ')';
}

/* ---- time map: [id, start date, seconds, layout, caption clip] ---- */
const NOW = (() => { const n = new Date(); return Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()); })();
// The story's dates come from the timeline's own clips (data-start / data-end in index.html), so the film cannot drift from them.
const DT = readDates();
const starts = (id) => DT[id].s;
const ends = (id) => DT[id].e;
// [segment id, date it starts, seconds, layout, caption clip]
const TABLE = [
  ['csulb', starts('csulb'), 3.0, 'leader', 'csulb'],
  ['lbcc', starts('lbcc'), 2.0, 'pc', 'lbcc'],
  ['gap', ends('lbcc') + DAY, 0.4, 'gap', null],
  ['ups', starts('ups'), 3.4, 'solo', 'ups'],
  ['s1', starts('ga'), 1.2, 'split', 'ga'],
  ['finish-it', starts('finish-it'), 1.6, 'multi', 'finish-it'],
  ['s2', ends('finish-it'), 0.7, 'split', 'ga'],
  ['rankero', starts('rankero'), 1.6, 'multi', 'rankero'],
  ['s3', ends('rankero'), 0.7, 'split', 'ga'],
  ['synapse', starts('synapse'), 1.6, 'multi', 'synapse'],
  ['s4', ends('synapse'), 0.5, 'split', 'ga'],
  ['ups2', ends('ga') + DAY, 2.3, 'solo', 'ups']
];
const SEGS = [];
let D = 0;
TABLE.forEach(function (r, i) {
  let s = { i: i, id: r[0], d0: r[1], dur: r[2], lay: r[3], cap: r[4], t0: D };
  D += r[2]; s.t1 = D; SEGS.push(s);
});
SEGS.forEach(function (s, i) { s.d1 = i + 1 < SEGS.length ? SEGS[i + 1].d0 : NOW; });
let END_LEN = 1.5, END_T = D - END_LEN;
function byId(id) { for (let i = 0; i < SEGS.length; i++) if (SEGS[i].id === id) return SEGS[i]; }
// the timeline's range follows the story: 2013-now until May 2025, eases (0.7 s) into 2025-26 so the busy ten seconds
// spread out, and eases back out before the closing title. 0 = whole career, 1 = 2025-26; main.js turns it into a range.
let ZIN = byId('s1').t0 - 0.2, ZOUT = byId('ups2').t0 - 0.3, ZLEN = 0.7;
let T_GA0 = byId('s1').t0, T_GA1 = byId('ups2').t0, T_UPS = byId('ups');

function segAt(t) {
  t = clamp(t, 0, D);
  for (let i = SEGS.length - 1; i > 0; i--) if (t >= SEGS[i].t0) return SEGS[i];
  return SEGS[0];
}
function dateToTime(ms) {
  if (ms <= SEGS[0].d0) return 0;
  if (ms >= NOW) return D;
  for (let i = SEGS.length - 1; i >= 0; i--) {
    let s = SEGS[i];
    if (ms >= s.d0) return s.t0 + (ms - s.d0) / (s.d1 - s.d0) * s.dur;
  }
  return 0;
}
function timeToDate(t) { let s = segAt(t); return s.d0 + clamp((t - s.t0) / s.dur, 0, 1) * (s.d1 - s.d0); }
function fmt(ms) { let d = new Date(ms); return MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear(); }

// pane rectangles [x, y, w, h] per layout. Multicam: the footage pane is exactly 16:10 (the whole picture, nothing cropped),
// UPS and GA stack in the right column, and the strip under the footage is the title area.
let MAIN_W = 0.74, AR = 1.6;
function rects(name, w, h) {
  let mw = MAIN_W * w, mh = Math.min(mw / AR, h - 40);
  if (name === 'solo') return { y: [0, 0, w, h], g: [w, 0, 0, h], m: [0, 0, 0, mh] };
  if (name === 'split') return { y: [0, 0, w / 2, h], g: [w / 2, 0, w / 2, h], m: [0, 0, 0, mh] };
  return { y: [mw, 0, w - mw, h / 2], g: [mw, h / 2, w - mw, h / 2], m: [0, 0, mw, mh] };
}
let PROJ = {
  'finish-it': ['Finish-It', 'Track your video game backlog'],
  rankero: ['Rankero', 'Create, share and vote on ranked lists'],
  synapse: ['Synapse', 'Alumni networking for bootcamp grads']
};
let FSEG = { 'finish-it': 1, rankero: 1, synapse: 1 };

/* ---- text bars in the site's clip style ---- */
function lower(c, R, col, title, sub, tag) {
  let W = R.w, pad = Math.max(6.5, W * 0.016), tp = Math.max(12, W * 0.027), sp = Math.max(10.5, W * 0.0205);
  let x = R.x + W * 0.035, h = pad * 1.5 + tp * 1.15 + (sub ? sp * 1.25 : 0), y = R.y + R.h - R.h * 0.07 - h;
  fnt(c, 700, tp, 'semi-expanded');
  let tw = c.measureText(title).width, sw = 0;
  if (sub) { fnt(c, 500, sp); sw = c.measureText(sub).width; }
  let bw = Math.max(tw, sw) + pad * 2;
  c.fillStyle = col; rr(c, x, y, bw, h, 2); c.fill();
  c.fillStyle = DARK; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  fnt(c, 700, tp, 'semi-expanded'); c.fillText(title, x + pad, y + pad * 0.75 + tp);
  if (sub) { fnt(c, 500, sp); c.fillText(sub, x + pad, y + pad * 0.75 + tp * 1.15 + sp * 1.05); }
  if (tag) {
    fnt(c, 800, tp * 1.35, 'semi-expanded'); let nw = c.measureText(tag[0]).width; fnt(c, 500, sp);
    let lw = c.measureText(tag[1]).width, bx = x + bw + 4, w2 = Math.max(nw, lw) + pad * 2;
    c.fillStyle = col; rr(c, bx, y, w2, h, 2); c.fill(); c.fillStyle = DARK;
    fnt(c, 800, tp * 1.35, 'semi-expanded'); c.fillText(tag[0], bx + pad, y + pad * 0.6 + tp * 1.3);
    fnt(c, 500, sp); c.fillText(tag[1], bx + pad, y + h - pad * 0.7);
  }
}
function paneTag(c, R, col, long, short) {
  let px = clamp(R.w * 0.045, 10.5, 13.5), pad = px * 0.6;
  fnt(c, 700, px, 'semi-expanded');
  let s = long; if (c.measureText(s).width + pad * 2 > R.w - 12) s = short;
  let w = c.measureText(s).width + pad * 2;
  c.fillStyle = col; rr(c, R.x + 8, R.y + 8, w, px * 1.75, 2); c.fill();
  c.fillStyle = DARK;
  c.textAlign = 'left';
  c.textBaseline = 'middle';
  c.fillText(s, R.x + 8 + pad, R.y + 8 + px * 0.9);
  c.textBaseline = 'alphabetic';
}
// the title area under the footage: project name large, one line below, in the track's clip-bar style
function titleBar(c, S, H, col, title, sub) {
  let pad = clamp(S.w * 0.035, 10, 22), tp = clamp(H * 0.36, 16, 30), sp = clamp(H * 0.215, 12, 16), room = S.w - pad * 2;
  c.save(); c.beginPath(); c.rect(S.x, S.y, S.w, S.h); c.clip();
  c.fillStyle = col; c.fillRect(S.x, S.y, S.w, S.h);
  fnt(c, 700, tp, 'semi-expanded'); while (c.measureText(title).width > room && tp > 14) { tp -= 0.5; fnt(c, 700, tp, 'semi-expanded'); }
  fnt(c, 500, sp); while (c.measureText(sub).width > room && sp > 11.5) { sp -= 0.25; fnt(c, 500, sp); }
  let top = (H - tp * 1.1 - 3 - sp * 1.2) / 2;
  c.fillStyle = DARK; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  fnt(c, 700, tp, 'semi-expanded'); c.fillText(title, S.x + pad, S.y + top + tp * 0.88);
  fnt(c, 500, sp); c.fillText(sub, S.x + pad, S.y + top + tp * 1.1 + 3 + sp * 0.92);
  c.restore();
  return [tp, sp];
}
function cover(c, R, fn) {
  c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
  let s = Math.max(R.w / DW, R.h / DH);
  c.translate(R.x + R.w / 2, R.y + R.h / 2); c.scale(s, s); c.translate(-DW / 2, -DH / 2);
  fn(s); c.restore();
}
// fit: the region of interest (fw x fh around cx,cy) always stays in view; the rest of the pane is filled by the scene
function fit(c, R, fw, fh, cx, cy, fn) {
  c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
  let s = Math.min(R.w / fw, R.h / fh);
  c.translate(R.x + R.w / 2, R.y + R.h / 2); c.scale(s, s); c.translate(-cx, -cy);
  fn(s); c.restore();
}
let BIG = [-2500, -2500, 6000, 6000];

/* ---- 2013-17: film leader countdown, one count per year ---- */
function leader(c, p, T) {
  let f = p * 5, n = Math.min(4, f | 0), fr = f - n, cx = 500, cy = 312, R = 190;
  c.fillStyle = N(0.04); c.fillRect(BIG[0], BIG[1], BIG[2], BIG[3]);
  let jx = ((Math.floor(T * 12) * 7919) % 5) * 0.5 - 1, off = (T * 70) % 58;
  c.save(); c.translate(jx, 0);
  c.fillStyle = BG; c.strokeStyle = N(0.16); c.lineWidth = 1.4;
  for (let x = -900 - 58 + off; x < 1900; x += 58) { rr(c, x, 18, 24, 34, 5); c.fill(); c.stroke(); rr(c, x, 573, 24, 34,
    5); c.fill(); c.stroke(); }
  c.fillStyle = N(0.11); c.fillRect(130, 66, 740, 493);
  c.strokeStyle = N(0.5); c.lineWidth = 1.6; c.beginPath();
  c.moveTo(130, cy); c.lineTo(870, cy); c.moveTo(cx, 66); c.lineTo(cx, 559); c.stroke();
  let a = fr * Math.PI * 2;
  c.fillStyle = A(ROSE, 0.42); c.beginPath(); c.moveTo(cx, cy); c.arc(cx, cy, R, -Math.PI / 2, -Math.PI / 2 + a); c.closePath(); c.fill();
  c.strokeStyle = ROSE; c.lineWidth = 3; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
  c.beginPath(); c.arc(cx, cy, 138, 0, 7); c.stroke();
  c.strokeStyle = INK; c.lineWidth = 3; c.beginPath(); c.moveTo(cx, cy); c.lineTo(cx + R * Math.sin(a), cy - R * Math.cos(a)); c.stroke();
  c.strokeStyle = N(0.5); c.lineWidth = 2; c.beginPath();
  [[148, 84, 1, 1], [852, 84, -1, 1], [148, 541, 1, -1], [852, 541, -1, -1]].forEach(function (k) {
    c.moveTo(k[0], k[1] + 34 * k[3]); c.lineTo(k[0], k[1]); c.lineTo(k[0] + 34 * k[2], k[1]);
  });
  c.stroke();
  c.textAlign = 'center'; c.lineJoin = 'round';
  fnt(c, 800, 330, 'expanded'); c.lineWidth = 12; c.strokeStyle = N(0.11); c.fillStyle = HI;
  c.strokeText(String(5 - n), cx, cy + 118); c.fillText(String(5 - n), cx, cy + 118);
  fnt(c, 600, 26); c.fillStyle = MUTE; c.fillText(String(2013 + n), cx, 546);
  let k = Math.floor(T * 12), h = Math.sin(k * 12.9898) * 43758.5453; h -= Math.floor(h);
  c.fillStyle = A(INK, 0.09); c.fillRect(130 + h * 735, 66, 1.5, 493);
  c.restore();
  let fl = Math.max(0, 1 - fr / 0.07) * (n > 0 ? 1 : 0) * 0.1;
  if (fl > 0) { c.fillStyle = A(INK, fl); c.fillRect(BIG[0], BIG[1], BIG[2], BIG[3]); }
}

/* ---- 2018-19: a computer assembling itself ---- */
let PCP = { case: [0, .14], psu: [.12, .23], board: [.21, .35], cpu: [.34, .43], cool: [.42, .51], ram1: [.5, .57], ram2: [.56, .63],
  drive: [.63, .73], c24: [.72, .8], csata: [.78, .86], ccpu: [.84, .92], on: [.93, 1] };
function pk(n, p) { return clamp((p - PCP[n][0]) / (PCP[n][1] - PCP[n][0]), 0, 1); }
function cable(c, pts, k, col) {
  let L = 0, i, seg = [];
  for (i = 1; i < pts.length; i++) { let l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); L += l; }
  let d = L * k;
  c.strokeStyle = col;
  c.lineWidth = 6;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (i = 1; i < pts.length; i++) {
    if (d >= seg[i - 1]) { c.lineTo(pts[i][0], pts[i][1]); d -= seg[i - 1]; }
    else { let q = d / seg[i - 1]; c.lineTo(lerp(pts[i - 1][0], pts[i][0], q), lerp(pts[i - 1][1], pts[i][1], q)); break; }
  }
  c.stroke(); c.lineCap = 'butt';
}
function label(c, txt, x, y, side, k, tx) {
  if (k <= 0) return;
  c.globalAlpha = k; c.strokeStyle = N(0.3); c.lineWidth = 1.5; c.beginPath(); c.moveTo(x, y); c.lineTo(tx, y); c.stroke();
  c.fillStyle = MUTE; fnt(c, 600, 19, 'semi-expanded'); c.textAlign = side < 0 ? 'right' : 'left'; c.textBaseline = 'middle';
  c.fillText(txt, tx + side * 12, y); c.textBaseline = 'alphabetic'; c.globalAlpha = 1;
}
function pc(c, p, T) {
  c.fillStyle = BG; c.fillRect(BIG[0], BIG[1], BIG[2], BIG[3]);
  c.strokeStyle = N(0.04); c.lineWidth = 1; c.beginPath();
  for (let g = -400; g <= 1400; g += 50) { c.moveTo(g, -400); c.lineTo(g, 1000); c.moveTo(-400, g); c.lineTo(1400, g); }
  c.stroke();
  fnt(c, 700, 30, 'semi-expanded'); c.fillStyle = MUTE; c.textAlign = 'left'; c.fillText(p < 0.5 ? '2018' : '2019', 70, 90);
  let k, o;
  c.save(); c.translate(580, 302); c.scale(1.1, 1.1); c.translate(-500, -285);
  // case outline draws itself
  k = pk('case', p); rr(c, 330, 60, 340, 450, 16); c.fillStyle = N(0.02); c.globalAlpha = sm(k * 2); c.fill(); c.globalAlpha = 1;
  c.strokeStyle = INK; c.lineWidth = 3; c.setLineDash([1580 * eout(k), 1700]); c.stroke(); c.setLineDash([]);
  if (k < 1) { c.restore(); return; }
  c.strokeStyle = N(0.16); c.lineWidth = 2; c.beginPath();
  for (let v = 0; v < 6; v++) { c.moveTo(646, 100 + v * 9); c.lineTo(660, 100 + v * 9); }
  c.stroke();
  k = pk('psu', p); if (k > 0) {
    o = (1 - eback(k)) * 130; c.globalAlpha = Math.min(1, k * 4);
    rr(c, 350, 430 + o, 300, 64, 6); c.fillStyle = N(0.07); c.fill(); c.strokeStyle = MUTE; c.lineWidth = 2.5; c.stroke();
    c.beginPath(); c.arc(396, 462 + o, 24, 0, 7); c.stroke(); c.lineWidth = 1.5; c.beginPath();
    for (let b = 0; b < 4; b++) { let ba = b * Math.PI / 2 + T * (p > 0.93 ? 6 : 0); c.moveTo(396,
      462 + o); c.lineTo(396 + 22 * Math.cos(ba), 462 + o + 22 * Math.sin(ba)); }
    c.stroke();
    c.beginPath();
    for (let l = 0; l < 7; l++) { c.moveTo(460 + l * 22, 448 + o); c.lineTo(460 + l * 22, 476 + o); } c.stroke();
    c.globalAlpha = 1;
  }
  k = pk('board', p); if (k > 0) {
    o = (1 - eback(k)) * -150; c.globalAlpha = Math.min(1, k * 4);
    rr(c, 400 + o, 92, 240, 318, 6); c.fillStyle = A(ROSE, 0.14); c.fill(); c.strokeStyle = ROSE; c.lineWidth = 2.5; c.stroke();
    c.strokeStyle = A(ROSE, 0.4); c.lineWidth = 1.6; c.beginPath();
    [[0, 300, 40, 300, 40, 250], [0, 270, 56, 270, 56, 210, 90, 210], [240, 300, 190, 300, 190, 246],
      [0, 120, 30, 120, 30, 100]].forEach(function (a) {
      c.moveTo(400 + o + a[0], 92 + a[1]); for (let i = 2; i < a.length; i += 2) c.lineTo(400 + o + a[i], 92 + a[i + 1]);
    });
    c.stroke(); c.globalAlpha = 1;
  }
  if (pk('board', p) < 1) { c.restore(); return; }
  k = pk('cpu', p); if (k > 0) {
    c.strokeStyle = MUTE; c.lineWidth = 2; rr(c, 460, 152, 80, 80, 4); c.stroke();
    c.fillStyle = N(0.31); for (let gx = 0; gx < 6; gx++) for (let gy = 0; gy < 6; gy++) c.fillRect(468 + gx * 12.5, 160 + gy * 12.5, 3, 3);
    o = (1 - eback(k)) * -120; c.globalAlpha = Math.min(1, k * 4);
    rr(c, 468, 160 + o, 64, 64, 4); c.fillStyle = ROSE; c.fill(); c.strokeStyle = DARK; c.lineWidth = 2; c.stroke();
    c.fillStyle = DARK; c.beginPath(); c.moveTo(468, 160 + o); c.lineTo(484, 160 + o); c.lineTo(468, 176 + o); c.fill(); c.globalAlpha = 1;
  }
  k = pk('cool', p); if (k > 0) {
    o = (1 - eback(k)) * -140; c.globalAlpha = Math.min(1, k * 4);
    rr(c, 448, 140 + o, 104, 104, 8); c.fillStyle = A(BG, 0.88); c.fill(); c.strokeStyle = INK; c.lineWidth = 2; c.stroke();
    c.beginPath(); c.arc(500, 192 + o, 38, 0, 7); c.stroke(); c.lineWidth = 3.2; c.beginPath();
    let spin = pk('cool', p) >= 1 && p > 0.93 ? T * 9 : 0;
    for (let q = 0; q < 5; q++) { let qa = q * 1.2566 + spin; c.moveTo(500, 192 + o); c.quadraticCurveTo(500 + 30 * Math.cos(qa - .4),
      192 + o + 30 * Math.sin(qa - .4), 500 + 34 * Math.cos(qa + .3), 192 + o + 34 * Math.sin(qa + .3)); }
    c.stroke(); c.globalAlpha = 1;
  }
  [['ram1', 574], ['ram2', 598]].forEach(function (r) {
    let kk = pk(r[0], p); if (kk <= 0) return;
    let oo = (1 - eback(kk)) * -190; c.globalAlpha = Math.min(1, kk * 4);
    c.fillStyle = A(INK, 0.07); c.fillRect(r[1], 120, 16, 190);
    rr(c, r[1], 124 + oo, 16, 182, 2); c.fillStyle = TAN; c.fill(); c.fillStyle = DARK;
    for (let m = 0; m < 4; m++) c.fillRect(r[1] + 3, 140 + oo + m * 40, 10, 22);
    c.globalAlpha = 1;
  });
  k = pk('drive', p); if (k > 0) {
    o = (1 - eback(k)) * 210; c.globalAlpha = Math.min(1, k * 4);
    rr(c, 420 + o, 332, 120, 58, 5); c.fillStyle = N(0.07); c.fill(); c.strokeStyle = TAN; c.lineWidth = 2.5; c.stroke();
    c.beginPath();
    c.moveTo(434 + o, 350);
    c.lineTo(526 + o, 350);
    c.moveTo(434 + o, 362);
    c.lineTo(500 + o, 362);
    c.stroke();
    c.globalAlpha = 1;
  }
  cable(c, [[440, 432], [440, 300], [412, 300], [412, 214]], eio(pk('c24', p)), TAN);
  cable(c, [[420, 362], [372, 362], [372, 452], [350, 452]], eio(pk('csata', p)), TAN);
  cable(c, [[626, 432], [626, 330], [570, 330], [570, 118], [512, 118], [512, 152]], eio(pk('ccpu', p)), TAN);
  k = pk('on', p); fnt(c, 600, 19, 'semi-expanded');
  label(c, 'Case', 330, 240, -1, pk('case', p) >= 1 ? 1 : 0, 296);
  label(c, 'Board', 400, 322, -1, pk('board', p) >= 1 ? 1 : 0, 296);
  label(c, 'Drive', 420, 372, -1, pk('drive', p) >= 1 ? 1 : 0, 296);
  label(c, 'Power supply', 650, 462, 1, pk('psu', p) >= 1 ? 1 : 0, 704);
  label(c, 'CPU', 548, 196, 1, pk('cool', p) >= 1 ? 1 : 0, 704);
  label(c, 'Memory', 614, 150, 1, pk('ram2', p) >= 1 ? 1 : 0, 704);
  let on = k > 0 ? 1 : 0; c.fillStyle = on ? TEAL : N(0.16); c.beginPath(); c.arc(354, 84, 6, 0, 7); c.fill();
  if (on) { c.strokeStyle = A(TEAL, 0.5 * (1 - (T * 1.5 % 1))); c.lineWidth = 2; c.beginPath(); c.arc(354, 84, 6 + 14 * (T * 1.5 % 1), 0,
    7); c.stroke(); }
  c.restore();
}

/* ---- UPS: the container yard, built one box at a time under a gantry crane ---- */
let TANS = ['#c4a15b', '#b9964f', '#cdb078', '#a98a47', '#d3ba86', '#b08f56', '#c9a869', '#9f8348'],
  TEALS = ['#5f93a3', '#4f8091', '#6c9fae'],
  ROSES = ['#c48f95', '#b57e86', '#cf9fa4'], GREYS = ['#8a8a8d', '#707074', '#9a9a9c'];
let YM = null, SPR = {};
function yardModel() {
  if (YM) return YM;
  let r = rng(21),
    rows = [{ g: 497, s: 4.6, dim: 1, max: 4, min: 2, gap: 6 },
      { g: 318, s: 3.4, dim: 0.8, max: 4, min: 2, gap: 5 },
      { g: 172, s: 2.5, dim: 0.62, max: 5, min: 3, gap: 4 }],
    tot = 0;
  rows.forEach(function (R) {
    R.st = []; let x = 6, prev = R.max;
    while (true) {
      let L = (r() < 0.4 ? 40 : 20) * R.s; if (x + L > 994) { L = 20 * R.s; if (x + L > 994) break; }
      prev = clamp(prev + [-2, -1, -1, 0, 1, 1, 2][(r() * 7) | 0], R.min, R.max);
      R.st.push({ x: x, w: L, n: prev }); tot += prev; x += L + R.gap;
    }
  });
  let guard = 0;
  while (tot !== 100 && guard++ < 5000) {
    let R2 = rows[(r() * 3) | 0], s = R2.st[(r() * R2.st.length) | 0];
    if (tot > 100 && s.n > R2.min) { s.n--; tot--; } else if (tot < 100 && s.n < R2.max) { s.n++; tot++; }
  }
  let items = [];
  rows.forEach(function (R3, ri) {
    for (let k = 0; k < R3.max; k++) {
      let seq = R3.st.filter(function (s2) { return s2.n > k; });
      if (k % 2) seq = seq.slice().reverse();
      seq.forEach(function (s3) { items.push({ row: ri, x: s3.x, w: s3.w, h: 8.5 * R3.s, y: R3.g - (k + 1) * 8.5 * R3.s, s: R3.s }); });
    }
  });
  let idx = items.map(function (_, i) { return i; });
  for (let i = idx.length - 1; i > 0; i--) { let j = (r() * (i + 1)) | 0, t = idx[i]; idx[i] = idx[j]; idx[j] = t; }
  idx.forEach(function (it, n) { items[it].col = n < 7 ? TEALS[n % 3] : n < 13 ? ROSES[n % 3] : n < 22 ? GREYS[n % 3] : TANS[n % 8]; });
  items.forEach(function (it, i) { it.cx = it.x + it.w / 2; it.u0 = Math.pow(i / 100, 1 / 1.6); });
  YM = { rows: rows, items: items };
  return YM;
}
function sprite(it, dim) {
  let key = it.w + '|' + it.col + '|' + dim;
  if (SPR[key]) return SPR[key];
  let k = 3, cv = document.createElement('canvas'), w = it.w, h = it.h; cv.width = Math.ceil(w * k); cv.height = Math.ceil(h * k);
  let c = cv.getContext('2d'); c.scale(k, k);
  c.fillStyle = mix(gr(it.col), dim); c.fillRect(0, 0, w, h);
  c.strokeStyle = 'rgba(0,0,0,.2)';
  c.lineWidth = 0.8;
  c.beginPath();
  for (let x = 1; x < w; x += 3) { c.moveTo(x, 0); c.lineTo(x, h); } c.stroke();
  c.fillStyle = 'rgba(0,0,0,.32)'; c.fillRect(0, 0, w, 1.5); c.fillRect(0, h - 1.5, w, 1.5);
  c.strokeStyle = 'rgba(0,0,0,.4)';
  c.lineWidth = 0.7;
  c.beginPath();
  c.moveTo(3.6, 1.5);
  c.lineTo(3.6, h - 1.5);
  c.moveTo(w - 3.6, 1.5);
  c.lineTo(w - 3.6, h - 1.5);
  c.moveTo(w - 9, 2.6); c.lineTo(w - 9, h - 2.6); c.moveTo(w - 6.4, 2.6); c.lineTo(w - 6.4, h - 2.6); c.stroke();
  c.fillStyle = A(BG, 0.85);
  c.fillRect(0, 0, 3.4, 2.6);
  c.fillRect(w - 3.4, 0, 3.4, 2.6);
  c.fillRect(0, h - 2.6, 3.4, 2.6);
  c.fillRect(w - 3.4, h - 2.6, 3.4, 2.6);
  c.fillStyle = 'rgba(255,255,255,.22)'; c.fillRect(0, 0.2, w, 0.6);
  c.strokeStyle = '#141415'; c.lineWidth = 0.9; c.strokeRect(0.4, 0.4, w - 0.8, h - 0.8);
  SPR[key] = cv; return cv;
}
let DD = 0.07, DROP = 60, CT = -26;
// where the crane and its load are at build progress u (shared by the camera and the drawing)
function yardState(u, T, still) {
  let M = yardModel(), it = M.items, f = clamp(100 * Math.pow(clamp(u + DD * 0.5, 0, 1), 1.6), 0, 99), k = Math.floor(f), fr = sm(f - k);
  let cx = lerp(it[k].cx, it[Math.min(99, k + 1)].cx, fr), sy = 70, hw = it[k].w, ci = u >= 1 ? 99 : k;
  if (u <= 0) cx = it[0].cx; else if (u >= 1) cx = it[99].cx + (still ? 0 : Math.sin(T * 0.9) * 3);
  if (u > 0) {
    let q = clamp((u - it[ci].u0) / DD, 0, 1);
    hw = it[ci].w;
    sy = it[ci].y - (ci === 99 ? lerp(DROP, 38, sm(q)) + (u >= 1 && !still ? Math.sin(T * 1.3) * 2.5 : 0) : (1 - q * q) * DROP) - 7;
  }
  return { cx: cx, sy: sy, hw: hw, ci: ci, cnt: u <= 0 ? 0 : Math.min(100, Math.floor(100 * Math.pow(clamp(u + DD, 0, 1), 1.6)) + 1) };
}
function crane(c, cx, sy, hw) {
  let top = CT, gt = top + 4, gb = top + 24, a = cx - 140, b = cx + 140, gy = 499, ov = 34, i;
  c.strokeStyle = A(INK, 0.95); c.lineWidth = 2.2; c.lineCap = 'square'; c.beginPath();
  c.moveTo(a - ov, gt); c.lineTo(b + ov, gt); c.moveTo(a - ov, gb); c.lineTo(b + ov, gb);
  c.moveTo(a - ov, gt); c.lineTo(a - ov, gb); c.moveTo(b + ov, gt); c.lineTo(b + ov, gb);
  [a, b].forEach(function (lx) {
    let fy = gy - 9;
    c.moveTo(lx - 7, gb); c.lineTo(lx - 12, fy); c.moveTo(lx + 7, gb); c.lineTo(lx + 12, fy);
    c.moveTo(lx - 17, fy); c.lineTo(lx + 17, fy); c.lineTo(lx + 17, gy - 2); c.lineTo(lx - 17, gy - 2); c.closePath();
  });
  c.stroke(); c.lineWidth = 1.2; c.beginPath();
  let n = Math.round((b - a + 2 * ov) / 20);
  for (i = 0; i <= n; i++) { let px = a - ov + i * (b - a + 2 * ov) / n; if (i) c.lineTo(px, i % 2 ? gb : gt); else c.moveTo(px, gt); }
  [a, b].forEach(function (lx) {
    for (let q = 0; q <= 24; q++) { let t = q / 24, yy = gb + t * (gy - 9 - gb),
      xx = lx + (q % 2 ? 7 : -7) + (q % 2 ? 5 : -5) * t; if (q) c.lineTo(xx, yy); else c.moveTo(xx, yy); }
  });
  c.stroke(); c.lineWidth = 2.2;
  c.strokeRect(a + 14, gb + 46, 28, 20);
  c.strokeRect(cx - 22, gb, 44, 14);
  c.beginPath(); c.moveTo(cx - 17, gb + 14); c.lineTo(cx - hw / 2 + 5, sy); c.moveTo(cx + 17, gb + 14); c.lineTo(cx + hw / 2 - 5, sy);
  c.moveTo(cx - 6, gb + 14); c.lineTo(cx - 6, sy); c.moveTo(cx + 6, gb + 14); c.lineTo(cx + 6, sy); c.stroke();
  c.strokeRect(cx - hw / 2, sy - 1, hw, 7); c.lineCap = 'butt';
}
function yard(c, u, T, still, S) {
  let M = yardModel(), items = M.items, i;
  c.fillStyle = BG; c.fillRect(BIG[0], BIG[1], BIG[2], BIG[3]);
  M.rows.forEach(function (R) {
    c.strokeStyle = N(0.22); c.lineWidth = 1.4; c.beginPath(); c.moveTo(-900, R.g + 0.5); c.lineTo(1900, R.g + 0.5); c.stroke();
    c.strokeStyle = N(0.11);
    c.lineWidth = 1;
    c.beginPath();
    for (let x = -900; x < 1900; x += 16) { c.moveTo(x, R.g + 2); c.lineTo(x - 6, R.g + 9); } c.stroke();
  });
  for (i = 0; i < items.length; i++) {
    let it = items[i], q = (u - it.u0) / DD;
    if (q <= 0) continue;
    let y = it.y;
    if (i === 99) y = S.sy + 7;
    else if (q < 1) y = it.y - (1 - q * q) * DROP;
    c.drawImage(sprite(it, M.rows[it.row].dim), it.x, y, it.w, it.h);
  }
  crane(c, S.cx, S.sy, S.hw);
}

/* ---- General Assembly: code-like bars that become an app wireframe ---- */
let GM = null, CARDS = [[336, 272], [566, 272], [336, 430], [566, 430]];
function gaModel() {
  if (GM) return GM;
  let r = rng(5), ind = [0, 1, 1, 2, 2, 2, 3, 3, 2, 2, 1, 1, 2, 1, 0], bars = [], gut = [];
  ind.forEach(function (lv, i) {
    let x = 262 + lv * 24, y = 100 + i * 31, n = 3 + ((r() * 2) | 0);
    for (let s = 0; s < n; s++) {
      let w = 26 + r() * 64, ci = (s === 0 && i % 3 === 0) ? (i / 3) % 3 : -1;
      bars.push({ x: x, y: y, w: w, h: 12, ci: ci, ln: i, o: s }); x += w + 10;
    }
    gut.push({ y: y + 1, w: 14 + r() * 10 });
  });
  let wf = [['o', 226, 90, 548, 40], ['b', 240, 102, 56, 16], ['b', 560, 106, 44, 8], ['b', 616, 106, 44, 8], ['b', 672, 106, 44, 8],
    ['o', 226, 144, 92, 426], ['b', 238, 160, 68, 10], ['b', 238, 190, 56, 10], ['b', 238, 220, 64, 10], ['b', 238, 250, 48, 10],
    ['b', 336, 160, 220, 22], ['b', 336, 194, 300, 11], ['k', 336, 220, 104, 32]];
  CARDS.forEach(function (p) { wf.push(['o', p[0], p[1], 208, 146], ['i', p[0] + 10, p[1] + 10, 188, 70],
    ['b', p[0] + 10, p[1] + 92, 140, 10], ['b', p[0] + 10, p[1] + 114, 100, 10]); });
  GM = { bars: bars, gut: gut, wf: wf, blocks: [[0, 14, 0, 0], [2, 11, 1, 1], [5, 9, 2, 2], [12, 12, 0, 2]] };
  return GM;
}
function bcol(b) { return b.ci < 0 ? N(0.28) : ACC(b.ci); }
function ga(c, g, T, still) {
  let M = gaModel(), pa = clamp(g / 0.36, 0, 1), pm = clamp((g - 0.36) / 0.24, 0, 1), pf = clamp((g - 0.6) / 0.26, 0, 1), i;
  c.fillStyle = BG; c.fillRect(BIG[0], BIG[1], BIG[2], BIG[3]);
  rr(c, 210, 40, 580, 545, 10); c.fillStyle = N(0.02); c.fill(); c.strokeStyle = N(0.12); c.lineWidth = 2; c.stroke();
  c.fillStyle = N(0.05);
  c.beginPath();
  c.moveTo(210, 76);
  c.lineTo(210, 50);
  c.quadraticCurveTo(210, 40, 220, 40);
  c.lineTo(780, 40);
  c.quadraticCurveTo(790, 40, 790, 50);
  c.lineTo(790, 76);
  c.closePath();
  c.fill();
  c.fillStyle = N(0.22); for (i = 0; i < 3; i++) { c.beginPath(); c.arc(232 + i * 18, 58, 5.5, 0, 7); c.fill(); }
  let ui = sm(pm * 1.6 - 0.3);
  if (ui > 0) { rr(c, 370, 49, 260, 19, 9.5); c.globalAlpha = ui; c.fillStyle = N(0.12); c.fill(); c.globalAlpha = 1; }
  let codeA = 1 - sm(pm * 4);
  if (codeA > 0) {
    M.blocks.forEach(function (b) {
      let pp = clamp((pa - (b[1] + 1) * 0.03) / 0.18, 0, 1); if (pp <= 0) return;
      let x0 = 248 + b[3] * 24, y0 = 100 + b[0] * 31 - 9, y1 = 100 + b[1] * 31 + 22;
      c.strokeStyle = ACC(b[2]);
      c.globalAlpha = codeA * 0.42 * pp;
      c.lineWidth = 2;
      rr(c, x0, y0, 526 - b[3] * 26, (y1 - y0) * eout(pp), 7);
      c.stroke();
    });
    c.globalAlpha = codeA;
    M.gut.forEach(function (gt,
      n) { let pp = clamp((pa - n * 0.05) / 0.1, 0, 1); c.fillStyle = A(MUTE, 0.28); c.fillRect(226, gt.y, gt.w * pp, 9); });
    M.bars.forEach(function (b, n) {
      let pp = clamp((pa - b.ln * 0.05 - b.o * 0.035) / 0.12, 0, 1); if (pp <= 0) return;
      if (pm > 0 && n < M.wf.length) return;
      c.fillStyle = bcol(b); rr(c, b.x, b.y, b.w * eout(pp), b.h, 3); c.fill();
    });
    if (pa < 1 && pa > 0 && !still && Math.floor(T * 2.4) % 2 === 0) { let ln = Math.min(14,
      Math.floor(pa / 0.05)); c.fillStyle = ROSE; c.fillRect(262 + (pa * 24 % 5) * 30, 98 + ln * 31, 3, 16); }
    c.globalAlpha = 1;
  }
  if (pm > 0) {
    let im = 0;
    M.bars.forEach(function (b, n) {
      let w = M.wf[n];
      if (!w) { let fa = 1 - sm(pm * 3); if (fa > 0) { c.globalAlpha = fa; c.fillStyle = bcol(b); rr(c, b.x, b.y, b.w, b.h,
        3); c.fill(); c.globalAlpha = 1; } return; }
      let m = eio((pm - n / M.wf.length * 0.5) / 0.5), x = lerp(b.x, w[1], m), y = lerp(b.y, w[2], m), ww = lerp(b.w, w[3], m),
        hh = lerp(b.h, w[4], m), kind = w[0], ii = kind === 'i' ? im++ : 0;
      if (kind === 'o' || kind === 'i') {
        rr(c, x, y, ww, hh, kind === 'o' ? 7 : 5);
        if (kind === 'i') { c.fillStyle = pf > 0 ? mixc(N(0.08), [TEAL, TAN, ROSE, TEAL][ii],
          sm(pf * 1.6 - ii * 0.12)) : N(0.08); c.fill(); }
        c.strokeStyle = kind === 'o' ? A(MUTE, 0.25 + 0.3 * m) : N(0.3); c.lineWidth = 2; c.stroke();
        if (kind === 'i' && m > 0.9 && pf < 0.3) { c.globalAlpha = 0.4; c.beginPath(); c.moveTo(x, y); c.lineTo(x + ww,
          y + hh); c.moveTo(x + ww, y); c.lineTo(x, y + hh); c.stroke(); c.globalAlpha = 1; }
      } else { c.fillStyle = kind === 'b' ? N(0.3) : mixc(bcol(b), ROSE, pf); rr(c, x, y, ww, hh, kind === 'k' ? 5 : 3); c.fill(); }
    });
    if (pf > 0 && pf < 1) {
      let cp = eio(pf / 0.6), cx = lerp(740, 400, cp), cy = lerp(540, 238, cp);
      if (pf > 0.6) { let rp = (pf - 0.6) / 0.4; c.strokeStyle = A(INK, 1 - rp); c.lineWidth = 2; c.beginPath(); c.arc(400, 238,
        6 + 26 * rp, 0, 7); c.stroke(); }
      cursor(c, cx, cy);
    }
    if (pf >= 1 && !still) { let hv = CARDS[Math.floor(T * 0.9) % 4]; c.strokeStyle = A(INK, 0.55); c.lineWidth = 2; rr(c, hv[0], hv[1],
      208, 146, 7); c.stroke(); cursor(c, hv[0] + 140, hv[1] + 90); }
  }
}
function cursor(c, x, y) {
  c.fillStyle = INK; c.strokeStyle = BG; c.lineWidth = 1.6; c.beginPath();
  c.moveTo(x, y); c.lineTo(x, y + 24); c.lineTo(x + 6, y + 18); c.lineTo(x + 11, y + 29);
  c.lineTo(x + 15, y + 27); c.lineTo(x + 10, y + 17); c.lineTo(x + 18, y + 17); c.closePath(); c.fill(); c.stroke();
}
function mixc(a, b, t) {
  t = clamp(t, 0, 1); let A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16), o = [];
  for (let i = 0; i < 3; i++) o.push(Math.round(lerp((A >> (16 - 8 * i)) & 255, (B >> (16 - 8 * i)) & 255, t)));
  return 'rgb(' + o.join(',') + ')';
}

/* ---- gap and end title ---- */
// The closing title: name, role, and the whole career drawn on the film's own time axis, one row per track,
// with the names on the clips. The Replay button sits below it, so nothing here goes under 440 (of 625).
function endCard(c, k) {
  c.fillStyle = BG; c.fillRect(BIG[0], BIG[1], BIG[2], BIG[3]);
  const a = eout(k / 0.3), b = eout((k - 0.1) / 0.3), w = eio((k - 0.25) / 0.55);
  c.textAlign = 'center'; c.globalAlpha = a; fnt(c, 820, 88, 'expanded'); c.fillStyle = HI;
  c.fillText('Joan Almonte', 500, 120 + (1 - a) * 20);
  c.globalAlpha = b; fnt(c, 600, 34, 'semi-expanded'); c.fillStyle = INK;
  c.fillText('Full-stack software engineer', 500, 172 + (1 - b) * 20); c.globalAlpha = 1;
  const X = 40, W = 920, TOP = 224, RH = 54, GAPY = 10, at = (tt) => X + (tt / D) * W, H3 = RH * 3 + GAPY * 2;
  // [first segment, labels from longest to shortest (the first that fits is drawn), last segment]
  const rows = [
    [TEAL, [['finish-it', ['Finish-It'], 'finish-it'], ['rankero', ['Rankero'], 'rankero'],
      ['synapse', ['Synapse'], 'synapse']]],
    [TAN, [['ups', ['UPS Supply Chain Solutions', 'UPS'], 'ups2']]],
    [ROSE, [['csulb', ['CSU Long Beach', 'CSU'], 'csulb'], ['lbcc', ['Long Beach City College', 'LBCC'], 'lbcc'],
      ['s1', ['General Assembly', 'GA'], 's4']]]
  ];
  c.save(); c.beginPath(); c.rect(X - 6, TOP - 12, W * w + 6, H3 + 56); c.clip();
  rows.forEach((r, i) => {
    const y = TOP + i * (RH + GAPY), fs = i === 0 ? 15 : 18, pad = i === 0 ? 5 : 10;
    r[1].forEach((s) => {
      const x0 = at(byId(s[0]).t0), x1 = at(byId(s[2]).t1);
      c.fillStyle = r[0]; rr(c, x0, y, x1 - x0 - 2, RH, 2); c.fill();
      fnt(c, 700, fs, 'semi-expanded'); c.fillStyle = DARK; c.textAlign = 'left'; c.textBaseline = 'middle';
      const label = s[1].find((l) => c.measureText(l).width <= x1 - x0 - pad * 2 - 2) || s[1][s[1].length - 1];
      c.fillText(label, x0 + pad, y + RH / 2 + 1); c.textBaseline = 'alphabetic';
    });
  });
  // years under the bars, at the film time each begins
  fnt(c, 600, 17, 'semi-expanded'); c.fillStyle = MUTE; c.textAlign = 'left';
  [['csulb', '2013'], ['lbcc', '2018'], ['ups', '2021'], ['s1', '2025']].forEach((y) => {
    c.fillText(y[1], at(byId(y[0]).t0), TOP + H3 + 26);
  });
  c.textAlign = 'right'; c.fillText('now', at(D) - 2, TOP + H3 + 26);
  c.restore();
  if (w > 0) {
    const px = X + W * w;
    c.fillStyle = RED; c.fillRect(px - 1, TOP - 12, 2, H3 + 24);
    c.beginPath(); c.moveTo(px - 7, TOP - 12); c.lineTo(px + 7, TOP - 12); c.lineTo(px, TOP); c.fill();
  }
}
// the short black beat between school and work: dark, but with the date running so it never looks dead
function gap(c, ms, p) {
  c.fillStyle = BLK; c.fillRect(BIG[0], BIG[1], BIG[2], BIG[3]);
  c.textAlign = 'center'; fnt(c, 700, 54, 'semi-expanded'); c.fillStyle = INK; c.fillText(fmt(ms), 500, 330);
  c.fillStyle = N(0.3); c.fillRect(300, 372, 400, 3);
  c.fillStyle = RED; c.fillRect(300, 372, 400 * clamp(p, 0, 1), 3);
}

// wide panes show the whole yard; narrow panes zoom in and follow the crane
function yardFit(c, R, S, fn) {
  let a = R.w / R.h, nar = sm((1.3 - a) / 0.5), sc = Math.min(R.w / 1000, R.h / 644), s = lerp(sc, Math.max(sc, R.h / 560), nar);
  let hw = R.w / (2 * s), cx = hw < 500 ? clamp(lerp(500, S.cx, nar), hw, 1000 - hw) : 500, cy = lerp(298, 262, nar);
  c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
  c.translate(R.x + R.w / 2, R.y + R.h / 2); c.scale(s, s); c.translate(-cx, -cy); fn(); c.restore();
}

/* ---- the film ---- */
function FilmView(canvas, vids, posters) {
  this.cv = canvas;
  this.c = canvas.getContext('2d');
  this.v = vids || {};
  this.pu = posters || {};
  this.p = {};
  this.w = 0;
  this.h = 0;
  this.dpr = 1;
  this.onNeed = null;
  let self = this;
  Object.keys(this.v).forEach(function (k) {
    let v = self.v[k];
    ['seeked',
      'loadeddata'].forEach(function (e) { v.addEventListener(e, function () { v._ok = true; if (self.onNeed) self.onNeed(); }); });
  });
}
FilmView.prototype.resize = function () {
  let cv = this.cv, w = cv.clientWidth, h = cv.clientHeight, d = Math.min(window.devicePixelRatio || 1, 3);
  if (!w || !h) return false;
  if (w === this.w && h === this.h && d === this.dpr) return false;
  this.w = w; this.h = h; this.dpr = d; cv.width = Math.round(w * d); cv.height = Math.round(h * d); return true;
};
FilmView.prototype.warm = function () {
  let self = this;
  Object.keys(this.v).forEach(function (k) {
    let v = self.v[k]; if (v.preload !== 'auto') v.preload = 'auto';   // no load(): that would restart the fetch the preload change already starts
    if (!self.p[k] && self.pu[k]) { let im = new Image(); im.onload = function () { if (self.onNeed) self.onNeed(); }; im.src = self.pu[k]; self.p[k] = im; }
  });
};
FilmView.prototype.pause = function () { let v = this.v; Object.keys(v).forEach(function (k) { if (!v[k].paused) v[k].pause(); }); };
FilmView.prototype.frameOf = function (id, prog, o) {
  let v = this.v[id], p = this.p[id];
  if (v && !o.still && (v.readyState >= 2 || (v._ok && v.seeking)) && v.videoWidth) {
    let d = isFinite(v.duration) && v.duration > 0 ? v.duration : 8, want = clamp(prog, 0, 1) * Math.max(0, d - 0.08), sg = byId(id);
    if (o.playing && o.dir > 0) {
      let rate = clamp(d / sg.dur * (o.speed || 1), 0.25, 16);
      if (v.playbackRate !== rate) v.playbackRate = rate;
      if (v.paused) {
        if (!v.seeking && Math.abs(v.currentTime - want) > 0.05) v.currentTime = want;
        const pr = v.play(); if (pr && pr.catch) pr.catch(() => {});
      }
      else if (!v.seeking && Math.abs(v.currentTime - want) > 0.4) v.currentTime = want;
    } else {
      if (!v.paused) v.pause();
      if (!v.seeking && Math.abs(v.currentTime - want) > 0.04) v.currentTime = want;
    }
    return v;
  }
  return p && p.complete && p.naturalWidth ? p : null;
};
// render(t): the whole picture for film time t. Panes cut (never slide) when the layout changes, so the picture
// and the caption (Film.capAt) always change at exactly the same instant.
FilmView.prototype.render = function (t, o) {
  o = o || {}; const c = this.c, w = this.w, h = this.h; if (!w) return;
  t = clamp(t, 0, D);
  c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); c.globalAlpha = 1;
  c.fillStyle = BLK; c.fillRect(0, 0, w, h);
  const sg = segAt(t), F = { x: 0, y: 0, w: w, h: h }, p = clamp((t - sg.t0) / sg.dur, 0, 1), still = !!o.still;
  if (sg.lay === 'leader') {
    cover(c, F, () => leader(c, p, t)); lower(c, F, ROSE, 'CSU Long Beach', 'Film Editing');
  } else if (sg.lay === 'pc') {
    cover(c, F, () => pc(c, p, t)); lower(c, F, ROSE, 'Long Beach City College', 'Computer Hardware Technician');
  } else if (sg.lay === 'gap') {
    cover(c, F, () => gap(c, timeToDate(t), p));
  } else if (sg.id === 'ups2' && t >= END_T) {
    cover(c, F, () => endCard(c, still ? 1 : (t - END_T) / END_LEN));
  } else {
    this.panes(c, sg, p, t, w, h, o);
  }
};
FilmView.prototype.panes = function (c, sg, p, t, w, h, o) {
  const still = !!o.still, L = rects(sg.lay, w, h), pn = {}, F = { x: 0, y: 0, w: w, h: h };
  ['y', 'g', 'm'].forEach((n) => { pn[n] = { x: L[n][0], y: L[n][1], w: L[n][2], h: L[n][3] }; });
  const fid = FSEG[sg.id] ? sg.id : null, multi = sg.lay === 'multi';
  Object.keys(this.v).forEach((id) => { if (id !== fid && !this.v[id].paused) this.v[id].pause(); });
  this.dbg = { w: w, h: h, m: pn.m, y: pn.y, g: pn.g, sk: multi ? 1 : 0, lay: sg.lay };
  const drawn = [], post = [], uu = sg.id === 'ups' ? p : 1, ys = yardState(uu, t, still);
  if (pn.m.w > 2 && fid) {
    mainPane(c, pn.m, this.frameOf(fid, p, o), FILT);
    drawn.push(pn.m);
    const full = rects('multi', w, h).m, H = h - full[3];
    post.push(() => {
      this.dbg.type = titleBar(c, { x: pn.m.x, y: pn.m.y + pn.m.h, w: pn.m.w, h: H }, H, TEAL, PROJ[fid][0], PROJ[fid][1]);
    });
  }
  if (pn.y.w > 2) { yardFit(c, pn.y, ys, () => yard(c, uu, t, still, ys)); drawn.push(pn.y); }
  if (pn.g.w > 2) {
    const gp = clamp((t - T_GA0) / (T_GA1 - T_GA0), 0, 1);
    fit(c, pn.g, 610, 570, 500, 312, () => ga(c, gp, t, still)); drawn.push(pn.g);
  }
  c.strokeStyle = BLK; c.lineWidth = 5;
  drawn.forEach((r) => c.strokeRect(r.x, r.y, r.w, r.h));
  if (sg.lay !== 'solo') {
    if (pn.y.w > 2 && pn.y.w < w - 2) paneTag(c, pn.y, TAN, 'UPS Supply Chain Solutions', 'UPS');
    if (pn.g.w > 2) paneTag(c, pn.g, ROSE, 'General Assembly', 'GA');
  } else {
    post.push(() => lower(c, F, TAN, 'UPS Supply Chain Solutions', 'Customs Broker Representative I', [String(ys.cnt), 'containers']));
  }
  post.forEach((fn) => fn());
};
function mainPane(c, R, src, filt) {
  c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip();
  c.fillStyle = BLK; c.fillRect(R.x, R.y, R.w, R.h);
  if (src) {
    let sw = src.videoWidth || src.naturalWidth, sh = src.videoHeight || src.naturalHeight, whole = Math.abs(R.w / R.h - AR) < 0.03;
    let sc = (whole ? Math.min : Math.max)(R.w / sw, R.h / sh);
    if (filt && 'filter' in c && filt.some(function (n, i) { return n !== NEUTRAL.f[i]; }))
      c.filter = 'sepia(' + filt[0] + ') hue-rotate(' + filt[1] + 'deg) saturate(' + filt[2] + ') brightness(' + filt[3] + ') contrast(' + filt[4] + ')';
    c.drawImage(src, R.x + (R.w - sw * sc) / 2, R.y + (R.h - sh * sc) / 2, sw * sc, sh * sc);
  }
  c.restore();
}

// a well chosen moment per clip: what the monitor shows while that clip is selected, and the steps of the reduced-motion tour
const STILLS = {
  csulb: byId('csulb').t0 + 3.0 * 0.85, lbcc: byId('lbcc').t0 + 2.0 * 0.97, ups: byId('ups').t0 + 3.38,
  ga: byId('s4').t0 + 0.3
};
const STEPS = [['csulb', STILLS.csulb], ['lbcc', STILLS.lbcc], ['ups', STILLS.ups], ['ga', STILLS.ga],
  ['finish-it', byId('finish-it').t0 + 0.8], ['rankero', byId('rankero').t0 + 0.8], ['synapse', byId('synapse').t0 + 0.8],
  [null, D]].map((s) => ({ clip: s[0], t: s[1] }));

setPal(window.Theme ? window.Theme.pal() : NEUTRAL);
if (window.Theme) window.Theme.on(() => setPal(window.Theme.pal()));
export const Film = {
  D: D, NOW: NOW, SEGS: SEGS, STEPS: STEPS, STILLS: STILLS, create: (cv, v, p) => new FilmView(cv, v, p),
  dateToTime: dateToTime, timeToDate: timeToDate, segAt: segAt, fmt: fmt, setPalette: setPal,
  // what the caption under the monitor is about: a clip id, 'split' (UPS and GA side by side), 'gap' or 'end'
  capAt: (t) => {
    const s = segAt(t);
    if (t >= END_T && s.id === 'ups2') return 'end';
    return s.lay === 'gap' ? 'gap' : s.cap === 'ga' ? 'split' : s.cap;
  },
  // 0 = whole career, 1 = 2025-26: the timeline's range follows the story
  zoomAt: (t) => clamp((t - ZIN) / ZLEN, 0, 1) - clamp((t - ZOUT) / ZLEN, 0, 1),
  isEnd: (t) => t >= D - 0.001
};

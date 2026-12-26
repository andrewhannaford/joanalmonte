/* The razor: hover the big name with a mouse and a cut line follows the pointer; click (or tap) to slice the name there.
   The slices are aria-hidden visual clones clipped with clip-path; the real heading is never touched, so reading, selecting and
   copying it work as always. Slices can be dragged to reorder (the rest closes the gap), and everything glides back together
   after a few idle seconds or on "Undo cut". Purely playful: nothing here ever sits on a link. */
(function () {
  'use strict';
  var MAXCUT = 6, GAP = 6, IDLE = 6000, MINW = 8, HINT = 'joan-razor-hint';
  var fine = window.matchMedia('(hover:hover) and (pointer:fine)'), calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  var hinted = false;
  try { hinted = localStorage.getItem(HINT) === '1'; } catch (e) { /* storage blocked: the hint shows each visit */ }
  function seenHint() { if (hinted) return; hinted = true; try { localStorage.setItem(HINT, '1'); } catch (e) { /* ignore */ } }
  var FONT = ['fontFamily', 'fontSize', 'fontWeight', 'fontStretch', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'textTransform', 'fontKerning'];

  function Razor(box) {
    var src = box.firstElementChild, text = src.textContent;
    var line = document.createElement('div'), undo = document.createElement('button'), hint = null, layer = null;
    var pieces = [], ord = [], tl = 0, W = 0, drag = null, idle = 0, away = 0;
    line.className = 'rz-line'; line.setAttribute('aria-hidden', 'true');
    undo.type = 'button'; undo.className = 'rz-undo'; undo.textContent = 'Undo cut'; undo.hidden = true;
    box.appendChild(line); box.appendChild(undo);

    // is the name on one line, and where? (a wrapped name is left alone)
    function measure() {
      var r = document.createRange(); r.selectNodeContents(src);
      var rs = r.getClientRects(), b = box.getBoundingClientRect();
      if (rs.length !== 1) return false;
      tl = rs[0].left - b.left; W = rs[0].width; return W > 20;
    }
    function inText(x) { var rel = x - box.getBoundingClientRect().left - tl; return rel >= 0 && rel <= W; }
    function clone() {
      var el = document.createElement('span'), cs = getComputedStyle(src);
      el.className = 'rz-t'; el.textContent = text; el.style.left = tl + 'px';
      FONT.forEach(function (p) { el.style[p] = cs[p]; });
      return el;
    }
    function clip(p) {
      p.el.style.clipPath = 'inset(-0.4em ' + (p.b >= W - 0.5 ? -40 : W - p.b) + 'px -0.4em ' + (p.a <= 0.5 ? -40 : p.a) + 'px)';
    }
    // slots in display order; the whole composition stays centred on the original name, so nothing leaves the page
    function place() {
      var x = -(ord.length - 1) * GAP / 2;
      ord.forEach(function (p) { p.dx = x - p.a; x += p.b - p.a + GAP; if (p !== (drag && drag.p)) p.el.style.transform = 'translateX(' + p.dx.toFixed(2) + 'px)'; });
    }
    function arm() { clearTimeout(idle); idle = setTimeout(restore, IDLE); }

    function start() {
      if (layer) return true;
      if (!measure()) return false;
      layer = document.createElement('div'); layer.className = 'rz'; layer.setAttribute('aria-hidden', 'true');
      var p = { a: 0, b: W, dx: 0, el: clone() }; clip(p); layer.appendChild(p.el);
      pieces = [p]; ord = [p]; box.insertBefore(layer, line); box.classList.add('is-cut');
      return true;
    }
    function cutAt(xo) {                                  // xo: x in the original, uncut name
      if (!start() || away || ord.length > MAXCUT) return;
      var p = ord.filter(function (q) { return xo > q.a + MINW && xo < q.b - MINW; })[0];
      if (!p) return;
      var q = { a: xo, b: p.b, dx: p.dx, el: clone() };
      q.el.style.transform = p.el.style.transform; p.b = xo; clip(p); clip(q);
      layer.appendChild(q.el); pieces.push(q); ord.splice(ord.indexOf(p) + 1, 0, q);
      void q.el.offsetWidth;                              // so the slide from the old position is animated
      place(); undo.hidden = false; seenHint(); line.classList.remove('is-on'); arm();
    }
    function restore(now) {
      clearTimeout(idle);
      if (!layer || away) return;
      ord.forEach(function (p) { p.dx = 0; p.el.style.transform = 'translateX(0)'; });
      undo.hidden = true; line.classList.remove('is-on');
      function done() { away = 0; if (layer) { layer.remove(); layer = null; } pieces = []; ord = []; box.classList.remove('is-cut'); }
      if (now === true || calm.matches) done(); else away = setTimeout(done, 360);
    }
    function pieceOf(t) { var e = t.closest && t.closest('.rz-t'); return e && pieces.filter(function (p) { return p.el === e; })[0]; }

    function showLine(x) {
      var b = box.getBoundingClientRect();
      line.style.transform = 'translateX(' + (x - b.left).toFixed(1) + 'px)';
      line.classList.add('is-on');
      if (!hinted && !hint) { hint = document.createElement('span'); hint.className = 'rz-hint'; hint.textContent = 'Cut'; line.appendChild(hint); }
    }
    function hideLine() { line.classList.remove('is-on'); box.classList.remove('is-razor'); if (hint) { hint.remove(); hint = null; seenHint(); } }

    box.addEventListener('pointermove', function (e) {
      if (drag && drag.p) {
        var d = e.clientX - drag.x;
        if (!drag.moved && Math.abs(d) > 4) { drag.moved = true; drag.p.el.classList.add('is-drag'); line.classList.remove('is-on'); }
        if (drag.moved) {
          var p = drag.p, cx = p.a + (p.b - p.a) / 2 + drag.dx + d;
          p.dx = drag.dx + d; p.el.style.transform = 'translateX(' + p.dx.toFixed(2) + 'px)';
          var rest = ord.filter(function (q) { return q !== p; }), k = rest.filter(function (q) { return q.a + (q.b - q.a) / 2 + q.dx < cx; }).length;
          ord = rest; ord.splice(k, 0, p); place();
        }
        return;
      }
      if (e.pointerType !== 'mouse' || !fine.matches || away) return;
      if (e.target.closest && e.target.closest('.rz-undo')) { hideLine(); return; }
      var t0 = layer ? true : measure();
      if (t0 && inText(e.clientX) && (pieceOf(e.target) || !layer)) { box.classList.add('is-razor'); showLine(e.clientX); } else hideLine();
    });
    box.addEventListener('pointerleave', function (e) { if (!drag) hideLine(); });
    box.addEventListener('pointerdown', function (e) {
      if ((e.pointerType === 'mouse' && e.button !== 0) || (e.target.closest && e.target.closest('.rz-undo')) || away) return;
      var p = pieceOf(e.target);
      if (!p && !layer && !measure()) return;
      if (!p && (layer || !inText(e.clientX))) return;
      drag = { x: e.clientX, y: e.clientY, p: p || null, dx: p ? p.dx : 0, moved: false, t: e.timeStamp, id: e.pointerId };
      if (p) { try { box.setPointerCapture(e.pointerId); } catch (x) { /* synthetic events */ } clearTimeout(idle); }
    });
    function finish(e, cancelled) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag; drag = null;
      if (d.p) { d.p.el.classList.remove('is-drag'); place(); arm(); }
      if (cancelled || d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || e.timeStamp - d.t > 600) return;
      var b = box.getBoundingClientRect();
      if (!d.p && !measure()) return;
      cutAt(e.clientX - b.left - tl - (d.p ? d.p.dx : 0));
    }
    box.addEventListener('pointerup', function (e) { finish(e, false); });
    box.addEventListener('pointercancel', function (e) { finish(e, true); });
    undo.addEventListener('click', function () { restore(); });
    window.addEventListener('resize', function () { restore(true); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && layer) restore(); });
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-razor]'), function (b) { new Razor(b); });
})();

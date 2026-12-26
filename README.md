# joanalmonte.com

Static personal site for Joan Almonte. No build step, no framework, no external requests.

- `site/` is the web root (serve with `deploy/nginx.conf`, e.g. `nginx:alpine`).
- `deploy/nginx.conf` has the strict CSP: no inline scripts or styles.
- `tools/qa.py` serves `site/` with that CSP and checks it in headless Chromium at several viewports (including 1920 wide)
  (console/CSP errors, overflow, clip selection, zoom layout, keyboard, no-JS, reduced motion, links).

Timeline clips are plain `<button>` elements in `site/index.html` with `data-start` / `data-end` dates.
`site/assets/main.js` positions them by date. To change a date or add a clip, edit those attributes.

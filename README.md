# joanalmonte.com

Static personal site for Joan Almonte. No build step, no framework, no external requests.

- `site/` is the web root (serve with `deploy/nginx.conf`, e.g. `nginx:alpine`).
- `deploy/nginx.conf` has the strict CSP: no inline scripts or styles.
- `tools/qa.py` serves `site/` with that CSP and checks it in headless Chromium at several viewports (including 1920 wide)
  (console/CSP errors, overflow, clip selection, zoom layout, keyboard, no-JS, reduced motion, links).

Timeline clips are plain `<button>` elements in `site/index.html` with `data-start` / `data-end` dates.
`site/assets/main.js` positions them by date. To change a date or add a clip, edit those attributes.

## Accessibility

Targets WCAG 2.2 AA and a good screen reader experience.

- Skip link to `<main>`, one tab stop per card link, unique link names (hidden text such as "Source code for Rankero"), and a visible 3px focus ring that is never hidden behind the sticky bar (`scroll-padding-top` follows its real height).
- Timeline: each track is a labelled group, clips are toggle buttons (`aria-pressed`), arrow keys, Home and End move between them, and one polite live region announces the title, dates and line of the selected item.
- Nav marks the section in view with `aria-current` and an underline (IntersectionObserver).
- Art keeps its labels at full contrast while the scroll dimming runs; `prefers-reduced-motion`, `prefers-contrast: more`, `forced-colors: active` and print styles are supported.
- Font sizes are rem based: layout holds at 320px wide, at 200% text size and with the WCAG text spacing overrides.

`tools/qa.py` checks all of this in headless Chromium. To also run axe-core (WCAG 2.0 to 2.2 A/AA and best-practice rules at 1440, 390 and 320px wide), point `AXE` at an `axe.min.js` (for example from `npm pack axe-core`; it is not committed):

    AXE=/path/to/axe.min.js python tools/qa.py

Not covered by automation: real screen readers (NVDA, JAWS, VoiceOver, TalkBack), real Windows High Contrast themes, voice control, and physical devices.

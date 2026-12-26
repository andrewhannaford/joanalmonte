# joanalmonte.com

Static personal site for Joan Almonte. No build step, no framework, no external requests.

- `site/` is the web root (serve with `deploy/nginx.conf`, e.g. `nginx:alpine`).
- `deploy/nginx.conf` has the strict CSP: no inline scripts or styles.
- `tools/qa.py` serves `site/` with that CSP and checks it in headless Chromium at several viewports (including 1920 wide)
  (console/CSP errors, overflow, clip selection, zoom layout, keyboard, no-JS, reduced motion, links).

Timeline clips are plain `<button>` elements in `site/index.html` with `data-start` / `data-end` dates.
The timeline module positions them by date, and the film, the zoom ranges and the ruler are all derived from the same
attributes and from today's date. To change a date or add a clip, edit those attributes.

## Architecture

`theme.js` is a classic blocking script in `<head>` (the grade must be painted before the first frame). Everything else is
an ES module loaded by one `<script type="module" src="assets/js/main.js">`: no bundler, no dependencies.

| Module | Responsibility |
|---|---|
| `main.js` | builds the shared `app` object, wires the modules, exposes the QA hook only with `?debug` in the URL |
| `data.js`, `util.js` | dates read from the clips (`data-start`, `data-end`, "now"), the two zoom ranges, small helpers |
| `timeline.js` | the ruler, the three tracks, clip layout in lanes, the playhead; the whole range always fits the width (phones swap in short names and one "3 projects" clip) |
| `selection.js` | choosing a clip: clip, matching card, monitor, playhead, readout |
| `monitor.js` | the monitor while the film is not playing: screenshot, footage (poster and "Loading footage"), film scene, caption |
| `player.js` | transport, scrubber, J K L, the frame loop, pause when off screen and resume when back |
| `readout.js` | one source of truth for the date, the scrubber's value text, caption, canvas label and status line |
| `film.js` | `Film.render(t)`: draws the whole picture for film time `t` |
| `skills.js`, `art.js`, `nav.js`, `razor.js`, `color.js` | track sheet highlight, scroll art, nav marker, the razor, the Color panel |

### How the film works

The film is a pure function of time: `render(t)` draws one frame into the canvas, and nothing else keeps state. A table in
`film.js` maps film time to dates (`dateToTime` and `timeToDate`) and to scenes: school, the black beat, UPS, the bootcamp
year in a multicam layout, and the closing title (drawn on the film's own time axis). The player only moves `t`; the
timeline's range (`Film.zoomAt(t)`), the playhead, the caption (`Film.capAt(t)`) and the readout are all derived from it.
Panes cut, they never slide, so the picture and the caption change at the same instant. `Film.STILLS` holds one well chosen
moment per clip: that is what the monitor shows while a UPS, school or General Assembly clip is selected.

### Skills track sheet

`tools/tracksheet.py` writes the Skills table into `index.html`. Every mark in it is backed by evidence (the projects' code and
READMEs, the commit history of Joan's own commits in the team project, General Assembly lab repos); the evidence is listed
next to each row in that script. A used cell is a clip in the track's colour and neighbouring uses join. It is a real table, so
it reads, prints and works without JavaScript.

## Colour grading, the razor, the film

- `site/assets/theme.js` (blocking in `<head>`, so there is no flash) holds five looks (Neutral, Tungsten, Day for night, Bleach bypass, Daylight) and the colour-balance wheel. It writes every colour as a CSS custom property on `<html>`, clamps text pairs to at least 4.5:1, blends between looks in 260 ms (none in reduced motion) and stores the choice in `localStorage` (`joan-grade`). `js/color.js` is only the panel (real miniatures of the page graded by each look, and a Tint wheel that tints toward the hue you pick). `Theme.audit()` lists every text pair; the QA runs it for all looks and eight wheel extremes.
- The canvas film reads the same palette (`Film.setPalette`), screenshots follow the look through a CSS filter, and Daylight swaps in light container yards (`python3 tools/yard.py light`).
- `site/assets/js/razor.js`: hover the big name with a mouse for a cut line, click or tap to slice (up to 6 cuts): the right part jumps about 0.14em away, settles a hair lower and a blade line flashes. Drag slices to reorder, "Undo cut" or six idle seconds glide it back. The heading itself is never changed.
- The timeline range is a function of film time (`Film.zoomAt`), eased by `timeline.js`; a zoom button wins until the next play.

## Running the QA

    python3 -m venv .venv && .venv/bin/pip install playwright && .venv/bin/playwright install chromium
    AXE=/path/to/axe.min.js .venv/bin/python tools/qa.py        # everything
    QA_ONLY=loop3 .venv/bin/python tools/qa.py                  # one group: phone, film, story, grade, razor, loop3

The QA serves `site/` with the CSP from `deploy/nginx.conf` and opens it with `?debug`, which exposes `window.__tl` (seek, play, panes). The hook does not exist in production.

## Accessibility

Targets WCAG 2.2 AA and a good screen reader experience.

- Skip link to `<main>`, one tab stop per card link, unique link names (hidden text such as "Source code for Rankero"), and a visible 3px focus ring that is never hidden behind the sticky bar (`scroll-padding-top` follows its real height).
- Timeline: each track is a labelled group, clips are toggle buttons (`aria-pressed`), arrow keys, Home and End move between them, and one polite live region announces the title, dates and line of the selected item. The scrubber's value text names the item in front and the date, and is throttled while the film plays.
- Nav marks the section in view with `aria-current` and an underline (IntersectionObserver).
- Art keeps its labels at full contrast while the scroll dimming runs; `prefers-reduced-motion`, `prefers-contrast: more`, `forced-colors: active` and print styles are supported.
- Font sizes are rem based: layout holds at 320px wide, at 200% text size and with the WCAG text spacing overrides.

`tools/qa.py` checks all of this in headless Chromium. To also run axe-core (WCAG 2.0 to 2.2 A/AA and best-practice rules at 1440, 390 and 320px wide), point `AXE` at an `axe.min.js` (for example from `npm pack axe-core`; it is not committed):

    AXE=/path/to/axe.min.js python tools/qa.py

Not covered by automation: real screen readers (NVDA, JAWS, VoiceOver, TalkBack), real Windows High Contrast themes, voice control, and physical devices.

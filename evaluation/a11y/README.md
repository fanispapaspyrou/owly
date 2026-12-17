# Accessibility audit evidence

Regenerated on 2026-12-15 against the "Paper & Ink" restyle (`cbc12d5`, branch
`ui/redesign-polish`), served from the production build. Earlier runs covered
PR #40 (`4ea4df0`) and the focus-order fix (`4048636`).

`lighthouse-flow.json` was not rerun and still reflects the earlier UI.

## Files

| File | What it proves |
| --- | --- |
| `axe-report.json` | axe-core 4.14.1 results for intake, result, refusal, high contrast, large text, and narrow width. Zero violations. |
| `lighthouse-flow.json` | Lighthouse 12.8.2 accessibility user flow: intake, result, result-with-evidence, and refusal. Score 1.00 for every step. |
| `keyboard-log.json` | Keyboard-only walkthrough through sample selection, processing, evidence highlight, export approval, and restart. Zero failed checks. |
| `tab-probe-before-fix.json` | Pre-fix tab order: focus starts on the intake `h1`; the skip link and header controls are skipped until the tab order wraps. |
| `tab-probe-after-fix.json` | Post-fix tab order: skip link → brand → Display → textarea → samples. |
| `screenshots.json` | Commit, timestamp, and SHA-256 for every screenshot. |

Screenshots live in `evaluation/screenshots/a11y/`.

The static build logs `GET /api/health` 404s because the live reading proxy is
not running. That is expected for this demo build and is recorded in
`keyboard-log.json`, not suppressed.

## Reproduce

The scripts use Playwright, axe-core, and Lighthouse but do not vendor them.
Point `NODE_PATH` at a `node_modules` that contains the packages, and serve the
production build:

```sh
npm run build:web
python3 -m http.server 5188 --directory app/dist
NODE_PATH=/path/to/node_modules node scripts/a11y-audit.mjs
NODE_PATH=/path/to/node_modules node scripts/a11y-tab-probe.mjs after-fix
```

Lighthouse user flow (needs a Chrome binary and Lighthouse + puppeteer-core):

```sh
CHROME_PATH="/path/to/chrome" NODE_PATH=/path/to/lighthouse-node_modules \
  node scripts/a11y-lighthouse-flow.mjs
```

Automated evidence is not a screen-reader pass. See
[`docs/ACCESSIBILITY-SCREEN-READER-CHECKLIST.md`](../../docs/ACCESSIBILITY-SCREEN-READER-CHECKLIST.md).

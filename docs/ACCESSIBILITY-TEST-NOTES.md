# Accessibility test notes — web demo

Last audited: **2026-12-15**
Target revision: `origin/main` @ `4ea4df0` — the merged UI polish from PR #40
(`caa6e00`) — plus the focus-order fix in `4048636`.
Build under test: production build (`npm run build:web`), served statically.

## Revision confirmation

Dimos's unmerged `ui` polish was merged into `main` as PR #40 while this audit
was running. I switched the audit target to that merged revision rather than
shipping screenshots of an outdated branch, and I did not redo or replace his
polish. The audit environment had no chat access, so this revision choice was
not confirmed with Dimos directly; if he intends a later revision, re-run
`scripts/a11y-audit.mjs` and replace these artifacts.

## Result summary

| Check | Result | Evidence |
| --- | --- | --- |
| axe-core 4.14.1, WCAG 2.0/2.1/2.2 A-AA + best practice | **0 violations** across intake, result, refusal, high contrast, large text, narrow width | `evaluation/a11y/axe-report.json` |
| Lighthouse 12.8.2 user flow, accessibility category | **1.00** for intake, result, result-with-evidence, and refusal | `evaluation/a11y/lighthouse-flow.json` |
| Keyboard-only core flow | **0 failed checks** through sample selection, processing, evidence highlight, export approval, and restart | `evaluation/a11y/keyboard-log.json` |
| Real screen reader | **Not tested** — VoiceOver is installed but the audit environment cannot drive speech output | `docs/ACCESSIBILITY-SCREEN-READER-CHECKLIST.md` |

## Verified blocker and fix

**Before:** on a fresh load, the view-change effect also ran on mount and moved
focus to the intake `h1`. The first Tab went straight to the textarea, so the
skip link, brand link, and Display control were skipped until the tab order
wrapped around the page.

- Evidence: `evaluation/a11y/tab-probe-before-fix.json` (`App.tsx` blob
  `c27bc7e`): stop 0 is `h1`, stop 1 is the textarea.

**After:** focus moves only when the view actually changes. The first Tab
reaches the skip link, then the brand and Display control, then the form.

- Evidence: `evaluation/a11y/tab-probe-after-fix.json` (`App.tsx` blob
  `21c58f6`): stop 1 is `a.skip-link`, stop 2 is the brand, stop 3 is Display.

The fix is nine lines in `app/src/App.tsx`. No other UI behavior changed.

## Automated audit

axe ran against six states. All runs returned zero violations:

| State | How reached | Violations | Passed rules |
| --- | --- | --- | --- |
| Intake | `/` | 0 | 38 |
| Result with evidence highlighted | sample → Show in letter | 0 | 45 |
| Refusal | Cropped page sample | 0 | 36 |
| High contrast | result + Display toggle | 0 | 45 |
| Large text | result + Display toggle | 0 | 45 |
| Narrow width (390×844) | result | 0 | 45 |

Large text computed to 17.8px body / 33.25px `h1`, with no horizontal overflow.
Narrow width had no horizontal overflow (`scrollWidth === clientWidth`).

Lighthouse normal navigation only sees the intake view because result and
refusal are not URL-routed. The user flow navigates once, clicks a synthetic
sample, and snapshots each state. Every step scored 1.00.

The static demo also logs a 404 for `/api/health` on load because the live
reading proxy is not running. That is an expected environment artifact of the
production build, not an accessibility failure. It is recorded in
`keyboard-log.json` rather than hidden.

## Keyboard walkthrough

Performed in Chromium with Tab, Shift-Tab, Enter, and Space only. Every step
passed:

| Step | Observed |
| --- | --- |
| First Tab | `Skip to main content` link |
| Next Tabs | Brand link, `Display` button |
| Sample selection | `Insurance denial, clean scan` reached and activated with Enter |
| Processing | `Reading your letter` heading; live region announced `Reading the document` |
| Result | Focus moved to the result heading; heading text announced |
| Evidence | `Show in letter — the line that supports the deadline` reached; Enter set `aria-pressed=true`, highlighted one source line, and announced the excerpt |
| Export approval | Checkbox reached, Space checked it, `Prepare summary` became enabled |
| Summary | Enter showed the labelled `Summary to share` text area |
| Restart | Shift-Tab reached `New letter`; Enter returned focus to the intake heading |

The full focus trail and live-region text are in
`evaluation/a11y/keyboard-log.json`.

## Screenshots

All screenshots are tied to commit `4048636` and recorded with SHA-256 in
`evaluation/a11y/screenshots.json`. The high-contrast shot waits for theme
transitions to finish; an earlier capture caught a mid-transition frame and was
discarded.

| File | What it shows |
| --- | --- |
| `evaluation/screenshots/a11y/intake.png` | Synthetic intake with labels, sample groups, and the Display control |
| `evaluation/screenshots/a11y/focus-evidence.png` | Visible focus ring on `Showing in letter`, highlighted source line, verified card |
| `evaluation/screenshots/a11y/focus-evidence-viewport.png` | Above-the-fold view of the same focus/evidence state |
| `evaluation/screenshots/a11y/refusal.png` | Refusal state with plain reason and numbered recovery steps |
| `evaluation/screenshots/a11y/high-contrast.png` | Result in high-contrast mode with visible focus on Display |
| `evaluation/screenshots/a11y/large-text.png` | Result in large-text mode, no overlap or horizontal overflow |
| `evaluation/screenshots/a11y/narrow-width.png` | Result at 390×844, stacked layout |
| `evaluation/screenshots/a11y/narrow-width-intake.png` | Intake at 390×844 |

## Manual checks still required

- **Screen reader:** run the checklist in
  [`ACCESSIBILITY-SCREEN-READER-CHECKLIST.md`](ACCESSIBILITY-SCREEN-READER-CHECKLIST.md)
  with VoiceOver or NVDA and record the date and spoken output.
- **Browsers/devices:** Safari, Firefox, Windows, and a physical phone were not
  tested. The automated run used Chromium only.
- **Contrast:** axe checked contrast pairs, but no calibrated display or
  colorimeter measurement was made.
- **Disabled users:** no disabled-user testing has been performed. The product
  is "designed for" these users, not "validated by" them.

Automated keyboard checks prove reachability and activation, not the quality of
screen-reader speech. Do not present this audit as a screen-reader validation.

## Reproduction

```sh
npm run build:web
python3 -m http.server 5188 --directory app/dist
NODE_PATH=/path/to/node_modules node scripts/a11y-audit.mjs
NODE_PATH=/path/to/node_modules node scripts/a11y-tab-probe.mjs after-fix
CHROME_PATH=/path/to/chrome NODE_PATH=/path/to/lighthouse-node_modules \
  node scripts/a11y-lighthouse-flow.mjs
```

Dependency notes are in [`evaluation/a11y/README.md`](../evaluation/a11y/README.md).

## Earlier manual pass

The 2026-12-15 Chrome-only manual pass from issue #4 was folded into this
audit. Its honest gaps (no screen reader, no automated audit) are now addressed
by the evidence above, except for the real screen-reader pass, which remains
untested.

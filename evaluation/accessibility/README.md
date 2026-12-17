# Automated accessibility audit (issue #26)

Tool: axe-core 4.14.1, run in the page on the dev build (`http://localhost:5188/?axe`, then `await plainpaperAxe()` in the console). Chrome 158, macOS, 1512×684. Tags: WCAG 2.0/2.1/2.2 A and AA, best-practice. Date: 2026-12-15.

## Before fixes

| Rule | Impact | Where | Cause | Fix |
| --- | --- | --- | --- | --- |
| color-contrast | serious | footer link; active 'Show in letter' chip | accent #006bff used as text is ~4.3:1 on the canvas and soft-blue chip (below 4.5:1) | new --accent-text #0058d6 for text uses; #006bff kept for fills, focus, underline |
| scrollable-region-focusable | serious | .viewer-canvas (original letter pane) | scrollable region not reachable by keyboard | tabIndex=0, role=region, aria-label on the letter pane |

## After fixes — 21 views × themes, 0 violations

| View | Violations | Passes | Incomplete |
| --- | --- | --- | --- |
| intake | 0 | 38 | 0 |
| card: clean insurance | 0 | 45 | 1 |
| card: evidence highlighted | 0 | 45 | 1 |
| workflow form open | 0 | 46 | 1 |
| card: Greek | 0 | 45 | 1 |
| failure: cropped | 0 | 36 | 0 |
| hostile letter | 0 | 45 | 1 |
| intake [high contrast] | 0 | 38 | 0 |
| card: clean insurance [high contrast] | 0 | 45 | 1 |
| card: evidence highlighted [high contrast] | 0 | 45 | 1 |
| workflow form open [high contrast] | 0 | 46 | 1 |
| card: Greek [high contrast] | 0 | 45 | 1 |
| failure: cropped [high contrast] | 0 | 36 | 0 |
| hostile letter [high contrast] | 0 | 45 | 1 |
| intake [large text] | 0 | 38 | 0 |
| card: clean insurance [large text] | 0 | 45 | 1 |
| card: evidence highlighted [large text] | 0 | 45 | 1 |
| workflow form open [large text] | 0 | 46 | 1 |
| card: Greek [large text] | 0 | 45 | 1 |
| failure: cropped [large text] | 0 | 36 | 0 |
| hostile letter [large text] | 0 | 45 | 1 |

Incomplete: The 1 'incomplete' item on card views is color-contrast on letter text spans whose background axe cannot determine (overlapping highlight layers). Manually checked: letter text is #1c1917 on #ffffff paper (~17:1).

## Limits

- Automated checks find roughly a third of WCAG issues; this is not a conformance claim.
- Not a screen-reader test (issue #27).
- Mobile viewport not audited by axe; checked visually at 390px for horizontal overflow (none).

Raw: `axe-report.json`.

# Accessibility commitments

Accessibility is the product direction, not a final polish layer.

## Design commitments

- The core flow works with keyboard only.
- The result is understandable as linear text, not only as visual cards.
- Important information is never communicated by color alone.
- High contrast and large text are first-class states.
- Focus is visible.
- Error and uncertainty copy says what the person can do next.
- Avoid dense tables for primary output.
- Avoid jargon, blame, and alarmist wording.

## Blind and low-vision considerations

- Upload controls need real labels.
- Image/PDF processing status must be announced accessibly.
- Extracted evidence should expose the underlying text, not require visual comparison alone.
- Source highlighting must have a text equivalent.
- If read-aloud is added, use browser/OS speech output deliberately and disclose the mechanism.

## Cognitive accessibility

- One idea per sentence where possible.
- Actions numbered in execution order.
- Separate “do this” from “background.”
- Plain language target: roughly grade 6, without hiding legal/medical meaning.
- Uncertainty phrased plainly: “I cannot verify the deadline because the bottom of the page is missing.”

## Honesty boundary

Do not claim the product is validated by disabled users unless real users test it. Say “designed for” or “informed by accessibility practice,” not “proven for blind users.”

## Verification evidence

- Automated audit and keyboard walkthrough: [`ACCESSIBILITY-TEST-NOTES.md`](ACCESSIBILITY-TEST-NOTES.md).
- Real screen-reader pass: still untested; use the handoff checklist in
  [`ACCESSIBILITY-SCREEN-READER-CHECKLIST.md`](ACCESSIBILITY-SCREEN-READER-CHECKLIST.md).
- Raw axe, Lighthouse user-flow, keyboard, and tab-order evidence:
  [`evaluation/a11y/`](../evaluation/a11y/README.md).
- Screenshots tied to a commit: `evaluation/screenshots/a11y/`, with hashes in
  `evaluation/a11y/screenshots.json`.

Automated checks do not replace disabled-user testing. Keep the honesty
boundary above: "designed for", not "validated by".

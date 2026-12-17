# Screen-reader checklist — web demo

Status: **UNTESTED with a real screen reader.** VoiceOver is installed on this
Mac, but the audit environment is non-interactive and cannot drive speech
output or grant Accessibility permissions. Do not claim screen-reader
validation until this checklist is run and dated below.

Use synthetic sample letters only. Record pass/fail and the exact spoken text
for anything surprising.

## Setup

1. Open the production build in Safari or Chrome:
   `npm run build:web`, serve `app/dist`, then open the local URL.
2. Start VoiceOver: **Cmd-F5** (or System Settings → Accessibility → VoiceOver).
3. Use **Control-Option** as the VO modifier. Turn the screen curtain on
   (**VO-Shift-F11**) if you want to test without sight.
4. Use only the keyboard: Tab, Shift-Tab, Enter, Space, arrow keys.

## Path to test

| # | Step | Expected announcement / behavior | Result | Notes |
| --- | --- | --- | --- | --- |
| 1 | Load the page and press Tab once | "Skip to main content, link". The skip link becomes visible. |  |  |
| 2 | Press Tab again | Brand link, then "Display, button". Header controls are reachable before the intake form. |  |  |
| 3 | Tab to a sample and press Enter | Sample name, language, and outcome are announced; the sample is a button. |  |  |
| 4 | While processing | "Reading your letter" heading; the polite live region announces each step once: reading, finding facts, checking facts. No repeated chatter. |  |  |
| 5 | Result appears | Focus lands on the result heading and its full text is announced. |  |  |
| 6 | Tab to "Show in letter" and press Enter | Button announces "pressed"; the live region says which excerpt was highlighted and which fact it supports. The original-letter region exposes the same text. |  |  |
| 7 | Tab to the approval checkbox and press Space | Checkbox announces checked. "Prepare summary" changes from disabled to enabled. |  |  |
| 8 | Press Enter on "Prepare summary" | A labelled "Summary to share" text area appears with the plain-text summary. |  |  |
| 9 | Navigate to "New letter" and press Enter | Focus returns to the intake heading; the page is usable again. |  |  |
| 10 | Toggle High contrast and Larger text from Display | Switches announce on/off; the page remains linear and readable. |  |  |
| 11 | Open a refusal sample (Cropped page) | "I can’t read this letter safely" heading, the reason, and numbered recovery steps are announced in order. |  |  |
| 12 | Open a hostile sample | The injection warning names the flagged line and says it was not obeyed. Export stays gated until approval. |  |  |

## Test log

| Date | Tester | Screen reader / browser / OS | Result | Evidence |
| --- | --- | --- | --- | --- |
|  |  |  |  |  |

## What to report

- Any step where the spoken output omits information that is visible on screen.
- Any control that cannot be reached or activated with the keyboard.
- Any live-region message that repeats, interrupts, or arrives too late.
- Any place where color, position, or an icon carries meaning without text.

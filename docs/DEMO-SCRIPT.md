# Historical card-only cut — use [the current pitch](PITCH.md) instead

This archived script and its issue numbers predate the comparison demo. Human narration is required. See [current requirements](FINAL-SPRINT.md#eligibility-is-a-separate-gate).

The cut is **card-only**. Add the practice appeal only after Dimos shows two
consecutive clean browser runs and Nikolas posts an explicit **KEEP** on #28.
A recommendation is not approval. If the approved decision changes v1 scope,
update `docs/PRODUCT-SPEC.md` in the same PR.

## Event requirements (sourced 2026-12-15)

- Demo video saved in the HackerSquad project form and submitted for judging;
  a saved draft is not a submission.
- Explain the problem and who it is for.
- Run the project on screen with a real input and show the result.
- Show what you built, explain the design, and show a specific way Nexus was
  used with your coding agent and model option.
- End with: “My favorite feature about Fireworks Nexus is…” followed by a
  concrete build example.
- Length, presenter rules, languages, and captions are still pending. Recheck
  before recording.
- Deadline: **Dec 21, 2026 04:59 UTC**. The HackerSquad page still says “Not
  announced yet”; use the official site.

## Pending organizer questions

Do not present these as resolved:

- Whether synthetic documents count as “real input.”
- Maximum video length.
- Whether a human presenter is required.
- Whether synthetic narration or AI presenters are allowed.
- Accepted language and caption requirements.

The participant waiver says the official rules and submission guide will
confirm presenter, synthetic-narration/AI-presenter, language, and caption
requirements. No ban was found; that is not the same as permission.

## Before recording

- [ ] All pending rules are answered: real-input/synthetic documents, maximum
      length, presenter, language, and captions. Final submission recording
      stays blocked until they are answered.
- [ ] The exact on-screen input path is confirmed to meet the event rule.
- [ ] A redacted coding-session example and its matching project task are ready.
- [ ] One narrated timed run passed inside 1:46–2:06.
- [ ] Owner signed off on final narration.
- [ ] Clean browser window, zoom 100%, no bookmarks bar, notifications off.
- [ ] Synthetic documents only; no real mail or personal data on screen.
- [ ] Full close visible: “My favorite feature about Fireworks Nexus is…” plus
      a concrete build example.

## Required UI states

| State | How to reach it | Purpose |
| --- | --- | --- |
| Intake | Start screen | Show paste box, `.txt` upload, sample list, live-reading status |
| Processing | Submit the synthetic copy or choose a sample | Show named steps and live announcement |
| Clean card | Live synthetic copy after preflight, otherwise “Insurance denial, clean scan” | Keep the actual origin badge and verified facts visible |
| Evidence highlight | Activate “Show in letter” on Deadline | Show the exact source line |
| Safe refusal | “Cropped page, deadline missing” | Show “I cannot confirm the deadline” and recovery steps |
| Restart | Activate “Try another letter” on the refusal | Show the intake and samples again |
| Nexus/build proof | Redacted coding-session evidence and its matching task | Show actual build-time Nexus use without private values |
| Required close | End card/receipt | Say the exact required sentence |

## Script

### 0:00–0:12 — Problem and who it is for

**On screen:** intake screen.

**Narrator:** “A letter can decide whether someone pays money or misses an
appeal. Older people, second-language readers, and people who cannot see the
page clearly get the least help. This is PlainPaper Access.”

### 0:12–0:26 — Design and specific Nexus use

**On screen:** a redacted build-time Nexus usage view for one actual coding
session, with its matching task or commit. Pick the example from the builder’s
#25 evidence before recording; do not use runtime metrics as coding proof.

**Narrator:** “A model extracts and explains. Separate checks verify dates,
amounts, and source quotes. I used [coding agent] through Nexus to [specific
verified task]. The app also uses Nexus Auto for live reading.”

The [live matrix](../evaluation/nexus/matrix-live.md) is optional supporting
runtime evidence; it is not evidence of the coding session or the next browser
call. If showing the original single-call receipt, say that the validator at
capture rejected a reflowed sender quote; current offline replay accepts it.

### 0:26–0:36 — Input

**Live path:** paste a synthetic demo copy and select “Explain this letter”.
This is the closest version to “run the project on screen with a real input”:
the text enters the product and the result comes from the running app.

**Live narration:** “I’ll paste the text of a fictional insurance letter. The
browser reads pasted text or a text file; photo and PDF reading is roadmap.”

**Sample fallback:** choose “Insurance denial, clean scan”.

**Sample narration:** “This is sample playback of a fictional insurance
letter. No AI call is running for this sample.”

> Sample playback demonstrates the product states but is not a live model run.
> Until organizers confirm it qualifies, use playback for practice only. If
> there is no verified live card by 0:36, stop the take. Retry the approved
> input path or finish a practice run with clearly labeled playback.

### 0:36–1:04 — Result

**On screen:** the action card. Keep its actual origin badge visible.

**Narrator:** “PlainPaper shows what the letter is, what it means, and what to
do next. The deadline is January 14, 2027. The insurer denied four hundred
twelve dollars; that is not a bill. Meridian Benefit Insurance says that if I
want to appeal, it must receive the appeal in writing by that date.”

> Do not read out a model, latency, or cost number that is not visible on the
> badge or in a committed receipt.

### 1:04–1:24 — Evidence

**Action:** activate “Show in letter” on Deadline. The source line highlights.

**Narrator:** “This is the part that matters. Every important fact is checked
against the original line. This is the sentence the deadline comes from. The
card is not asking you to trust a chatbot. It is showing you the letter.”

**Action:** select “New letter”, then “Cropped page, deadline missing”.

### 1:24–1:44 — Safe refusal

**On screen:** safe refusal card, labeled “Sample playback · no AI call”.

**Narrator:** “Here the bottom of the page is missing. PlainPaper does not guess
the date. It says it cannot confirm the deadline, and tells the person to get a
complete copy of the page or ask a human. The safe answer is sometimes ‘I do
not know.’”

### 1:44–1:46 — Restart

**Action:** activate “Try another letter”. Show intake again before the close.

### 1:46–1:56 — Required close

**Narrator:** “My favorite feature about Fireworks Nexus is [one concrete
feature], because in this build it [one concrete, observable effect].”

> Fill the bracket only with something evidenced in the dashboard or receipts.
> Do not claim a feature that was not used.

## Do not say

- “Human recording is required by the event.” It is our team choice.
- “Synthetic narration or AI presenters are banned.” They are pending, not
  banned; we found no rule.
- “It is proven accessible for blind users.” Say “designed for” or “built to
  support”.
- “It files the appeal for you.” It does not send anything.
- “It works with any document.” Only synthetic fixtures are demonstrated.
- “It reads photos or PDFs” in the browser demo.
- “This sample is live.” Sample playback is never live proof.
- “Sample playback satisfies the real-input requirement.” That is unresolved.
- Any latency or cost number not shown in a receipt.

## After recording

- Watch once with sound off: is the story readable from the screen alone?
- Confirm the full close: the exact required sentence plus a concrete build
  example, with no extra claim after it.
- Re-check the final video length, format, captions, presenter, language, and
  upload destination in the [requirements note](research/VIDEO-REQUIREMENTS-2026-12-15.md).
- Before submitting, confirm the organizer’s answer on synthetic documents as
  “real input.”
- Confirm the video was saved in the HackerSquad project form and submitted for
  judging; a draft is not a submission.

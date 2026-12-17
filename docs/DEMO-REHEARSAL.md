# Demo rehearsal plan — card-only, live-first

Status: **provisional.** Official event requirements were sourced on
2026-12-15; pending rules and the “real input” question remain. The local
rehearsal capture is not the owner’s final recording or submission.
Owner: Nikolas. Rehearsal owner: docs/demo-rehearsal.
Rules recheck: Dimos owns #32. Use the [video requirements note](research/VIDEO-REQUIREMENTS-2026-12-15.md)
and the [sourced review on PR #43](https://github.com/nikolas-sapa/plainpaper/pull/43#pullrequestreview-6355198837).
Length, presenter, language, captions, and whether synthetic documents count as
“real input” are pending.

This plan derives the one-take demo in [`DEMO-SCRIPT.md`](DEMO-SCRIPT.md) into
a timed run. It is **card-only**: no appeal workflow, no form tour. It is
live only when a browser preflight returns a verified card on time. Sample
playback is the rehearsed fallback, not proof of a live model call.

## Decision gates

| Gate | Current state | Effect on recording |
| --- | --- | --- |
| #28 KEEP/CUT | **OPEN, no decision** | No appeal segment. Do not show, promise, or narrate the practice form. |
| #28 KEEP | Not approved | Optional segment only after Dimos shows two consecutive clean browser runs and Nikolas explicitly says KEEP. Re-time the cut if added. |
| #28 CUT | Not approved | Keep the card-only cut. If an owner keep/cut decision changes v1 scope, update `docs/PRODUCT-SPEC.md` in the same PR. |
| #32 official rules | Sourced requirements recorded; pending items remain | Rehearse now. Do not finalize the script or record the submission until the pending rules are answered. |
| “Real input” | **UNRESOLVED for synthetic documents** | A live synthetic paste is the closest path. Sample playback may not qualify. Ask the organizers; do not claim it satisfies the requirement. |
| Live runtime | Local proxy can call Fireworks; receipt exists | Use a live call for the clean card when available. If slow/unavailable, switch to sample playback and label it. |
| Committed receipt | First live receipt has `accepted: false` | Do not present that receipt as proof of a successful extraction. Use a refreshed successful receipt/redacted dashboard, or narrate it only as evidence that the validator rejected an unsupported sender span. |

Team choices — human recording with no AI-generated narration/video, one take,
a non-technical narrator, synthetic documents, and the card-only fallback — are
not event rules. Existing reports on #28 are inputs to the decision, not a
substitute for Dimos showing two clean browser runs and Nikolas saying KEEP. If both gates
clear, rehearse and re-time the optional practice-form segment: show user
approval, “PlainPaper stops here”, and the receipt’s **Submitted: no**. No real
portal or submission.

## Timed card-only run (target 1:56)

Times are elapsed video time, not wall-clock rehearsal time. The badge must
show where each result came from.

| Time | Beat | On screen | Narration intent | Hard stop |
| --- | --- | --- | --- | --- |
| 0:00–0:12 | Problem | Intake screen with synthetic sample visible; “Live reading on” visible if proxy is on | A letter can cost money or an appeal right; the people who need help most get the least help. | No product claims yet. |
| 0:12–0:26 | Design + Nexus proof | Redacted coding-session evidence with its matching task or commit | Model extracts; deterministic checks verify; one specific build-time Nexus example. | Runtime metrics are separate and cannot replace the coding evidence. |
| 0:26–0:36 | Input | Paste the approved demo input | Name the actual path; browser reads text only. | If no verified live card by 0:36, stop the take. |
| 0:36–1:04 | Card | Clean card with its actual origin badge | Name the denial, deadline, declined amount, sender, and next step. | Do not read the whole card. |
| 1:04–1:24 | Evidence | Activate “Show in letter” on Deadline; source line highlights | Show the line the deadline comes from. | Highlight and matching line visible. |
| 1:24–1:44 | Safe refusal | “Cropped page, deadline missing”; “Sample playback · no AI call” | No guessed date: get a complete copy or ask a person. | Show the refusal and recovery steps. |
| 1:44–1:46 | Restart | “Try another letter” → intake | Show the paste box and samples again. | Finish the card flow before the close. |
| 1:46–1:56 | Required close | Receipt/dashboard or clean card, no new UI claim | “My favorite feature about Fireworks Nexus is…” + one concrete, evidenced effect. | Exact sentence; no extra claim after it. |

Budget: 12 + 14 + 10 + 28 + 20 + 20 + 2 + 10 = **116 seconds**.

## Exact fallback rules

1. Off camera, try the synthetic letter through the proxy. A green health
   response only means the proxy is on. For a live take, require a timely
   verified card, a working deadline highlight, and the “Live AI reading”
   badge. Exact fixture text can resolve to playback even when live is on.
   For live preflight, append a fictional footer such as “DEMO COPY —
   synthetic letter prepared for live rehearsal” without changing the facts.
   A live synthetic paste is the closest path to “real input”; sample playback
   is not evidence that the requirement was met.
2. If preflight fails, playback is for practice only unless the organizers
   confirm that it qualifies. If a live take is still waiting at **0:36**, shows a refusal or warning instead of a verified card, or falls
   back to a fixture, stop that take. Open a fresh app tab or reload to return
   to intake without waiting for the old request. Don’t reuse the live intro.
3. Choose **Insurance denial, clean scan**. Say “This is sample playback of a
   fictional insurance letter. No AI call is running for this sample.” Keep
   its badge visible. Activate Deadline → **Show in letter**. Then choose
   **New letter** → **Cropped page, deadline missing** → **Try another letter**.
4. If separate runtime evidence is shown, label it as a past run. The first
   committed receipt shows an attempted live extraction rejected at the time
   of capture, not the clean sample or a successful live extraction.

Approved wording if showing the current first receipt:

> “This is the first live call. The model answered, and the separate validator
> rejected a reflowed sender quote. The current validator accepts the quote
> when we replay that response offline. This is not a new live call.”

## Dry-run setup

Run from the repository root on the recording machine:

```sh
node --version                         # record it in the rehearsal log
npm --prefix app ci
npm --prefix app run build
npm test
node scripts/evaluate.ts --out /tmp/plainpaper-demo-eval
npm --prefix app run dev           # http://localhost:5188
```

For the live clean card, also run:

```sh
set -a
source ./.env
set +a
node scripts/live-server.ts            # terminal 1, 127.0.0.1:8787
npm --prefix app run dev           # separate dev-server shell; proxies /api
```

Expected setup state:

- `npm --prefix app run build` exits 0.
- `npm test` exits 0.
- Evaluation reports `Overall: PASS` with 11/11 fixtures.
- The dev server serves the intake screen at the printed localhost URL.
- With the live proxy running, the composer shows “Live reading on”.
- The sample list includes “Insurance denial, clean scan” and “Cropped page,
  deadline missing”.
- Browser zoom is 100%, notifications are off, and no personal tabs or mail are
  visible.

The dry run is not a substitute for the timed rehearsal. Record the command,
exit code, timestamp, viewport, and any visible deviation in the rehearsal log
below.

## One timed end-to-end rehearsal

Perform in one sitting with a timer visible to the presenter, not in frame.

1. Load the intake screen. Start the timer.
2. At 0:12, explain the design and show one redacted build-time Nexus example.
3. At 0:26, enter the approved text. If no verified live card has landed by
   0:36, stop the take. Use playback only as an explicitly labeled practice
   fallback unless the organizer approves it for the submitted video.
4. At 1:04, activate Deadline → “Show in letter”. Confirm the matching line
   is visibly highlighted.
5. At 1:24, select “New letter”, then “Cropped page, deadline missing”. Confirm
   the safe refusal and recovery steps.
6. At 1:44, activate “Try another letter”. Once intake returns, say the
   required close.
7. Record elapsed time and any beat that ran over budget. Repeat once if the
   first run is outside 1:46–2:06, then escalate timing issues to the owner.

Pass condition: one complete run inside 1:46–2:06, with clean card, visible
source highlight, safe refusal, honest result labeling, and the exact close.
A cue pass is not a substitute for the owner’s narrated run: the final
narration and close still need owner sign-off. Local rehearsal footage is not
the submission recording.

## Recording checklist for the owner

- [ ] The pending official rules are answered, including whether synthetic
      documents count as “real input,” and this script matches them.
- [ ] Keep the appeal out unless Dimos shows two clean browser runs and Nikolas
      posts an explicit KEEP on #28.
- [ ] One narrated timed run passed; timing table and elapsed time are filled in.
- [ ] Confirm the exact clean-card input path qualifies for the final take.
      Until organizers approve playback as qualifying input, it is rehearsal
      only. Keep the actual origin badge visible.
- [ ] Prepare one redacted build-time Nexus example from #25, tied to a
      specific coding task or commit.
- [ ] Source highlight is visible on screen, not only announced.
- [ ] “Try another letter” returns to intake after the refusal.
- [ ] Safe refusal shows “cannot confirm the deadline” and recovery steps.
- [ ] No browser photo/PDF intake claim appears. Identify the on-screen photo
      wording as advice for getting a complete source, not an upload feature.
- [ ] Any live call is labeled live; any sample is labeled sample playback.
- [ ] No uncommitted latency or cost number is spoken.
- [ ] Private keys, emails, account data, and unredacted dashboard values are covered.
- [ ] Full close is present: the exact required sentence plus a concrete build
      example, with no extra claim after it.
- [ ] Owner signs off on final narration before recording.
- [ ] Owner saves the demo in the HackerSquad project form and submits for
      judging; a draft is not a submission. The rehearsal owner does not publish.

## Owner sign-off

- Narration approved, including the full close: _pending owner_
- Date/time: _pending_
- #28 decision: _pending_
- Official video-rule confirmation: _pending_
- Final recorded length: _pending_
- Final upload destination checked by owner: _pending_

## Submission claim checks

The [submission draft](SUBMISSION-DRAFT.md) is for owner review. Keep these
limits when finalizing it:

- Browser intake is text only. The cropped-letter refusal is sample playback;
  it does not demonstrate browser photo, PDF, or OCR support.
- The demo stays card-only unless the owner records a KEEP in #28.
- Use the [live Nexus matrix](../evaluation/nexus/matrix-live.md) for accepted
  CLI runs and measured cost/routing. The first receipt records a rejected
  sender citation; its offline replay is not a fresh call. Neither CLI
  receipt proves the final browser run.
- The keyboard and automated accessibility checks are recorded. A real
  screen-reader test (#27) and private per-builder Nexus evidence (#25) are
  still separate.

## Rehearsal log

### Dry run — 2026-12-15, 17:52 Athens

- Machine: macOS, Node `26.14.0`, npm `11.21.3`, Brave/Chromium headless at
  1440×1000.
- Commands and observed results:
  - `npm --prefix app ci` → exit 0, 71 packages, 0 vulnerabilities.
  - `npm --prefix app run build` → exit 0, Vite 6.4.6 build.
  - `npm test` → exit 0, **44/44 tests pass**.
  - `node scripts/evaluate.ts --out /tmp/plainpaper-demo-eval` → exit 0,
    **Overall: PASS (11/11)**.
  - Live proxy: `node scripts/live-server.ts` → live reading ON, `model=auto`.
  - Dev server: `npm --prefix app run dev -- --host 127.0.0.1 --port 5173`.
- No repository receipt was overwritten by this rehearsal.

### Timed cue rehearsal — technical pass; narration pending

This was a **silent cue rehearsal** with the earlier beat order; final human
narration still needs owner sign-off. It used a modified synthetic demo copy so
the clean path would not be intercepted by fixture playback. The browser
session was automated only to click the demo flow and capture screenshots; no
video or submission recording was made. The elapsed time validates the UI cue
cadence, not a human presenter’s pacing. The owner still needs one narrated
run before recording.

| Check | Observed | Result |
| --- | --- | --- |
| Total elapsed | **116.07 s** (target 1:46–2:06) | PASS |
| Submit timing | Submitted at 12.16 s | PASS |
| Live clean card | Live AI reading · `deepseek-v4p1-flash-1017-ultrafast` · 3.4 s · $0.01463; result at 15.73 s; “Verified · 4/4 facts” | PASS |
| Source highlight | Deadline button activated at 50.02 s; visible active mark; exact excerpt: “Any appeal must be received in writing by January 14, 2027.” | PASS |
| Safe refusal | Picked at 72.99 s; title “I can’t read this letter safely”; message starts “I cannot confirm the deadline — the bottom of the page is missing.”; badge “Sample playback · no AI call” | PASS |
| Nexus proof | Visible receipt at 92.02 s; `mode: live`, `routed_model: glm-5p3-flash`, 3173 ms, cost `$0.00024895`, validation `accepted: false` | PASS for validator proof, **not clean-card proof** |
| Required close | Finished at 116.07 s; no narration spoken | Cue pass; narrated close still pending |
| Fallback | Live call was fast; refusal intentionally used sample playback and remained labeled | PASS |

Known copy conflict: the cropped-page fixture still says “Take a new photo”.
Do not narrate that as browser photo intake. Say “get a complete copy of the
page or ask a human” unless the fixture copy is fixed before recording.

Screenshots committed for rehearsal evidence:

- `evaluation/screenshots/demo-rehearsal/01-live-clean-card.png`
- `evaluation/screenshots/demo-rehearsal/02-source-highlight.png`
- `evaluation/screenshots/demo-rehearsal/03-safe-refusal.png`

Do not treat the rehearsal badge as a committed receipt. For the final video, use the redacted build-time example for coding proof.
If showing runtime results too, use the public matrix rather than raw output.

### Recorded card-only browser rehearsal — 2026-12-15, Athens

**1:36.00**, from intake through the return to intake. This is a silent,
scripted browser capture, not a narrated run or submission video. It stops
before the separate Nexus evidence and closing beats in the 1:56 draft.

| Elapsed | Observed |
| --- | --- |
| 0:14.92 | Clean insurance-denial card: January 14, 2027, $412 denied (not billed), Meridian Benefit Insurance, Verified · 6/6 facts. Badge: “Sample playback · no AI call”. |
| 0:50.52 | Deadline → “Show in letter” visibly highlighted “Any appeal must be received in writing by January 14, 2027.” |
| 1:12.93 | Cropped-page sample refused to confirm the deadline, showed two recovery steps and no guessed date. Badge: “Sample playback · no AI call”. |
| 1:30.01 | “Try another letter” restored intake and the samples without a reload. |
| 1:36.00 | End of the capture after holding on the restarted screen. |

- **Path used:** the local proxy health check returned `live: true`, but that
  does not establish dependable live results. No fresh live model call was
  attempted during this run. The intake still showed “Live reading on” because
  the proxy was on; both result badges correctly said “Sample playback”.
- **Blockers:** the pending official rules and the owner’s narrated run and
  sign-off are still outstanding. Official event requirements were sourced on
  December 15, 2026 (Athens); length, presenter, language, captions, and the
  synthetic “real input” question remain pending. #28 had no owner KEEP. No
  appeal was shown. The fixture says “cut off in this
  photo” and “Take a new photo”; those describe the sample and getting a
  complete source, not support for browser photo uploads.
- **Evidence (temporary local files, not published):**
  `/tmp/plainpaper-card-rehearsal.axOTzl/card-only-rehearsal.mp4` and
  `run.json` alongside it. This is temporary local evidence, not a durable
  submission artifact. The browser automation asserted the card, the visible
  source mark, the refusal, and the reset. The capture does not measure human
  narration pace.

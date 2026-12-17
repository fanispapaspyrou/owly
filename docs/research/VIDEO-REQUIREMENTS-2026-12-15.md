# Final submission video requirements — re-check (issue #9)

> **Update (checked 2026-12-17):** the organisers moved the deadline. The rules page now says "Sunday, December 20 at 8:59 PM PST (Monday, December 21 at 04:59 UTC)". The 07:59 UTC times below are the earlier rule, kept as a record.

Checked: 2026-12-15. Sources accessed the same day.

## Sources

1. Official "What to submit" page — <https://ultra-fast-buildathon.fireworks.ai/what-to-submit>
2. Official rules — <https://ultra-fast-buildathon.fireworks.ai/rules>
3. Official event home / key dates — <https://ultra-fast-buildathon.fireworks.ai/>
4. HackerSquad builder guide, submission tab —
   <https://hackersquad.io/events/fireworks-ultra-fast-buildathon/resources?tab=submission>
5. Official participant waiver — <https://ultra-fast-buildathon.fireworks.ai/waiver>

## Confirmed requirements

| Item | Requirement | Source |
| --- | --- | --- |
| Project | A new project built Dec 14–20, 2026, using Nexus | Official home |
| Video | A video that shows the project working | What to submit |
| Video structure | Problem and target user → what you built and design → use of Fireworks Nexus with coding agent/model → working demo with real input and result → favorite-feature statement | What to submit |
| Required sentence | "My favorite feature about Fireworks Nexus is…" followed by a concrete build example | What to submit |
| Upload | Save the project, record/save the video demo in the project form, then submit for judging; a saved draft is not a submission | HackerSquad guide |
| Deadline | Project and demo video due Monday, Dec 21, 2026, 07:59 UTC | Official home, rules |
| AI assistance | Allowed but must be disclosed; builders must be able to explain their work | Rules |
| Presenter / AI narration | **Pending; no ban found.** The waiver says the rules and submission guide "will confirm who may present, whether synthetic narration or AI presenters are allowed, and the accepted submission languages or caption requirements." | Waiver |
| Reviewability | Judges can only score what they can access; links must work | Rules |

## Not specified (still pending)

The official rules page states: "Video length, presenter rules, languages, and
captions are pending." The HackerSquad guide states organizers "haven't added
extra submission or demo instructions yet" and advises asking the event team.

- Video length: not specified.
- Format/resolution: not specified.
- Presenter (human on camera vs voice-over): pending; no ban found. The waiver
  explicitly defers this to the official rules and submission guide.
- AI narration / AI presenters: pending; no ban found. The waiver explicitly
  names "synthetic narration or AI presenters" as something the rules will
  confirm.
- Language: not specified (English assumed for judges).
- Captions: not specified.
- Required ending sentence: confirmed on the "What to submit" page; not
  repeated in the rules page.
- HackerSquad generic steps are present: save the project, record and save a
  video demo in the project form, then submit for judging. Event-specific
  instructions are still absent; a saved draft is not a submission.

## Differences from `docs/DEMO-PLAN.md`

- `DEMO-PLAN.md` already includes the required closing sentence and the
  human-recorded one-take choice. Those remain compatible.
- `DEMO-PLAN.md` says AI-generated video/voice is prohibited by event rules.
  No official page we read prohibits it; the waiver says the rules will
  confirm whether synthetic narration or AI presenters are allowed. Keep the
  human-recorded plan as a **team choice** — it is safe under either reading —
  but do not state a prohibition that we cannot source.
- The official structure requires an explicit statement of the problem and
  target user, design, and Nexus usage. `DEMO-PLAN.md` covers all three; the
  new `docs/DEMO-SCRIPT.md` follows that order.
- Timing in `DEMO-PLAN.md` is a target, not a rule. Keep it flexible.

## Ambiguity to flag to organizers

Ask the event team on Discord or at submission office hours:

1. Maximum video length and preferred aspect ratio.
2. Whether narration must be live human voice, whether synthetic narration or
   AI presenters are allowed, and whether captions are required. The waiver
   says the rules and submission guide will confirm this.
3. Whether the video must be uploaded to HackerSquad directly or can be a
   public link (e.g. YouTube) embedded in the project form.
4. Whether "real input" excludes synthetic fixtures. Our demo uses synthetic
   documents for privacy; if real input is mandatory, we need a
   permission-cleared document or a recorded live intake of a synthetic PDF.

## Working assumptions until answered

- Target 2 minutes, one human narrator, English, burned-in captions if the
  tooling allows, uploaded through the HackerSquad project form.
- Use only synthetic documents on screen.
- End with the exact required sentence.

## Re-check — 2026-12-15 (second pass, issue #32)

Same official sources, re-read the same day, plus the participant waiver. No
change in the official rules; the waiver confirms presenter/AI narration is
still pending.

| Item | Status | Exact wording (source) |
| --- | --- | --- |
| Length | Still pending | "Video length, presenter rules, languages, and captions are pending." (rules) |
| Presenter / team visibility | Still pending | same sentence (rules) |
| Captions / language | Still pending | same sentence (rules) |
| File format / upload | Not specified; upload inside the HackerSquad project form | "record and save a video demo in the project form" (HackerSquad) |
| Required closing sentence | Confirmed | Say "My favorite feature about Fireworks Nexus is…" and finish with an example from your build (What to submit) |
| Real input on screen | Confirmed | "Run the project on screen with a real input." (What to submit) |
| Nexus shown specifically | Confirmed | "show a specific way you used Nexus" (rules) |
| AI video/voice | **Pending; no ban found** | Waiver: the rules and submission guide "will confirm ... whether synthetic narration or AI presenters are allowed." |
| Deadline | Confirmed on official site; HackerSquad still says "Not announced yet" | "Submissions close Monday, December 21 at 07:59 UTC." (rules) |
| Draft vs submitted | Confirmed | "Saving a draft does not submit it." (HackerSquad) |

### Consequences for our docs

- `docs/DEMO-PLAN.md` and `docs/TEAM-WORKFLOW.md` say AI-generated video/voice
  is prohibited. No official page we read prohibits it; the waiver says the
  rules will confirm whether it is allowed. Keep the human-recorded plan (it is
  safe either way), but cite it as a **team choice**, not an event rule.
- "Real input": showing only pre-written sample playback may not satisfy
  this. Prefer a live reading of a pasted synthetic letter (PR for #22) with
  the "Live AI reading" badge visible, then use samples for failure states.

### Go / no-go

- **Go** to rehearse with a 2–3 minute target.
- **No-go** to final recording until length, presenter, language, and caption
  rules are posted or an organizer answers. Ask on Discord / submission office
  hours (Dec 20, 18:00 UTC) and re-run this check immediately before recording.
- Also unresolved: whether synthetic documents count as the required "real
  input." The rules say "real input" but do not define it.

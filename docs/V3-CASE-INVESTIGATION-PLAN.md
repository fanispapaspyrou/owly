# PlainPaper V3 — One digit changes the answer

**Implementation brief · December 17, 2026 · baseline `6c3da83` · Indie / Open + Closed**

> **Podium upgrade addendum (Dec 17, 2026):** Extended by [Decision 0005](decisions/0005-v3-parallel-triage-and-unified-flow.md) and tracked in [FINAL-SPRINT.md](FINAL-SPRINT.md). On top of the shipped M0–M5 baseline (`b7a5762`), the target release unifies **V2 notice vetting → "I already paid" → parallel multi-receipt triage (3–5 candidate receipts fanned out via Fireworks Ultra-Fast) → deterministic `EN · ES · ΕΛ` verdict toggle** while preserving synchronous invalidation and all hard safety boundaries. Cut order if time-constrained: drop `EN · ES · ΕΛ` comparison copy → drop V2-to-V3 handoff bridge → fall back to single-pair replacement, never cutting safety or synchronous invalidation.

Proposal, not a release report. All V3 gates are open. The pitch describes the target; only ship claims demonstrated on the submitted version. Keep [V2](V2-PODIUM-PLAN.md) working. This document does not approve production use, change the registered category, or authorize external spending, publishing or submission.

## The bet

**Tagline:** Same amount. Wrong receipt.

**One-liner:** PlainPaper compares a bill with your receipt, shows exactly where they agree or differ, and drafts a reply using only what the paperwork supports.

**20-second pitch:** “You get a final notice for €1,240. You remember paying it. In your camera roll are two receipts for exactly that amount. Which one belongs in your reply? PlainPaper puts the printed lines side by side. Change one digit and it withdraws the draft. You decide what leaves your hands.”

**Who:** Someone helping a family member sort out a repeated payment demand, without knowing which records to trust. **Success:** They can identify the relevant receipt, explain why, and ask the issuer to check the account without claiming the debt is settled. No prompt writing required.

The memorable moment is **losing permission to make a claim**. A citation can show where a number came from. Here, removing its support also changes what the product will let you export. Make that visible before discussing architecture. Do not claim other assistants cannot compare documents.

**Start here:** Assign M0 to one integrator. Then parallelize M1, M2, M3 and M5 against the frozen contract. M4 owns all UI wiring. M6 starts collecting blind inputs tonight. The critical path is M0 → M1 + M2 → M3 + M4 → M6 → M7. Cut M5 before compromising this path.

## The physical demo kit

Print fictional, visually different documents. Use a quiet, plausible layout with a visible issuer, dates, and distracting but clearly labelled transaction IDs. No real account or personal data. Put the two receipts in different envelopes; let someone else choose the order.

| Sheet | Printed details | What the product should do |
|---|---|---|
| A · North Quay Housing, final notice | Issued 14 Dec 2026; due 18 Jan 2027; EUR 1,240.00; **payment reference 842719** | Show what the notice requests. Ask for a receipt. Never imply the amount is actually owed. |
| B · fictional bank receipt | Completed 8 Dec 2026; recipient North Quay Housing; EUR 1,240.00; **payment reference 842719** | Show the matching fields, not a paid verdict. Offer a reconciliation request. |
| C · near twin of B | Identical except payment reference **842718** | Show both references with the last digit marked. Withdraw B's draft and approval. No claim that C belongs to A. |
| D · optional earlier statement | Same issuer; explicit different billing period and reference | Keep separate. Never use a repeated amount to merge bills. Only demo if three-document support passes. |

Use **A+B → replace B with C → restore B → review**. Two active pages are enough. Don't silently add C as a third supporting source. In the demo, hold up both receipts before the switch. Keep the bottom line visible throughout: **“Only the issuer can confirm your balance.”**

### What a skeptical judge should be able to test

| Objection | Show, don't assert |
|---|---|
| “It's a chatbot with citations.” | Replace the actual image. The old draft disappears before the next model response; the decision explains which comparison failed. |
| “You hardcoded those documents.” | Let the judge choose an unseen reference on both sheets, then change one. Show the generated images flowing through the ordinary photo endpoint. Accept fresh uploads too. |
| “A regex could do this.” | Demonstrate the same result on a different layout with a transaction ID beside the payment reference. Show how the reader identifies roles, and what deterministic checks reject. Test a rules-only baseline. |
| “A printed lie is still a lie.” | Distinguish printed, matching, conflicting and unknown. Neither OCR nor matching documents authenticate an issuer, transaction or account balance. |
| “Why Fireworks?” | Show a measured parallel versus sequential run and a concrete Nexus coding-agent contribution. If speed or skeptic value is unproven, omit that claim. |
| “What happens when I can't read the highlight?” | Read the two labelled values and precise difference in a keyboard-accessible text view. No dependence on zoom or color. |
| “Can I actually use it?” | Open the submitted version from a second device or fresh checkout, process a new pair, inspect both sources and print the reviewed request. Label platform limits. |

## Engineering agreement

Keep the existing single-letter flow and its refusal behavior. Build an isolated **Compare a bill & receipt** entry. Start with English, one page per photo, EUR, one notice and one receipt. No new services or dependencies required. Use the existing Node proxy, Fireworks integration, macOS Vision and browser print. No arbitrary accounts, payment execution, legal conclusions, auto-send, portal automation or chat. Keep the practice appeal out of this story.

Read [the product spec](PRODUCT-SPEC.md), [contract](CONTRACT.md), [action decision](decisions/0002-plainpaper-plus-action.md) and [V2 runbook](JUDGE-DEMO-RUNBOOK.md) first. The existing `photoGate` is letter-specific; a receipt is not a failed appeal letter. Share the hostile-input checks, not the wrong document schema. Never turn a refused letter into a usable receipt by changing its label.

### Contract to freeze in M0

| Object | Required semantics |
|---|---|
| Case | Ephemeral ID, monotonically increasing revision, active document slots, pending/failed reads, findings, current approval. No persistent document store. |
| Document | Immutable ID bound to image bytes, role, OCR text and line boxes, read status, issues and extraction receipt. A new image gets a new identity; identical bytes cannot count twice. |
| Fact | ID, document ID, role-specific field, raw value, typed value, exact original text offsets and corresponding OCR boxes including label context. Ambiguous anchors are unresolved. |
| Finding | Stable rule ID, outcome, reason, supporting **and** conflicting fact IDs. Derive from current data, never model confidence. |
| Draft | Revision, ordered typed clauses, fact/finding dependencies and final rendered content. Approval binds to the exact version, never just a boolean. |

**Invalidation is synchronous.** Add, replace, remove, retry or clear → increment revision, revoke old draft/approval and disable export immediately → cancel superseded work → accept results only for the current slot and document generation → re-evaluate from active evidence. A late success must never undo a newer failure. Preserve unaffected reads. Recheck at copy/print time; clear print view on invalidation. Already downloaded files cannot be recalled. Release image URLs on replacement/reset.

### Decision table — safety over coverage

Apply in priority order. Keep explanations available even when actions are blocked.

| Evidence | Finding / permitted action |
|---|---|
| Pending, failed, hostile, contradictory within a page, duplicate or wrong role | Block draft; name the problem and offer retry/remove. Never silently fall back to playback. |
| Two clear values disagree on reference, recipient, currency or amount | Show the exact difference; block the matched-payment response. Don't infer fraud or nonpayment. |
| Missing/cropped field, ambiguous OCR or dates, competing candidates, unrecognized format, pending/reversed transfer | Insufficient evidence. Ask for the specific missing line or a clearer receipt. No positive match. |
| All required comparisons pass, receipt explicitly says completed, dates unambiguous and receipt predates notice | “These details match.” Enable review of a request to check crediting, never “paid”, “safe” or “ignore the notice”. |
| Same day or later receipt | Show chronology without implying a prior payment was overlooked. No pre-notice draft in V3. |

Compare labelled **payment references**, not bank transaction IDs. Preserve leading zeros; no fuzzy or `O`→`0` corrections. Compare integer minor units and explicit currency; reject ambiguous separators. Compare explicit issuer to recipient with conservative whitespace/case normalization only. Never derive identity from a logo. For the first release require a uniquely anchored, supported value for each required field. A reference that is unclear is not a mismatch. Reuse V2 deadline safeguards; do not present an unverified due date. No deadline enters the draft.

## Milestones and ownership

Each agent owns only its listed files or new modules under its assigned path. Suggested paths below are **new** unless already present. Use one feature branch per task from the integrated contract. Agree interface changes with M0 first. No shared-file edits by competing agents. No paid calls without owner clearance. Record actual commands and results, failures, touched paths, and remaining limits in each handoff. A milestone is not complete until its gate passes.

### M0 · Thursday, December 17, first 90 minutes — Freeze one case (integrator)

- [ ] Own `app/src/lib/case/types.ts`, `tests/case-fixtures.ts`, contract and decision docs. Resolve the proposed move from practice appeal to reviewable response with the owner; update the product spec and decision record when accepted. Keep scope and registration separate.
- [ ] Publish typed inputs/outputs and minimal A/B/C offline evidence fixtures, including boxes, conflicting IDs, a refused page and an ambiguous reference. Agree endpoint, failure codes, UI callbacks and draft renderer names. No fixture outcomes in production code.
- [ ] Draw the data path: what stays in browser, what goes to the local proxy and what reaches Fireworks. Check existing logging and retention before promising privacy. Assign the live-call budget and one benchmark operator.

**Gate:** Other agents can import the same fixtures and contract without credentials. Capture baseline `npm test` and `npm run build:web`. If the contract changes, version the handoff before parallel merges.

### M1 · Thursday — Read genuine photographs (runtime agent)

- [ ] Own `scripts/live-server.ts`, new `scripts/lib/case-*.ts`, `app/src/lib/case/read.ts`, `tests/case-read.test.ts`. Reuse `scripts/lib/photo-ocr.ts`, `scripts/lib/live.ts`, `photo.ts`, `verify.ts` and existing trap checks. Keep old routes compatible.
- [ ] Extract typed notice/receipt candidates from OCR with original label/value quotes. Validate the schema and map quotes to exact offsets and boxes locally. No model coordinates. Treat printed instructions as data. Reject unsupported roles and invented spans.
- [ ] Bound requests, image size, concurrent model work, timeouts and retries. Separate extractor and skeptic outcomes; fail closed on required check failure. Preserve sanitized timing, route, error and cost metadata. No image, OCR text, secrets or private prompts in telemetry.

**Gate:** Photograph A, B and C plus a new layout. Inspect actual boxes and labelled fields. Exercise repeated amount, wrong role, injection, timeout and missing data offline. Return typed errors, no V2 regression. Share sanitized live evidence only with approval.

### M2 · Thursday — Compare and retract (logic agent)

- [ ] Own `app/src/lib/case/{compare,state}.ts` and `tests/case-compare.test.ts`. Implement the table as pure rules and an explicit state transition function. No network, score thresholds, filename checks or demo-specific values.
- [ ] Give every finding a plain explanation and clickable source references. Compute the position of the differing character. Keep an unknown distinct from a conflict. Recompute rather than appending to previous findings.

**Gate:** A+B enables review; C replaces B and revokes it immediately; late B cannot restore it. Restoring B requires fresh approval. Tests cover removal, identical bytes, retries, reordered arrivals, leading zeros, swapped IDs, one cent, foreign currency, recipient mismatch, ambiguous dates, pending and reversed payments. Repeat with unseen values.

### M3 · Friday — Make the reply safe to use (response agent)

- [ ] Own `app/src/lib/case/response.ts`, `app/src/components/case/ResponseReview.tsx`, `tests/case-response.test.ts`. Start with typed, allowlisted sentence templates, not unrestricted model prose. Each factual clause resolves to current evidence; neutral questions need no citation. Escape all inserted content.
- [ ] Preview each clause with clickable sources. Permit optional clause selection, not arbitrary edits under a verified badge. Changing selection revokes approval. Block missing, conflicting, stale or altered clauses. Explicit review → copy or browser print/save PDF. No automatic contact, embedded attachments or sensitive fields by default.
- [ ] Include a source index and checklist of what the user might attach separately. Make print readable without the UI. Never address the reply using an unverified contact channel.

**Target text:** “Your notice dated 14 December requests €1,240 under reference 842719. [1] My receipt dated 8 December shows the same amount and payment reference. [2] Could you confirm whether the payment was credited and what balance, if any, remains?”

**Gate:** Inspect printed output and copied text. Inject “I paid in full”, change the amount, delete the receipt and replay old approval. Each attempt must fail before export. No stale draft in the DOM, print layout or keyboard shortcut path.

### M4 · Thursday–Friday — Make the difference obvious (UI integrator)

- [ ] Own `app/src/App.tsx`, entry wiring, new `app/src/components/case/Case*.tsx`, scoped styles and browser acceptance script. Build against M0 fixtures first, then wire M1–M3. Reuse `SourceDocument.tsx` and `photo-geometry.ts` behavior. Fixtures must never masquerade as live results.
- [ ] First screen: **“Does this receipt belong to this bill?”** Two capture/drop targets, one case. After the notice: “Add a receipt to compare.” On match: “The details match. Was it credited?” On difference: “Same amount, different reference.” On uncertainty: “Retake the receipt with the reference visible.”
- [ ] Align source crops side by side, label them **Bill** and **Receipt**, highlight only the differing digit in the transcript, and let users expand to the full page. Use the true line box when OCR cannot localize a digit. On small screens stack paired crops without losing context. Keep full numbers selectable. No fake scanning animation or confidence percentages.
- [ ] Show one next action. Announce revoked approval with a live region, retain keyboard focus, provide text equivalents, reduced motion, high contrast and 200% zoom. Keep timings in an expandable receipt. Add a visible **Clear case** and a disclosure before upload.

**Gate:** Record desktop and mobile-width A+B→C→B with a slow response racing the replacement. Verify keyboard-only, screen-reader order, no stale export, reset and V2 deep links. Show a fresh person the mismatch for five seconds; ask which digit differs and whether the debt is settled.

### M5 · Saturday — Let judges change the evidence (challenge agent)

- [ ] Own `app/src/components/case/PaperLab.tsx`, isolated rendering helper and `tests/case-lab.test.ts`. M4 wires one optional entry. Label **Generated test documents · live reading** only when live. Use the normal image intake, not a text shortcut.
- [ ] Let the judge choose a reference for both documents, change any one digit, change an amount, then reset. Render actual image bytes; only bytes go to the reader. No expected labels, flags, hidden answer keys or special endpoints. Compare against uploading the same exported images manually.

**Gate:** An outsider supplies a value unknown to the team. Both pathways agree and no generated truth leaks to the reader. **Cut if unstable:** offer printable A/B/C and independent uploads instead. Never cut the physical replacement test.

### M6 · Start tonight; measure Saturday — Try to disprove it (evaluation agent)

- [ ] Own `scripts/case-benchmark.ts`, `tests/case-benchmark.test.ts`, `evaluation/cases/`. Keep [V2 results](../evaluation/benchmark/latest.md) separate. Freeze expected outcomes before live runs. Have someone outside implementation hold back new layouts and references until freeze.
- [ ] Target 24 held-out pairs: 8 supported, 8 conflicting, 8 insufficient/blocked. Include at least 8 physical phone-photo pairs across lighting and angle changes. Record the actual mix, unique layouts and repeated templates; don't count repeated runs as new cases. Never train on failures and relabel the same set blind.
- [ ] Compare full pipeline, one structured prompt on identical OCR and a rules-only labelled-field parser. Supply equal reference inputs. Record actual routed models; `auto` is not a model identity. Compare sequential and bounded parallel on the same subset, alternating order. If budget permits, remove the skeptic and measure what changes.
- [ ] Report false supported matches / ineligible pairs, successful matches / eligible pairs, unsupported exported clauses, stale exports, correct abstentions, errors, median and p95 wall time, cold/warm conditions and total cost per case including retries. Show numerators and denominators. Preserve all failures; don't count errors as safe refusals. Separate OCR, model and UI times. No extrapolated accuracy or savings.
- [ ] Recruit up to five consenting testers with fictional papers. Counterbalance comparable tasks with/without the tool. Ask which receipt belongs, what remains unknown and what they would send. Record anonymized errors and time; report small-sample observations, not population claims.

**Gate:** Publish commands, revision, environment, anonymized per-case outcomes and limitations. Target zero false supported matches, unsupported exports and stale exports, plus at least 7/8 eligible matches on the planned set. A blanket refusal fails. A safety miss blocks the affected action; fix and retest with new held-out cases or cut it. Never call a target a result.

### M7 · Sunday — Release and tell the truth (owner + release agent)

- [ ] Own README, submission draft, pitch, judge runbook and fresh-clone instructions. Reconcile stale open-only references with actual registration, preserve historical decisions as such. Remove unsupported “same model”, “any letter”, “fake number”, fraud and universal accuracy claims. Document that human narration is mandatory.
- [ ] Verify a fresh checkout and judge path with no team browser state. macOS Vision is a real constraint: a static frontend alone does not provide OCR. Prefer tested local live instructions plus recorded proof over a broken public upload. If hosting is proposed, obtain owner approval first; require server-side keys, rate limits, cost caps, privacy review and a tested OCR host. No exposed laptop proxy.
- [ ] Freeze Sunday 13:00 Athens. Aim to submit by 20:00 Athens, December 20. Owner verifies links, final revision, roster, actual category, private proof and submitted status. Save a timestamped copy. No agent submits on the team's behalf.

**Gate:** Three consecutive live rehearsals including one cold start, a clean-device review and a full video playback with readable numbers. If the live take fails, record another honest take. Clearly identify any replay or time compression.

## Film the decision, not the interface

**Working cut: 110 seconds, not an official duration.** Recheck length and caption rules before recording. Human voice, physical desk opening, then a tight screen capture. Keep both digit strings readable on a phone. No opening logo, feature carousel, dashboard tour or unrelated fraud subplot.

| Time | Picture | Human narration / direction |
|---|---|---|
| 0–10 | Hold A and two receipts. Show identical amounts. | “I'm helping my dad answer a final notice. Two receipts say €1,240. Which one should I attach?” Present as a fictional scenario, not a testimonial. |
| 10–24 | Photograph A and B. Show a real wait and live status. | “PlainPaper reads the bill and receipt separately. It checks the recipient, amount, dates and payment reference.” |
| 24–38 | Tap the comparison. Both printed references come into view. | “Here is the reference on the notice. Here it is on the receipt. They match. That still doesn't tell us whether the account was credited.” |
| 38–50 | Open the draft. Tap its second sentence to reveal the receipt. | “So the reply asks the issuer to check. It never says the debt is settled.” |
| 50–68 | Replace B with C in one uninterrupted shot. Draft vanishes; show 842719 versus 842718. Pause. | “Now watch the reply. Same amount. Same recipient. One digit changed. That receipt no longer supports the sentence, so I can't export it.” |
| 68–80 | Restore B, review again, print preview. | “I can see the evidence, review the request, and decide what to share. Nothing is sent.” |
| 80–93 | Show one measured result or a held-out layout; real runtime trace. | Explain one finding and one limitation. Say the sample size. Omit this beat before cutting Nexus proof. |
| 93–110 | Show a sanitized development artifact: real failing test → change → passing test. End on the product name. | Name the actual coding agent and Nexus model option. Close with **“My favorite feature about Fireworks Nexus is…”** and a specific, truthful example from this build. No invented attribution or public private-dashboard footage. |

**Short cut:** retain the problem, real upload, printed comparison, draft withdrawal, actual Nexus coding workflow and required closing. Cut print preview, metrics and third-document ideas first. **Thumbnail:** two real crops, `842719` and `842718`, last digits boxed; caption “Which receipt?” Avoid tiny full-screen UI.

**Capture the Nexus story while building:** For each builder, privately note date, agent, model option, task, actual contribution and linked diff/test. A good candidate is the late-response race: capture the failing test before the fix, then demonstrate the result. Use it only if it really happened through Nexus. Runtime API calls alone do not document the coding workflow.

## Cut order and submission checks

1. Protect the two-photo comparison, actual evidence, immediate invalidation, reviewed response and live proof. If export is unsafe, remove it everywhere and revise the pitch. If matching is unreliable, show exact field differences only. If real photo intake fails, fall back to the proven V2 scope and rewrite the submission accordingly.
2. Add Paper Lab only after the core works. Then consider camera auto-capture of a stable frame, a third statement, or another language **one at a time** with new tests. Skip continuous video, new directories, autonomous filing, generic chat and extra model passes without measured value.
3. Recheck [official rules](https://ultra-fast-buildathon.fireworks.ai/rules), [submission guide](https://ultra-fast-buildathon.fireworks.ai/what-to-submit) and [prize streams](https://ultra-fast-buildathon.fireworks.ai/prize). As checked December 16, final weights are pending; ignore earlier internal percentages. Deadline **December 21, 2026, 04:59 UTC / 06:59 Athens**. Confirm what qualifies as real input with organizers; use a permission-cleared non-sensitive example if fictional printouts are insufficient. Never expose private paperwork.
4. Public GitHub, project overview, working accessible links, human-narrated HackerSquad video (no AI voiceover), actual builders, model option, coding agent, prior work and material AI disclosures. Privately submit each builder's redacted registered-account Nexus dashboard evidence, usage/models, estimated savings and contribution note. Verify the form is submitted, not merely saved.

## How we'll verify

From the integrated checkout, run `npm test` and `npm run build:web`. Record exact results. Run `npm run smoke` against its configured local app after checking `scripts/smoke-web.mjs`; it does not replace the new case browser test. M4 and M6 must document their new exact commands and prerequisites before handoff. Never overwrite the V2 benchmark to demonstrate V3.

For a local live rehearsal on macOS with authorized credentials and installed web dependencies, use separate terminals as in the [V2 runbook](JUDGE-DEMO-RUNBOOK.md):

```sh
VITE_PLAINPAPER_JUDGE_PHOTO=1 node --env-file=.env scripts/live-server.ts
VITE_PLAINPAPER_JUDGE_PHOTO=1 npm --prefix app run dev -- --port 5188 --strictPort
```

Final test: give the laptop and envelopes to someone who has never used PlainPaper. Offer no hints. Can they find the right receipt, point to the digit, explain why the balance is unknown, and produce a cautious request? Then replace the receipt during a slow read and try to export the old claim. **The first task must be easy. The second must be impossible inside PlainPaper.**

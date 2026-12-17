# HackerSquad submission draft (issue #14)

Status: **draft for owner review. Do not paste into HackerSquad until Nikolas approves.**
Every claim below links to evidence. Anything not yet evidenced is marked.

> **Demo cut:** [vet the notice, check the receipts, review the reply](PITCH.md). No automatic payment or filing.

## Required form fields (from the HackerSquad builder guide)

- [ ] Project name
- [ ] Description
- [ ] Repository link
- [ ] Technologies used
- [ ] Team roster complete
- [ ] Video demo recorded and saved in the project form
- [ ] **Submitted for judging** (a saved draft is not a submission) and shown as submitted
- Track/category: Indie, Open + Closed. Confirm against the team's actual registration.

## Video rules (sourced)

- **Event requirement:** explain the problem, run the project on screen with a
  real input, show a specific way Nexus was used, and end with “My favorite
  feature about Fireworks Nexus is…” plus a concrete example from the build.
- **Human narration required:** no AI voiceover. Recheck the submission guide before recording.
- **Open question:** whether synthetic documents count as “real input.”

## Project name

Owly

## Tagline (≤ 1 line)

Owly vets official notices for traps, triages candidate receipts in parallel via Fireworks Ultra-Fast, and drafts a reply only while the paper supports it.

## Description

**Problem.** A final notice arrives in bureaucratic English after a transfer. A family member who reads another language has several bank receipts—two for the exact same amount, and one even has the bill's six digits printed as the bank's transaction ID while the payment reference is one digit off.

**What we built.** Owly unifies notice vetting and receipt triage in one evidence-gated flow:
1. **Vet the notice:** verify deadlines and amounts on the printed ink, check IBAN checksums and sourced official phone numbers, block printed prompt injections, and flip the verdict to English, Spanish, or Greek in milliseconds without altering verified facts.
2. **Triage candidate receipts in parallel:** drop one or multiple candidate receipts without re-uploading the notice. Owly fans out parallel Fireworks extraction and skeptic checks, isolates the matching completed receipt, flags wrong-field/off-by-one references and cropped pages, and unlocks a cautious cited reply asking whether the payment was credited.
3. **Evidence-governed permission:** removing or replacing the supporting receipt withdraws the draft and approval immediately—before the next model response finishes. Nothing is sent automatically, and only the issuer can confirm the balance.

**How it works.** Local macOS Vision OCR reads photographed pages. Fireworks runs extraction and a second skeptic pass in parallel across candidate documents. Local deterministic rules validate labelled values, IBAN checksums, phone directories, dates, amount/currency, parties, transfer status, and payment references (distinct from bank transaction IDs), then assemble a cited request from allowlisted sentence templates.

**Accessibility.** Keyboard-only flow, visible focus, semantic headings,
live announcements, high-contrast and large-text modes, deterministic `EN · ES · ΕΛ` copy switching, no color-only
meaning. Designed for accessibility; not yet validated with disabled users.

**Measured live evaluation (24 held-out pairs: 10 real phone-photo pairs / 20 photos + 14 rendered pairs).** In our post-fix live Fireworks rerun (`evaluation/cases/latest.md`, with the initial blind run preserved verbatim in `evaluation/cases/blind-run-1.md`), Owly V3 achieved **0/16 (0%) false supported matches**, **7/8 (88%) eligible matches**, **16/16 (100%) safe abstentions**, **0 unsupported exported clauses**, **0 stale exports**, and **0/24 runtime errors** at **1.66 s median wall time** and **$0.0021/case** (`deepseek-v4p1-flash-1214-ultrafast`, `glm-5p3`) — versus **3/16 (19%)** false matches for a rules-only parser and **1/8 (13%)** eligible matches, **6/24** errors, and **1** unsupported clause for a single-prompt LLM baseline. On a 6-pair alternating-order timing run (bill + receipt, concurrency 2), bounded parallel execution cut median wall time from **3.08 s** (sequential) to **1.73 s** (median per-pair delta `-1,385 ms`, ~1.78× faster).

**Nexus — complete before submitting.** Name the actual coding agent and registered model option, one concrete task, the resulting change and how it was tested. Separate coding-agent evidence from runtime inference.

## Technologies

TypeScript, React 19, Vite, Node.js (native TS), Fireworks AI / Nexus, macOS Vision, node:test.

## Links

- Live site (no-key sample demo): https://meetowly.com
- Repository: https://github.com/dimos-vasalakis/PlainPaper-hackathon
- Demo video: _pending recording_ (see `docs/PITCH.md`)

## Evidence index

Only the comparison rows below test the V3 case flow. Earlier reader and CLI evidence is not a live comparison result. Add `#12` clean-clone reproduction notes before final submission.

| Claim | Evidence | Type |
| --- | --- | --- |
| Comparison, stale approvals and export checks | `tests/case-integration.test.ts`, `scripts/case-acceptance.mjs` | stubbed OCR and models |
| Parallel multi-receipt triage & EN/ES/ΕΛ verdict copy | `tests/case-triage*.test.ts`, `scripts/triage-acceptance.mjs` (unified journey, desktop + mobile, axe) | unit + browser, samples |
| Live parallel fan-out & held-out photo benchmark (24 pairs: 10 real phone-photo pairs / 20 photos + 14 rendered pairs) | `evaluation/cases/latest.md` (post-fix rerun: 0/16 false matches, 7/8 eligible matches, 16/16 safe abstentions, 0/24 errors, 1.66 s median, $0.0021/case; 1.73 s parallel vs. 3.08 s sequential on 6 alternating bill+receipt pairs, concurrency 2, median per-pair delta -1,385 ms) and `evaluation/cases/blind-run-1.md` (preserved initial blind run) | live benchmark (post-fix + blind preserved) |
| V2 38-letter live benchmark vs. naive LLM | `evaluation/benchmark/latest.md` and `latest.jsonl` | live benchmark |
| Live extraction via Nexus | `evaluation/nexus/matrix-live.md` and `matrix-live.jsonl` (five synthetic CLI cases) | live CLI |
| Labeled live reading in the browser | `docs/LIVE-RUNTIME.md`; synthetic browser cue run in `docs/DEMO-REHEARSAL.md` | unit + stub + live rehearsal |
| Evidence must match the letter | `app/src/lib/verify.ts`, `tests/validators.test.ts` | unit |
| Safe refusals (cropped, blurry, conflicting, empty, malformed) | `evaluation/results/latest.md` | mock |
| Prompt-injection defense | `docs/SECURITY-HOSTILE-DOCUMENTS.md`, evaluation results | unit + mock |
| Malformed model output rejected | `npm run evaluate` (`Malformed output` check) and `tests/live.test.ts` | mock + unit |
| Accessibility | `docs/ACCESSIBILITY-TEST-NOTES.md` and `evaluation/a11y/`; unified journey axe-clean in `scripts/triage-acceptance.mjs`; V3 screen-reader pass pending | automated + manual keyboard |
| Privacy / data path | `docs/LIVE-RUNTIME.md` (current live browser path); `docs/DATA-PATH-REVIEW.md` (historical sample-only review) | review |
| Fixtures are synthetic | `samples/FIXTURES.md` | review |
| Cost, routing, and latency to response headers | `evaluation/nexus/matrix-live.md`; small synthetic CLI sample only | live CLI |
| Per-builder Nexus usage | _pending #8_ | owner-private |

## Do not claim

- Live photo reading in the static build, browser PDF intake, or live V3 results from a stubbed run.
- "Validated by blind users" or any disabled-user testing.
- Cost or latency numbers beyond the committed receipts.
- That it works on any document, or gives legal/financial advice.
- Automatic submission, payment, or filing.

## Material AI assistance disclosure

The rules ask teams to disclose material AI assistance. Suggested text:

> This project was built with AI coding agents connected to Fireworks Nexus.
> All product claims are backed by committed tests and receipts, and every
> builder can explain the implementation.

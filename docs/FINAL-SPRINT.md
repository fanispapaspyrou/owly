# Owly handoff · Thursday, December 17, 2026

**First awake?** Comment on [pinned tracker #15](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/15) with your lane and ETA. Do **#8**, then take **#9**. No printer? Start **#12** and arrange capture. Leave the UI to the product owner unless you agree otherwise. You don't need an API key to start.

## See the product in five minutes

From a clean checkout with Node 22.18+ and npm:

```sh
git switch main
git pull --ff-only
npm --prefix app ci
npm --prefix app run dev -- --port 5188 --strictPort
```

Open `http://localhost:5188/` (the landing page) → **Try the €1,240 notice**. On the vetted notice choose **I already paid: check my receipts** → **Add the four sample receipts**. B matches; C has `842719` in the bank-transaction-ID field; D is cropped; E is from another month. Approve the reply, open **Demo kit** → **Swap B for decoy C**: the draft and approval disappear at once. **Restore B** needs a fresh review. This is a **sample**, not live inference. The earlier single-pair flow stays at `/?mode=case`.

**The story:** Someone gets a final notice for €1,240 after making a transfer. Two receipts show the same amount. Which one should they send? In the *special printed challenge*, even the right digits appear on the wrong receipt: transaction ID `842719`, payment reference `842718`. Show the labels, not just the digits. The ordinary sample demonstrates the digit change; generate the collision separately with `node scripts/print-v3-demo-kit.ts --id-collision` (Playwright Chromium). Print from `/tmp/plainpaper-v3-demo-kit`. Keep rehearsal pages out of the benchmark.

For demo PDFs and browser tests, if Chromium is missing run `(cd app && npx playwright install chromium)` after `npm ci` in the web project. Not needed for the manual sample.

**For #9 only:** from the repo root, list the exact fictional print text for each photo slot. Print one document per page in the intended layout, **excluding the filename**. Use the filename to save the capture, not as printed evidence. Follow the [capture conditions](../evaluation/cases/README.md).

```sh
node --input-type=module <<'JS'
import { CASE_BENCHMARK_PAIRS } from './evaluation/cases/manifest.ts';
for (const pair of CASE_BENCHMARK_PAIRS.filter(pair => pair.sourceKind === 'physical_photo')) {
  for (const document of [pair.bill, pair.receipt]) {
    console.log('\n---', document.imagePath, '---\n', document.rawLines.join('\n'));
  }
}
JS
```

## What shipped vs. what hasn't

[PR #7](https://github.com/dimos-vasalakis/PlainPaper-hackathon/pull/7) merged at `b7a5762`. Two entry points still exist. The default reader explains a letter, cites lines and flags risks. The comparison checks **one English, single-page bill or notice and one single-page receipt**. Don't assume reader checks carry over. Paper Lab makes challenges, not a third user task.

The live comparison uses local Mac Vision OCR, parallel Fireworks extraction and checking, then local rules over labelled evidence. Check recipient, amount and currency, payment reference, completed status and timing. Missing evidence should lead to a retake, not a guess. Only a supported pair unlocks a cited template asking the issuer to check credit. The user reviews before copying or printing. No sending, payment, authentication or proof of settlement. Already exported copies can't be recalled. See [design decision](decisions/0004-v3-case-comparison-and-reply.md).

| Baseline from PR #7 | What it establishes |
|---|---|
| `npm test` → 265 passed; `npm run build:web` → passed | Regression suite and build, not live accuracy |
| `node scripts/case-acceptance.mjs` → desktop/mobile passed | Browser flow with stubbed OCR and models |
| `node scripts/case-kit-ocr.mjs` → 30/30 fields | Mac Vision on five rendered sheets with known candidates |
| `node scripts/case-benchmark.ts --offline --no-write` → 24/24 expected verdicts, zero false supports or stale exports | Fixture behavior only; **no live V3 score yet** |

**Shipped since:** the parallel multi-receipt triage engine (#17, [Decision 0005](decisions/0005-v3-parallel-triage-and-unified-flow.md)), the unified notice → receipts → reply journey (#10, PR #21; browser proof: `node scripts/triage-acceptance.mjs`), 20 physical phone-photo captures (#9, kept out of Git), and the live Fireworks V3 benchmark + alternating parallel timing (#11, [latest.md](../evaluation/cases/latest.md) post-fix rerun: `0/16` false matches, `7/8` eligible matches, `16/16` safe abstentions, `0/24` errors, `1.66 s` median, `$0.0021`/case; `1.73 s` parallel vs. `3.08 s` sequential on 6 alternating pairs; initial blind run preserved in [blind-run-1.md](../evaluation/cases/blind-run-1.md)). **Not shipped:** final judge verification (#12), video (#13) and submission confirmation (#14). Static builds are sample-only for comparison. [Live setup](../README.md#live-photos) needs macOS, Swift, server-side credentials and explicit spend approval. OCR text leaves the machine. Use fictional pages, never personal documents.

## Who does what (Athens time, proposed owners)

| When | Owner and issue | Exit condition |
|---|---|---|
| Thu morning | Both · [#8 Nexus](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/8) | Confirm Indie / Open + Closed against registration, record each builder's real coding contribution privately. Runtime API traffic is not coding-agent proof. |
| Thu morning | First awake · [#9 photos](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/9) | Follow [exact slots](../evaluation/cases/README.md): ten pairs, 20 photos, independent capture where possible. Keep photos out of Git. |
| Thu–Fri | Logic/Runtime · [#17 parallel triage](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/17) | Bounded parallel multi-receipt triage (3–5 candidates via Fireworks Ultra-Fast, reusing `compare.ts`), synchronous revocation on active-match change/removal, and deterministic `EN · ES · ΕΛ` verdict copy (`ui-copy.ts`), with unit tests passing. |
| Thu–Fri | Product owner · [#10 journey](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/10) | Unified flow: vet notice (V2 traps + `EN · ES · ΕΛ`) → "I already paid" without re-upload → drop 3–5 receipts for parallel triage → inspect diff/ink → review cited English reply. A first-time user can find the discrepancy and explain what to do without coaching. |
| Fri | Evaluation owner · [#11 live proof](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/11) | Approval first. Report actual counts, failures, and latency (photographed vs rendered, plus parallel stack vs sequential fan-out timing). No tuning on held-out data. |
| Thu and Sat | Non-author · [#12 reproduction](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/12) | Clean clone, no-key path, live path, unified + multi-receipt triage + `EN · ES · ΕΛ` toggle, failure recovery and signed-out links tested on final commit. |
| Fri–Sat | Narrator · [#13 video](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/13) | Three clean rehearsals, then record [the pitch](PITCH.md) on frozen UI. Check actual playback. |
| Sun Dec 20 by 18:00 | One designated submitter · [#14 submission](https://github.com/dimos-vasalakis/PlainPaper-hackathon/issues/14) | Review [copy](SUBMISSION-DRAFT.md), submit once, verify status, save timestamped entry and SHA privately. |

Work on separate feature branches. Post **done / evidence / blocked / next** on the issue. Use small reviewed PRs; never post account evidence in this public repo. Older issue numbers in historical plans are not this queue.

## Product brief for #10 & #17 · Decision 0005, now built

**One unified story: vet the final notice, then triage your receipts in seconds.** Start with a final notice (V2 trust engine: verified deadline, IBAN mod-97, sourced phone directory, ink-anchored prompt-injection blocking, and instant `EN · ES · ΕΛ` reading locked to the English ink). Offer **"I already paid — check my receipts"** without re-uploading the notice. Let the user drop **3–5 candidate receipts/statements** at once and fan out Fireworks Ultra-Fast in parallel across the stack, classifying each candidate (`match`, `conflict`, `insufficient`, `blocked`), then show the verdict, both source lines, deterministic `EN · ES · ΕΛ` verdict toggle, and one next action. Keep the drafted reply in English for the issuer. Keep standalone letter reading reachable, and hide samples, Paper Lab, and diagnostics behind demo controls with a discoverable no-key route. Preserve keyboard focus, readable mobile text, and non-color cues.

- **Conflict:** show the two labelled values and differing digit (including *"Right digits, wrong field"* when the bill reference appears only as a bank transaction ID); offer replacement/selection, not a reply.
- **Insufficient or blocked:** name the missing or unsafe evidence (cropped, pending, wrong billing period, hostile) and the next safe step. Never override a block and never merge multiple receipts into a combined total.
- **Supported:** offer review of the cited English reconciliation request, never "paid" or "settled". Removing, replacing, or deselecting the matching receipt revokes approval synchronously even if the next read fails.

**Cut order before Saturday morning freeze:** cut `EN · ES · ΕΛ` comparison copy first, then the V2-to-V3 handoff bridge (shipping a comparison-first home), then fall back to single-pair replacement—never cut safety or synchronous invalidation. No chatbot, auto-send, accounts, or new external services. After Saturday freeze, fix only safety, access, or demo blockers. Unsafe exports stop release. If live proof is incomplete, narrow claims and disclose limits; never present playback or samples as live.

## Eligibility is a separate gate

[Official rules](https://ultra-fast-buildathon.fireworks.ai/rules) and [video checklist](https://ultra-fast-buildathon.fireworks.ai/what-to-submit), checked Dec 17: cutoff **Monday Dec 21, 04:59 UTC / 06:59 Athens**. Recheck before recording and submitting. Final scoring weights were pending. Human speaker required, native language allowed, no AI voiceover. Show a real run, design, coding agent, model option and concrete Nexus example; finish with the required phrase in [PITCH](PITCH.md). Confirm acceptable real input with organizers. Keep each builder's redacted dashboard, savings and contribution note in the designated private channel. A saved draft is not submission.

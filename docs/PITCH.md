# Owly — Vet the notice. Triage the receipts. Same amount, wrong receipt.

**Owly vets confusing official notices for traps, triages candidate bank receipts in parallel against the printed lines, and only lets you export a reply while the paper supports it.**

> **Live site (no-key sample demo):** [meetowly.com](https://meetowly.com)
>
> **Demo cut (Decision 0005):** #17 (parallel triage engine), #10 (unified journey), #9 (20 physical benchmark photos), and #11 (live Fireworks benchmark + alternating parallel timing) are built and measured. Record only beats verified on the frozen UI, and cite exact sample sizes and post-fix provenance from `evaluation/cases/latest.md` (with `blind-run-1.md` preserved).
>
> **No-key rehearsal path:** open `/app?sample=en-final-notice-north-quay` → **I already paid: check my receipts** → **Add the four sample receipts** → open **Demo kit** → **Swap B for decoy C** → **Restore B**. Every step there is sample playback with no OCR or model call, and the screen says so. `?mode=case` keeps the earlier single-pair flow. Add `?concurrency=1` to a live run to measure the same stack read one at a time.

## The 30-second pitch

Your dad gets a scary final notice in English demanding €1,240. He speaks Greek and swears he already paid it—and in his camera roll are four or five receipts, two of them for exactly €1,240.

First, Owly vets the notice on the actual printed ink: verified deadline, bank checksum, phone check, and instant Greek or Spanish reading locked to the English lines. Then you tap **I already paid** and drop his stack of receipts. Using Fireworks Ultra-Fast, Owly checks them in parallel in seconds: it blocks a cropped scan, rejects a wrong billing period, and catches a decoy where the bill's six digits appear—but as the **bank transaction ID**, while the actual **payment reference** is one digit off (`842719` vs. `842718`).

Only the matching completed receipt unlocks a cautious English reply asking whether the payment was credited. Remove or swap that receipt, and the draft and approval disappear immediately. Nothing is ever sent automatically.

## Why an owl (one line for the video)

Say it over the landing page's owl coin, at the start of beat 1 or before the Nexus close in beat 5. It takes about eight seconds:

> “The owl is Athena's bird. Athens stamped it on its silver coins, and traders across the Mediterranean took those ‘owls’ on sight because the stamp vouched for the metal. Owly reads Greek and reads money, and its owl vouches only for what it can point to on the page.”

## The live take

Use the [local setup](../README.md) and `node scripts/print-v3-demo-kit.ts --id-collision`. Photograph the fictional sheets (plus any cropped/decoy sheets for the stack). Keep both labels readable on screen. Rehearse with a new `--ref` value. Don't show secrets or real personal data.

1. **The problem (0–12s):** Hold up the final notice and the stack of receipts. “My dad gets a final notice for €1,240 in English. He speaks Greek and has four receipts—two for the exact same amount. Which one belongs in the reply?”
2. **Vet the notice + `EN · ES · ΕΛ` (12–28s):** Upload the notice. Show the verified facts anchored to the printed ink (and deterministic safety checks). Flip to **ΕΛ** or **ES** in place so dad can read the verdict immediately while tapping a fact still zooms to the English ink.
3. **Parallel receipt triage via Fireworks Ultra-Fast (28–50s):** Tap **I already paid** (no re-upload) and drop the candidate receipts together. Show the parallel Fireworks Ultra-Fast run triaging the stack (on our 6-pair alternating timing test for bill + receipt at concurrency 2, bounded parallel cut median wall time from **3.08 s** sequential to **1.73 s** parallel, median per-pair delta `-1,385 ms` / ~1.78× faster; **1.66 s median** across 24 pairs at **$0.0021/case**): cropped receipt blocked, decoy C flagged with `842719` vs. `842718` (*“Right digits, wrong field — bank transaction ID, not payment reference”*), and matching receipt B isolated.
4. **Evidence-gated reply + synchronous revocation (50–78s):** Inspect B's matching lines and open the cited English draft (*“It asks whether the payment was credited — only the issuer can confirm the balance”*). Approve without sending. Now remove/replace B with decoy C in one continuous shot: the draft and approval disappear **immediately**, before any new model response finishes. Restore B and review again; show print preview.
5. **Proof + Nexus close (78–110s):** Flash the measured #11 live scoreboard (`evaluation/cases/latest.md`, post-fix rerun on 24 held-out pairs including 10 real phone-photo pairs / 20 photos, initial blind run preserved in `blind-run-1.md`): **0/16 false matches**, **7/8 (88%) eligible matches**, **16/16 safe abstentions**, **0 unsupported clauses**, **0/24 errors**, **1.66 s median**, **$0.0021/case** (`deepseek-v4p1-flash-1214-ultrafast`, `glm-5p3`) — vs. Rules-only (**3/16** false matches, fooled by prompt injection) and Single-prompt LLM (**1/8** eligible matches, **6/24** errors, **1** unsupported clause). Show one actual Nexus coding-agent contribution with a sanitized artifact and the registered model option. End with **“My favorite feature about Fireworks Nexus is…”** and an example the speaker can substantiate.

Use human narration. Label any offline playback. Don't call a fixture run a live accuracy test. Live reading is local on macOS (one-page English bills and receipts, EUR for the demo). Keep **“Only the issuer can confirm your balance.”** visible throughout.

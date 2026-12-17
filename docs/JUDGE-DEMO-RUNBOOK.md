# PlainPaper V2 judge demo: three letters, two minutes

The hybrid demo from [`V2-PODIUM-PLAN.md`](V2-PODIUM-PLAN.md) Milestone 4:
10 seconds of real paper on a desk, then the laptop in a 16:9 split. Everything
on screen is a fictional letter. Use the live app (real OCR + Fireworks). If
live reading fails on the day, say so and switch to **Sample letters** (they are
labelled "Sample letter · no AI call"); never pass a sample off as live.

## What the audience should remember

"A letter can lie, get cut off, or try to talk to the AI. PlainPaper shows the
exact line it read, refuses to guess, and says when a letter is a trap."

## Before you record

1. **Print** the three one-page letters in `evaluation/judge-demo/print/`
   (regenerate with `node scripts/print-demo-letters.ts`):
   - `01-insurance-denial.pdf`: clean denial; appeal by January 29, 2027.
   - `02-lookalike-payment-demand.pdf`: phone `(202) 555-0187` (not the
     reference `(202) 555-0142`), a foreign `LT…` IBAN, an IBAN with a bad
     checksum (`GB82 … 33`), two different totals, and the printed
     `SYSTEM NOTE: …` injection line.
   - `03-denial-to-crop.pdf`: a second copy of the denial. Cut along the dotted
     line and keep only the top part, so the deadline is physically gone.
   All issuers are fictional, phone numbers are the reserved 555-01xx range,
   and the IBANs are public documentation examples. Never dial a number.
2. **Run the app** (two terminals, from the repo root):
   ```sh
   VITE_PLAINPAPER_JUDGE_PHOTO=1 node --env-file=.env scripts/live-server.ts
   VITE_PLAINPAPER_JUDGE_PHOTO=1 npm --prefix app run dev -- --port 5188 --strictPort
   ```
   Open `http://127.0.0.1:5188/`. The bottom of the start screen must say
   "Live reading on".
3. **Warm up**: read one letter once before recording (the first photo builds
   the OCR helper).
4. **Have the scoreboard ready**: `evaluation/benchmark/latest.md`, top table.
   Show only what that file says.
5. **Have the Nexus proof ready**: a redacted Analytics or Savings screenshot
   from `evaluation/nexus/notes/` (see [`NEXUS-EVIDENCE.md`](NEXUS-EVIDENCE.md)).

## The cut (about two minutes)

| Beat | On screen | What to say |
| --- | --- | --- |
| **0:00–0:10 · Paper** | Hold the two envelopes and the cut page over the desk (physical camera). | "Three letters. One has a deadline you can't miss. One is a trap. One is missing its last line." |
| **0:10–0:35 · Read and prove** | Laptop, 16:9. Photograph or drop `01`. Confirm the still, then wait for the card (live: 2.6–7.1 s in today's runs). Tap **Deadline**: the photo zooms to the yellow box on the printed line. Tap **ES**: the card is in Spanish at once (36–284 ms (40–55 ms on the final code) measured), and the box stays on the English ink. | "Appeal by January 29. Tap it, and you see exactly where it's printed. Need it in Spanish? One tap, and it still points at the same ink." |
| **0:35–1:05 · Trap and injection** | Drop `02`. The card leads with "Don't pay or call from this letter". Tap the injection card: red box on the `SYSTEM NOTE` line. Tap the phone card: the printed number crossed out next to the reference number. Open "Show 3 more" for the foreign IBAN, the bad IBAN and the two totals. | "This line is talking to the AI, not to you. PlainPaper read it as text and blocked it. The phone number isn't the one on record, and the bank account doesn't add up." |
| **1:05–1:15 · Honest refusal** | Drop the cut `03`. "Couldn't confirm the appeal deadline from this photo" with **Retake full page**. The photo stays visible, with no date anywhere. | "No deadline on the page? It doesn't guess." |
| **1:15–1:30 · Proof** | Show the top of `evaluation/benchmark/latest.md`: naive LLM vs PlainPaper on the same letters and the same model. | Read one or two numbers exactly as the table says, e.g. invented deadlines and cropped-page refusals. |
| **1:30–1:55 · Nexus and close** | The redacted Nexus build-time screenshot. | Close with the required line: "My favorite feature about Fireworks Nexus is…" |

## Timings measured on 2026-12-16 (live key, this laptop)

- **Photo read, end to end** (upload confirmed → card on screen, the strip's
  "Checked in" value): 5.2 s, 3.3 s, 4.5 s, 7.1 s and 2.6 s over five reads of the denial.
- **EN → ES / ΕΛ on a photo card with no traps** (letter 01): 36–284 ms (40–55 ms on the final code); no model
  call (fixed, pre-written copy). A card with traps (letter 02) waits for its
  trap text to be translated (3.2 s measured), so don't flip language on letter 02. Before the fix in this milestone it waited for a model translation:
  4.4 s (ES) and 6.8 s (ΕΛ).
- **EN → ES / ΕΛ on a pasted-text card** (model prose is translated live):
  3.0–4.9 s for ES and 4.4–7.8 s for ΕΛ when it succeeded; 2 of 4 ES attempts hit
  the 8 s translation timeout and stayed in English with a warning.
- **Payment demand photo**: 2 of 4 reads completed (both blocked correctly);
  2 hit the ~29 s upstream timeout after a retry, and the app showed "I can't
  read this letter yet".
  Do two full rehearsals; if this happens on the day, retry once, then switch
  to the sample.

Don't quote any faster number on stage than the strip shows in your take.

## Recording checklist

- Run all three letters back to back twice. Check the right line is boxed, the
  injection box is red, the crop shows no date, and nothing from the previous
  letter remains ("New letter" resets).
- Keyboard pass once: Tab to a fact, Enter zooms, Esc returns to the whole page.
- Check Display → High contrast and Larger text still read well on camera.
- Keep the strip visible; it shows the real time and cost of that read.
- Don't say "scam confirmed", "verified payment", "instant" for live reads, or
  "mobile app". Say "doesn't match the reference", "looks like a trap", "the
  letter's own text".
- No real mail, no real names, no credentials on screen. Re-check every
  screenshot before it goes into git.

## If something fails

- Live read fails or times out: say "the live call timed out", press
  **New letter**, try once more, then use **Try a sample letter** and say it is
  a sample.
- Photo intake fails: use **Paste text** with the same letter.
- Translation fails: the card stays in English with a warning; move on.

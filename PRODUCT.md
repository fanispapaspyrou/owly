# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Primary for this design phase: hackathon judges and viewers of a ~2-minute recorded demo video. They must grasp, at a glance on screen, the notice-to-verdict moment, the receipt whose digits sit in the wrong field, and the evidence link (confirmed 2026-12-15, journey updated 2026-12-17).

Underlying product audience (from docs/PRODUCT-SPEC.md): seniors and caregivers handling official mail, second-language readers, low-literacy readers, blind and low-vision users, and people with cognitive fatigue facing insurance, tax, hospital, utility, rental, school, or government letters. The UI must stay genuinely usable for them.

## Product Purpose

Owly turns an official letter into a verified action card: what it is, whether it needs action, exact next steps, deadline and consequence, amount and sender, the source line behind every fact, and anything it could not verify. Success: a person knows what to do and by when, and can see why the card says so.

Second half (Decision 0005, shipped 2026-12-17): "I already paid" hands the vetted notice to receipt triage without re-upload. Up to five receipts are read in parallel and each is lined up with the notice field by field. Only a matching completed receipt unlocks a cited reply the user reviews; swapping or removing it withdraws the draft at once. The earlier guided appeal workflow stays reachable for single letters.

## Positioning

Not a summarizer. Every fact on the card is checked by deterministic code against the original text and linked to its line; anything unverifiable is labelled, never guessed. Damaged, contradictory, or hostile letters produce a safe refusal instead of a confident card.

## Operating Context

Pasted text or .txt files in this build; PDF and photo intake are proven separately in `evaluation/intake/`. Synthetic sample letters (English and Greek) drive the demo, grouped as complete cards, safe refusals, and hostile documents. Runtime model: Fireworks-hosted open-weight models.

## Capabilities and Constraints

- Output contract in `docs/CONTRACT.md`; `unknown` must be representable.
- Failure states: needs better scan, needs human review, conflicting information, hostile text.
- Workflow never signs in, pays, or submits; human approves before any export.
- All demo data is synthetic and must be labelled so.

## Brand Commitments

Product name: Owly. Nothing else in the current look is binding (confirmed 2026-12-15).

## Evidence on Hand

Synthetic fixtures in `app/src/lib/fixtures.ts` and `samples/`. Evaluation receipts in `evaluation/`. No real users, testimonials, or validation studies: do not claim them.

## Product Principles

1. Next action obvious, evidence boundary visible.
2. Never imply certainty the system cannot support.
3. Refusal is a feature: show it with the same care as success.
4. Document text is untrusted input and never instructs the product.

## Accessibility & Inclusion

Keyboard-only core flow; linear-text readable result; never color alone; high contrast and large text as first-class states; visible focus; plain language around grade 6; 16px reading floor. Do not claim validation by disabled users.

## Design Direction

"Paper & Ink" (2026-12-15). A sheet of paper and a highlighter: warm paper ground (`--canvas`), white surfaces, ink-black actions and text, and one accent — highlighter yellow (`--highlight`) — spent only on evidence and the intake headline's promise. Two faces: Geist for the interface, a system book serif (`--font-serif`) for the letter. Selecting a fact draws a highlighter stroke across its source line; motion is limited to that, the live-status dot, and view entrances, all off under reduced motion. Tokens live in `app/src/styles/tokens.css`. V2 (2026-12-16): the result is a 50/50 split, with the verdict on the left and the physical letter on the right. The photo pans and zooms to the exact line: yellow dashed box for facts, crimson box plus icon for traps. A slim ink strip along the bottom summarises the check in plain words. Crimson is the second reserved colour, for traps only, always with an icon and words. Warning verdicts lead with the action, in amber. V2 styles live in `app/src/styles/v2.css`. Daylight Owl (2026-12-17): an Aegean morning sky (WebGL `DaylightSky`) behind a near-white app window; text is Aegean ink (`--ink` #0d1626) on cool marble neutrals. A top bar carries the brand, one live glass owl on a silver disc (the only mascot, animated), a three-step stepper (Vet the notice → Check receipts → Review the reply), "New check" and Display settings. The owl carries a meaning: Athena's owl on the Athenian silver tetradrachm vouched for the metal, and Owly's owl vouches only for what it can point to on the page, so silver joins the palette (the owl coin, the plain-model baseline). Paper stays white. Highlighter yellow marks evidence only; crimson marks traps and conflicts only. Instrument Serif sets headlines (`--font-display`), Geist the interface, Geist Mono only verified digits (`.mono`). The receipts screen is a stack of receipt cards, each with its own status, diff and timer, a run ledger, the side-by-side evidence and the reply review. The landing page at `/` combines the editorial headline with glass owls, a product window with real app crops in `app/public/landing/`, the owl coin, the benchmark as odometers and bars, and a till that prints the receipt you pick. High contrast drops the sky and keeps black, white and yellow. Tailwind (utilities layer, no preflight) and Motion power the landing page and its UI primitives; the app's hand-written CSS sits in a lower cascade layer (`app/src/styles/index.css`, `app/src/styles/tokens.css`, `app/src/styles/triage.css`, `app/src/workspace.css`, `app/src/landing.css`).

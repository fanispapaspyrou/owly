<!-- Historical direction note kept for traceability. Superseded by docs/decisions/0001-concept-and-category.md. -->

---
title: PlainPaper — direction lock
date: 2026-12-15
status: locked-pending-user-confirmation
---

# The submission: PlainPaper

**One line:** upload or paste any confusing official document — medical bill, insurance denial, government letter, rental contract — and get back a plain-language explanation of what it actually says, what it means for you, and what to do next. In words a grandmother understands.

**User (the 40%):** ordinary people who are not experts — the elderly, immigrants, anyone facing bureaucratic documents written in defensive jargon. They cannot verify what they're told and often cannot afford a lawyer or accountant. The document arrives, it looks threatening, and they freeze or pay whatever it demands.

## Why this direction won (research-backed)

1. **Indie judging: user value 40%** — breadth of who it helps is the biggest single criterion. Dev tools help devs; this helps everyone.
2. **Rules assumption (later corrected): AI video/voice prohibited** — the official recheck found no such rule; we still choose a human-recorded demo. A document explanation is performable in one take: upload a synthetic insurance denial, read the explanation aloud.
3. **Nexus is the build tool, not a product constraint** — any product qualifies. But PlainPaper's runtime inference ALSO runs on Fireworks (same key path as Provenance's extract.js), so the Analytics dashboard shows both build-time AND runtime usage — the strongest possible evidence story.
4. **No collision with ClearAnswer** (MongoDB Build Lab: scam detection). Different problem domain: comprehension, not fraud.

## The combined architecture (the real submission story)

```
PlainPaper — the product (user value 40%)
    built at agentic speed by Nexus-connected coding agents (required evidence)
    verified by Provenance — the control layer (technical execution 30%, originality 30%)
```

"We built a consumer product in 6 days with agents writing the code —
and Provenance is how we kept those agents honest."
Nobody else in the buildathon can tell that story.

## Provenance continues as:
- The control layer dogfooded on this build (every agent change declared + gated)
- A standalone artifact in the same repo family — proof of engineering depth
- Team issues #1-6 at github.com/nikolas-sapa/provenance-gate/issues remain valid

## v1 scope (5 days, ruthless)
- Web app: paste text or upload PDF/photo of document
- Extraction + explanation through Fireworks inference (model: auto — Nexus Auto runtime routing visible)
- Output: (1) what this document is, one sentence (2) what it means for you, plain words (3) what you must do and by when — numbered steps (4) what you can ignore (5) warning signs if it's a scam-adjacent document — honest uncertainty labeling throughout
- Tone: warm, calm, plain. No jargon. Never alarmist.
- Greek + English documents (local authenticity — judges remember real)
- Seed examples: real-format insurance denial, hospital bill, tax letter

## Evidence discipline (rules-mandated)
- Daily Nexus dashboard screenshots (issue #2)
- All coding through Nexus-connected harnesses (issue #3)
- Every material change declared via `provenance declare` + gated by `provenance check`
- Human-recorded demo, one take (team choice; issue #5)

## Repo plan
- plainpaper/ — the product (this folder, will become github.com/nikolas-sapa/plainpaper)
- provenance-gate/ — the control layer (already public)

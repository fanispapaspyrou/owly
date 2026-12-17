<!-- Copied from the private research workspace on 2026-12-15. Distilled public-safe research; no credentials or private team data. -->

# Fireworks Ultra-fast Buildathon — Deep Research
Compiled Dec 15, 2026. Sources: official rules page, kickoff slides, HackerSquad.

## EXACT judging criteria (from kickoff slides, Indie track)
| Criterion | Weight | What judges look for |
|---|---|---|
| **User value** | **40%** | Who it helps and how much time or effort they save |
| **Technical execution** | **30%** | Run end-to-end, explain engineering choices, HOW YOU HANDLE FAILURES |
| **Presentation and demo** | **25%** | Explain problem+approach, demonstrate solution YOURSELF within time limit |
| **Documentation** | **5%** | Setup steps, dependencies, model settings in public repo — judges must be able to reproduce |

KEY INSIGHT: user value + presentation = 65%. The demo and the WHO matter more than the tech.
"How you handle failures" is explicitly named in technical execution — Provenance/failure-handling
storytelling scores direct points.

## PRIZE STRUCTURE — strategic
$90k across 12 podium spots in FOUR separate categories:
- Startup open-weight-only: $16k/$7k/$4k
- Startup open+closed: $16k/$7k/$4k
- **Indie open-weight-only: $11k/$4k/$3k**  ← we pick ONE
- **Indie open+closed: $11k/$4k/$3k**        ← or this one
Plus $10k "outside podium" (optional challenges, no judging points).

CRITICAL DECISION: model category is a choice — the field splits in two. Open-weight-only
likely has fewer/weaker entries (harder constraint: no Claude/GPT in the mix), same prize money.
Analyze which to enter. Note: Nexus Auto CAN be restricted to open-weight models.
Ultra-fast models (DeepSeek V4.1 Flash, 1200 tok/s) are open-weight — so open-only loses little.

## HARD REQUIREMENTS (disqualification risks)
1. **AI video/voice: no official prohibition found** (recheck 2026-12-15) —
   the waiver says the rules will confirm whether synthetic narration or AI
   presenters are allowed; we still choose a human-recorded demo. See
   `docs/research/VIDEO-REQUIREMENTS-2026-12-15.md`.
2. **Public GitHub repo required** — judges review code; docs must reproduce results (5%)
3. **Private Nexus usage proof from EACH builder's registered account** — redacted dashboard
   screenshots (Analytics + Savings), models used, usage/spend in window, estimated savings,
   PLUS a short note on how each builder connected their Nexus activity to the project.
   "Signup alone is insufficient" — every teammate must show real usage!
4. **Timestamped copy of entry** — keep one; judges score the submitted version
5. Fabricated usage/results = disqualification
6. Demo video length/presenter rules/captions: "pending" — CHECK submission guide before recording:
   https://ultra-fast-buildathon.fireworks.ai/what-to-submit

## TIMELINE
- Dec 15–19: daily Booster challenges (post on LinkedIn/X + screenshot before 23:00 UTC)
  → unlocks Ultra-fast Booster for eligible open-weight models. No judging points BUT unlocks
  the 1200 tok/s models — worth doing for the speed story AND it's social proof.
- Dec 17: rest day (Booster challenge still runs 17:00 UTC)
- Dec 19: final Booster; organizers say "test your build and record your demo" this day
- Dec 20 18:00 UTC: submission office hours
- **Dec 21 04:59 UTC (06:59 Athens): HARD DEADLINE**
- Dec 21 18:30 UTC: judging begins

## RULES NUANCES
- Prior work allowed but must be disclosed: "explain which parts your team built during the buildathon"
- Material AI assistance must be disclosed — fine, we're transparent by design
- Support: Fireworks Discord
- "Optional challenges are separate from project awards. They earn no judging points."
- Token count/spend/savings earn NO judging points — usage proof is gate, not score

## JUDGES — TO RESEARCH (new chat: continue here)
No public judge list found yet. Likely Fireworks leadership + HackerSquad. Research threads:
1. Fireworks AI founders/exec: Lin Qiao (CEO, ex-Meta PyTorch lead), plus founding team ex-Meta
2. Search: "ultra-fast buildathon judges", HackerSquad event page, Discord announcements
3. Fireworks values: open models, inference speed, developer infra, PyTorch pedigree
   → judges will reward: real engineering, honest failure handling, open-model advocacy,
     speed measurements with real numbers, reproduction-ready repos

## NEXUS AUTO intel (for positioning)
- "Beats Claude Opus 5.5 on 7 benchmarks at 17% lower cost" — their headline claim
- Nexus Balanced and Nexus Max tiers exist (cost/quality routing)
- If we use Auto, the routing diversity story writes itself — response metadata shows which model served

## OPEN QUESTIONS for the buildathon chat
1. Model category choice: open-only vs open+closed (analyze field split)
2. Judge identities (Discord + HackerSquad page scrape)
3. Submission guide final details (video length limit, caption rules)
4. Whether runtime product inference on Fireworks strengthens "meaningful Nexus use" evidence
   (hypothesis: yes — dashboard shows both build-time and runtime usage)


## EXTENSION — 2026-12-15
See `INTEL-2026-12-15.md`: judges, prior-edition teardown, competitor scan, market recon, scored social-impact concepts, model-category recommendation. Key update: PlainPaper must be repositioned as accessibility-first verified action extraction, not generic document simplification.

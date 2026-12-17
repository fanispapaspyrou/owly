# Team workflow

Purpose: move fast without colliding, overclaiming, or breaking the demo.

This file is the working agreement. If it conflicts with a habit, follow this file. If it conflicts with safety, safety wins.

## 1. Current priorities

Follow the [final sprint](FINAL-SPRINT.md). Run photo validation and UX simplification in parallel. Safety and judge access block release; no stretch features.

## 2. Issue rules

### Before starting

1. Pick one issue.
2. Assign yourself.
3. Comment before coding:

```text
Claiming.
Scope I will touch:
Scope I will not touch:
Expected PR size:
ETA:
Evidence I will produce:
```

4. If the issue touches files someone else is actively changing, coordinate in the issue first.

### While working

- One active issue per person where possible.
- If blocked more than 30 minutes, comment what you tried and what is missing.
- If scope grows, update the issue before implementing the extra scope.
- Do not close or repurpose another person's issue without a comment explaining why.

### Closing

Close only when evidence exists. A closing comment should include:

```text
Done:
Verified by:
Remaining limitation:
```

## 3. Branch rules

Branch from latest `main`.

Names:

```text
feat/live-runtime
fix/direct-model-routing
docs/submission-copy
test/accessibility-audit
chore/repo-cleanup
```

Rules:

- pull `main` before starting;
- one concern per branch;
- no long-lived mega-branches;
- push early as draft PR if work spans more than a few hours;
- do not commit directly to `main`;
- do not rewrite or force-push shared branches without explicit owner approval.

## 4. Pull request rules

Every PR must answer:

1. user-facing effect;
2. exact verification performed;
3. evidence type: live, mock, unit, manual, screenshot, or none;
4. failure behavior;
5. remaining limitation;
6. Nexus usage connection, if any.

Size guidance:

- ideal: under 400 changed lines;
- acceptable: larger only for generated lockfiles, screenshots, or evaluation artifacts;
- if a PR mixes runtime + UI + docs, split it unless impossible.

PR title format:

```text
[Runtime] Fix Nexus Auto extraction
[Frontend] Add evidence highlight flow
[Eval] Add live cost matrix
[Docs] Prepare submission copy
```

Review rules:

- small obvious fixes can self-merge if tests pass and no one is online, but write evidence clearly;
- large claims need another person or Nikolas to inspect evidence;
- contested architecture/scope decisions go to Nikolas;
- no silent scope expansion during review.

## 5. Evidence rules

A claim without evidence is not a claim we can use.

Use precise evidence labels:

| Label | Meaning |
|---|---|
| `live` | real Fireworks/Nexus/API/runtime call |
| `mock` | deterministic fixture/local simulation |
| `unit` | automated unit/contract test |
| `manual` | human-run browser/accessibility check |
| `screenshot` | visual evidence, not proof of behavior by itself |
| `owner-private` | evidence exists privately but cannot be public |

Never present mock output as live model output.

Runtime receipts should capture, when available:

- requested model;
- served/routed model;
- trace/request id;
- latency;
- token usage;
- cost/cost details;
- finish reason;
- retry/fallback behavior.

## 6. Data and secret rules

Never commit:

- real personal documents;
- medical/tax/banking/government documents;
- API keys or session tokens;
- private team codes or emails;
- unredacted account dashboards;
- real names/addresses/account numbers.

Use synthetic fixtures only.

If a secret is accidentally committed, do not quietly hide it. Tell Nikolas immediately; key rotation and history cleanup are required.

## 7. Accessibility rules

Every UI PR must answer:

- can keyboard-only users reach it?
- is focus visible?
- is there a text alternative?
- does it still work in large text/high contrast?
- does screen-reader output make sense linearly?

We may say “designed for accessibility”. We may not claim “validated by blind users” unless that actually happened.

## 8. Scope-control rules

Not allowed in v1 unless Nikolas explicitly approves:

- accounts/login;
- cloud document storage;
- arbitrary website automation;
- real submissions/payments/filings;
- real personal documents;
- support for “any document”;
- broad chatbot behavior;
- extra workflows beyond the scoped one.

The scoped workflow is stretch. If it threatens the core, cut it.

## 9. Demo rules

Event requirement: the demo video must explain the problem, run the project on
screen with a real input, and show a specific way Nexus was used. Video length,
presenter rules, languages, and captions are pending.

Our choices (not event rules):

- record the demo ourselves with a human narrator; no AI-generated voice/video
  (no official rule requires or bans this — see
  `docs/research/VIDEO-REQUIREMENTS-2026-12-15.md`);
- one-take performable by a non-technical narrator;
- use synthetic documents only; confirm whether this meets “real input”;
- rehearse before recording;
- keep a card-only fallback cut;
- do not claim capabilities not shown or evidenced;
- show failure handling intentionally.

## 10. Daily async update

Post in the team channel:

```text
Done:
Doing:
Blocked:
PRs:
Evidence produced:
Nexus usage generated: yes/no/not yet
```

Short is fine. Missing updates create hidden collision risk.

## 11. Collision avoidance

Before editing these shared files, check open PRs:

- `README.md`
- `docs/DEMO-SCRIPT.md`
- `app/src/App.tsx`
- `app/src/lib/contract.ts`
- `scripts/fireworks-extract.ts`
- `scripts/evaluate.ts`

If overlap exists, coordinate in the relevant issue. Do not race silently.

## 12. Definition of done

A task is done only when:

- code/docs are merged or PR is explicitly waiting review;
- verification is written in the PR;
- limitations are stated;
- relevant issue is updated;
- evidence artifact is in `evaluation/` or linked;
- no secrets/real documents were introduced.

## 13. Decision authority

- Nikolas owns final concept/scope/category/outward-facing submission decisions.
- Technical implementers own local implementation choices inside agreed scope.
- If speed and safety conflict, choose safe degradation.
- If polish and proof conflict, choose proof.

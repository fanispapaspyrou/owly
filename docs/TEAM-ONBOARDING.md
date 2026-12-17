# Team onboarding

Start with the [final sprint handoff](FINAL-SPRINT.md) before touching code.

## Mission

Build **PlainPaper Access** for the Fireworks Ultra-fast Buildathon Indie track: a verified action layer for confusing official documents.

The submission must be understandable to a non-technical judge in under two minutes. If a feature does not help the document-to-action transformation, it is probably scope creep.

## Event requirements (sourced)

- Deadline: **Dec 21, 2026 04:59 UTC / 06:59 Athens**.
- Public GitHub repo required.
- Demo video on HackerSquad: explain the problem, run the project on screen with
  a real input, and show a specific way Nexus was used.
- Human speaker required; native language allowed; AI voiceovers prohibited. Length, additional presenter rules and captions are pending.
  Recheck before recording.
- Every builder must show real Nexus usage from their own registered account.
- Judges must be able to access the submission. Final scoring weights are pending.

## Team choices (not event rules)

- We record the live comparison ourselves using [the bill and receipt pitch](PITCH.md).
- We use synthetic documents on screen. Confirm with the organizers whether
  this satisfies “real input.”
- We treat failure handling as part of our technical-execution story, not as a
  separate event rule.

## Model lane

Team target: **Indie Open + Closed**. Confirm actual registration in #8; earlier open-only plans are historical.

## First 30 minutes

1. Confirm you registered for the buildathon individually with the team code shared privately by Nikolas.
2. Confirm your Nexus account works.
3. Connect your coding agent to Nexus.
4. Run one real, non-trivial project task through that setup. Keep even redacted account screenshots private.
5. Read `docs/PRODUCT-SPEC.md` and pick an open issue.
6. Before implementation, write the intended scope in the issue or PR description.

## Roles

Roles can change, but ownership must be explicit.

| Lane | Ownership | Outputs |
|---|---|---|
| Product/backend | extraction pipeline, validators, Fireworks runtime harness | working API/CLI, structured output, tests |
| Frontend/accessibility | accessible UI and demo flow | keyboard/screen-reader-friendly interface, failure states |
| Evaluation/research | fixtures, benchmarks, competitor checks, receipts | repeatable evaluation artifacts |
| Demo/docs | storyboard, README, submission package | one-take script, setup docs, final evidence bundle |

## Daily cadence

- Short async update in the team channel: done, doing, blocked.
- Commit early. Do not hold a local mega-branch.
- Update issues when scope changes.
- Save Nexus dashboard evidence daily.
- Save build/test/evaluation receipts in `evaluation/` whenever a claim is created.

## Team channel and private material

Team code, private contact details, unredacted dashboard screenshots, and any real documents stay out of git. Share them only through the private team channel.

## Pull request expectations

Every PR answers:

1. What user problem does this change?
2. What was verified?
3. What failure case exists or remains?
4. What Nexus activity, if any, contributed?

Small PRs are strongly preferred.

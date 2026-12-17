# Nexus evidence requirements

The event requires meaningful Nexus usage from every builder. Signup alone is insufficient.

## Evidence each builder must produce

- Redacted Nexus Analytics dashboard screenshot showing real usage in the build window.
- Include dashboard estimated savings. If missing, ask organizers how to supply proof.
- Short note connecting usage to project work.
- Models or routing metadata where visible.
- No API keys, full account identifiers, or sensitive billing details in public artifacts.

## Evidence the project must produce

- Runtime model used or routed model metadata for representative calls.
- Latency and cost/usage receipts where available.
- Failure receipts: malformed output, timeout, retry, or validation refusal.
- A concise explanation of how Nexus contributed to implementation.

## Storage

Public-safe artifacts go in `evaluation/nexus/`.

All account screenshots, including redacted ones, stay outside git. Submit redacted proof through the designated private channel only.

## Suggested project note format

```md
# Nexus usage note — NAME

Date range:
Coding agent/tool:
Project tasks performed through Nexus:
Representative commits/PRs:
Runtime Fireworks usage:
Redacted screenshots and savings attached privately:
```

## Do not fabricate

Fabricated usage or results are disqualifying. If a dashboard does not show expected usage, investigate and document the gap honestly.

## Per-builder evidence note template (issue #8)

Fill this in outside the repository. Share it only through the designated private process.

```md
# Nexus usage note — BUILDER NAME

- Date range: YYYY-MM-DD to YYYY-MM-DD
- Coding agent/tool:
- Nexus workspace / route (public-safe label only):
- Project tasks performed through Nexus:
  1.
  2.
- Representative commits/PRs:
  - #
- Build-time usage evidence:
  - Private redacted dashboard screenshot, models and usage/spend where visible:
  - Dashboard estimated savings:
- Runtime product inference (if this builder ran it):
  - Model / routed model:
  - Latency and usage receipt: evaluation/nexus/<file>
  - Failure receipt (malformed output, timeout, refusal):
- What Nexus changed about the build (concrete):
- Known gaps or anomalies:
- Confirmation: no API keys, account identifiers, billing details, emails, or
  personal documents appear in any committed artifact.
```

## What must be redacted

Before private submission of a screenshot or public release of a runtime receipt, remove or cover:

- API keys, tokens, cookies, and full request headers;
- account IDs, organization IDs, billing details, and payment methods;
- email addresses, names of teammates who have not agreed to publication, and
  avatars;
- prompts or document content that contains real personal data;
- browser tabs, bookmarks, notifications, and OS overlays.

Blurring is not enough if the value is still readable elsewhere in the frame.
Crop instead.

## Build-time vs runtime (keep them separate)

| | Build-time | Runtime |
| --- | --- | --- |
| What it is | Coding agents connected to Nexus that help write this repository | Product inference that reads a user document |
| Who sees it | Judges checking builder participation | Users and evaluators of the product |
| Evidence | Dashboard usage, commits, notes | Model/routed-model metadata, latency, usage, validation receipts |
| Privacy rule | Redact account data | Synthetic documents only in public receipts |

Do not present build-time coding-agent usage as if it were product runtime
inference, or the reverse.

## Checklist for each builder

- [ ] I generated real Nexus usage from my own registered account.
- [ ] My note and account screenshots are private and outside git.
- [ ] I rechecked redactions and included estimated savings before private delivery.
- [ ] No credentials, account identifiers, billing data, or emails are
      committed.
- [ ] Build-time and runtime usage are described separately.
- [ ] At least one concrete project task or commit is linked to the usage.
- [ ] Any gap between expected and observed usage is stated honestly.


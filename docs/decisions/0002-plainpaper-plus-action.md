# Decision 0002: PlainPaper core plus one scoped action workflow

Date: 2026-12-15
Status: accepted
Extends: [`0001-concept-and-category.md`](0001-concept-and-category.md) — track and model category unchanged (Indie, open-weight-only).
Decision owner: Nikolas

## Context

- Decision 0001 selected PlainPaper Access: document → verified action card.
- The team now has multiple coding agents available. Implementation throughput is no longer the binding constraint; **trustworthiness and demonstrability** are.
- Judging weights for the Indie track: user value 40%, technical execution 30% (failure handling named explicitly), presentation/demo 25%, documentation 5%.
- A document card alone is easy to read as "another summarizer". Browser automation alone is easy to read as "agent theater". Each half is weaker than the journey.

## Decision

Build **one product with two halves**:

1. **PlainPaper core (unchanged).** Document in → evidence-backed action card out, with explicit uncertainty and safe failure states.
2. **One scoped action workflow.** From the card, guide the user through a single permissioned task (for example, responding to a benefits notice on a mock or permissioned portal): explain each field, fill only values the user approves, **stop before submission**, and produce a receipt of what happened.

The product story is: **understand this letter, then take the next step — carefully.**

## Hard boundaries

Not in scope, regardless of agent capacity:

- arbitrary third-party websites or hidden-endpoint reverse engineering;
- credentials, card numbers, or session cookies entered by the agent;
- CAPTCHA or anti-bot bypassing;
- silent or automatic submission, payment, or filing;
- more than one action workflow in v1;
- real accounts, real payments, or real personal documents in any demo.

Use only a local mock portal or a permission-cleared demo account.

## Why this combination

- **User value stays legible.** The opening story is unchanged and needs ten seconds: a letter decides whether someone loses money or benefits.
- **Technical execution gains a real end-to-end system.** Two subsystems (extraction + verification, then policy-gated action) demonstrate engineering depth the card alone does not.
- **Failure handling gets a second, stronger demonstration.** The agent must stop when information is missing, when the page changes, or when the document tells it to submit immediately.
- **One headline, one demo narrative.** No split between "document product" and "browser product".

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Integration risk between two subsystems | One shared contract: action card → workflow plan. Freeze the interface by Dec 17. |
| Demo fragility | We own the mock portal. Record the flow. Keep a card-only fallback cut. |
| "Agent theater": filling a form we built proves little | Make the task realistic; include a page-change case and a missing-information case; show the receipt. |
| Scope creep into a general browser agent | The hard boundary list above; one workflow only. |
| Trust-boundary erosion under time pressure | Deterministic policy gate; human approval before any submit; no credentials in the action path. |
| Split attention degrading the core | Core first. No workflow work until a clean card and one correct refusal fixture pass. |

## Kill criteria (stretch cut)

If by end of **Dec 18** the action workflow cannot complete one end-to-end run twice in a row without manual repair:

- ship the PlainPaper core only;
- document the action workflow as roadmap;
- do not delay demo recording or evaluation for the stretch.

Core quality is never sacrificed for the stretch.

## Consequences

- `docs/PRODUCT-SPEC.md` v1 scope and acceptance checks now include the action workflow.
- `docs/DEMO-PLAN.md` needs one action beat added before recording.
- Evaluation must include: page-changed case, missing-information case, and an attempted-submit-without-approval case.
- Issue #12 (concept decision) can be closed once this lands.

## Verification

- One clean fixture: card → workflow draft → review → stop before submit → receipt.
- Adversarial: missing required field, changed page structure, and a document instruction such as "submit now" → agent refuses and explains why.
- Keyboard-only path through both halves.
- Receipt shows served model, latency, cost, and the policy decision for the workflow step.

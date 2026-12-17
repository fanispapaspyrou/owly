# Decision 0001: concept and model category

Date: 2026-12-15

## Decision

Build **PlainPaper Access** for the Indie track, targeting the open-weight-only model category.

## Concept

Print mail and bureaucratic documents become a verified action card for people who cannot afford to misread them.

The product is not positioned as a generic document summarizer. The differentiation is verified action extraction, explicit uncertainty, accessibility-first output, and failure states that refuse to invent certainty.

## Category reasoning

Open-weight-only is preferred because:

- prize amounts are identical to open+closed;
- the constrained field is likely smaller;
- Ultra-fast eligible models are open-weight;
- the approach fits Fireworks’ open-model and cost-efficiency thesis;
- personal Claude/Codex subscription or API-key dependency is avoided;
- narrow structured extraction plus deterministic validation reduces the quality risk of excluding closed models.

## Consequences

- Runtime should use Fireworks-hosted open-weight models.
- Nexus usage evidence must distinguish build-time coding-agent usage and runtime product inference.
- Writing quality risk is mitigated by structured output, templates, validation, and human approval.

## Reversal trigger

Revisit only if open-weight output cannot satisfy the core extraction contract after a focused spike, or if organizers clarify that the model option materially restricts the intended runtime architecture.

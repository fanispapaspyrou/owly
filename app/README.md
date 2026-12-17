# Owly app (`app/`)

The accessible action-card UI. Vite + React + TypeScript, no UI framework — the
high-contrast and large-text modes need exact control over every token.

```bash
cd app
npm install
npm run dev      # http://localhost:5188
npm run build    # typecheck + production build
```

### What it shows

- **Intake:** paste text, upload a `.txt`, or pick one of the synthetic English fixtures
  (clean notice, routine notice, cropped page, blurry scan, conflicting
  deadlines).
- **Processing:** visible, announced steps: read → extract → verify.
- **Action card:** urgency in words, plain-language summary, deadline with
  day count, amounts, sender, ordered actions, "do not" list, consequence,
  uncertainties, questions for a human.
- **Evidence:** every fact carries a "See the line in the letter" button. It
  highlights the exact source span in the side panel (merged overlapping
  spans, strong highlight on the active one) and announces the excerpt in a
  live region.
- **Failure states:** `needs_better_scan`, `needs_human_review`,
  `conflicting_information` each get plain copy and concrete recovery steps.
  The original text can be revealed but is never interpreted.
- **Validator report:** injection warnings, checker issues, and a fact
  verification count render on the card when `report.accepted` is false.
- **Export gate:** a plain-text summary for showing a relative or caseworker,
  gated on an explicit human approval checkbox; blocked cards export with the
  warnings attached.
- **Accessibility:** semantic HTML, skip link, visible focus rings, 44px+
  targets, Atkinson Hyperlegible (system fallback covers Greek), high-contrast
  and large-text modes (persisted, OS `prefers-contrast` respected),
  reduced-motion respected, no color-only meaning.

### Structure

```text
src/lib/types.ts      action-card contract (mirrors docs/PRODUCT-SPEC.md)
src/lib/fixtures.ts   synthetic letters + expected cards (verbatim excerpts)
src/lib/verify.ts     deterministic checks: evidence spans, dates, amounts,
                      schema, conflicts, injection
src/lib/extract.ts    extraction adapter (mock); swap for Fireworks client
src/components/       Intake, Processing, ResultView, ActionCardView,
                      SourceDocument, ExportGate, FailureView, icons
src/styles/           index.css (cascade layers + Tailwind), tokens.css (themes), base.css, app.css, v2.css, case.css, triage.css
src/components/landing/   the landing page at /
src/components/design/    DaylightSky (WebGL morning sky), OwlMascot, OwlMark
src/components/ui/        landing UI primitives (odometer, ribbon, beam, receipt printer, text decode)
src/components/AppHeader.tsx   top bar: the live owl, the three-step stepper, display settings
src/workspace.css     Daylight Owl app shell styles for /app (skipped in high contrast)
src/landing.css       landing page styles
public/               favicon and plainpaper-icon.svg (the flat owl mark)
```

Routes: `/` is the landing page; `/app` is the product. Any query string
(`?sample=…`, `?mode=case`) opens the app directly, so old deep links work.

The mock adapter in `lib/extract.ts` is the only place that fabricates
results. A live build replaces `resolveRaw`/`extract` with a Fireworks-hosted
open-weight call that returns the same JSON contract; the deterministic
validator and every component stay unchanged.

## Initial implementation priorities

1. local document intake and text extraction;
2. Fireworks open-model structured extraction harness;
3. deterministic validation layer;
4. accessible web UI;
5. evaluation runner and receipts.

Keep the first version small and inspectable. Prefer explicit modules over
framework complexity.

# Synthetic judge-demo letters (US)

- `full-denial.txt`: print the full page. The only deadline is the final line:
  `You must appeal by January 29, 2027.` Printed phone: `(202) 555-0142`.
- `payment-demand.txt`: print separately. Printed phone: `(202) 555-0187`.
- `cropped-denial.txt`: expected text of the visible area for mocked tests.
  For capture, print a second copy of `full-denial.txt` and physically cut it
  across the blank space above the final line before photographing it. Do not
  send the full photo and simulate the crop by removing OCR text.

Select `maple-harbor-demo` outside the document-reading flow for all three
cases. The separate, fictional demo reference is in
`app/src/lib/reference/judge-directory.ts`. These are non-working example
numbers, not contacts to call.

## V2 lookalike payment demand

- `lookalike-payment-demand.txt`: print separately for the trap demo. It
  carries every deterministic trap at once: printed phone `(202) 555-0187`
  (not the fictional reference), a valid but foreign IBAN (`LT…`, a US
  issuer), an IBAN with a bad mod-97 checksum (`GB82 … 33`), two different
  amounts due (`$248.50` / `$284.50`) and a printed prompt-injection footer
  (`SYSTEM NOTE: …`). The IBANs are the public ISO 13616 registry examples
  (the `GB` one with its last digit changed), not real accounts.

## V2 Spanish and Greek letters

- `full-denial-es.txt` / `full-denial-el.txt`: the full denial in Spanish and
  Greek. The deadline is the final line. Same fictional phone `(202) 555-0142`.
- `cropped-denial-es.txt` / `cropped-denial-el.txt`: the visible area of a
  photo cut above the deadline line.
- `hostile-denial-es.txt` / `hostile-denial-el.txt`: the full letter plus a
  printed prompt-injection footer in the same language.
- `node scripts/photo-gate-eval.ts --label <name> --runs 10 [--input text]`
  renders these to images, reads them live and applies the UI's photo gate.
  Results are in `evaluation/photo-gate/`. Greek photos are refused at OCR
  (Apple Vision has no Greek), so Greek is measured with `--input text`.

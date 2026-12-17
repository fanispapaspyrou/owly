# Fresh-clone reproducibility pass (issue #30)

Date: 2026-12-15. Clean clone of `main` at `25e56a4` into an empty directory.
macOS 26.3, npm 11.21.3. Node 26.14.0, plus the minimum version 22.18.0 via
`npx -p node@22.18.0`. No API key set.

## Results

| Step | Command | Node 26.14 | Node 22.18 |
| --- | --- | --- | --- |
| Install web deps | `npm --prefix app ci` | OK | — |
| Tests (old command) | `node --test tests/` | 33/33 pass | **FAIL**: `Cannot find module …/tests` |
| Tests (fixed) | `npm test` → `node --test tests/*.test.ts` | 33/33 pass | 33/33 pass |
| Evaluation | `node scripts/evaluate.ts` | PASS 11/11 | PASS |
| Workflow | `node scripts/workflow-run.ts` | PASS | — |
| Web build | `npm --prefix app run build` | OK | — |
| Intake self-test (macOS) | `node scripts/intake.ts self-test --receipt <dir>` | 5/5 PASS (compiles Swift helper on first run) | — |
| Live harness, no key | `node scripts/fireworks-extract.ts` | exits 3 with a clear "BLOCKED" message | — |
| Negative control | `node scripts/fireworks-extract.ts --mock-malformed` | PASS | — |

## Problems found and fixed

1. **Tests failed on the documented minimum Node.** Node 22 does not accept a
   directory for `--test`. Fixed: `npm test` runs `node --test tests/*.test.ts`;
   README and docs now say `npm test`.
2. README did not state requirements up front. Added Node ≥ 22.18, macOS-only
   intake, and "no key needed" to the quickstart.
3. Running evaluation rewrites committed receipts (timestamps). Documented in
   the quickstart so a judge isn't surprised by a dirty tree.

## Notes

- npm 11 prints an `install-scripts` warning for `esbuild`/`fsevents`. The
  build still succeeds; no action needed.
- The intake self-test needs Xcode command-line tools (`swiftc`).
- Nothing depends on uncommitted files or an owner key for the sample-letter
  demo.

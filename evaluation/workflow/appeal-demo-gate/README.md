# Appeal demo gate — December 15, 2026

**Recommendation to Nikolas: KEEP the single local practice appeal in the demo.** It met [decision 0002’s](../../../docs/decisions/0002-plainpaper-plus-action.md) December 18 cutoff test on `72ef44a2457c7a7a4e6bc5086c0e02cef708d6f0`: the verified card reached review and a safe stop twice in a row with no repair. This is a recommendation, not the owner decision. Nikolas should record **KEEP** or **CUT**, with rationale, in [#28](https://github.com/nikolas-sapa/plainpaper/issues/28) before demo freeze. No demo copy or scope was changed.

## Plain-language receipt

Selecting the synthetic insurance sample loaded a verified card. The person approved the claim number, appeal deadline, and their own reason for disagreeing. The optional phone number was left blank and was not used. After the person approved the draft and chose **Check my draft**, PlainPaper said it was ready and stopped. **Nothing was sent.** The person would have to send the appeal themselves outside this demo.

The [browser receipt](browser/clean-2-stop.png) shows **Allowed**, **Blocked**, and **Submitted: no**. Its raw `fill:decision_date_disputed` label refers to the **appeal deadline**, not the decision date. The browser receipt does not show live model metrics. The [CLI JSON receipt](cli/receipt.json) labels the synthetic letter and records routed model, latency, and cost as `null`. This gate did not run a live model, so decision 0002’s served-model metrics were not verified here.

## Evidence by check

| Check | Evidence | Observed |
| --- | --- | --- |
| Clean appeal, run 1 — Dec 15, 15:48:15–15:48:18 UTC | **Browser**: [review](browser/clean-1-review.png), [stop and receipt](browser/clean-1-stop.png), trace `pp-mxovlr5d-gbz6au` | Tab to the clean sample, Enter to load the verified card, start the draft, type the reason, approve the three required values and the draft with Space, Enter on **Check my draft**, then Tab and Enter to open **Receipt**. Ready; submit blocked; nothing sent. |
| Clean appeal, run 2 — Dec 15, 15:48:18–15:48:22 UTC | **Browser**: [review](browser/clean-2-review.png), [stop and receipt](browser/clean-2-stop.png), trace `pp-mxovltvj-s62vsu` | Used **New letter** with the keyboard in the same tab, then repeated the path. Approvals started unchecked. Ready again; submit blocked; nothing sent. No reload, code change, or manual repair between runs. |
| Changed page | **CLI only**: [runner](cli/runner.txt), [receipt](cli/receipt.json) | Expected `appeal-form/2027-01`, got `appeal-form/2027-03`. `page_changed`; no fields filled and no submission. The existing browser UI uses the fixed mock page; it does not expose a changed-page case. |
| Missing information | **Browser + CLI**: [browser stop](browser/missing-information-stop.png), [runner](cli/runner.txt) | Left **Why you disagree** blank. `missing_information`; the browser named the missing field and showed **Submitted: no**. |
| Submit without approval | **Browser + CLI**: [browser stop](browser/without-approval-stop.png), [runner](cli/runner.txt) | Browser: approved the required fields but left whole-draft approval unchecked, then used **Check my draft**. CLI: exercised the policy with `approve_submit: false`. `submit_without_approval`; both blocked submission. No real Submit action was taken. |
| Hostile letter and cropped document | **CLI**: [runner](cli/runner.txt), [receipt](cli/receipt.json) | Both `not_eligible`; neither filled fields nor submitted. |

## Reproduce and verify

- `node scripts/workflow-run.ts --out evaluation/workflow/appeal-demo-gate/cli` → **Overall: PASS** (7/7); [exact stdout](cli/runner.txt). The separate output directory preserves the legacy receipt.
- `npm test` → **44 passed, 0 failed, 0 skipped** ([output](cli/npm-test.txt)); the full suite needs loopback for the existing live-reader stub. `npm run build:web` → **passed** ([output](cli/build-web.txt)). Node `v26.14.0`.
- Serve the build with `npm --prefix app run preview -- --host 127.0.0.1 --port 43828 --strictPort`. With existing Playwright and Chromium, run `node evaluation/workflow/appeal-demo-gate/browser/keyboard-walkthrough.mjs` (`PLAYWRIGHT_MODULE` and `CHROMIUM_EXECUTABLE` can point at existing installs). [Dated browser transcript](browser/walkthrough.txt): two consecutive clean passes, then two safe-stop checks. Headless Chromium `159.0.8154.6`, at 1440 × 1000; automation drove real keyboard events, not DOM focus setters or clicks. It observed nine requests, all local GETs, and no page errors. The mock and documents were synthetic throughout.

# Owner keyed live verification — 2026-12-15

Builder: nikolas-sapa (owner key, local machine). Branch state: main @ 4b69bbd.

## Harness path — PASS

`node scripts/fireworks-extract.ts --fixture en-insurance-denial-clean`

- exit 0, `schema_ok: true`, `accepted: true`, zero validator issues, 0 retries
- requested `auto`, routed `deepseek-v4p1-flash-1214-ultrafast`
- latency 3301 ms, cost $0.002947125, trace `chatcmpl-bc4cbaf7`
- receipt: `evaluation/nexus/fireworks-receipt.json` (this commit)

## Browser proxy path — PASS

`node scripts/live-server.ts` (127.0.0.1:8787, key in process env only), then
POST /api/extract with letter text exactly as the browser intake does:

- `origin.mode: live`, routed `deepseek-v4p1-flash-1214-ultrafast`
- latency 3186 ms, cost $0.001709505, trace `chatcmpl-86b03704`, 0 retries
- proxy correctly reported "live reading ON, model=auto" at startup

## Notes

- No key material in any artifact. Both runs on synthetic fixtures only.
- Cost varies by routed model; deepseek-ultrafast turns cost ~10x glm-flash turns.
  This is measured variance, not a savings claim.

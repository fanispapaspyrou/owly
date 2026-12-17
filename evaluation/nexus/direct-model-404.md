# Direct model routing failure evidence

Date: 2026-12-15
Command:

```sh
FIREWORKS_API_KEY=... node scripts/fireworks-extract.ts --fixture en-insurance-denial-clean
```

Result: exit 2.

Public-safe error excerpt:

```text
Fireworks request failed (404): Model not found, inaccessible, and/or not deployed
model: accounts/fireworks/models/llama-v3p3-70b-instruct
```

Interpretation: the current harness default pins an explicit model that is not accessible/deployed for this account. The runtime proof issue should first switch to Nexus-compatible `auto` routing or prove another explicit model accessible. No credential or private account data is included here.

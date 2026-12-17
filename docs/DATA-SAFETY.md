# Data safety

Official documents can contain deeply sensitive information. Treat fixture discipline as a launch requirement.

## Absolute rules

- No real medical records.
- No real government IDs.
- No real account numbers, tax IDs, insurance member IDs, or case numbers.
- No real addresses, phone numbers, or signatures.
- No real documents belonging to teammates, family members, or anyone else.
- No API keys, access tokens, cookies, or unredacted dashboard screenshots in git.

## Fixture policy

Use synthetic documents that imitate structure and wording but use fictional entities, people, amounts, dates, and reference numbers.

A fixture should be clearly marked:

```text
SYNTHETIC FIXTURE — not a real document. All names, organizations, amounts, and identifiers are fictional.
```

## Runtime privacy posture for the hackathon build

- Avoid persistent storage in v1.
- Process in memory where possible.
- Show deletion/privacy limitations honestly.
- If logs are needed, log metadata and hashes, not document content.
- Document exactly what leaves the browser or machine.

## Demo safety

Use only synthetic or permission-cleared sample documents. Blurring is not enough if the document remains legible elsewhere in the frame.

## Incident response

If sensitive material is accidentally committed, do not quietly rewrite history without coordination. Stop, tell Nikolas, rotate any exposed credential if applicable, and choose a documented remediation path.

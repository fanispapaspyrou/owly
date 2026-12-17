# Decision 0003: v1 browser demo reads text only

Date: 2026-12-15
Status: accepted (proposed in issue #23; owner may reverse)
Resolves: issue #23

## Context

The spec and pitch promised PDF and photo input. The browser demo reads
pasted text and `.txt` files only. Local PDF text extraction and image OCR are
proven on macOS by `scripts/intake.ts` (PDFKit + Vision), but that path is not
connected to the browser.

Options for browser photo/PDF:

1. In-browser OCR (e.g. tesseract.js): downloads a large model and language
   data, by default from a CDN. That is a new third-party data path and a
   demo-time network dependency, with unproven accuracy on Greek.
2. Route uploads through the local live proxy to the Swift helper: macOS-only,
   new attack surface (file parsing), and depends on unmerged runtime work.
3. Cut to text-only for v1 and say so everywhere.

## Decision

Option 3. The v1 browser demo accepts pasted text and `.txt` files only. PDF
and photo reading are roadmap. Option 2 is the preferred future path because
it keeps OCR local.

## Consequences

- README, product spec, pitch, and demo script no longer claim photo/PDF
  input in the demo.
- The intake UI already tells users that non-text files are not read in this
  build.
- Failure-state demos (blurry, cropped, empty scan) remain: they are
  synthetic fixtures that represent what OCR would produce, and are labeled
  as sample playback.
- The submission must not claim photo/PDF support.

## Local judge-cut exception (December 16, 2026)

The product owner approved one-page JPEG/PNG browser intake for the local
judge integration branch. The browser sends a confirmed synthetic photo to
its loopback macOS host for Vision OCR. The integrated browser check uses
real OCR and a mocked extraction provider. Desktop upload is the fallback;
no phone origin or public photo support is approved here. PDF, public demo
claims, and a live two-pass rehearsal remain outside this exception. The
public v1 boundary and frozen text export contract are unchanged. The dev UI
and proxy each require `VITE_PLAINPAPER_JUDGE_PHOTO=1`; production browser
builds never offer photo intake. See the [local test commands](../../evaluation/judge-demo/README.md).

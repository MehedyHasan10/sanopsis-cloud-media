# Changelog

## 1.0.0

- First release of the official Dart SDK for CloudMedia.
- `CloudMedia` client: Basic auth, upload tokens, retries (429 / 5xx / network) honouring
  `Retry-After`, typed exceptions.
- Uploads: single request (multipart, fields first), resumable sessions with parallel range reads
  and resume, `uploadMany`, `uploadBulk`, `uploadWithToken`, `createUploadToken`,
  `signUploadParams`.
- Resources: `assets`, `folders`, `jobs`, `usage`, plus `request()` escape hatch.
- Delivery URLs, signed URLs, `srcset`, `Transformation.build` (canonical order shared with every
  CloudMedia SDK, verified against `sdks/test-vectors.json`).
- Webhooks: `verifyWebhookSignature`, `constructWebhookEvent`.
- Works on the Dart VM, Flutter (mobile, desktop, web) and dart2js / dart2wasm (no `dart:io`
  outside a conditional import).

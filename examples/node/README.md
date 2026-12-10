# CloudMedia — Node.js example

Upload, list, transformation URL, signed URL, delete, webhooks and an upload-token endpoint with
`@cloudmedia/sdk`.

## Environment

| Variable | Example | Notes |
|---|---|---|
| `CLOUDMEDIA_API_URL` | `https://api.cloud.example.com` | API origin (`/api/v1` is appended) |
| `CLOUDMEDIA_MEDIA_URL` | `https://media.example.com` | delivery origin |
| `CLOUDMEDIA_CLOUD_NAME` | `acme` | project cloud name |
| `CLOUDMEDIA_API_KEY` | `cm_live_…` | project API key |
| `CLOUDMEDIA_API_SECRET` | `…` | **server-side only** |
| `CLOUDMEDIA_WEBHOOK_SECRET` | `whsec_…` | for `webhook-server.mjs` |

```bash
cp .env.example .env        # then edit
npm install                 # links ../../packages/sdk-js (build it first: npm run build -w @cloudmedia/sdk)
npm run urls                # offline URL builder demo
npm run quickstart -- ./photo.jpg
npm run webhooks            # POST /webhooks/cloudmedia, POST /api/upload-token on :3000
```

Inside this monorepo you can skip `npm install`: `@cloudmedia/sdk` already resolves through the
workspace, e.g. `node examples/node/urls.mjs` from the repository root.

Files:

* `quickstart.mjs` — upload with progress + eager transformation, iterate a folder, build a
  transformation URL and srcset, make the asset private and sign a URL, render a derivative, delete + purge.
* `urls.mjs` — every kind of delivery URL (crop, chain, watermark, text, named, video poster, HLS, PDF page, signed, srcset).
* `webhook-server.mjs` — verifies `X-CloudMedia-Signature` on the raw body and mints browser upload tokens.

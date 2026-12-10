# CloudMedia — Next.js (App Router) example

* `next.config.ts` + `cloudmedia-loader.ts` — every `<Image>` is resized/encoded by CloudMedia
  (`w_<w>,c_limit,q_<q|auto>,f_auto`).
* `app/actions.ts` — **server action** that authorises the user and mints an upload token.
* `app/api/upload-token/route.ts` — the same as a **route handler** via `createUploadTokenHandler()`.
* `app/upload-widget.tsx` — client component: `useUpload()` (token from the server action, XHR
  progress, cancel) and `<UploadButton>` (token from the route handler).
* `app/page.tsx` — server component listing assets with the server-side client, `next/image`,
  `<CloudMediaImage>` (srcset + smart crop) and a server-generated signed URL.
* `app/api/webhooks/cloudmedia/route.ts` — webhook verification on the raw body + `revalidatePath`.

## Environment

| Variable | Where | Notes |
|---|---|---|
| `CLOUDMEDIA_API_URL` | server | `https://api.cloud.example.com` |
| `CLOUDMEDIA_MEDIA_URL` | server | `https://media.example.com` |
| `CLOUDMEDIA_CLOUD_NAME` | server | project cloud name |
| `CLOUDMEDIA_API_KEY` | server | |
| `CLOUDMEDIA_API_SECRET` | server | **never** `NEXT_PUBLIC_*` |
| `CLOUDMEDIA_WEBHOOK_SECRET` | server | webhook route |
| `NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL` | browser | same as `CLOUDMEDIA_MEDIA_URL` |
| `NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME` | browser | same as `CLOUDMEDIA_CLOUD_NAME` |

```bash
cp .env.example .env.local   # edit
npm install
npm run dev                  # http://localhost:3000
npm run typecheck
```

The project's CORS origins (project settings → `corsOrigins`) must include your site's origin so the
browser can POST the multipart upload straight to the CloudMedia API with the `X-Upload-Token` header.
Replace the cookie check in `actions.ts` / `route.ts` with your real authentication.

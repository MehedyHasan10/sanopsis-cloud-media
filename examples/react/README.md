# CloudMedia — React example

Bundler-agnostic usage of `@cloudmedia/sdk/react` (`src/App.tsx`):

* `<CloudMediaProvider mediaUrl cloudName tokenEndpoint>` — public config, no secret.
* `<CloudMediaImage publicId width height options alt />` — `src` + `srcSet` (widths up to 2× `width`) + `sizes`,
  `q_auto,f_auto`, lazy loading.
* `<CloudMediaVideo publicId hls />` — poster from the first frame (`so_0,f_jpg`), HLS + MP4 sources.
* `<UploadButton>` and `useUpload()` — fetch an upload token from **your** backend, then upload directly to
  CloudMedia with XHR progress (`progress`, `status`, `error`, `abort`, `reset`).
* `useCloudMediaUrl()` — build any delivery URL (e.g. CSS backgrounds).

`server/token-server.mjs` is the backend half: the only place where `CLOUDMEDIA_API_SECRET` exists.

## Environment (token server)

| Variable | Example |
|---|---|
| `CLOUDMEDIA_API_URL` | `https://api.cloud.example.com` |
| `CLOUDMEDIA_MEDIA_URL` | `https://media.example.com` |
| `CLOUDMEDIA_CLOUD_NAME` | `acme` |
| `CLOUDMEDIA_API_KEY` | `cm_live_…` |
| `CLOUDMEDIA_API_SECRET` | server-side only |
| `APP_ORIGIN` | `http://localhost:5173` (CORS for the token endpoint) |

The browser app only needs the media URL and cloud name (constants at the top of `App.tsx`; use your
bundler's env mechanism, e.g. `import.meta.env.VITE_CLOUDMEDIA_MEDIA_URL`).

```bash
npm install
npm run token-server                 # :4000
npx vite                             # or any bundler pointed at src/main.tsx
npm run typecheck
```

Add your app origin to the project's CORS origins so the browser may upload to the API directly.

# CloudMedia — Python example

* `quickstart.py` — upload (with progress + eager transformation), iterate a folder, transformation URL
  and srcset, make private + signed URL, render a derivative, delete + purge.
* `webhook_server.py` — stdlib `http.server` that verifies `X-CloudMedia-Signature` and mints upload tokens.

## Environment

| Variable | Example |
|---|---|
| `CLOUDMEDIA_API_URL` | `https://api.cloud.example.com` |
| `CLOUDMEDIA_MEDIA_URL` | `https://media.example.com` |
| `CLOUDMEDIA_CLOUD_NAME` | `acme` |
| `CLOUDMEDIA_API_KEY` | `cm_live_…` |
| `CLOUDMEDIA_API_SECRET` | server-side only |
| `CLOUDMEDIA_WEBHOOK_SECRET` | `whsec_…` (webhook_server.py) |

```bash
pip install -e ../../sdks/python      # zero dependencies
python quickstart.py ./photo.jpg
python webhook_server.py
```

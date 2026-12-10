# cloudmedia (Python)

Official Python SDK for CloudMedia. Python ≥ 3.9, **zero dependencies** (urllib + hmac), optional
Django integration (`cloudmedia.django`).

```bash
pip install cloudmedia            # or: pip install "cloudmedia[django]"
```

> **Security.** The API secret is for servers only. Browsers and mobile apps upload with short-lived
> tokens from `create_upload_token()` issued by your backend after it has authorised the user.

## Quick start

```python
from cloudmedia import CloudMedia

cm = CloudMedia.from_env()   # CLOUDMEDIA_API_URL, _MEDIA_URL, _CLOUD_NAME, _API_KEY, _API_SECRET
# or CloudMedia(api_url=..., media_url=..., cloud_name=..., api_key=..., api_secret=..., timeout=60, max_retries=2)

asset = cm.upload("shoe.jpg", folder="products", tags=["shoes"], alt_text="Red shoe",
                  eager=[{"width": 400, "crop": "fill"}], on_progress=lambda done, total: None)
print(cm.url(asset["publicId"], width=600, crop="fill", gravity="auto", format="webp"))
print(cm.url("private/report", category="document", format="pdf", signed=True, expires_in=600))
print(cm.srcset("products/shoe", widths=[320, 640, 1280], aspect_ratio="4:3", crop="fill"))
```

Files larger than 32 MiB (`chunk_threshold`) use resumable sessions automatically; persist the id from
`on_session=` and call `cm.resume_upload(session_id, path)` after a crash. Uploads accept a path,
`bytes` or a binary file object and stream from disk.

## API

| Area | Methods |
|---|---|
| Uploads | `upload`, `resume_upload`, `upload_many(files, concurrency=3)`, `upload_bulk`, `create_upload_token`, `sign_upload_params`, `create_upload_session`, `get_upload_session`, `upload_part`, `complete_upload_session`, `abort_upload_session` |
| Assets (`cm.assets`) | `list(**filters)`, `iterate(**filters)`, `list_all`, `get`, `update`, `rename`, `move`, `set_tags`, `delete` (trash), `purge` (`?permanent=true`), `restore`, `publish`, `unpublish`, `share`, `list_shares`, `revoke_share`, `signed_url` (server-issued), `transform`, `versions`, `restore_version`, `replace_file`, `copy`, `favorite`, `unfavorite`, `embed`, `derivatives`, `analyze`, `bulk`, `download(dest=None)`, `bulk_download`, `tags` |
| Folders (`cm.folders`) | `list(parent_id=)`, `create(name, parent_id=)` / `create(path=)`, `update`, `delete` |
| Jobs | `cm.get_job`, `cm.wait_for_job(id, interval=1, timeout=300)`, `cm.jobs.list/retry/cancel` |
| Usage | `cm.get_usage()` |
| URLs | `cm.url`, `cm.signed_url`, `cm.srcset`, `build_transformation`, `build_url`, `build_srcset` |
| Webhooks | `verify_webhook_signature`, `construct_webhook_event`, `parse_signature_header` |
| Escape hatch | `cm.request(method, path, query=, body=)` |

Keyword arguments are snake_case (`public_id`, `alt_text`, `aspect_ratio`, `expires_in`); camelCase keys
are accepted too, so option dicts can be shared with the JS SDK.

## Webhooks

```python
from cloudmedia import construct_webhook_event, WebhookSignatureError

def cloudmedia_webhook(request):                       # Django view
    try:
        event = construct_webhook_event(request.body, request.headers.get("X-CloudMedia-Signature"), settings.CLOUDMEDIA_WEBHOOK_SECRET)
    except WebhookSignatureError:
        return HttpResponse(status=400)
    ...
```

## Errors

`CloudMediaError` (`status_code`, `message`, `request_id`, `details`) → `APIError` → `ValidationError`,
`AuthenticationError`, `PermissionDeniedError`, `NotFoundError`, `ConflictError`, `PayloadTooLargeError`,
`RateLimitError` (`retry_after`), `ServerError`; `APIConnectionError` / `APITimeoutError`;
`TransformationError`, `WebhookSignatureError`, `ConfigurationError`. 429/5xx/network errors are retried
(`max_retries`, honouring `Retry-After`).

## Django

```python
INSTALLED_APPS += ["cloudmedia.django"]
CLOUDMEDIA = {"API_URL": "...", "MEDIA_URL": "...", "CLOUD_NAME": "...", "API_KEY": "...", "API_SECRET": "..."}  # or CLOUDMEDIA_* env
STORAGES = {
    "default": {"BACKEND": "cloudmedia.django.storage.CloudMediaStorage", "OPTIONS": {"folder": "uploads", "access": "PUBLIC"}},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}
```

```django
{% load cloudmedia %}
<img src="{% cloudmedia_url product.photo width=600 crop='fill' format='webp' %}" alt="">
{% cloudmedia_image product.photo alt=product.name width=400 height=300 crop="fill" gravity="auto" %}
{{ product.photo|cloudmedia:"w_200,h_200,c_thumb,g_auto" }}
```

The storage stores `<publicId>.<ext>` as returned by the server (which slugifies and de-duplicates
public ids). `exists()` issues a HEAD to the delivery URL, `delete()` looks the asset up by public id and
moves it to the recycle bin (`purge_on_delete=True` to purge). Options: `folder`, `access`, `tags`,
`overwrite`, `signed_urls`, `url_expires_in`, `purge_on_delete`, `client`.

## Tests

```bash
python -m unittest discover -s sdks/python/tests
```

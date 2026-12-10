# CloudMedia — Django example

A `catalog` app whose `ImageField`/`FileField` live in CloudMedia, with transformation URLs in templates,
signed URLs for private files, direct browser uploads with upload tokens, and a webhook endpoint.

| File | What it shows |
|---|---|
| `settings_snippet.py` | `INSTALLED_APPS += ["cloudmedia.django"]`, `CLOUDMEDIA = {...}`, `STORAGES["default"]` → `CloudMediaStorage` |
| `catalog/models.py` | `ImageField` on the default storage, `FileField` on a `PRIVATE` storage (signed `.url`), `media_url()` in Python |
| `catalog/views.py` | model form upload, upload-token endpoint (`create_upload_token`), webhook verification |
| `catalog/templates/catalog/product_list.html` | `{% cloudmedia_image %}`, `{% cloudmedia_url %}`, `{% cloudmedia_srcset %}`, `|cloudmedia` filter |
| `catalog/templates/catalog/product_form.html` | classic upload through Django + direct XHR upload with a token |

## Environment

| Variable | Example |
|---|---|
| `CLOUDMEDIA_API_URL` | `https://api.cloud.example.com` |
| `CLOUDMEDIA_MEDIA_URL` | `https://media.example.com` |
| `CLOUDMEDIA_CLOUD_NAME` | `acme` |
| `CLOUDMEDIA_API_KEY` | `cm_live_…` |
| `CLOUDMEDIA_API_SECRET` | server-side only |
| `CLOUDMEDIA_WEBHOOK_SECRET` | `whsec_…` |

## Run

```bash
pip install "django>=4.2" -e ../../sdks/python
django-admin startproject site .            # then merge settings_snippet.py into site/settings.py
# site/urls.py: path("catalog/", include("catalog.urls"))
python manage.py makemigrations catalog && python manage.py migrate
python manage.py runserver
```

Notes:

* Stored names are `<publicId>.<ext>` returned by CloudMedia (the server slugifies and de-duplicates
  public ids), so `product.photo.url` is a delivery URL and any transformation can be derived from it.
* `storage.exists()` is a HEAD request to the delivery URL; `storage.delete()` moves the asset to the
  recycle bin (or purges with `purge_on_delete=True`).
* For direct uploads add your site's origin to the project's CORS origins.

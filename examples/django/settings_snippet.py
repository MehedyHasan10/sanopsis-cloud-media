"""Add to your project's settings.py (Django >= 4.2)."""

import os

INSTALLED_APPS = [
    # ... django.contrib apps ...
    "cloudmedia.django",  # template tags: {% load cloudmedia %}
    "catalog",
]

# Server-side credentials (env vars or a secrets manager — never commit them).
CLOUDMEDIA = {
    "API_URL": os.environ["CLOUDMEDIA_API_URL"],        # https://api.cloud.example.com
    "MEDIA_URL": os.environ["CLOUDMEDIA_MEDIA_URL"],    # https://media.example.com
    "CLOUD_NAME": os.environ["CLOUDMEDIA_CLOUD_NAME"],  # acme
    "API_KEY": os.environ["CLOUDMEDIA_API_KEY"],
    "API_SECRET": os.environ["CLOUDMEDIA_API_SECRET"],
    "TIMEOUT": 60,
}
CLOUDMEDIA_WEBHOOK_SECRET = os.environ.get("CLOUDMEDIA_WEBHOOK_SECRET", "")

# Every FileField/ImageField without an explicit storage goes to CloudMedia.
STORAGES = {
    "default": {
        "BACKEND": "cloudmedia.django.storage.CloudMediaStorage",
        "OPTIONS": {
            "folder": "django",        # base folder; upload_to is appended
            "access": "PUBLIC",
            "tags": ["django"],
        },
    },
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}

# Django < 4.2: DEFAULT_FILE_STORAGE = "cloudmedia.django.storage.CloudMediaStorage"

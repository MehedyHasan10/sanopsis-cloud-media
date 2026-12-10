"""Django integration for CloudMedia.

* ``cloudmedia.django.storage.CloudMediaStorage`` — a ``Storage`` backend for FileField/ImageField.
* ``{% load cloudmedia %}`` — ``cloudmedia_url``, ``cloudmedia_srcset`` and ``cloudmedia_image`` template tags
  (add ``"cloudmedia.django"`` to ``INSTALLED_APPS``).
* ``cloudmedia.django.helpers`` — ``media_url()`` / ``srcset()`` / ``image_tag()`` for views and Jinja2.

Settings (``settings.CLOUDMEDIA``, falling back to the ``CLOUDMEDIA_*`` environment variables)::

    CLOUDMEDIA = {
        "API_URL": "https://api.cloud.example.com",
        "MEDIA_URL": "https://media.example.com",
        "CLOUD_NAME": "acme",
        "API_KEY": env("CLOUDMEDIA_API_KEY"),
        "API_SECRET": env("CLOUDMEDIA_API_SECRET"),
    }

This package does not import Django at import time; only ``storage`` and the template tags need it.
"""

default_app_config = "cloudmedia.django.apps.CloudMediaAppConfig"

from django.db import models

from cloudmedia.django.storage import CloudMediaStorage

# Private documents: stored with access=PRIVATE; `.url` returns a signed URL valid for 15 minutes.
private_storage = CloudMediaStorage(folder="django/private", access="PRIVATE", url_expires_in=900, purge_on_delete=True)


class Product(models.Model):
    name = models.CharField(max_length=200)
    # Uses STORAGES["default"] = CloudMediaStorage → stored name is "<publicId>.<ext>", e.g. "django/products/red_shoe.jpg".
    photo = models.ImageField(upload_to="products/")
    # Explicit storage instance for private files.
    spec_sheet = models.FileField(upload_to="specs/", storage=private_storage, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return self.name

    def thumbnail_url(self) -> str:
        """Transformation URL from Python code (same helper the template tags use)."""
        from cloudmedia.django.helpers import media_url

        return media_url(self.photo, width=300, height=300, crop="fill", gravity="auto", format="webp")

"""Django ``Storage`` backend storing files in CloudMedia.

    # settings.py (Django >= 4.2)
    STORAGES = {
        "default": {
            "BACKEND": "cloudmedia.django.storage.CloudMediaStorage",
            "OPTIONS": {"folder": "uploads", "access": "PUBLIC"},
        },
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }

The stored name is the asset's ``<publicId>.<extension>`` as returned by the API (the server
slugifies and de-duplicates public ids), so ``field.url`` is a delivery URL and transformation URLs
can be built from it (``{% cloudmedia_url obj.photo width=400 crop="fill" %}``).
"""

from __future__ import annotations

import io
import posixpath
import urllib.error
import urllib.request
from datetime import datetime
from typing import Any, Dict, List, Optional, Sequence

from django.core.files.base import ContentFile  # type: ignore
from django.core.files.storage import Storage  # type: ignore
from django.utils.deconstruct import deconstructible  # type: ignore

from ..client import CloudMedia
from ..errors import NotFoundError
from .helpers import get_client, split_name


@deconstructible(path="cloudmedia.django.storage.CloudMediaStorage")
class CloudMediaStorage(Storage):
    """Options (``STORAGES[...]["OPTIONS"]`` or constructor kwargs):

    * ``folder``: base folder for uploads (default ``""``); the FileField ``upload_to`` path is appended.
    * ``access``: ``PUBLIC`` (default) / ``SIGNED`` / ``PRIVATE``.
    * ``tags``: list of tags added to every upload.
    * ``overwrite``: replace an asset with the same public id instead of creating a unique one (default False).
    * ``signed_urls``: ``field.url`` returns signed URLs (needed for SIGNED/PRIVATE assets; default: access != PUBLIC).
    * ``url_expires_in``: lifetime of signed URLs in seconds (default 3600).
    * ``purge_on_delete``: ``storage.delete()`` purges permanently instead of moving to the recycle bin.
    * ``client``: a preconfigured :class:`cloudmedia.CloudMedia` (default: from settings / env).
    """

    def __init__(
        self,
        folder: str = "",
        access: str = "PUBLIC",
        tags: Optional[Sequence[str]] = None,
        overwrite: bool = False,
        signed_urls: Optional[bool] = None,
        url_expires_in: int = 3600,
        purge_on_delete: bool = False,
        client: Optional[CloudMedia] = None,
    ) -> None:
        self.folder = folder.strip("/")
        self.access = access
        self.tags = list(tags or [])
        self.overwrite = overwrite
        self.signed_urls = (access != "PUBLIC") if signed_urls is None else signed_urls
        self.url_expires_in = url_expires_in
        self.purge_on_delete = purge_on_delete
        self._client = client

    @property
    def client(self) -> CloudMedia:
        if self._client is None:
            self._client = get_client()
        return self._client

    # -----------------------------------------------------------------------------------------
    # Storage API
    # -----------------------------------------------------------------------------------------

    def get_available_name(self, name: str, max_length: Optional[int] = None) -> str:
        # The server guarantees unique public ids (uniqueFilename) and _save returns the final name,
        # so no exists() round-trips are needed here.
        return name.replace("\\", "/")

    def _folder_for(self, name: str) -> Optional[str]:
        sub = posixpath.dirname(name.replace("\\", "/")).strip("/")
        folder = "/".join(p for p in (self.folder, sub) if p)
        return folder or None

    def _save(self, name: str, content: Any) -> str:
        name = name.replace("\\", "/")
        if hasattr(content, "seek"):
            try:
                content.seek(0)
            except Exception:  # pragma: no cover - non-seekable
                pass
        source = getattr(content, "file", None) or content
        if isinstance(source, io.TextIOBase):  # e.g. ContentFile("text")
            source = source.read().encode("utf-8")
        filename = posixpath.basename(name) or "file"
        asset = self.client.upload(
            source,
            filename=filename,
            content_type=getattr(content, "content_type", None),
            folder=self._folder_for(name),
            access=self.access,
            tags=self.tags or None,
            overwrite=self.overwrite or None,
            use_filename=True,
            unique_filename=not self.overwrite,
        )
        ext = asset.get("extension") or asset.get("format")
        return f"{asset['publicId']}.{ext}" if ext else asset["publicId"]

    def _open(self, name: str, mode: str = "rb") -> ContentFile:
        if "w" in mode or "a" in mode or "+" in mode:
            raise ValueError("CloudMediaStorage files are read-only; save a new file instead")
        url = self._delivery_url(name, signed=bool(self.client.api_secret))
        try:
            with urllib.request.urlopen(url, timeout=self.client.http.timeout) as res:  # noqa: S310 - our own media origin
                data = res.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise FileNotFoundError(name) from exc
            raise
        return ContentFile(data, name=posixpath.basename(name))

    def exists(self, name: str) -> bool:
        url = self._delivery_url(name, signed=bool(self.client.api_secret))
        req = urllib.request.Request(url, method="HEAD")
        try:
            with urllib.request.urlopen(req, timeout=self.client.http.timeout) as res:  # noqa: S310
                return 200 <= res.status < 300
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 404, 410):
                return False
            raise

    def url(self, name: Optional[str]) -> str:
        if not name:
            return ""
        return self._delivery_url(name, signed=self.signed_urls)

    def delete(self, name: str) -> None:
        asset = self._find(name)
        if asset is None:
            return
        try:
            if self.purge_on_delete:
                self.client.assets.delete(asset["id"])
                self.client.assets.purge(asset["id"])
            else:
                self.client.assets.delete(asset["id"])
        except NotFoundError:
            return

    def size(self, name: str) -> int:
        asset = self._require(name)
        return int(asset.get("size") or 0)

    def get_created_time(self, name: str) -> datetime:
        return _parse_time(self._require(name).get("createdAt"))

    def get_modified_time(self, name: str) -> datetime:
        return _parse_time(self._require(name).get("updatedAt"))

    def listdir(self, path: str):  # pragma: no cover - not supported by the API shape
        raise NotImplementedError("CloudMediaStorage does not support listdir(); use client.assets.iterate(folder=...)")

    def path(self, name: str) -> str:  # pragma: no cover
        raise NotImplementedError("CloudMedia files have no local filesystem path; use .url or .open()")

    # -----------------------------------------------------------------------------------------

    def _delivery_url(self, name: str, *, signed: bool, **options: Any) -> str:
        public_id, ext = split_name(name)
        if ext:
            options.setdefault("format", ext)
        if signed:
            options.update(signed=True, expires_in=self.url_expires_in)
        return self.client.url(public_id, **options)

    def _find(self, name: str) -> Optional[Dict[str, Any]]:
        public_id, _ = split_name(name)
        query = posixpath.basename(public_id)
        for asset in self.client.assets.iterate(q=query, page_size=100):
            if asset.get("publicId") == public_id:
                return asset
        return None

    def _require(self, name: str) -> Dict[str, Any]:
        asset = self._find(name)
        if asset is None:
            raise FileNotFoundError(name)
        return asset


def _parse_time(value: Optional[str]) -> datetime:
    if not value:
        raise FileNotFoundError("timestamp unavailable")
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


__all__: List[str] = ["CloudMediaStorage"]

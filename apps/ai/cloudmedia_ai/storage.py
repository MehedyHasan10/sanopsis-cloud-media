"""Object access: S3-compatible storage (SeaweedFS by default) or the shared local filesystem.

Routing for an ``ObjectRef``:
  * ``local_path`` set  -> local filesystem, confined to ``AI_LOCAL_STORAGE_ROOT``;
  * otherwise ``key``   -> S3 (``bucket`` defaults to ``S3_BUCKET``; only buckets in
    ``S3_BUCKET`` + ``AI_S3_ALLOWED_BUCKETS`` are accessible).

All methods are blocking and are called from worker threads, never from the event loop.
"""

from __future__ import annotations

import errno
import json
import os
import stat
import tempfile
import threading
from dataclasses import dataclass
from typing import Protocol

from .config import Settings
from .errors import (
    AccessDenied,
    ImageTooLarge,
    InvalidRequest,
    ObjectNotFound,
    StorageNotConfigured,
    StorageUnavailable,
)

MAX_KEY_LENGTH = 1024


@dataclass(frozen=True)
class ObjectLocation:
    bucket: str = ""
    key: str = ""
    local_path: str = ""

    @property
    def is_empty(self) -> bool:
        return not (self.key or self.local_path)

    def describe(self) -> str:
        return self.local_path or f"s3://{self.bucket or '<default>'}/{self.key}"


class Storage(Protocol):
    def read(self, ref: ObjectLocation, max_bytes: int) -> bytes: ...

    def write(self, ref: ObjectLocation, data: bytes, content_type: str) -> ObjectLocation: ...


# ---------------------------------------------------------------------------------------------
# Local filesystem
# ---------------------------------------------------------------------------------------------
class LocalFileStorage:
    """Reads/writes files strictly inside ``root`` (symlinks resolved before the check)."""

    def __init__(self, root: str | None) -> None:
        self.root = os.path.realpath(root) if root else None

    def resolve(self, path: str, *, must_exist: bool) -> str:
        """Return the canonical path for ``path`` or raise AccessDenied/InvalidRequest/ObjectNotFound."""
        if self.root is None:
            raise AccessDenied("local_path was given but AI_LOCAL_STORAGE_ROOT is not configured")
        if not path or "\x00" in path:
            raise InvalidRequest("local_path is empty or contains a NUL byte")
        if not os.path.isabs(path):
            raise InvalidRequest("local_path must be an absolute path")
        if must_exist:
            candidate = os.path.realpath(path)
        else:
            # Target may not exist yet: canonicalise the parent, keep the file name.
            name = os.path.basename(os.path.normpath(path))
            if name in ("", ".", ".."):
                raise InvalidRequest("local_path must name a file")
            candidate = os.path.join(os.path.realpath(os.path.dirname(os.path.normpath(path))), name)
        if not _is_within(candidate, self.root):
            raise AccessDenied("local_path resolves outside AI_LOCAL_STORAGE_ROOT")
        return candidate

    def read(self, ref: ObjectLocation, max_bytes: int) -> bytes:
        path = self.resolve(ref.local_path, must_exist=True)
        if os.path.isdir(path):
            raise InvalidRequest("local_path is not a regular file")
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
        try:
            fd = os.open(path, flags)
        except FileNotFoundError:
            raise ObjectNotFound(f"file not found: {ref.local_path}") from None
        except OSError as exc:
            if exc.errno in (errno.ELOOP, errno.EACCES, errno.EPERM):
                raise AccessDenied(f"cannot open {ref.local_path}: {exc.strerror}") from None
            raise StorageUnavailable(f"cannot open {ref.local_path}: {exc.strerror}") from None
        with os.fdopen(fd, "rb") as fh:
            info = os.fstat(fh.fileno())
            if not stat.S_ISREG(info.st_mode):
                raise InvalidRequest("local_path is not a regular file")
            if info.st_size > max_bytes:
                raise ImageTooLarge(f"file is {info.st_size} bytes; the limit is {max_bytes} bytes")
            data = fh.read(max_bytes + 1)
        if len(data) > max_bytes:
            raise ImageTooLarge(f"file exceeds the {max_bytes} byte limit")
        return data

    def write(self, ref: ObjectLocation, data: bytes, content_type: str) -> ObjectLocation:
        path = self.resolve(ref.local_path, must_exist=False)
        directory = os.path.dirname(path)
        try:
            os.makedirs(directory, exist_ok=True)
            # Re-check after creating directories (a component could be a symlink planted meanwhile).
            if not _is_within(os.path.realpath(directory), self.root or ""):
                raise AccessDenied("output directory resolves outside AI_LOCAL_STORAGE_ROOT")
            fd, temp = tempfile.mkstemp(prefix=".ai-", suffix=".tmp", dir=directory)
            try:
                with os.fdopen(fd, "wb") as fh:
                    fh.write(data)
                    fh.flush()
                    os.fsync(fh.fileno())
                os.replace(temp, path)
            except BaseException:
                _silent_unlink(temp)
                raise
            # Same sidecar format as apps/server FilesystemDriver so the API serves the right type.
            with open(f"{path}.meta", "w", encoding="utf-8") as meta:
                json.dump({"contentType": content_type}, meta)
        except (AccessDenied, InvalidRequest):
            raise
        except OSError as exc:
            raise StorageUnavailable(f"cannot write {ref.local_path}: {exc.strerror or exc}") from None
        return ObjectLocation(bucket=ref.bucket, key=ref.key, local_path=path)


def _is_within(path: str, root: str) -> bool:
    try:
        return os.path.commonpath([os.path.normcase(path), os.path.normcase(root)]) == os.path.normcase(root) and (
            os.path.normcase(path) != os.path.normcase(root)
        )
    except ValueError:  # different drives on Windows
        return False


def _silent_unlink(path: str) -> None:
    try:
        os.unlink(path)
    except OSError:
        pass


# ---------------------------------------------------------------------------------------------
# S3-compatible object storage
# ---------------------------------------------------------------------------------------------
class S3Storage:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._client = None
        self._lock = threading.Lock()

    def _bucket(self, ref: ObjectLocation) -> str:
        bucket = ref.bucket or self.settings.s3_bucket
        if bucket not in self.settings.allowed_buckets:
            raise AccessDenied(f"bucket {bucket!r} is not allowed (S3_BUCKET / AI_S3_ALLOWED_BUCKETS)")
        return bucket

    @staticmethod
    def _key(ref: ObjectLocation) -> str:
        key = ref.key
        if not key or len(key) > MAX_KEY_LENGTH or "\x00" in key:
            raise InvalidRequest("object key must be 1..1024 characters without NUL bytes")
        return key

    def client(self):
        if self._client is None:
            with self._lock:
                if self._client is None:
                    try:
                        import boto3
                        from botocore.config import Config
                    except ImportError:
                        raise StorageNotConfigured("boto3 is not installed; S3 access is unavailable") from None
                    s = self.settings
                    self._client = boto3.client(
                        "s3",
                        endpoint_url=s.s3_endpoint,
                        aws_access_key_id=s.s3_access_key,
                        aws_secret_access_key=s.s3_secret_key,
                        region_name=s.s3_region,
                        config=Config(
                            signature_version="s3v4",
                            s3={"addressing_style": "path" if s.s3_force_path_style else "auto"},
                            connect_timeout=min(10.0, s.s3_timeout),
                            read_timeout=s.s3_timeout,
                            retries={"max_attempts": 3, "mode": "standard"},
                            # SeaweedFS and other S3-compatibles reject/ignore the newer default
                            # CRC checksums on PutObject; only send them when required.
                            request_checksum_calculation="when_required",
                            response_checksum_validation="when_required",
                        ),
                    )
        return self._client

    def read(self, ref: ObjectLocation, max_bytes: int) -> bytes:
        bucket, key = self._bucket(ref), self._key(ref)
        try:
            response = self.client().get_object(Bucket=bucket, Key=key)
        except Exception as exc:  # botocore errors are mapped by code
            raise _map_s3_error(exc, bucket, key) from None
        body = response["Body"]
        try:
            length = int(response.get("ContentLength") or 0)
            if length > max_bytes:
                raise ImageTooLarge(f"object is {length} bytes; the limit is {max_bytes} bytes")
            data = body.read(max_bytes + 1)
            if len(data) > max_bytes:
                raise ImageTooLarge(f"object exceeds the {max_bytes} byte limit")
            return data
        except ImageTooLarge:
            raise
        except Exception as exc:
            raise StorageUnavailable(f"error reading s3://{bucket}/{key}: {exc}") from None
        finally:
            body.close()

    def write(self, ref: ObjectLocation, data: bytes, content_type: str) -> ObjectLocation:
        bucket, key = self._bucket(ref), self._key(ref)
        try:
            self.client().put_object(Bucket=bucket, Key=key, Body=data, ContentType=content_type)
        except Exception as exc:
            raise _map_s3_error(exc, bucket, key) from None
        return ObjectLocation(bucket=bucket, key=key)


def _map_s3_error(exc: Exception, bucket: str, key: str) -> Exception:
    code = ""
    response = getattr(exc, "response", None)
    if isinstance(response, dict):
        code = str(response.get("Error", {}).get("Code", ""))
    where = f"s3://{bucket}/{key}"
    if code in ("NoSuchKey", "404", "NotFound"):
        return ObjectNotFound(f"object not found: {where}")
    if code == "NoSuchBucket":
        return ObjectNotFound(f"bucket not found: {bucket}")
    if code in ("AccessDenied", "403", "InvalidAccessKeyId", "SignatureDoesNotMatch"):
        return AccessDenied(f"access denied to {where} ({code})")
    return StorageUnavailable(f"object storage error for {where}: {code or type(exc).__name__}: {exc}")


# ---------------------------------------------------------------------------------------------
# Router
# ---------------------------------------------------------------------------------------------
class RoutingStorage:
    """Dispatches to the filesystem when ``local_path`` is set, otherwise to S3."""

    def __init__(self, local: Storage, s3: Storage) -> None:
        self.local = local
        self.s3 = s3

    def _target(self, ref: ObjectLocation) -> Storage:
        if ref.local_path:
            return self.local
        if ref.key:
            return self.s3
        raise InvalidRequest("object reference needs a key or a local_path")

    def read(self, ref: ObjectLocation, max_bytes: int) -> bytes:
        return self._target(ref).read(ref, max_bytes)

    def write(self, ref: ObjectLocation, data: bytes, content_type: str) -> ObjectLocation:
        return self._target(ref).write(ref, data, content_type)


def build_storage(settings: Settings) -> RoutingStorage:
    return RoutingStorage(LocalFileStorage(settings.local_storage_root), S3Storage(settings))

"""Streaming multipart/form-data encoder (stdlib only).

Fields are emitted before files so the server knows the upload options before the file stream.
File content is streamed from disk in chunks; the total length is computed up front so the request
carries a ``Content-Length`` (no chunked encoding).
"""

from __future__ import annotations

import os
import uuid
from dataclasses import dataclass, field
from typing import Callable, IO, Iterator, List, Optional, Sequence, Tuple, Union

CHUNK_SIZE = 256 * 1024

_MIME_BY_EXTENSION = {
    "jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp", "avif": "image/avif", "gif": "image/gif",
    "bmp": "image/bmp", "tif": "image/tiff", "tiff": "image/tiff", "heic": "image/heic", "heif": "image/heic", "svg": "image/svg+xml",
    "mp4": "video/mp4", "m4v": "video/mp4", "mov": "video/quicktime", "avi": "video/x-msvideo", "mkv": "video/x-matroska",
    "webm": "video/webm", "mpeg": "video/mpeg", "mpg": "video/mpeg", "mp3": "audio/mpeg", "wav": "audio/wav", "aac": "audio/aac",
    "flac": "audio/flac", "ogg": "audio/ogg", "opus": "audio/ogg", "m4a": "audio/mp4", "pdf": "application/pdf",
    "doc": "application/msword", "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xls": "application/vnd.ms-excel", "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "ppt": "application/vnd.ms-powerpoint", "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "csv": "text/csv", "txt": "text/plain", "md": "text/plain", "json": "application/json", "zip": "application/zip",
    "rar": "application/vnd.rar", "tar": "application/x-tar", "gz": "application/gzip", "tgz": "application/gzip",
    "7z": "application/x-7z-compressed",
}


def guess_mime_type(filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    return _MIME_BY_EXTENSION.get(ext, "application/octet-stream")


@dataclass
class FilePart:
    """A file to send: open a fresh reader per attempt via ``open`` (so retries can resend)."""

    filename: str
    size: int
    open: Callable[[], IO[bytes]]
    content_type: str = "application/octet-stream"
    #: Optional offset/length window (for resumable parts).
    offset: int = 0

    def chunks(self, on_chunk: Optional[Callable[[int], None]] = None) -> Iterator[bytes]:
        with self.open() as fh:
            if self.offset:
                fh.seek(self.offset)
            remaining = self.size
            while remaining > 0:
                chunk = fh.read(min(CHUNK_SIZE, remaining))
                if not chunk:
                    raise IOError(f"{self.filename}: file ended {remaining} bytes early")
                remaining -= len(chunk)
                if on_chunk:
                    on_chunk(len(chunk))
                yield chunk


def _quote(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\r", " ").replace("\n", " ")


@dataclass
class MultipartBody:
    fields: Sequence[Tuple[str, str]]
    files: Sequence[Tuple[str, FilePart]]
    boundary: str = field(default_factory=lambda: f"----cloudmedia-{uuid.uuid4().hex}")

    @property
    def content_type(self) -> str:
        return f"multipart/form-data; boundary={self.boundary}"

    def _field_bytes(self, name: str, value: str) -> bytes:
        return (f'--{self.boundary}\r\nContent-Disposition: form-data; name="{_quote(name)}"\r\n\r\n').encode("utf-8") + value.encode("utf-8") + b"\r\n"

    def _file_header(self, name: str, part: FilePart) -> bytes:
        return (
            f'--{self.boundary}\r\nContent-Disposition: form-data; name="{_quote(name)}"; filename="{_quote(part.filename)}"\r\n'
            f"Content-Type: {part.content_type}\r\n\r\n"
        ).encode("utf-8")

    def _closing(self) -> bytes:
        return f"--{self.boundary}--\r\n".encode("ascii")

    def content_length(self) -> int:
        total = sum(len(self._field_bytes(n, v)) for n, v in self.fields)
        for name, part in self.files:
            total += len(self._file_header(name, part)) + part.size + 2
        return total + len(self._closing())

    def iter_bytes(self, on_chunk: Optional[Callable[[int], None]] = None) -> Iterator[bytes]:
        for name, value in self.fields:
            yield self._field_bytes(name, value)
        for name, part in self.files:
            yield self._file_header(name, part)
            yield from part.chunks(on_chunk)
            yield b"\r\n"
        yield self._closing()

    def to_bytes(self) -> bytes:
        return b"".join(self.iter_bytes())


UploadSource = Union[str, "os.PathLike[str]", bytes, bytearray, memoryview, IO[bytes]]


class _BytesReader:
    """Minimal seekable reader over an in-memory buffer (context manager)."""

    def __init__(self, data: bytes) -> None:
        import io

        self._io = io.BytesIO(data)

    def __enter__(self) -> "_BytesReader":
        return self

    def __exit__(self, *exc: object) -> None:
        self._io.close()

    def seek(self, offset: int) -> None:
        self._io.seek(offset)

    def read(self, n: int) -> bytes:
        return self._io.read(n)


class _SharedHandle:
    """Wraps a caller-owned seekable file object; never closes it."""

    def __init__(self, fh: IO[bytes], start: int) -> None:
        self._fh = fh
        self._start = start

    def __enter__(self) -> "_SharedHandle":
        self._fh.seek(self._start)
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def seek(self, offset: int) -> None:
        self._fh.seek(self._start + offset)

    def read(self, n: int) -> bytes:
        return self._fh.read(n)


def to_file_part(source: UploadSource, filename: Optional[str] = None, content_type: Optional[str] = None) -> FilePart:
    """Normalises a path, bytes, or binary file object into a re-readable :class:`FilePart`."""
    if isinstance(source, (str, os.PathLike)):
        path = os.fspath(source)
        if not os.path.isfile(path):
            raise FileNotFoundError(path)
        name = filename or os.path.basename(path) or "file"
        return FilePart(name, os.path.getsize(path), lambda: open(path, "rb"), content_type or guess_mime_type(name))
    if isinstance(source, (bytes, bytearray, memoryview)):
        data = bytes(source)
        name = filename or "file"
        return FilePart(name, len(data), lambda: _BytesReader(data), content_type or guess_mime_type(name))  # type: ignore[arg-type,return-value]
    if hasattr(source, "read"):
        raw_name = getattr(source, "name", None)
        name = filename or (os.path.basename(raw_name) if isinstance(raw_name, str) and raw_name else "file")
        seekable = False
        try:
            seekable = bool(source.seekable())  # type: ignore[union-attr]
        except Exception:
            seekable = False
        if seekable:
            start = source.tell()  # type: ignore[union-attr]
            source.seek(0, os.SEEK_END)  # type: ignore[union-attr]
            size = source.tell() - start  # type: ignore[union-attr]
            source.seek(start)  # type: ignore[union-attr]
            fh = source
            return FilePart(name, size, lambda: _SharedHandle(fh, start), content_type or guess_mime_type(name))  # type: ignore[arg-type,return-value]
        data = source.read()  # non-seekable stream: buffered in memory
        if isinstance(data, str):
            data = data.encode("utf-8")
        return FilePart(name, len(data), lambda: _BytesReader(data), content_type or guess_mime_type(name))  # type: ignore[arg-type,return-value]
    raise TypeError("Unsupported upload source: pass a path, bytes or a binary file object")


def files_iter(parts: List[FilePart]) -> List[Tuple[str, FilePart]]:
    return [("files", p) for p in parts]

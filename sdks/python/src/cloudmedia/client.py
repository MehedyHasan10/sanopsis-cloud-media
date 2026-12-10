"""The CloudMedia API client."""

from __future__ import annotations

import hashlib
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import IO, Any, Callable, Dict, Iterator, List, Mapping, Optional, Sequence, Tuple, Union
from urllib.parse import quote

from .delivery import build_srcset, build_url
from .errors import CloudMediaError, ConfigurationError
from .http import HttpClient
from .multipart import FilePart, MultipartBody, UploadSource, to_file_part
from .signing import form_value, sign_upload_params
from .transformation import TransformationInput, build_transformation, camel_case

DEFAULT_CHUNK_THRESHOLD = 32 * 1024 * 1024
TERMINAL_JOB_STATES = ("COMPLETED", "FAILED", "CANCELLED")

#: Multipart field order (fields are sent before the file part).
UPLOAD_FIELD_ORDER = (
    "projectId", "folder", "publicId", "access", "tags", "title", "description", "altText",
    "uploadPreset", "overwrite", "useFilename", "uniqueFilename", "eager", "wait",
)

ProgressCallback = Callable[[int, int], None]
JSON = Dict[str, Any]


def _seg(value: str) -> str:
    return quote(str(value), safe="")


def _camel_options(options: Mapping[str, Any]) -> Dict[str, Any]:
    return {camel_case(k): v for k, v in options.items() if v is not None}


def _eager_list(eager: Any) -> Optional[List[str]]:
    if eager is None:
        return None
    if isinstance(eager, str):
        return [e for e in eager.split(";") if e]
    if isinstance(eager, Mapping):
        return [build_transformation(eager)]
    return [build_transformation(e) for e in eager]


def upload_fields(options: Mapping[str, Any]) -> List[Tuple[str, str]]:
    """Multipart field values (strings) in the documented order. Accepts snake_case or camelCase keys."""
    opts = _camel_options(options)
    unknown = set(opts) - set(UPLOAD_FIELD_ORDER)
    if unknown:
        raise CloudMediaError(f"Unknown upload option(s): {', '.join(sorted(unknown))}")
    out: List[Tuple[str, str]] = []
    for key in UPLOAD_FIELD_ORDER:
        value = opts.get(key)
        if key == "eager" and value is not None:
            value = ";".join(e for e in (_eager_list(value) or []) if e)
        if key == "tags" and isinstance(value, str):
            value = value  # already a comma list
        s = form_value(value)
        if s not in (None, ""):
            out.append((key, s))  # type: ignore[arg-type]
    return out


def _session_body(filename: str, size: int, options: Mapping[str, Any], part_size: Optional[int]) -> JSON:
    opts = _camel_options(options)
    body: JSON = {"filename": filename, "size": size}
    if part_size:
        body["partSize"] = part_size
    for key in UPLOAD_FIELD_ORDER:
        if key not in opts:
            continue
        value = opts[key]
        if key == "tags" and isinstance(value, str):
            value = [t.strip() for t in value.split(",") if t.strip()]
        elif key == "tags":
            value = list(value)
        elif key == "eager":
            value = _eager_list(value)
        body[key] = value
    return body


_UPLOAD_CONTROL_KEYS = {
    "filename", "content_type", "resumable", "chunk_threshold", "part_size", "part_concurrency", "session_id",
    "on_session", "on_progress", "upload_token", "signed_params",
}


def _split_upload_kwargs(kwargs: Dict[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    control = {k: kwargs.pop(k) for k in list(kwargs) if k in _UPLOAD_CONTROL_KEYS}
    return control, kwargs


class CloudMedia:
    """CloudMedia client.

    >>> cm = CloudMedia.from_env()      # CLOUDMEDIA_API_URL, _MEDIA_URL, _CLOUD_NAME, _API_KEY, _API_SECRET
    >>> asset = cm.upload("photo.jpg", folder="products", tags=["shoes"])
    >>> cm.url(asset["publicId"], width=600, crop="fill", format="webp")

    The API secret is for servers only. Browsers and mobile apps upload with tokens from
    :meth:`create_upload_token` (issued by your backend after authorising the user).
    """

    def __init__(
        self,
        api_url: Optional[str] = None,
        media_url: Optional[str] = None,
        cloud_name: Optional[str] = None,
        api_key: Optional[str] = None,
        api_secret: Optional[str] = None,
        *,
        access_token: Optional[str] = None,
        upload_token: Optional[str] = None,
        timeout: float = 60.0,
        max_retries: int = 2,
        max_retry_delay: float = 60.0,
        chunk_threshold: int = DEFAULT_CHUNK_THRESHOLD,
        part_size: Optional[int] = None,
        part_concurrency: int = 3,
        headers: Optional[Mapping[str, str]] = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.api_url = api_url
        self.media_url = media_url
        self.cloud_name = cloud_name
        self.api_key = api_key
        self.api_secret = api_secret
        self.upload_token = upload_token
        self.chunk_threshold = chunk_threshold
        self.part_size = part_size
        self.part_concurrency = part_concurrency
        self.sleep = sleep
        self.http = HttpClient(
            api_url=api_url or "",
            api_key=api_key,
            api_secret=api_secret,
            access_token=access_token,
            timeout=timeout,
            max_retries=max_retries,
            max_retry_delay=max_retry_delay,
            headers=dict(headers or {}),
            sleep=sleep,
        )
        self.assets = Assets(self)
        self.folders = Folders(self)
        self.jobs = Jobs(self)
        self.usage = Usage(self)

    @classmethod
    def from_env(cls, environ: Optional[Mapping[str, str]] = None, **overrides: Any) -> "CloudMedia":
        """Creates a client from CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME,
        CLOUDMEDIA_API_KEY and CLOUDMEDIA_API_SECRET."""
        env = os.environ if environ is None else environ
        config: Dict[str, Any] = {
            "api_url": env.get("CLOUDMEDIA_API_URL") or None,
            "media_url": env.get("CLOUDMEDIA_MEDIA_URL") or None,
            "cloud_name": env.get("CLOUDMEDIA_CLOUD_NAME") or None,
            "api_key": env.get("CLOUDMEDIA_API_KEY") or None,
            "api_secret": env.get("CLOUDMEDIA_API_SECRET") or None,
        }
        config.update(overrides)
        return cls(**config)

    def request(self, method: str, path: str, *, query: Optional[Mapping[str, Any]] = None, body: Any = None) -> Any:
        """Escape hatch for endpoints without a dedicated method. ``path`` is relative to ``/api/v1``."""
        return self.http.request(method, path if path.startswith("/") else f"/{path}", query=query, json_body=body)

    # -----------------------------------------------------------------------------------------
    # URL helpers (no network)
    # -----------------------------------------------------------------------------------------

    def url(self, public_id: str, **options: Any) -> str:
        """Delivery URL. Options: ``transformation``, ``format`` (extension), ``version``, ``category``,
        ``signed``, ``expires_in``, ``expires_at``, ``download`` and inline transformation options."""
        return build_url(public_id, media_url=self.media_url, cloud_name=self.cloud_name, api_key=self.api_key, api_secret=self.api_secret, **options)

    def signed_url(self, public_id: str, **options: Any) -> str:
        """Signed delivery URL (``?exp=&sig=&key=``). Server-side only."""
        options.pop("signed", None)
        return self.url(public_id, signed=True, **options)

    def srcset(self, public_id: str, widths: Optional[Sequence[int]] = None, **options: Any) -> str:
        return build_srcset(public_id, media_url=self.media_url, cloud_name=self.cloud_name, widths=widths, api_key=self.api_key, api_secret=self.api_secret, **options)

    @staticmethod
    def transformation(value: TransformationInput) -> str:
        return build_transformation(value)

    # -----------------------------------------------------------------------------------------
    # Uploads
    # -----------------------------------------------------------------------------------------

    def _upload_auth(self, upload_token: Optional[str], signed_params: Optional[Mapping[str, str]]) -> Tuple[bool, Dict[str, str]]:
        if signed_params:
            return False, {}
        if upload_token:
            return False, {"X-Upload-Token": upload_token}
        has_credentials = bool(self.api_key and self.api_secret) or bool(self.http.access_token)
        if self.upload_token and not has_credentials:
            return False, {"X-Upload-Token": self.upload_token}
        return True, {}

    def upload(self, file: UploadSource, **options: Any) -> JSON:
        """Uploads a file (path, bytes or binary file object).

        Upload fields: ``folder``, ``public_id``, ``access``, ``tags``, ``title``, ``description``,
        ``alt_text``, ``upload_preset``, ``overwrite``, ``use_filename``, ``unique_filename``,
        ``eager`` (list of transformations), ``wait``, ``project_id``.
        Control: ``filename``, ``content_type``, ``resumable``, ``chunk_threshold``, ``part_size``,
        ``part_concurrency``, ``session_id`` (resume), ``on_session``, ``on_progress(loaded, total)``,
        ``upload_token``, ``signed_params``.

        Files larger than ``chunk_threshold`` (32 MiB) automatically use resumable sessions.
        """
        control, fields = _split_upload_kwargs(dict(options))
        part = to_file_part(file, control.get("filename"), control.get("content_type"))
        threshold = control.get("chunk_threshold") or self.chunk_threshold
        resumable = control.get("resumable")
        if control.get("session_id") or (resumable is True) or (resumable is None and part.size > threshold):
            return self._upload_resumable(part, control, fields)

        auth, headers = self._upload_auth(control.get("upload_token"), control.get("signed_params"))
        form_fields = list(control["signed_params"].items()) if control.get("signed_params") else upload_fields(fields)
        body = MultipartBody(form_fields, [("file", part)])
        on_progress: Optional[ProgressCallback] = control.get("on_progress")
        length = body.content_length()

        def factory() -> Iterator[bytes]:
            loaded = [0]

            def tick(n: int) -> None:
                loaded[0] += n
                if on_progress:
                    on_progress(loaded[0], part.size)

            return body.iter_bytes(tick)

        headers.update({"Content-Type": body.content_type, "Content-Length": str(length)})
        if on_progress:
            on_progress(0, part.size)
        return self.http.request("POST", "/upload", body=factory, headers=headers, auth=auth)

    def resume_upload(self, session_id: str, file: UploadSource, **options: Any) -> JSON:
        """Resumes an interrupted resumable upload (uploads only the missing parts)."""
        return self.upload(file, session_id=session_id, **options)

    def _upload_resumable(self, part: FilePart, control: Mapping[str, Any], fields: Mapping[str, Any]) -> JSON:
        auth, headers = self._upload_auth(control.get("upload_token"), None)
        session_id = control.get("session_id")
        if session_id:
            session = self.http.request("GET", f"/upload/sessions/{_seg(session_id)}", auth=auth, headers=headers)
            if session.get("size") != part.size:
                raise CloudMediaError(f"Upload session {session_id} expects {session.get('size')} bytes but the file has {part.size}")
            if session.get("status") != "ACTIVE":
                raise CloudMediaError(f"Upload session {session_id} is {session.get('status')}")
        else:
            body = _session_body(part.filename, part.size, fields, control.get("part_size") or self.part_size)
            session = self.http.request("POST", "/upload/sessions", json_body=body, auth=auth, headers=headers)
        if control.get("on_session"):
            control["on_session"](session)
        sid = session["id"]
        part_size = int(session["partSize"])
        total_parts = int(session["totalParts"])
        done = set(session.get("uploadedParts") or [])
        lock = threading.Lock()
        loaded = [sum(min(part.size, n * part_size) - (n - 1) * part_size for n in done)]
        on_progress: Optional[ProgressCallback] = control.get("on_progress")
        if on_progress:
            on_progress(loaded[0], part.size)

        def send(n: int) -> None:
            start = (n - 1) * part_size
            length = min(part.size, start + part_size) - start
            with part.open() as fh:
                fh.seek(part.offset + start)
                chunk = fh.read(length)
            if len(chunk) != length:
                raise CloudMediaError(f"Could not read part {n} ({len(chunk)} of {length} bytes)")
            self.upload_part(sid, n, chunk, auth=auth, headers=headers)
            with lock:
                loaded[0] += length
                if on_progress:
                    on_progress(loaded[0], part.size)

        pending = [n for n in range(1, total_parts + 1) if n not in done]
        workers = max(1, min(int(control.get("part_concurrency") or self.part_concurrency), len(pending) or 1))
        if workers == 1:
            for n in pending:
                send(n)
        else:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                for future in [pool.submit(send, n) for n in pending]:
                    future.result()
        return self.http.request("POST", f"/upload/sessions/{_seg(sid)}/complete", auth=auth, headers=headers)

    def create_upload_session(self, filename: str, size: int, *, part_size: Optional[int] = None, **options: Any) -> JSON:
        return self.http.request("POST", "/upload/sessions", json_body=_session_body(filename, size, options, part_size))

    def get_upload_session(self, session_id: str) -> JSON:
        return self.http.request("GET", f"/upload/sessions/{_seg(session_id)}")

    def upload_part(self, session_id: str, part_number: int, data: bytes, *, auth: bool = True, headers: Optional[Mapping[str, str]] = None) -> JSON:
        """``PUT /upload/sessions/:id/parts/:n`` with raw bytes and ``X-Part-Sha256`` (hex)."""
        hdrs = dict(headers or {})
        hdrs.update({"Content-Type": "application/octet-stream", "X-Part-Sha256": hashlib.sha256(data).hexdigest()})
        return self.http.request("PUT", f"/upload/sessions/{_seg(session_id)}/parts/{int(part_number)}", body=lambda: data, headers=hdrs, auth=auth)

    def complete_upload_session(self, session_id: str) -> JSON:
        return self.http.request("POST", f"/upload/sessions/{_seg(session_id)}/complete")

    def abort_upload_session(self, session_id: str) -> None:
        self.http.request("DELETE", f"/upload/sessions/{_seg(session_id)}")

    def upload_many(self, files: Sequence[Union[UploadSource, Tuple[UploadSource, Mapping[str, Any]]]], *, concurrency: int = 3, **options: Any) -> List[JSON]:
        """Uploads many files concurrently. Never raises per file: each result is
        ``{"filename", "asset"}`` or ``{"filename", "error": {"statusCode", "message", "requestId"}}``."""

        def one(index: int, item: Any) -> JSON:
            source, extra = (item[0], dict(item[1])) if isinstance(item, tuple) else (item, {})
            merged = {**options, **extra}
            raw_name = getattr(source, "name", None)
            name = merged.get("filename") or (os.path.basename(os.fspath(source)) if isinstance(source, (str, os.PathLike)) else (os.path.basename(raw_name) if isinstance(raw_name, str) else f"file-{index + 1}"))
            try:
                return {"filename": name, "asset": self.upload(source, **merged)}
            except CloudMediaError as err:
                return {"filename": name, "error": {"statusCode": err.status_code, "message": err.message, "requestId": err.request_id}}
            except OSError as err:
                return {"filename": name, "error": {"statusCode": 0, "message": str(err), "requestId": None}}

        with ThreadPoolExecutor(max_workers=max(1, concurrency)) as pool:
            return list(pool.map(lambda pair: one(*pair), enumerate(files)))

    def upload_bulk(self, files: Sequence[UploadSource], *, upload_token: Optional[str] = None, **options: Any) -> JSON:
        """``POST /upload/bulk``: one request with many ``files`` parts (<= 50)."""
        auth, headers = self._upload_auth(upload_token, None)
        body = MultipartBody(upload_fields(options), [("files", to_file_part(f)) for f in files])
        headers.update({"Content-Type": body.content_type, "Content-Length": str(body.content_length())})
        return self.http.request("POST", "/upload/bulk", body=lambda: body.iter_bytes(), headers=headers, auth=auth)

    def create_upload_token(self, **options: Any) -> JSON:
        """``POST /upload/presigned`` -> ``{token, expiresAt, uploadUrl, header}``. Call from your server
        after authorising the user; options: ``folder``, ``public_id``, ``access``, ``tags``, ``max_bytes``,
        ``allowed_formats``, ``upload_preset``, ``expires_in`` (30-3600 s), ``project_id``."""
        res = self.http.request("POST", "/upload/presigned", json_body=_camel_options(options)) or {}
        res.setdefault("header", "X-Upload-Token")
        if not res.get("uploadUrl"):
            res["uploadUrl"] = self.http.url("/upload")
        return res

    def sign_upload_params(self, params: Optional[Mapping[str, Any]] = None, timestamp: Optional[int] = None) -> Dict[str, str]:
        """Signs upload form fields (server-side only); send the result with the file to ``POST /upload``."""
        return sign_upload_params(self.api_key, self.api_secret, params or {}, timestamp)

    # -----------------------------------------------------------------------------------------
    # Shortcuts
    # -----------------------------------------------------------------------------------------

    def get_job(self, job_id: str) -> JSON:
        return self.jobs.get(job_id)

    def wait_for_job(self, job_id: str, **kwargs: Any) -> JSON:
        return self.jobs.wait(job_id, **kwargs)

    def get_usage(self, project_id: Optional[str] = None) -> JSON:
        return self.usage.get(project_id=project_id)


class _Resource:
    def __init__(self, client: CloudMedia) -> None:
        self._client = client

    @property
    def _http(self) -> HttpClient:
        return self._client.http


_LIST_KEYS = (
    "projectId", "q", "category", "folderId", "folder", "recursive", "tags", "access", "status", "favorite",
    "trash", "format", "from", "to", "sort", "order", "page", "pageSize",
)


class Assets(_Resource):
    def list(self, **params: Any) -> JSON:
        """``GET /assets`` -> ``{items, total, page, pageSize, totalPages}``. Filters: project_id, q,
        category, folder_id, folder, recursive, tags, access, status, favorite, trash, format,
        from_ (or ``**{"from": ...}``), to, sort, order, page, page_size."""
        query = {}
        for key, value in params.items():
            k = "from" if key == "from_" else camel_case(key)
            if k not in _LIST_KEYS:
                raise CloudMediaError(f"Unknown asset filter: {key}")
            query[k] = value
        return self._http.request("GET", "/assets", query=query)

    def iterate(self, **params: Any) -> Iterator[JSON]:
        """Yields every matching asset, fetching pages lazily (page size 100 by default)."""
        page = int(params.pop("page", 1) or 1)
        params.setdefault("page_size", params.pop("pageSize", 100))
        while True:
            result = self.list(page=page, **params)
            items = result.get("items") or []
            yield from items
            if not items or page >= int(result.get("totalPages") or 0):
                return
            page += 1

    def list_all(self, **params: Any) -> List[JSON]:
        return list(self.iterate(**params))

    def get(self, asset_id: str) -> JSON:
        return self._http.request("GET", f"/assets/{_seg(asset_id)}")

    def update(self, asset_id: str, **changes: Any) -> JSON:
        """Rename / move / re-id / retag / edit metadata / change access: ``filename``, ``public_id``,
        ``folder_id`` (None = root), ``tags``, ``title``, ``description``, ``alt_text``, ``access``."""
        body = {camel_case(k): v for k, v in changes.items()}
        return self._http.request("PATCH", f"/assets/{_seg(asset_id)}", json_body=body)

    def rename(self, asset_id: str, filename: str) -> JSON:
        return self.update(asset_id, filename=filename)

    def move(self, asset_id: str, folder_id: Optional[str]) -> JSON:
        return self.update(asset_id, folder_id=folder_id)

    def set_tags(self, asset_id: str, tags: Sequence[str]) -> JSON:
        return self.update(asset_id, tags=list(tags))

    def delete(self, asset_id: str) -> None:
        """Moves the asset to the recycle bin."""
        self._http.request("DELETE", f"/assets/{_seg(asset_id)}")

    def purge(self, asset_id: str) -> None:
        """Permanently deletes the asset (``?permanent=true``)."""
        self._http.request("DELETE", f"/assets/{_seg(asset_id)}", query={"permanent": True})

    def restore(self, asset_id: str) -> JSON:
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/restore")

    def publish(self, asset_id: str) -> JSON:
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/publish")

    def unpublish(self, asset_id: str) -> JSON:
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/unpublish")

    def share(self, asset_id: str, **options: Any) -> JSON:
        """Revocable share link: ``expires_in``, ``max_downloads``, ``password``, ``allow_download``."""
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/share", json_body=_camel_options(options))

    def list_shares(self, asset_id: str) -> List[JSON]:
        return self._http.request("GET", f"/assets/{_seg(asset_id)}/shares")

    def revoke_share(self, share_id: str) -> None:
        self._http.request("DELETE", f"/shares/{_seg(share_id)}")

    def signed_url(self, asset_id: str, *, expires_in: Optional[int] = None, transformation: TransformationInput = None) -> JSON:
        """Server-issued signed URL (``POST /assets/:id/signed-url``). For local signing use ``client.signed_url``."""
        body: JSON = {}
        if expires_in is not None:
            body["expiresIn"] = expires_in
        if transformation is not None:
            body["transformation"] = build_transformation(transformation)
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/signed-url", json_body=body)

    def transform(self, asset_id: str, transformation: TransformationInput) -> JSON:
        """Renders and caches a derivative: ``{url, size, width, height, format, cached}``."""
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/transform", json_body={"transformation": build_transformation(transformation)})

    def versions(self, asset_id: str) -> List[JSON]:
        return self._http.request("GET", f"/assets/{_seg(asset_id)}/versions")

    def restore_version(self, asset_id: str, version: int) -> JSON:
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/versions/{int(version)}/restore")

    def replace_file(self, asset_id: str, file: UploadSource, *, comment: Optional[str] = None, filename: Optional[str] = None) -> JSON:
        """``PUT /assets/:id/file``: replaces the content, keeps the public URL, creates a version."""
        part = to_file_part(file, filename)
        body = MultipartBody([("comment", comment)] if comment else [], [("file", part)])
        headers = {"Content-Type": body.content_type, "Content-Length": str(body.content_length())}
        return self._http.request("PUT", f"/assets/{_seg(asset_id)}/file", body=lambda: body.iter_bytes(), headers=headers)

    def copy(self, asset_id: str, *, folder_id: Optional[str] = None, public_id: Optional[str] = None) -> JSON:
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/copy", json_body=_camel_options({"folder_id": folder_id, "public_id": public_id}))

    def favorite(self, asset_id: str) -> None:
        self._http.request("POST", f"/assets/{_seg(asset_id)}/favorite")

    def unfavorite(self, asset_id: str) -> None:
        self._http.request("DELETE", f"/assets/{_seg(asset_id)}/favorite")

    def embed(self, asset_id: str) -> JSON:
        return self._http.request("GET", f"/assets/{_seg(asset_id)}/embed")

    def derivatives(self, asset_id: str) -> List[JSON]:
        return self._http.request("GET", f"/assets/{_seg(asset_id)}/derivatives")

    def analyze(self, asset_id: str, operations: Sequence[str]) -> JSON:
        """Queues AI operations (tag, caption, ocr, moderate, embed, remove_background, quality, detect)."""
        return self._http.request("POST", f"/assets/{_seg(asset_id)}/ai", json_body={"operations": list(operations)})

    def bulk(self, action: str, ids: Sequence[str], *, folder_id: Optional[str] = None, tags: Optional[Sequence[str]] = None) -> JSON:
        """``POST /assets/bulk``: delete, restore, purge, move, copy, publish, unpublish, tag, untag, favorite, unfavorite."""
        body: JSON = {"action": action, "ids": list(ids)}
        if folder_id is not None:
            body["folderId"] = folder_id
        if tags is not None:
            body["tags"] = list(tags)
        return self._http.request("POST", "/assets/bulk", json_body=body)

    def download(self, asset_id: str, dest: Union[None, str, "os.PathLike[str]", IO[bytes]] = None) -> Union[bytes, str, None]:
        """Original bytes. With ``dest`` (path or binary file object) the body is streamed there."""
        path = f"/assets/{_seg(asset_id)}/download"
        if dest is None:
            return self._http.request("GET", path, raw=True)
        if isinstance(dest, (str, os.PathLike)):
            target = os.fspath(dest)
            with open(target, "wb") as fh:
                self._http.request("GET", path, stream_to=fh.write)
            return target
        self._http.request("GET", path, stream_to=dest.write)
        return None

    def bulk_download(self, ids: Sequence[str], dest: Union[None, str, "os.PathLike[str]", IO[bytes]] = None) -> Union[bytes, str, None]:
        """ZIP of several assets (``POST /assets/bulk/download``)."""
        body = {"ids": list(ids)}
        if dest is None:
            return self._http.request("POST", "/assets/bulk/download", json_body=body, raw=True)
        if isinstance(dest, (str, os.PathLike)):
            target = os.fspath(dest)
            with open(target, "wb") as fh:
                self._http.request("POST", "/assets/bulk/download", json_body=body, stream_to=fh.write)
            return target
        self._http.request("POST", "/assets/bulk/download", json_body=body, stream_to=dest.write)
        return None

    def tags(self, project_id: Optional[str] = None) -> List[JSON]:
        return self._http.request("GET", "/tags", query={"projectId": project_id})


class Folders(_Resource):
    def list(self, *, parent_id: Optional[str] = None, project_id: Optional[str] = None) -> List[JSON]:
        """``parent_id="root"`` for top-level folders; omit for all."""
        return self._http.request("GET", "/folders", query={"projectId": project_id, "parentId": parent_id})

    def create(self, name: Optional[str] = None, *, parent_id: Optional[str] = None, path: Optional[str] = None, project_id: Optional[str] = None) -> JSON:
        """``create("shoes", parent_id=...)`` or ``create(path="products/shoes")`` (creates intermediate folders)."""
        if not name and not path:
            raise CloudMediaError("Folder name or path is required")
        body = _camel_options({"project_id": project_id, "name": name, "parent_id": parent_id, "path": path})
        return self._http.request("POST", "/folders", json_body=body)

    def update(self, folder_id: str, **changes: Any) -> JSON:
        """Rename / move: ``name``, ``parent_id``."""
        return self._http.request("PATCH", f"/folders/{_seg(folder_id)}", json_body={camel_case(k): v for k, v in changes.items()})

    def delete(self, folder_id: str) -> None:
        """Deletes the folder; contained assets go to the recycle bin."""
        self._http.request("DELETE", f"/folders/{_seg(folder_id)}")


class Jobs(_Resource):
    def list(self, **params: Any) -> JSON:
        return self._http.request("GET", "/jobs", query={camel_case(k): v for k, v in params.items()})

    def get(self, job_id: str) -> JSON:
        return self._http.request("GET", f"/jobs/{_seg(job_id)}")

    def retry(self, job_id: str) -> JSON:
        return self._http.request("POST", f"/jobs/{_seg(job_id)}/retry")

    def cancel(self, job_id: str) -> JSON:
        return self._http.request("POST", f"/jobs/{_seg(job_id)}/cancel")

    def wait(self, job_id: str, *, interval: float = 1.0, timeout: float = 300.0, on_progress: Optional[Callable[[JSON], None]] = None) -> JSON:
        """Polls until COMPLETED, FAILED or CANCELLED and returns the job; raises on timeout."""
        deadline = time.monotonic() + timeout
        while True:
            job = self.get(job_id)
            if on_progress:
                on_progress(job)
            if job.get("status") in TERMINAL_JOB_STATES:
                return job
            if time.monotonic() + interval > deadline:
                raise CloudMediaError(f"Timed out waiting for job {job_id} (status {job.get('status')})", details={"job": job})
            self._client.sleep(interval)


class Usage(_Resource):
    def get(self, project_id: Optional[str] = None) -> JSON:
        return self._http.request("GET", "/usage", query={"projectId": project_id})


__all__ = ["CloudMedia", "Assets", "Folders", "Jobs", "Usage", "upload_fields", "DEFAULT_CHUNK_THRESHOLD", "ConfigurationError"]

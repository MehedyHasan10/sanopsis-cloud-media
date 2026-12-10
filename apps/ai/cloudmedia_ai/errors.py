"""Error taxonomy shared by the core service, the gRPC layer and the HTTP layer.

Every error carries:
  * ``reason``: a stable machine-readable token. It prefixes messages in the ``errors`` map of
    ``AnalyzeResponse`` (``"<reason>: <message>"``) and the details of failed RPCs, so the worker
    can decide whether to retry without parsing prose.
  * ``grpc_status``: the ``grpc.StatusCode`` member name used when the error fails a whole RPC.
"""

from __future__ import annotations


class AiError(Exception):
    reason = "failed"
    grpc_status = "INTERNAL"
    #: Whether the same request may succeed later (informational; mirrors the gRPC code).
    retryable = False

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message

    def detail(self) -> str:
        return f"{self.reason}: {self.message}"


class InvalidRequest(AiError):
    reason = "invalid_argument"
    grpc_status = "INVALID_ARGUMENT"


class ImageTooLarge(InvalidRequest):
    reason = "image_too_large"


class UnsupportedImage(InvalidRequest):
    reason = "unsupported_image"


class AccessDenied(AiError):
    reason = "permission_denied"
    grpc_status = "PERMISSION_DENIED"


class ObjectNotFound(AiError):
    reason = "not_found"
    grpc_status = "NOT_FOUND"


class StorageUnavailable(AiError):
    reason = "storage_unavailable"
    grpc_status = "UNAVAILABLE"
    retryable = True


class StorageNotConfigured(AiError):
    reason = "storage_not_configured"
    grpc_status = "FAILED_PRECONDITION"


class FeatureDisabled(AiError):
    reason = "disabled"
    grpc_status = "FAILED_PRECONDITION"


class UnsupportedOperation(AiError):
    reason = "unsupported"
    grpc_status = "INVALID_ARGUMENT"


class ModelUnavailable(AiError):
    """Model is still downloading/loading, or failed to load (retried after a back-off)."""

    reason = "model_unavailable"
    grpc_status = "UNAVAILABLE"
    retryable = True


class Overloaded(AiError):
    reason = "overloaded"
    grpc_status = "RESOURCE_EXHAUSTED"
    retryable = True


class DeadlineExceeded(AiError):
    reason = "timeout"
    grpc_status = "DEADLINE_EXCEEDED"
    retryable = True


class OperationFailed(AiError):
    reason = "failed"
    grpc_status = "INTERNAL"

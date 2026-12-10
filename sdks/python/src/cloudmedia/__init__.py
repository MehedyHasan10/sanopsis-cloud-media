"""Official Python SDK for CloudMedia.

    from cloudmedia import CloudMedia

    cm = CloudMedia.from_env()  # CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME, CLOUDMEDIA_API_KEY, CLOUDMEDIA_API_SECRET
    asset = cm.upload("photo.jpg", folder="products", tags=["shoes"])
    print(cm.url(asset["publicId"], width=600, crop="fill", format="webp"))

Zero dependencies (urllib + hmac). The API secret is for servers only.
"""

from ._version import __version__
from .client import DEFAULT_CHUNK_THRESHOLD, Assets, CloudMedia, Folders, Jobs, Usage, upload_fields
from .delivery import (
    DEFAULT_SRCSET_WIDTHS,
    build_delivery_path,
    build_srcset,
    build_url,
    delivery_signature_payload,
    normalize_category,
    with_width,
)
from .errors import (
    APIConnectionError,
    APIError,
    APITimeoutError,
    AuthenticationError,
    CloudMediaError,
    ConfigurationError,
    ConflictError,
    NotFoundError,
    PayloadTooLargeError,
    PermissionDeniedError,
    RateLimitError,
    ServerError,
    TransformationError,
    ValidationError,
    WebhookSignatureError,
)
from .signing import (
    DEFAULT_WEBHOOK_TOLERANCE,
    WEBHOOK_SIGNATURE_HEADER,
    assert_valid_webhook,
    construct_webhook_event,
    parse_signature_header,
    sign_upload_params,
    sign_webhook_payload,
    upload_signature_payload,
    verify_webhook_signature,
)
from .transformation import build_transformation, parse_color, parse_effect, serialize_step, to_step

__all__ = [
    "__version__",
    "CloudMedia",
    "Assets",
    "Folders",
    "Jobs",
    "Usage",
    "upload_fields",
    "DEFAULT_CHUNK_THRESHOLD",
    "build_transformation",
    "to_step",
    "serialize_step",
    "parse_color",
    "parse_effect",
    "build_url",
    "build_srcset",
    "build_delivery_path",
    "delivery_signature_payload",
    "normalize_category",
    "with_width",
    "DEFAULT_SRCSET_WIDTHS",
    "sign_upload_params",
    "upload_signature_payload",
    "verify_webhook_signature",
    "assert_valid_webhook",
    "construct_webhook_event",
    "parse_signature_header",
    "sign_webhook_payload",
    "WEBHOOK_SIGNATURE_HEADER",
    "DEFAULT_WEBHOOK_TOLERANCE",
    "CloudMediaError",
    "APIError",
    "ValidationError",
    "AuthenticationError",
    "PermissionDeniedError",
    "NotFoundError",
    "ConflictError",
    "PayloadTooLargeError",
    "RateLimitError",
    "ServerError",
    "APIConnectionError",
    "APITimeoutError",
    "TransformationError",
    "WebhookSignatureError",
    "ConfigurationError",
]

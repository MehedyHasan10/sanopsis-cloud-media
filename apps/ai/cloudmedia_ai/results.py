"""Protocol-agnostic result types (converted to protobuf in grpc_server, to JSON nowhere else)."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Label:
    name: str
    score: float


@dataclass(frozen=True)
class Box:
    label: str
    score: float
    x: int
    y: int
    width: int
    height: int


@dataclass(frozen=True)
class ModerationResult:
    flagged: bool
    labels: list[Label]


@dataclass(frozen=True)
class QualityResult:
    score: float
    sharpness: float
    brightness: float
    contrast: float
    noise: float
    issues: list[str]


@dataclass
class AnalysisResult:
    tags: list[Label] = field(default_factory=list)
    caption: str = ""
    ocr_text: str = ""
    objects: list[Box] = field(default_factory=list)
    moderation: ModerationResult | None = None
    embedding: list[float] = field(default_factory=list)
    quality: QualityResult | None = None
    smart_crop: Box | None = None
    perceptual_hash: str = ""
    errors: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class CapabilityInfo:
    name: str
    enabled: bool
    model: str
    device: str
    loaded: bool
    state: str


@dataclass(frozen=True)
class RemoveBackgroundResult:
    bucket: str
    key: str
    local_path: str
    size: int
    width: int
    height: int

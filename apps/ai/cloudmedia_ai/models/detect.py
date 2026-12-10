"""Object detection: torchvision ``fasterrcnn_mobilenet_v3_large_fpn`` with COCO_V1 weights
(BSD-3-Clause, ~75 MB, 91 COCO categories). Weights download into ``$TORCH_HOME/hub/checkpoints``.

Boxes are produced on the working copy and rescaled by the caller to source pixel coordinates.
"""

from __future__ import annotations

from dataclasses import dataclass

from ..config import Settings
from ._torch import configure_torch

_IGNORED = {"__background__", "N/A"}


@dataclass(frozen=True)
class Detection:
    label: str
    score: float
    x0: float
    y0: float
    x1: float
    y1: float


class DetectionModel:
    def __init__(self, settings: Settings, device: str) -> None:
        torch = configure_torch(settings)
        from torchvision.models.detection import (
            FasterRCNN_MobileNet_V3_Large_FPN_Weights,
            fasterrcnn_mobilenet_v3_large_fpn,
        )

        self._torch = torch
        self.settings = settings
        self.device = device
        weights = FasterRCNN_MobileNet_V3_Large_FPN_Weights.COCO_V1
        model = fasterrcnn_mobilenet_v3_large_fpn(weights=weights, box_score_thresh=settings.detect_min_score)
        self.model = model.to(device).eval()
        self.categories: list[str] = list(weights.meta["categories"])
        self.transform = weights.transforms()

    def detect(self, image) -> list[Detection]:
        torch = self._torch
        with torch.inference_mode():
            tensor = self.transform(image).to(self.device)
            output = self.model([tensor])[0]
        boxes = output["boxes"].float().cpu().numpy()
        labels = output["labels"].cpu().numpy()
        scores = output["scores"].float().cpu().numpy()
        found: list[Detection] = []
        for box, label_id, score in zip(boxes, labels, scores, strict=True):
            if score < self.settings.detect_min_score:
                continue
            idx = int(label_id)
            name = self.categories[idx] if 0 <= idx < len(self.categories) else str(idx)
            if name in _IGNORED:
                continue
            found.append(Detection(name, float(score), *(float(v) for v in box)))
        found.sort(key=lambda d: d.score, reverse=True)
        return found[: self.settings.detect_max_objects]


def load(settings: Settings, device: str) -> DetectionModel:
    return DetectionModel(settings, device)

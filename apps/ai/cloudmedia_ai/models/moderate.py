"""NSFW moderation: Falconsai/nsfw_image_detection (ViT-base classifier, Apache-2.0, ~340 MB).

Labels are ``normal`` / ``nsfw``. ``flagged`` is true when the probability of any unsafe label is
>= ``AI_MODERATION_THRESHOLD`` (default 0.7). All label probabilities are returned so the worker
can apply its own policy.
"""

from __future__ import annotations

from collections.abc import Iterable

import numpy as np

from ..config import Settings
from ..results import Label, ModerationResult
from ._torch import configure_torch

UNSAFE_LABELS = frozenset({"nsfw", "porn", "hentai", "sexy", "explicit", "unsafe"})


def moderation_from_scores(scores: Iterable[tuple[str, float]], threshold: float) -> ModerationResult:
    labels = sorted(
        (Label(name=str(name).lower(), score=round(float(score), 6)) for name, score in scores),
        key=lambda label: label.score,
        reverse=True,
    )
    flagged = any(label.name in UNSAFE_LABELS and label.score >= threshold for label in labels)
    return ModerationResult(flagged=flagged, labels=labels)


class ModerationModel:
    def __init__(self, settings: Settings, device: str) -> None:
        torch = configure_torch(settings)
        from transformers import AutoImageProcessor, AutoModelForImageClassification

        self._torch = torch
        self.settings = settings
        self.device = device
        self.processor = AutoImageProcessor.from_pretrained(settings.moderation_model)
        model = AutoModelForImageClassification.from_pretrained(settings.moderation_model, dtype=torch.float32)
        self.model = model.to(device).eval()
        self.id2label = {int(k): str(v) for k, v in self.model.config.id2label.items()}

    def classify(self, image) -> ModerationResult:
        torch = self._torch
        inputs = self.processor(images=image, return_tensors="pt")
        pixel_values = inputs["pixel_values"].to(self.device)
        with torch.inference_mode():
            logits = self.model(pixel_values=pixel_values).logits[0].float().cpu().numpy()
        logits = logits - logits.max()
        probs = np.exp(logits) / np.exp(logits).sum()
        scores = [(self.id2label.get(i, str(i)), float(p)) for i, p in enumerate(probs)]
        return moderation_from_scores(scores, self.settings.moderation_threshold)


def load(settings: Settings, device: str) -> ModerationModel:
    return ModerationModel(settings, device)

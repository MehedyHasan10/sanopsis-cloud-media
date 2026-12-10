"""OpenCLIP ViT-B-32 (laion2b_s34b_b79k): 512-d image embeddings + zero-shot tagging.

Weights (~600 MB, MIT) download from the Hugging Face Hub into ``$HF_HOME`` on first load.
Text features of the built-in vocabulary are computed once and cached on disk under
``$AI_MODEL_DIR/cache`` so restarts skip ~1k text encodings.
"""

from __future__ import annotations

import hashlib
import logging
import math
import os
import threading
from collections import OrderedDict
from collections.abc import Sequence

import numpy as np

from ..config import Settings
from ..results import Label
from ..vocab import VOCABULARY
from ._torch import configure_torch

log = logging.getLogger(__name__)

TEMPLATES: tuple[str, ...] = ("a photo of a {}.", "a photo of the {}.", "a picture of {}.")
LABEL_CACHE_SIZE = 4096
TEXT_BATCH = 256


class ClipModel:
    def __init__(self, settings: Settings, device: str) -> None:
        torch = configure_torch(settings)
        import open_clip

        self._torch = torch
        self.settings = settings
        self.device = device
        model, _, preprocess = open_clip.create_model_and_transforms(
            settings.clip_model, pretrained=settings.clip_pretrained, device=device
        )
        model.eval()
        self.model = model
        self.preprocess = preprocess
        self.tokenizer = open_clip.get_tokenizer(settings.clip_model)
        self.logit_scale = float(model.logit_scale.exp().item())
        self._labels: OrderedDict[str, np.ndarray] = OrderedDict()
        self._lock = threading.Lock()
        self.vocab_features = self._load_vocab_features()

    # ---- encoders -------------------------------------------------------------------------
    def encode_image(self, image) -> np.ndarray:
        torch = self._torch
        with torch.inference_mode():
            pixels = self.preprocess(image).unsqueeze(0).to(self.device)
            features = self.model.encode_image(pixels)
            features = features / features.norm(dim=-1, keepdim=True)
        vec = features[0].float().cpu().numpy().astype(np.float32)
        return vec / max(float(np.linalg.norm(vec)), 1e-12)

    def encode_labels(self, labels: Sequence[str]) -> np.ndarray:
        """L2-normalised text features, prompt-ensembled over TEMPLATES -> (n, d)."""
        torch = self._torch
        out = []
        with torch.inference_mode():
            for start in range(0, len(labels), max(1, TEXT_BATCH // len(TEMPLATES))):
                chunk = labels[start : start + max(1, TEXT_BATCH // len(TEMPLATES))]
                prompts = [t.format(label) for label in chunk for t in TEMPLATES]
                tokens = self.tokenizer(prompts).to(self.device)
                feats = self.model.encode_text(tokens)
                feats = feats / feats.norm(dim=-1, keepdim=True)
                feats = feats.reshape(len(chunk), len(TEMPLATES), -1).mean(dim=1)
                feats = feats / feats.norm(dim=-1, keepdim=True)
                out.append(feats.float().cpu().numpy())
        return np.concatenate(out, axis=0).astype(np.float32)

    # ---- zero-shot --------------------------------------------------------------------------
    def rank(
        self,
        image_features: np.ndarray,
        labels: Sequence[str] | None,
        top_k: int,
        min_score: float = 0.0,
    ) -> list[Label]:
        if labels:
            names = list(labels)
            text = self._custom_label_features(names)
        else:
            names = list(VOCABULARY)
            text = self.vocab_features
        return rank_labels(image_features, text, names, self.logit_scale, top_k, min_score)

    def _custom_label_features(self, labels: list[str]) -> np.ndarray:
        with self._lock:
            missing = [label for label in labels if label not in self._labels]
        if missing:
            feats = self.encode_labels(missing)
            with self._lock:
                for label, vec in zip(missing, feats, strict=True):
                    self._labels[label] = vec
                    self._labels.move_to_end(label)
                while len(self._labels) > LABEL_CACHE_SIZE:
                    self._labels.popitem(last=False)
        with self._lock:
            rows = []
            for label in labels:
                vec = self._labels.get(label)
                if vec is None:  # evicted by a concurrent request in between
                    vec = self.encode_labels([label])[0]
                rows.append(vec)
        return np.stack(rows)

    def _load_vocab_features(self) -> np.ndarray:
        digest = hashlib.sha256(
            "\n".join([self.settings.clip_model, self.settings.clip_pretrained, *TEMPLATES, *VOCABULARY]).encode()
        ).hexdigest()[:16]
        path = os.path.join(self.settings.model_dir, "cache", f"clip-vocab-{digest}.npy")
        try:
            cached = np.load(path)
            if cached.shape[0] == len(VOCABULARY):
                return cached.astype(np.float32)
        except (OSError, ValueError):
            pass
        feats = self.encode_labels(list(VOCABULARY))
        try:
            os.makedirs(os.path.dirname(path), exist_ok=True)
            tmp = f"{path}.{os.getpid()}.tmp.npy"
            np.save(tmp, feats)
            os.replace(tmp, path)
        except OSError as exc:  # cache is an optimisation only
            log.warning("could not cache vocabulary features: %s", exc)
        return feats


def rank_labels(
    image_features: np.ndarray,
    text_features: np.ndarray,
    names: Sequence[str],
    logit_scale: float,
    top_k: int,
    min_score: float = 0.0,
) -> list[Label]:
    """Softmax over ``logit_scale * cosine`` (CLIP zero-shot); top ``top_k`` above ``min_score``."""
    logits = logit_scale * (text_features @ image_features)
    logits = logits - logits.max()
    probs = np.exp(logits)
    probs = probs / probs.sum()
    order = np.argsort(-probs)[: max(0, top_k)]
    return [
        Label(name=names[i], score=round(float(probs[i]), 6))
        for i in order
        if probs[i] >= min_score and math.isfinite(float(probs[i]))
    ]


def load(settings: Settings, device: str) -> ClipModel:
    return ClipModel(settings, device)

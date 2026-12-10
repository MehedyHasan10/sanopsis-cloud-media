"""Pure-python helpers inside the model wrappers (no torch/transformers imported)."""

from __future__ import annotations

import sys

import numpy as np

from cloudmedia_ai.models.caption import clean_caption
from cloudmedia_ai.models.clip import rank_labels
from cloudmedia_ai.models.moderate import moderation_from_scores
from cloudmedia_ai.models.ocr import join_lines
from cloudmedia_ai.vocab import VOCABULARY


def test_importing_model_modules_does_not_import_heavy_libraries():
    for heavy in ("torch", "transformers", "open_clip", "rembg", "rapidocr", "onnxruntime"):
        assert heavy not in sys.modules, heavy


def test_vocabulary_is_sizeable_unique_and_lowercase():
    assert 250 <= len(VOCABULARY) <= 400
    assert len(set(VOCABULARY)) == len(VOCABULARY)
    assert all(label == label.lower().strip() and label for label in VOCABULARY)


def test_caption_cleanup():
    assert clean_caption("arafed man riding a horse on the beach") == "Man riding a horse on the beach"
    assert clean_caption("  there is a a cat sitting on a couch ") == "There is a cat sitting on a couch"
    assert clean_caption("araffe") == ""
    assert clean_caption("") == ""


def test_moderation_threshold_and_sorting():
    result = moderation_from_scores([("normal", 0.2), ("nsfw", 0.8)], threshold=0.7)
    assert result.flagged is True and [lab.name for lab in result.labels] == ["nsfw", "normal"]
    assert moderation_from_scores([("normal", 0.4), ("nsfw", 0.6)], threshold=0.7).flagged is False
    assert moderation_from_scores([("NSFW", 0.95)], threshold=0.7).flagged is True


def test_zero_shot_ranking_is_a_softmax_over_cosine_similarity():
    image = np.array([1.0, 0.0, 0.0])
    text = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.6, 0.8, 0.0]])
    labels = rank_labels(image, text, ["cat", "car", "kitten"], logit_scale=100.0, top_k=2)
    assert [lab.name for lab in labels] == ["cat", "kitten"]
    assert labels[0].score > 0.99
    everything = rank_labels(image, text, ["cat", "car", "kitten"], logit_scale=100.0, top_k=10)
    assert abs(sum(lab.score for lab in everything) - 1.0) < 1e-4
    assert rank_labels(image, text, ["cat", "car", "kitten"], 100.0, top_k=10, min_score=0.5) == labels[:1]


def test_ocr_line_joining():
    assert join_lines(["Hello", " ", "World", "noise"], [0.9, 0.9, 0.8, 0.2], 0.5, 1000) == "Hello\nWorld"
    assert join_lines(["abcdef"], [0.9], 0.5, 3) == "abc"

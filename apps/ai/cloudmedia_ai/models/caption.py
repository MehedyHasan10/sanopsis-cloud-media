"""BLIP base image captioning (Salesforce/blip-image-captioning-base, BSD-3-Clause) for alt text.

~990 MB of weights from the Hugging Face Hub; fp16 on CUDA, fp32 on CPU.
"""

from __future__ import annotations

import re

from ..config import Settings
from ._torch import configure_torch, float_dtype

# BLIP's well-known decoding artefacts ("arafed", "araffe", ...) carry no meaning.
_ARTEFACTS = re.compile(r"\b(?:ara+f+\w*|arafed|araffe)\b\s*", re.IGNORECASE)
_SPACES = re.compile(r"\s+")


def clean_caption(text: str) -> str:
    text = _ARTEFACTS.sub("", text or "")
    text = _SPACES.sub(" ", text).strip(" ,.;:-")
    text = re.sub(r"\b(a|an|the)\s+(a|an|the)\b", r"\2", text, flags=re.IGNORECASE)
    if not text:
        return ""
    return text[0].upper() + text[1:]


class CaptionModel:
    def __init__(self, settings: Settings, device: str) -> None:
        torch = configure_torch(settings)
        from transformers import BlipForConditionalGeneration, BlipProcessor

        self._torch = torch
        self.settings = settings
        self.device = device
        self.dtype = float_dtype(device)
        self.processor = BlipProcessor.from_pretrained(settings.caption_model)
        model = BlipForConditionalGeneration.from_pretrained(settings.caption_model, dtype=self.dtype)
        self.model = model.to(device).eval()

    def caption(self, image) -> str:
        torch = self._torch
        inputs = self.processor(images=image, return_tensors="pt")
        pixel_values = inputs["pixel_values"].to(device=self.device, dtype=self.dtype)
        with torch.inference_mode():
            output = self.model.generate(
                pixel_values=pixel_values,
                max_new_tokens=self.settings.caption_max_tokens,
                num_beams=self.settings.caption_beams,
                repetition_penalty=1.3,
            )
        text = self.processor.tokenizer.decode(output[0], skip_special_tokens=True)
        return clean_caption(text)


def load(settings: Settings, device: str) -> CaptionModel:
    return CaptionModel(settings, device)

"""OCR: RapidOCR (PP-OCR models on onnxruntime, Apache-2.0) with an optional Tesseract fallback.

RapidOCR 3.x ships its detection/recognition/orientation ONNX models inside the wheel (~30 MB),
so nothing is downloaded at runtime. ``AI_OCR_ENGINE``:
  * ``rapidocr`` (default) - RapidOCR only;
  * ``tesseract``          - pytesseract + the ``tesseract-ocr`` binary (build-arg INSTALL_TESSERACT=true);
  * ``auto``               - RapidOCR, falling back to Tesseract if RapidOCR cannot be loaded.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable, Sequence

from ..config import Settings, effective_torch_threads

log = logging.getLogger(__name__)


def join_lines(texts: Sequence[str], scores: Sequence[float], min_score: float, max_chars: int) -> str:
    """Keep confident lines in engine (reading) order, joined by newlines, capped at max_chars."""
    lines = [t.strip() for t, s in zip(texts, scores, strict=False) if t and t.strip() and float(s) >= min_score]
    text = "\n".join(lines)
    return text[:max_chars]


class RapidOcrEngine:
    name = "rapidocr"

    def __init__(self, settings: Settings) -> None:
        from rapidocr import RapidOCR

        self.settings = settings
        self.engine = RapidOCR(
            params={
                "Global.log_level": "warning",
                "Global.text_score": float(settings.ocr_min_score),
                "EngineConfig.onnxruntime.intra_op_num_threads": effective_torch_threads(settings),
                "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            }
        )

    def read(self, image) -> str:
        result = self.engine(image)
        texts: Iterable[str] = getattr(result, "txts", None) or ()
        scores: Iterable[float] = getattr(result, "scores", None) or ()
        return join_lines(list(texts), list(scores), self.settings.ocr_min_score, self.settings.ocr_max_chars)


class TesseractEngine:
    name = "tesseract"

    def __init__(self, settings: Settings) -> None:
        import pytesseract

        pytesseract.get_tesseract_version()  # raises TesseractNotFoundError when the binary is missing
        self._pytesseract = pytesseract
        self.settings = settings

    def read(self, image) -> str:
        text = self._pytesseract.image_to_string(image, lang=self.settings.ocr_lang, timeout=60)
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        return "\n".join(lines)[: self.settings.ocr_max_chars]


def load(settings: Settings, device: str):
    engine = settings.ocr_engine
    if engine == "tesseract":
        return TesseractEngine(settings)
    try:
        return RapidOcrEngine(settings)
    except Exception as exc:
        if engine != "auto":
            raise
        log.warning("RapidOCR unavailable (%s); falling back to Tesseract", exc)
        return TesseractEngine(settings)

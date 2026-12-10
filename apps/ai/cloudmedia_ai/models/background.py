"""Background removal: rembg (MIT) with ``isnet-general-use`` (default) or ``u2net``.

ONNX weights (~170 MB) download into ``$REMBG_HOME`` (= ``$AI_MODEL_DIR/rembg``) on first load and
run on the CPU onnxruntime provider. rembg's own default model (``bria-rmbg``) is CC BY-NC and is
never used: the model name is always passed explicitly and validated against an allow-list.
"""

from __future__ import annotations

from PIL import Image, ImageChops

from ..config import REMBG_MODELS, Settings, effective_torch_threads


class BackgroundRemover:
    def __init__(self, settings: Settings) -> None:
        if settings.rembg_model not in REMBG_MODELS:  # defence in depth; config validates too
            raise ValueError(f"rembg model {settings.rembg_model!r} is not allowed")
        import onnxruntime as ort
        from rembg import new_session

        options = ort.SessionOptions()
        options.intra_op_num_threads = effective_torch_threads(settings)
        options.inter_op_num_threads = 1
        self.session = new_session(settings.rembg_model, sess_opts=options, providers=["CPUExecutionProvider"])

    def remove(self, image: Image.Image) -> Image.Image:
        """Return an RGBA cut-out the same size as ``image``. An existing alpha channel is kept
        (the result is the intersection of the source alpha and the predicted mask)."""
        from rembg import remove

        source_alpha = image.getchannel("A") if image.mode == "RGBA" else None
        rgb = image.convert("RGB")
        cutout = remove(rgb, session=self.session)
        if not isinstance(cutout, Image.Image):  # pragma: no cover - rembg returns PIL for PIL input
            raise TypeError("rembg returned an unexpected type")
        cutout = cutout.convert("RGBA")
        if source_alpha is not None:
            cutout.putalpha(ImageChops.multiply(cutout.getchannel("A"), source_alpha))
        return cutout


def load(settings: Settings, device: str) -> BackgroundRemover:
    return BackgroundRemover(settings)

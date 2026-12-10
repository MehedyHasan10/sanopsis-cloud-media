"""Process-wide torch settings applied once, before the first torch model is built."""

from __future__ import annotations

import threading

from ..config import Settings, effective_torch_threads

_lock = threading.Lock()
_configured = False


def configure_torch(settings: Settings):
    global _configured
    import torch

    with _lock:
        if not _configured:
            torch.set_num_threads(effective_torch_threads(settings))
            try:
                torch.set_num_interop_threads(1)
            except RuntimeError:  # can only be set before any inter-op parallel work started
                pass
            _configured = True
    return torch


def float_dtype(device: str):
    import torch

    return torch.float16 if device.startswith("cuda") else torch.float32

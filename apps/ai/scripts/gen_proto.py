#!/usr/bin/env python3
"""Generate the Python protobuf/gRPC stubs for cloudmedia.ai.v1 into ``cloudmedia_ai/_proto``.

    python scripts/gen_proto.py                      # repo checkout: uses ../../proto
    python scripts/gen_proto.py --proto-root /proto  # Docker build

protoc emits ``from cloudmedia.ai.v1 import ai_pb2`` in the gRPC module; it is rewritten to a
relative import so the stubs live inside the ``cloudmedia_ai`` package and no top-level
``cloudmedia`` package is needed on sys.path. The descriptor keeps its canonical file name
(``cloudmedia/ai/v1/ai.proto``), so the wire contract is unchanged.
"""

from __future__ import annotations

import argparse
import os
import sys
import tempfile
from pathlib import Path

PROTO_FILE = "cloudmedia/ai/v1/ai.proto"
APP_DIR = Path(__file__).resolve().parent.parent
GENERATED = ("ai_pb2.py", "ai_pb2.pyi", "ai_pb2_grpc.py")


def default_proto_root() -> Path:
    candidates = [os.environ.get("AI_PROTO_ROOT"), APP_DIR.parent.parent / "proto", "/proto"]
    for candidate in candidates:
        if candidate and (Path(candidate) / PROTO_FILE).is_file():
            return Path(candidate)
    raise SystemExit(f"cannot find {PROTO_FILE}; pass --proto-root")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--proto-root", type=Path, default=None)
    parser.add_argument("--out", type=Path, default=APP_DIR / "cloudmedia_ai" / "_proto")
    args = parser.parse_args(argv)
    proto_root: Path = (args.proto_root or default_proto_root()).resolve()
    if not (proto_root / PROTO_FILE).is_file():
        raise SystemExit(f"{proto_root / PROTO_FILE} does not exist")

    try:
        import grpc_tools
        from grpc_tools import protoc
    except ImportError:
        raise SystemExit("grpcio-tools is required: python -m pip install -r requirements-codegen.txt") from None

    well_known = Path(grpc_tools.__file__).resolve().parent / "_proto"
    with tempfile.TemporaryDirectory() as tmp:
        command = [
            "grpc_tools.protoc",
            f"-I{proto_root}",
            f"-I{well_known}",
            f"--python_out={tmp}",
            f"--pyi_out={tmp}",
            f"--grpc_python_out={tmp}",
            PROTO_FILE,
        ]
        if protoc.main(command) != 0:
            raise SystemExit("protoc failed")
        source_dir = Path(tmp) / "cloudmedia" / "ai" / "v1"
        out: Path = args.out
        out.mkdir(parents=True, exist_ok=True)
        for name in GENERATED:
            text = (source_dir / name).read_text(encoding="utf-8")
            if name == "ai_pb2_grpc.py":
                absolute = "from cloudmedia.ai.v1 import ai_pb2 as"
                if absolute not in text:
                    raise SystemExit("unexpected protoc output: absolute ai_pb2 import not found")
                text = text.replace(absolute, "from . import ai_pb2 as")
            (out / name).write_text(text, encoding="utf-8")
        (out / "__init__.py").write_text(
            '"""Generated from proto/cloudmedia/ai/v1/ai.proto by scripts/gen_proto.py - do not edit."""\n',
            encoding="utf-8",
        )
    print(f"generated {', '.join(GENERATED)} in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

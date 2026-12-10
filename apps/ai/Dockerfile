# syntax=docker/dockerfile:1.7
#
# CloudMedia AI service (gRPC :50061 + HTTP :8000). The build context MUST be the repository root
# because the gRPC stubs are generated from /proto at build time:
#
#   docker build -f apps/ai/Dockerfile -t cloudmedia-ai .                            # CPU (default)
#   docker build -f apps/ai/Dockerfile --build-arg AI_VARIANT=gpu -t cloudmedia-ai:gpu .
#   docker build -f apps/ai/Dockerfile --build-arg INSTALL_TESSERACT=true ...        # OCR fallback
#
# compose: build: { context: ., dockerfile: apps/ai/Dockerfile }
# The build-context filter lives in apps/ai/Dockerfile.dockerignore (BuildKit picks it up
# automatically and only sends proto/ and apps/ai/ to the builder).

ARG PYTHON_IMAGE=python:3.12-slim

# ---------------------------------------------------------------------------------------------
# build: virtualenv with pinned dependencies + generated gRPC stubs
# ---------------------------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS build
ARG AI_VARIANT=cpu
ENV PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1
WORKDIR /build

COPY apps/ai/requirements*.txt ./
# torch/torchvision come from the PyTorch CPU (or CUDA) wheel index declared inside
# requirements-<variant>.txt; everything is resolved in a single pip run.
RUN --mount=type=cache,target=/root/.cache/pip \
    case "$AI_VARIANT" in cpu|gpu) ;; *) echo "AI_VARIANT must be cpu or gpu" >&2; exit 1 ;; esac \
 && python -m venv /opt/venv \
 && /opt/venv/bin/pip install -r "requirements-${AI_VARIANT}.txt" -r requirements.txt \
 && python -m venv /opt/codegen \
 && /opt/codegen/bin/pip install -r requirements-codegen.txt

COPY proto /proto
COPY apps/ai/scripts ./scripts
COPY apps/ai/cloudmedia_ai ./cloudmedia_ai
# Generate stubs with grpcio-tools (build-only venv), then prove they load against the runtime
# grpcio/protobuf versions before anything is shipped.
RUN /opt/codegen/bin/python scripts/gen_proto.py --proto-root /proto --out cloudmedia_ai/_proto \
 && /opt/venv/bin/python -c "import cloudmedia_ai.grpc_server, cloudmedia_ai.main" \
 && /opt/venv/bin/python -m compileall -q cloudmedia_ai

# ---------------------------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS runtime
ARG INSTALL_TESSERACT=false

RUN set -eux; \
    if [ "$INSTALL_TESSERACT" = "true" ]; then \
      apt-get update; \
      apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng; \
      rm -rf /var/lib/apt/lists/*; \
    fi; \
    groupadd --system --gid 10001 cloudmedia; \
    useradd --system --uid 10001 --gid cloudmedia --home-dir /home/cloudmedia --create-home \
            --shell /usr/sbin/nologin cloudmedia; \
    install -d -o cloudmedia -g cloudmedia -m 0750 /models

COPY --from=build /opt/venv /opt/venv
COPY --from=build /build/cloudmedia_ai /app/cloudmedia_ai

ENV PATH=/opt/venv/bin:$PATH \
    PYTHONPATH=/app \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    AI_MODEL_DIR=/models \
    HF_HOME=/models/huggingface \
    TORCH_HOME=/models/torch \
    REMBG_HOME=/models/rembg \
    U2NET_HOME=/models/rembg \
    NUMBA_CACHE_DIR=/tmp/numba-cache \
    MPLCONFIGDIR=/tmp/matplotlib \
    HF_HUB_DISABLE_TELEMETRY=1 \
    TOKENIZERS_PARALLELISM=false

WORKDIR /app
USER cloudmedia

# Fail the build (not the first request) if a native library is missing from the slim image.
# Caches point at /tmp so nothing root- or build-owned lands in /models.
RUN HF_HOME=/tmp/smoke/hf TORCH_HOME=/tmp/smoke/torch REMBG_HOME=/tmp/smoke/rembg U2NET_HOME=/tmp/smoke/rembg \
    NUMBA_CACHE_DIR=/tmp/smoke/numba python -c "\
import torch, torchvision, open_clip, transformers, onnxruntime, cv2, imagehash, boto3, rembg; \
from rapidocr import RapidOCR; \
from cloudmedia_ai.main import main; \
print('torch', torch.__version__, '| torchvision', torchvision.__version__, '| transformers', transformers.__version__, \
      '| onnxruntime', onnxruntime.__version__, '| cv2', cv2.__version__)" \
 && rm -rf /tmp/smoke

VOLUME ["/models"]
EXPOSE 8000 50061
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD ["python", "-c", "import os, sys, urllib.request; port = os.environ.get('AI_HTTP_PORT', '8000'); sys.exit(0 if urllib.request.urlopen(f'http://127.0.0.1:{port}/healthz', timeout=4).status == 200 else 1)"]

CMD ["python", "-m", "cloudmedia_ai"]

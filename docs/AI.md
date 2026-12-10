# CloudMedia AI service (`apps/ai`)

Optional, self-hosted image intelligence for CloudMedia: tagging, alt-text captions, OCR, object
detection, NSFW moderation, CLIP embeddings (similarity search), quality scoring, smart-crop focal
points, background removal and perceptual hashing (duplicate detection). Everything runs on
open-source models with permissive licences, on the CPU by default, optionally on an NVIDIA GPU.
No image ever leaves the deployment.

The service is **internal only**: the NestJS worker calls it over gRPC on the private Docker network.
It has no authentication of its own, so it must never be published to the Internet.

---

## 1. Architecture

```
 worker (NestJS) ──gRPC cloudmedia.ai.v1.AiService──▶ ai :50061 ─┐
     │  ObjectRef{bucket,key,local_path}                         │ reads/writes bytes itself
     │                                                           ▼
     │                                          SeaweedFS (S3, path-style)  or  shared filesystem
 Prometheus ──GET /metrics──▶ ai :8000   (FastAPI: /healthz, /capabilities, /metrics)
```

* **Storage by reference.** Requests carry `ObjectRef`s, never image bytes. The service reads the
  object from S3-compatible storage (`S3_*` env, path-style addressing) or, for the filesystem
  storage driver, from `local_path`, which must resolve, after following symlinks, inside
  `AI_LOCAL_STORAGE_ROOT`. `RemoveBackground` writes its PNG straight to the `output` reference.
* **One process, one asyncio event loop.** `grpc.aio` (port 50061) and uvicorn/FastAPI (port 8000)
  share a single loop (`cloudmedia_ai/main.py`). Both are asyncio-native, so there is no
  cross-thread hand-off, and the loop only does I/O. Inference runs on a bounded thread pool, so
  `/healthz` stays responsive while models are busy or downloading. One owner handles the lifecycle:
  * port or config problems abort start-up before anything serves;
  * `SIGTERM` stops new gRPC calls, lets in-flight calls finish for `AI_SHUTDOWN_GRACE_SECONDS`,
    then stops HTTP;
  * if either server dies, the process exits non-zero and Docker restarts it.

  uvicorn's own signal capture is disabled because it re-raises the signal after its shutdown,
  which would kill gRPC before it drained.
* **Lazy models.** Nothing is loaded at start-up unless listed in `AI_PRELOAD`. A model loads on
  first use, on a dedicated single loader thread, so a multi-minute first download never occupies
  an inference slot and two large downloads never run at once. Weights are cached under
  `AI_MODEL_DIR` (a Docker volume). A failed load is retried after `AI_MODEL_RETRY_SECONDS`.
  Until then, requests get `model_unavailable` immediately instead of re-triggering downloads.
* **Bounded resources.**
  * At most `AI_MAX_CONCURRENCY` images are processed at once. Torch threads are split across
    those jobs, so the CPU is not oversubscribed.
  * At most `AI_MAX_QUEUE` further requests wait; beyond that the call fails fast with
    `RESOURCE_EXHAUSTED`.
  * Inputs above `AI_MAX_INPUT_PIXELS` (100 MP) or `AI_MAX_INPUT_BYTES` are rejected **before
    decoding**. Pillow's `MAX_IMAGE_PIXELS` is set to the same limit and its decompression-bomb
    warning is escalated to an error.
  * Large JPEGs are decoded with DCT-domain down-scaling, and every model sees a copy whose
    longest edge is ≤ `AI_MAX_INFERENCE_SIDE` (1024 px).
* **Deadlines.** Every call gets a deadline (see §4.3). When it expires mid-analysis, the response
  contains everything finished so far plus `timeout` errors for the rest.

Request flow for `Analyze`:

1. Plan the operations. Unknown and disabled operations go into `errors` and never fail the RPC.
2. Admit the request, or reject it with `RESOURCE_EXHAUSTED`.
3. Start loading any models that are not loaded yet. This does not block.
4. **Job 1** (inference thread):
   1. Read the object.
   2. Decode it: format allow-list, pixel guard, EXIF orientation, down-scale.
   3. Compute the pHash.
   4. Run the operations whose model is ready, cheapest first: `quality`, `smart_crop`, `embed`,
      `tag`, `moderate`, `detect`, `ocr`, `caption`.
5. Wait for still-loading models until the deadline, without holding a thread.
6. **Job 2** runs the operations whose model became ready. The rest report `model_unavailable`.

Source layout:

| Path | Purpose |
|---|---|
| `apps/ai/cloudmedia_ai/config.py` | env parsing/validation (`Settings`), feature list, cache env |
| `apps/ai/cloudmedia_ai/storage.py` | S3 (boto3) + local filesystem with path-traversal guard |
| `apps/ai/cloudmedia_ai/imaging.py` | safe decode: allow-listed formats, pixel/bomb guard, orientation, bounds |
| `apps/ai/cloudmedia_ai/service.py` | orchestration: gating, admission, deadlines, partial results |
| `apps/ai/cloudmedia_ai/models/` | lazy model registry + one wrapper per model |
| `apps/ai/cloudmedia_ai/ops/` | no-ML operations: `quality.py`, `smart_crop.py` |
| `apps/ai/cloudmedia_ai/phash.py` | perceptual hash (imagehash, bit-identical numpy fallback) |
| `apps/ai/cloudmedia_ai/vocab.py` | built-in zero-shot vocabulary (377 labels) |
| `apps/ai/cloudmedia_ai/grpc_server.py` / `http_app.py` / `main.py` | transports + entry point |
| `apps/ai/scripts/gen_proto.py` | generates stubs from `proto/cloudmedia/ai/v1/ai.proto` (at image build time) |

---

## 2. Models, licences and footprint

All weights download on first use (or at start with `AI_PRELOAD`) into `AI_MODEL_DIR`, except
RapidOCR, whose ONNX models ship inside the pip wheel. Footprints are **approximate**: disk is the
weight-file size; RAM is resident memory once loaded on CPU in fp32. They are estimates and have not
been measured in this deployment.

| Feature | Model | Licence (code / weights) | Disk | RAM (approx.) | Device |
|---|---|---|---|---|---|
| `embed`, `tag` | OpenCLIP ViT-B-32, `laion2b_s34b_b79k` (`open_clip_torch`) | MIT / MIT | ~605 MB | 0.8–1 GB | torch: cpu/cuda |
| `caption` | `Salesforce/blip-image-captioning-base` (transformers) | Apache-2.0 / BSD-3-Clause | ~990 MB | 1.2–1.6 GB | torch: cpu/cuda (fp16 on GPU) |
| `moderate` | `Falconsai/nsfw_image_detection` (ViT-base) | Apache-2.0 / Apache-2.0 | ~345 MB | 0.4–0.5 GB | torch: cpu/cuda |
| `detect` | torchvision `fasterrcnn_mobilenet_v3_large_fpn`, `COCO_V1` | BSD-3-Clause / BSD-3-Clause | ~75 MB | 0.3–0.6 GB | torch: cpu/cuda |
| `ocr` | RapidOCR 3.x (PP-OCRv6 small det/rec + cls, onnxruntime) | Apache-2.0 / Apache-2.0 | ~30 MB (in wheel) | 0.2–0.4 GB | onnxruntime CPU |
| `ocr` (fallback) | Tesseract via `pytesseract` (build-arg `INSTALL_TESSERACT=true`) | Apache-2.0 | ~30 MB (apt) | < 0.2 GB | CPU |
| `remove_background` | `rembg` + `isnet-general-use` (default) or `u2net` | MIT / Apache-2.0 | ~180 MB | 1–1.5 GB peak | onnxruntime CPU |
| `quality` | built-in numpy (Laplacian variance, exposure, RMS contrast, Immerkær noise) | — | — | negligible | CPU |
| `smart_crop` | built-in spectral-residual saliency + gradient-energy fallback | — | — | negligible | CPU |
| perceptual hash | `imagehash.phash` (BSD-2-Clause) | — | — | negligible | CPU |

* Base process (Python + torch + transformers + onnxruntime) is roughly 0.6–0.9 GB. With every
  model loaded, plan for **~4–6 GB RSS on CPU**. A container limit of 8 GB is comfortable;
  32 GB hosts have ample headroom.
* Disk: about 2.3 GB of model weights in the volume. The image itself is roughly 2 GB (CPU) or
  6–8 GB (GPU, because of the CUDA libraries). These are estimates; the image has not been built yet.
* **No AGPL/GPL code.** Ultralytics/YOLO is deliberately not used.
* rembg's own default model `bria-rmbg` is CC BY-NC (non-commercial). It is rejected by config
  validation; only `isnet-general-use`, `u2net`, `u2netp`, `u2net_human_seg`, `birefnet-general`
  and `birefnet-general-lite` are accepted.
* Dataset caveats: LAION-2B (CLIP) and COCO (detector) carry their own dataset terms. The weights
  themselves are distributed under the licences above.
* Model revisions default to the Hub `main` branch. For fully reproducible deployments, pre-seed
  `/models` and run with `AI_OFFLINE=true` (see §6).

---

## 3. Configuration (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `AI_FEATURES` | `all` | Comma list of enabled features: `tag,caption,ocr,detect,moderate,embed,quality,remove_background,smart_crop`, or `all` / `none`. Unknown names fail start-up. Disabled features report `enabled=false` and return `disabled:` errors. |
| `AI_PRELOAD` | `none` | Features whose models load right after start-up (background). Must be a subset of `AI_FEATURES`. |
| `AI_DEVICE` | `auto` | `auto` (CUDA if `torch.cuda.is_available()`, else CPU), `cpu`, `cuda`, `cuda:N`. An unavailable CUDA falls back to CPU with a warning. |
| `AI_MODEL_DIR` | `/models` | Model cache root. `HF_HOME`, `TORCH_HOME`, `REMBG_HOME`/`U2NET_HOME` default to sub-directories. |
| `AI_OFFLINE` | `false` | Sets `HF_HUB_OFFLINE`/`TRANSFORMERS_OFFLINE`: only use weights already in `AI_MODEL_DIR`. |
| `AI_MAX_CONCURRENCY` | `2` | Images processed in parallel (inference threads). |
| `AI_MAX_QUEUE` | `32` | Additional admitted requests waiting for a slot; beyond → `RESOURCE_EXHAUSTED`. |
| `AI_TORCH_THREADS` | `0` (auto) | Intra-op threads per job; auto = CPUs ÷ `AI_MAX_CONCURRENCY`. Also sets `OMP_NUM_THREADS`. |
| `AI_REQUEST_TIMEOUT_SECONDS` | `120` | Server-side cap per RPC (the client deadline can only shorten it). |
| `AI_MAX_INPUT_PIXELS` | `100000000` | Reject larger images (checked from the header, before decoding). |
| `AI_MAX_INPUT_BYTES` | `268435456` | Reject larger objects (256 MiB). |
| `AI_MAX_INFERENCE_SIDE` | `1024` | Longest edge of the working copy every model sees. |
| `AI_OCR_MAX_SIDE` | = inference side | Longest edge for OCR (raise to 1600–2048 for small text; costs CPU). |
| `AI_REMOVE_BG_MAX_PIXELS` | `40000000` | Background-removal output is down-scaled to at most this area. |
| `AI_MODEL_RETRY_SECONDS` | `60` | Back-off before retrying a model that failed to load. |
| `AI_LOCAL_STORAGE_ROOT` | *(empty)* | Absolute directory that `local_path` must resolve into. Empty = `local_path` refused. |
| `S3_ENDPOINT` | *(empty → AWS)* | e.g. `http://seaweedfs:8333`. |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | — | Credentials (shared with the API). |
| `S3_REGION` | `us-east-1` | |
| `S3_BUCKET` | `cloudmedia` | Default bucket when `ObjectRef.bucket` is empty; always allowed. |
| `AI_S3_ALLOWED_BUCKETS` | *(empty)* | Extra buckets the service may read/write. Any other bucket → `PERMISSION_DENIED`. |
| `S3_FORCE_PATH_STYLE` | `true` | Path-style addressing (required by SeaweedFS). |
| `AI_S3_TIMEOUT_SECONDS` | `30` | S3 read timeout (3 attempts, standard retry mode). |
| `AI_GRPC_HOST` / `AI_GRPC_PORT` | `0.0.0.0` / `50061` | gRPC listener. |
| `AI_HTTP_HOST` / `AI_HTTP_PORT` | `0.0.0.0` / `8000` | HTTP listener (health, capabilities, metrics). |
| `AI_SHUTDOWN_GRACE_SECONDS` | `10` | Drain time for in-flight gRPC calls on SIGTERM. |
| `AI_CLIP_MODEL` / `AI_CLIP_PRETRAINED` | `ViT-B-32` / `laion2b_s34b_b79k` | Changing these changes the embedding space and dimension. Re-embed everything if you do. |
| `AI_DEFAULT_MAX_TAGS` | `10` | Tags returned when the request's `max_tags` ≤ 0 (hard cap 100). |
| `AI_TAG_MIN_SCORE` | `0` | Drop tags below this probability. |
| `AI_CAPTION_MODEL` | `Salesforce/blip-image-captioning-base` | |
| `AI_CAPTION_MAX_TOKENS` / `AI_CAPTION_BEAMS` | `30` / `3` | Caption length and beam width (1 = greedy, fastest). |
| `AI_MODERATION_MODEL` / `AI_MODERATION_THRESHOLD` | `Falconsai/nsfw_image_detection` / `0.7` | `flagged` when P(nsfw) ≥ threshold. |
| `AI_DETECT_MIN_SCORE` / `AI_DETECT_MAX_OBJECTS` | `0.5` / `50` | |
| `AI_OCR_ENGINE` | `rapidocr` | `rapidocr`, `tesseract`, or `auto` (RapidOCR, Tesseract if RapidOCR cannot load). |
| `AI_OCR_LANG` / `AI_OCR_MIN_SCORE` / `AI_OCR_MAX_CHARS` | `eng` / `0.5` / `20000` | `AI_OCR_LANG` is used by Tesseract only. RapidOCR's PP-OCRv6 model is multilingual (Latin, CJK…). |
| `AI_REMBG_MODEL` | `isnet-general-use` | See the allow-list in §2. |
| `AI_LOG_LEVEL` (falls back to `LOG_LEVEL`) / `AI_LOG_FORMAT` | `info` / `json` | JSON lines on stdout, or `text`. |
| `AI_VERSION` | package version | Reported by GetCapabilities / `/healthz`. |

Configuration is validated at start-up. Every problem is listed at once and the process exits
with code 2.

---

## 4. How the worker calls it (gRPC contract semantics)

Contract: [`proto/cloudmedia/ai/v1/ai.proto`](../proto/cloudmedia/ai/v1/ai.proto), service
`cloudmedia.ai.v1.AiService`, plaintext gRPC on `AI_GRPC_URL` (`ai:50061` in compose). Max request
4 MiB; max response 16 MiB.

### 4.1 `GetCapabilities`
Returns all nine features in a fixed order (`tag, caption, ocr, detect, moderate, embed, quality,
remove_background, smart_crop`):

* `enabled` mirrors `AI_FEATURES`;
* `device` is `cpu` or `cuda`;
* `model` is a human-readable identifier;
* `version` is the service version.

Call it at worker start-up (and occasionally) to decide which operations to request. HTTP
`GET /capabilities` returns the same data plus `loaded` and `state`
(`not_loaded|loading|ready|failed`) per feature.

### 4.2 `Analyze`

**Request**

| Field | Semantics |
|---|---|
| `image` | `local_path` (filesystem driver) takes precedence over `key`. With `key`, an empty `bucket` means `S3_BUCKET`, and only allow-listed buckets are accessible. `local_path` must be absolute *in the AI container* and inside `AI_LOCAL_STORAGE_ROOT`. Supported formats: JPEG/MPO, PNG, WebP, GIF (first frame), BMP, TIFF, AVIF. For HEIC/RAW/PSD/SVG/PDF, pass a JPEG/PNG/WebP rendition. |
| `operations` | Any of `tag, caption, ocr, detect, moderate, embed, quality, smart_crop`. Case-insensitive, de-duplicated. **Empty** = compute only `perceptual_hash`. Unknown names and `remove_background` produce an `errors` entry; they do not fail the call. `perceptual_hash` is accepted as a no-op. |
| `candidate_labels` | Optional. When present, `tag` ranks **only** these labels (≤ 1000, ≤ 100 chars each, whitespace-normalised, case-insensitively de-duplicated, original casing returned). Scores are a softmax across the candidate set, so they sum to 1 across all candidates. For a yes/no check, pass both sides, e.g. `["a photo of a cat", "a photo without a cat"]`. When empty, the built-in vocabulary (`vocab.py`, 377 labels) is used. |
| `max_tags` | ≤ 0 → `AI_DEFAULT_MAX_TAGS` (10); capped at 100. |

**Response** (a field whose operation was not requested, or failed, keeps its proto default: empty
string or list, or an absent message)

| Field | Semantics |
|---|---|
| `tags` | Sorted by `score` desc. `score` = CLIP zero-shot softmax probability (0..1), prompt-ensembled ("a photo of a {}." …). |
| `caption` | English alt text, first letter capitalised, BLIP artefacts ("arafed") removed. |
| `ocr_text` | Recognised lines in reading order joined with `\n`. Lines below `AI_OCR_MIN_SCORE` are dropped; capped at `AI_OCR_MAX_CHARS`. Empty if no text. |
| `objects` | COCO class names (`person`, `car`, `dog`…), `score` ≥ `AI_DETECT_MIN_SCORE`, ≤ `AI_DETECT_MAX_OBJECTS`, sorted by score. |
| `moderation` | Present only when `moderate` succeeded. `flagged` = P(nsfw) ≥ `AI_MODERATION_THRESHOLD`. `labels` = all classes (`nsfw`, `normal`) with probabilities, desc. |
| `embedding` | 512 floats, **L2-normalised**: cosine similarity = dot product. Store in pgvector `vector(512)`; query with `<=>` (cosine distance) or `<#>` (negative inner product). |
| `quality` | Present only when `quality` succeeded. All values are 0..1: `score` (overall), `sharpness`, `brightness`, `contrast`, `noise` (higher = noisier). `issues` ⊆ `blurry, too_dark, overexposed, low_contrast, noisy, low_resolution`, in that order. These are heuristics for hints and sorting, not rejection. White-background product shots may be marked `overexposed`. `low_resolution` means < 0.3 MP. |
| `smart_crop` | Present when `smart_crop` succeeded. `label` = `focus`. `score` = how concentrated the saliency is (0 = no clear subject; the box is then the full frame). |
| `perceptual_hash` | 64-bit DCT pHash as **16 lowercase hex chars**. Set whenever the image decoded, even if every operation failed. Near-duplicates: Hamming distance ≤ 4 (same image re-encoded/resized), ≤ 10 (visually similar). SQL: `bit_count(('x'||a)::bit(64) # ('x'||b)::bit(64))`. |
| `errors` | `operation → "<reason>: <message>"` for operations that did not produce a result (see §4.4). |

Coordinates (`objects`, `smart_crop`) are integer pixels of the **full-resolution, EXIF-oriented**
image that was referenced: `x`, `y` is the top-left corner, and `width`, `height` ≥ 1. They are
clamped to the image. If the worker passes a rendition instead of the original, scale them back.

### 4.3 Deadlines and timeouts

* Server deadline = `min(AI_REQUEST_TIMEOUT_SECONDS, client deadline − 0.5 s)`, so the server
  answers before the client's own deadline fires. **Always set a client deadline.** Reasonable
  values on CPU are 60–150 s for a full multi-operation `Analyze` and 30–120 s for
  `RemoveBackground`. These are not benchmarked.
* What happens when the deadline expires:
  * **Before the image was read and decoded** (no free inference slot, or slow storage): the RPC
    fails with `DEADLINE_EXCEEDED`.
  * **While operations run:** `OK` with every finished result, plus
    `errors[op] = "timeout: …"` for the unfinished ones. The service cannot pre-empt a running
    model; that thread finishes its current operation in the background and its result is
    discarded.
* A model that is still downloading never holds an inference slot. The request waits for it up to
  its deadline, then reports `model_unavailable: … still loading`. Other operations are unaffected.
  Use `AI_PRELOAD` to download at start-up instead of on the first request.

### 4.4 Errors

Per-operation (`errors` map, RPC status `OK`):

| Reason prefix | Meaning | Worker action |
|---|---|---|
| `disabled:` | Feature not in `AI_FEATURES` | Permanent; stop requesting it (check GetCapabilities). |
| `unsupported:` | Unknown operation, or `remove_background` sent to `Analyze` | Permanent (client bug). |
| `model_unavailable:` | Model still loading, or failed to load (retried after `AI_MODEL_RETRY_SECONDS`) | Retry later with back-off. |
| `timeout:` | Did not finish before the deadline | Retry with a longer deadline / fewer operations. |
| `failed:` | The model raised on this image | Retry once, then treat as permanent for this image. |

Whole-call failures (gRPC status; details are also `"<reason>: <message>"`):

| Status | Reason(s) | Typical cause | Retry? |
|---|---|---|---|
| `INVALID_ARGUMENT` | `invalid_argument`, `image_too_large`, `unsupported_image`, `unsupported` | No key/local_path; > `AI_MAX_INPUT_PIXELS`/`_BYTES`; corrupt, truncated or unsupported format; too many/long candidate labels; RemoveBackground output missing or identical to the source | No |
| `NOT_FOUND` | `not_found` | Object/file/bucket missing | Only if the object may not be visible yet |
| `PERMISSION_DENIED` | `permission_denied` | `local_path` outside `AI_LOCAL_STORAGE_ROOT` (or root unset); bucket not allow-listed; S3 AccessDenied/bad signature | No (configuration) |
| `FAILED_PRECONDITION` | `disabled`, `storage_not_configured` | `RemoveBackground` with the feature disabled; boto3 unavailable | No |
| `UNAVAILABLE` | `storage_unavailable`, `model_unavailable` | S3/filesystem I/O error; `RemoveBackground` model loading/failed; service down/restarting | Yes, with back-off |
| `RESOURCE_EXHAUSTED` | `overloaded` | More than `AI_MAX_CONCURRENCY + AI_MAX_QUEUE` admitted calls | Yes, with back-off |
| `DEADLINE_EXCEEDED` | `timeout` | See §4.3 | Yes, with back-off |
| `INTERNAL` | `failed` | Unexpected bug (see service logs) | Once |

`Analyze` is read-only, so it is always safe to retry. `RemoveBackground` replaces its output
atomically (S3 PutObject / temp-file + rename), so retrying with the same output key is safe.
Keep the worker's in-flight calls to about `AI_MAX_CONCURRENCY + a few`. Anything beyond the queue
is rejected rather than buffered.

### 4.5 `RemoveBackground`

* `image`: same rules as `Analyze`.
* `output`: where the PNG is written.
  * With `key`: written to S3 at `output.bucket` (default `S3_BUCKET`, must be allow-listed),
    `ContentType: image/png`.
  * With `local_path`: written atomically inside `AI_LOCAL_STORAGE_ROOT`, plus a
    `<path>.meta` sidecar `{"contentType":"image/png"}` matching the API's `FilesystemDriver`.
* The output must differ from the source.
* Output is RGBA PNG at the source resolution (EXIF-oriented). If the source exceeds
  `AI_REMOVE_BG_MAX_PIXELS`, it is down-scaled to fit; the response `width`/`height` tell you.
* An existing alpha channel is intersected with the predicted mask.
* An RGB source ICC profile is preserved.
* Response: `output` (the reference written; `bucket` filled in), `size` (bytes), `width`, `height`.
* If the feature is disabled, the call fails with `FAILED_PRECONDITION` (`disabled: …`), because
  this response has no `errors` map.

### 4.6 Example (Node, `@grpc/grpc-js` + `@grpc/proto-loader`)

```ts
const pkg = loadPackageDefinition(loadSync('proto/cloudmedia/ai/v1/ai.proto', { defaults: true, longs: Number }));
const ai = new (pkg as any).cloudmedia.ai.v1.AiService(config.AI_GRPC_URL, credentials.createInsecure());
ai.Analyze(
  { image: { bucket: 'cloudmedia', key: asset.storageKey }, operations: ['tag', 'caption', 'embed', 'quality', 'smart_crop'], maxTags: 10 },
  { deadline: Date.now() + 120_000 },
  (err, res) => {
    if (err) return handleStatus(err.code, err.details);            // §4.4 table
    for (const [op, msg] of Object.entries(res.errors)) handleOpError(op, msg.split(':', 1)[0]);
    // res.embedding: number[512] (L2-normalised); res.perceptualHash: 16 hex chars
  },
);
```

---

## 5. CPU vs GPU

* **CPU (default image).** PyTorch CPU wheels come from the official CPU index
  (`requirements-cpu.txt`), with no CUDA libraries. `AI_MAX_CONCURRENCY=2` with torch threads split
  across the two jobs suits 8–16 cores. Lower `AI_CAPTION_BEAMS` to 1 for about 2–3x faster
  captions. The quality, smart-crop and pHash paths measured about 0.15 s per image on a dev machine;
  model inference has not been benchmarked.
* **GPU.** Build with `--build-arg AI_VARIANT=gpu`. This uses CUDA 12.6 PyTorch wheels and needs
  host driver ≥ 560 plus the NVIDIA Container Toolkit. For CUDA 13 (driver ≥ 580), switch the
  index and pins in `requirements-gpu.txt` to `cu130`. Run with `AI_DEVICE=auto` (or `cuda`) and
  give the container the GPU (compose: `deploy.resources.reservations.devices`). CLIP, BLIP, the
  detector and the moderation ViT run on the GPU (BLIP in fp16). RapidOCR and rembg intentionally
  stay on CPU onnxruntime: mixing `onnxruntime-gpu` with PyTorch's CUDA wheels is the usual cause of
  broken GPU images, and those models are small. GetCapabilities reports the device per feature.

---

## 6. Enabling features & operating the service

* Start: `docker compose --profile ai up -d --build ai`. With the app stack, use
  `--profile app --profile ai`, and set `AI_ENABLED=true` for the API/worker.
* Choose features: `AI_FEATURES=quality,smart_crop,embed,tag` gives a light set (CLIP only, about
  1 GB RAM). `all` enables everything (about 2.3 GB of downloads on first use).
* Warm up: `AI_PRELOAD=embed,tag,caption` downloads and loads those models right after start-up.
  `/capabilities` shows `state: loading|ready|failed`.
* Air-gapped / reproducible: run once with network access, using `AI_PRELOAD` equal to the enabled
  features, then set `AI_OFFLINE=true`. Alternatively, copy a populated `/models` volume to the
  target host.
* Health: `GET :8000/healthz` returns 200 while gRPC is serving and 503 while starting or stopping.
  It does not depend on models. The image has a Docker `HEALTHCHECK` on it.
* Metrics (`GET :8000/metrics`, all prefixed `cloudmedia_ai_`):
  * `rpc_requests_total{method,code}`, `rpc_duration_seconds{method}`
  * `operation_duration_seconds{operation}`, `operation_errors_total{operation,reason}`
  * `inflight_requests`
  * `model_ready{model}`, `model_load_seconds{model}`, `model_load_failures_total{model}`
  * `feature_enabled{feature}`, `build_info{version,device}`
  * plus the standard `process_*` and `python_*` metrics.
* Logs: one JSON object per line on stdout (`AI_LOG_FORMAT=text` for humans). Image contents are
  never logged.
* Security:
  * The process runs as non-root UID/GID 10001. It writes only to `/models` and `/tmp`, so it works
    with `read_only: true` plus a tmpfs on `/tmp`.
  * gRPC is plaintext and unauthenticated. Keep it on the internal network; compose binds dev
    ports to 127.0.0.1 only.
  * `local_path` is confined to `AI_LOCAL_STORAGE_ROOT`: `realpath` containment check, `O_NOFOLLOW`
    open, regular files only.
  * Buckets are allow-listed.
  * Image formats are allow-listed (no EPS/PostScript, so Ghostscript is never invoked).

### Filesystem storage driver

When the API/worker use `STORAGE_DRIVER=filesystem`, they pass `local_path`.

* Mount the same storage directory into the AI container **at the same absolute path** as in the
  worker container.
* Set `AI_LOCAL_STORAGE_ROOT` to that path.
* For `RemoveBackground` to local paths, the mount must be writable by UID 10001. Alternatively,
  run the container with the API's UID (`user:`).

---

## 7. Development

```bash
cd apps/ai
python -m pip install -r requirements-dev.txt   # light: no torch/transformers needed
python scripts/gen_proto.py                     # stubs -> cloudmedia_ai/_proto (git-ignored)
python -m pytest                                # quality, smart crop, pHash, storage guard, config,
                                                # gating, size guard, service + gRPC (fake models), HTTP
AI_FEATURES=quality,smart_crop AI_MODEL_DIR=./.models AI_LOCAL_STORAGE_ROOT=$PWD python -m cloudmedia_ai
```

* Model wrappers (`cloudmedia_ai/models/*.py`) import torch, transformers, open_clip, rembg and
  rapidocr lazily, inside `load()`. The package and its test-suite therefore run without them.
* A feature whose library is missing reports `model_unavailable: … No module named 'torch'`.
* Upgrading `grpcio`/`protobuf`: keep `requirements.txt` and `requirements-codegen.txt` on the same
  grpcio version. Generated stubs refuse to load against an older runtime, and the Docker build
  checks this.

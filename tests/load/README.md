# Load tests (k6)

Install [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) or run it with Docker
(`docker run --rm -i --network host grafana/k6 run - < tests/load/delivery.js`).

| Script | What it measures | Required env |
|---|---|---|
| `delivery.js` | Public origin: originals (200 rps), cached transformations (100 rps), uncached renders (5 rps) with back-pressure | `ASSET_URL` (public image URL) |
| `uploads.js` | Concurrent uploads through scanning and processing (20 VUs) | `API_URL`, `API_KEY`, `API_SECRET` |

Tune with `-e DURATION=5m -e ORIGINAL_RPS=500 -e VUS=50`. Thresholds encode the targets: p95
under 150 ms for cached originals, under 200 ms for cached transformations, and fewer than 1% failed
uploads. When CPU is saturated, uncached renders answer `503 Retry-After` or `429` rather than
queueing without bound; that is intended.

Run load tests against a staging deployment that mirrors production. Do not run them against
production, and do not run them on a laptop if you want representative numbers.

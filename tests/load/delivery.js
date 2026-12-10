// k6 load test for the public media origin: cached originals, cached transformations and a
// controlled share of uncached transformations (which exercise the render semaphore).
//
//   k6 run -e MEDIA_URL=http://localhost:4100 -e ASSET_URL=<public asset URL> tests/load/delivery.js
//
// ASSET_URL must be a PUBLIC image asset URL, e.g. http://localhost:4100/acme/images/hero.jpg
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

const ASSET_URL = __ENV.ASSET_URL;
if (!ASSET_URL) throw new Error('Set ASSET_URL to a public image delivery URL');

const uncachedRenders = new Counter('uncached_renders');
const cacheHit = new Rate('transform_cache_hit');
const transformLatency = new Trend('transform_latency', true);

export const options = {
  scenarios: {
    originals: { executor: 'constant-arrival-rate', rate: Number(__ENV.ORIGINAL_RPS ?? 200), timeUnit: '1s', duration: __ENV.DURATION ?? '1m', preAllocatedVUs: 50, maxVUs: 200, exec: 'original' },
    cached_transforms: { executor: 'constant-arrival-rate', rate: Number(__ENV.TRANSFORM_RPS ?? 100), timeUnit: '1s', duration: __ENV.DURATION ?? '1m', preAllocatedVUs: 50, maxVUs: 200, exec: 'cachedTransform' },
    new_transforms: { executor: 'constant-arrival-rate', rate: Number(__ENV.NEW_TRANSFORM_RPS ?? 5), timeUnit: '1s', duration: __ENV.DURATION ?? '1m', preAllocatedVUs: 10, maxVUs: 50, exec: 'newTransform' },
  },
  thresholds: {
    'http_req_failed{scenario:originals}': ['rate<0.001'],
    'http_req_duration{scenario:originals}': ['p(95)<150'],
    'http_req_duration{scenario:cached_transforms}': ['p(95)<200'],
    'checks{scenario:new_transforms}': ['rate>0.95'],
    transform_cache_hit: ['rate>0.95'],
  },
};

const withTransform = (t) => ASSET_URL.replace(/\/(images)\//, `/$1/${t}/`);
const WIDTHS = [160, 320, 480, 640, 800, 1024];

export function original() {
  const res = http.get(ASSET_URL, { tags: { kind: 'original' } });
  check(res, { 'original 200': (r) => r.status === 200 || r.status === 304 });
}

export function cachedTransform() {
  const w = WIDTHS[Math.floor(Math.random() * WIDTHS.length)];
  const res = http.get(withTransform(`w_${w},c_limit,q_auto,f_webp`), { tags: { kind: 'transform' } });
  transformLatency.add(res.timings.duration);
  cacheHit.add(res.headers['X-Cache'] === 'HIT');
  check(res, { 'transform 200': (r) => r.status === 200 });
}

export function newTransform() {
  // Unique widths force renders; 429/503 are the expected back-pressure responses under load.
  const w = 100 + Math.floor(Math.random() * 1900);
  const res = http.get(withTransform(`w_${w},h_${w},c_fill,g_auto,f_jpg`), { tags: { kind: 'new' } });
  if (res.headers['X-Cache'] === 'MISS') uncachedRenders.add(1);
  check(res, { 'render ok or back-pressure': (r) => [200, 429, 503].includes(r.status) });
}

export function setup() {
  // Warm the cached-transform set so the cached scenario measures cache hits.
  for (const w of WIDTHS) http.get(withTransform(`w_${w},c_limit,q_auto,f_webp`));
  sleep(1);
}

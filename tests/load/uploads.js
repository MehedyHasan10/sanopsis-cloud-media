// k6 load test for concurrent uploads through the API (scan + processing pipeline).
//
//   k6 run -e API_URL=http://localhost:4000 -e API_KEY=<key> -e API_SECRET=<secret> tests/load/uploads.js
//
// Uploads go to a dedicated folder; clean up afterwards with a bulk purge of folder "k6-load".
import http from 'k6/http';
import encoding from 'k6/encoding';
import { check } from 'k6';
import { Trend } from 'k6/metrics';

const API = `${__ENV.API_URL ?? 'http://localhost:4000'}/api/v1`;
const AUTH = `Basic ${encoding.b64encode(`${__ENV.API_KEY}:${__ENV.API_SECRET}`)}`;
const uploadTime = new Trend('upload_ready_time', true);

// A small valid PNG (16x16) so every request passes content validation and scanning.
const PNG = encoding.b64decode(
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAHklEQVR4nGNkYPhfz0AEYBpVOKpwVOGowlGFgxICAPNYAf/0DP+bAAAAAElFTkSuQmCC',
  'std',
  'b',
);

export const options = {
  scenarios: {
    concurrent_uploads: { executor: 'ramping-vus', startVUs: 1, stages: [{ duration: '30s', target: Number(__ENV.VUS ?? 20) }, { duration: __ENV.DURATION ?? '1m', target: Number(__ENV.VUS ?? 20) }, { duration: '15s', target: 0 }] },
  },
  thresholds: {
    'checks{check:upload accepted}': ['rate>0.99'],
    upload_ready_time: ['p(95)<5000'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.post(
    `${API}/upload`,
    { file: http.file(PNG, `k6-${__VU}-${__ITER}.png`, 'image/png'), folder: 'k6-load', tags: 'k6' },
    { headers: { Authorization: AUTH }, timeout: '60s' },
  );
  check(res, { 'upload accepted': (r) => r.status === 201 || r.status === 202 }, { check: 'upload accepted' });
  if (res.status === 201) uploadTime.add(res.timings.duration);
}

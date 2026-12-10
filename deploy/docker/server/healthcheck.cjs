#!/usr/bin/env node
// Docker HEALTHCHECK for the CloudMedia server image. One image runs three processes, so the
// check picks its endpoint from CM_PROCESS (api | delivery | worker) or, when unset, from the
// command line of PID 1 (tini -- cloudmedia-entrypoint node dist/main.<process>.js).
'use strict';

const { readFileSync } = require('node:fs');

function detectProcess() {
  if (process.env.CM_PROCESS) return process.env.CM_PROCESS;
  try {
    const cmdline = readFileSync('/proc/1/cmdline', 'utf8').split('\0').join(' ');
    if (/main\.delivery\.js|\bdelivery\b/.test(cmdline)) return 'delivery';
    if (/main\.worker\.js|\bworker\b/.test(cmdline)) return 'worker';
    if (/main\.api\.js|\bapi\b/.test(cmdline)) return 'api';
  } catch {
    // fall through
  }
  return 'unknown';
}

const proc = detectProcess();
const targets = {
  api: `http://127.0.0.1:${process.env.API_PORT || 4000}/api/v1/health`,
  delivery: `http://127.0.0.1:${process.env.DELIVERY_PORT || 4100}/healthz`,
  worker: `http://127.0.0.1:${process.env.WORKER_METRICS_PORT || 4200}/healthz`,
};

const url = targets[proc];
if (!url) {
  // One-off commands (seed, migrate, shells) have nothing to probe.
  process.exit(0);
}

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), Number(process.env.HEALTHCHECK_TIMEOUT_MS || 4000));

fetch(url, { signal: controller.signal, headers: { 'user-agent': 'cloudmedia-healthcheck' } })
  .then((res) => {
    clearTimeout(timer);
    if (res.status >= 200 && res.status < 300) process.exit(0);
    console.error(`${proc} health ${url} -> HTTP ${res.status}`);
    process.exit(1);
  })
  .catch((err) => {
    console.error(`${proc} health ${url} -> ${err && err.message ? err.message : err}`);
    process.exit(1);
  });

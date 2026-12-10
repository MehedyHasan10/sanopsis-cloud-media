import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HostProbes } from '../../src/modules/system/host-probes';

// A stand-in for host-probe.worker.js: counts requests, answers `net` slowly and fails `fs`.
const dir = mkdtempSync(path.join(os.tmpdir(), 'cm-host-probes-'));
const workerFile = path.join(dir, 'probe-worker.cjs');
writeFileSync(
  workerFile,
  `const { parentPort } = require('node:worker_threads');
let calls = 0;
parentPort.on('message', (name) => {
  const call = ++calls;
  if (name === 'fs') return parentPort.postMessage({ name, error: 'probe failed' });
  setTimeout(() => parentPort.postMessage({ name, value: { currentLoad: call } }), name === 'net' ? 300 : 50);
});
`,
);
after(() => rmSync(dir, { recursive: true, force: true }));

const load = (n: number) => ({ currentLoad: n }) as never;

describe('HostProbes (worker-thread host metrics)', () => {
  it('runs one probe of each kind at a time and shares its result', async () => {
    const probes = new HostProbes(workerFile);
    try {
      const [a, b] = await Promise.all([probes.get('load', load(-1)), probes.get('load', load(-1))]);
      assert.deepEqual(a, { currentLoad: 1 });
      assert.deepEqual(b, { currentLoad: 1 });
      assert.deepEqual(await probes.get('load', load(-1)), { currentLoad: 2 });
    } finally {
      await probes.close();
    }
  });

  it('falls back on timeout and serves the last good value once a slow probe finishes', async () => {
    const probes = new HostProbes(workerFile);
    try {
      assert.deepEqual(await probes.get('net', 'fallback' as never, 20), 'fallback');
      // A patient caller joins the same in-flight probe rather than starting another.
      assert.deepEqual(await probes.get('net', 'fallback' as never, 10_000), { currentLoad: 1 });
      // The next run is slow again, but the previous result is now available.
      assert.deepEqual(await probes.get('net', 'fallback' as never, 20), { currentLoad: 1 });
    } finally {
      await probes.close();
    }
  });

  it('returns the fallback when a probe fails or the worker cannot start', async () => {
    const probes = new HostProbes(workerFile);
    try {
      assert.deepEqual(await probes.get('fs', [], 1000), []);
    } finally {
      await probes.close();
    }
    const missing = new HostProbes(path.join(dir, 'does-not-exist.cjs'));
    try {
      assert.deepEqual(await missing.get('mem', 'fallback' as never, 1000), 'fallback');
    } finally {
      await missing.close();
    }
  });
});

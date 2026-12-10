import { readFileSync } from 'node:fs';
import os from 'node:os';

export interface DetectedResources {
  cpus: number;
  memoryBytes: number;
  source: 'cgroup' | 'host';
}

function readFile(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8').trim();
  } catch {
    return undefined;
  }
}

/**
 * Detects the CPU and memory actually available to this process, honouring container limits
 * (cgroup v2 `cpu.max` / `memory.max`, cgroup v1 quota files) before falling back to the host.
 */
export function detectResources(): DetectedResources {
  const hostCpus = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  let cpus = hostCpus;
  let memoryBytes = os.totalmem();
  let source: DetectedResources['source'] = 'host';

  const cpuMax = readFile('/sys/fs/cgroup/cpu.max');
  if (cpuMax) {
    const [quota, period] = cpuMax.split(/\s+/);
    if (quota && quota !== 'max' && period) {
      cpus = Math.max(1, Math.floor(Number(quota) / Number(period)));
      source = 'cgroup';
    }
  } else {
    const quota = Number(readFile('/sys/fs/cgroup/cpu/cpu.cfs_quota_us'));
    const period = Number(readFile('/sys/fs/cgroup/cpu/cpu.cfs_period_us'));
    if (quota > 0 && period > 0) {
      cpus = Math.max(1, Math.floor(quota / period));
      source = 'cgroup';
    }
  }

  const memMax = readFile('/sys/fs/cgroup/memory.max') ?? readFile('/sys/fs/cgroup/memory/memory.limit_in_bytes');
  if (memMax && memMax !== 'max') {
    const limit = Number(memMax);
    if (Number.isFinite(limit) && limit > 0 && limit < memoryBytes) {
      memoryBytes = limit;
      source = 'cgroup';
    }
  }
  return { cpus: Math.min(cpus, hostCpus), memoryBytes, source };
}

/** Resolves "auto" or an explicit number into a concurrency value. */
export function resolveConcurrency(setting: number | 'auto', autoValue: number): number {
  return setting === 'auto' ? Math.max(1, autoValue) : Math.max(1, setting);
}

/** Default concurrency per queue derived from detected resources (docs/ARCHITECTURE.md §9). */
export function defaultQueueConcurrency(resources = detectResources()): Record<string, number> {
  const { cpus, memoryBytes } = resources;
  const gib = memoryBytes / 1024 ** 3;
  // Video transcodes can use ~1-2 GiB each; never schedule more than memory allows.
  const memoryBoundVideo = Math.max(1, Math.floor(gib / 3));
  return {
    scan: Math.max(1, Math.min(cpus, 8)),
    image: Math.max(1, cpus - 1),
    video: Math.max(1, Math.min(Math.floor(cpus / 4), memoryBoundVideo)),
    audio: Math.max(1, Math.floor(cpus / 2)),
    document: Math.max(1, Math.floor(cpus / 4)),
    ai: 1,
    webhook: 10,
    email: 5,
    maintenance: 1,
    export: 2,
  };
}

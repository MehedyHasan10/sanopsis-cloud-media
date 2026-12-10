import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Systeminformation } from 'systeminformation';

export interface HostProbeResults {
  load: Systeminformation.CurrentLoadData;
  mem: Systeminformation.MemData;
  fs: Systeminformation.FsSizeData[];
  net: Systeminformation.NetworkStatsData[];
}
export type HostProbeName = keyof HostProbeResults;

interface Pending {
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

/**
 * Host metrics collected in a worker thread (see host-probe.worker.ts). At most one probe of each
 * kind runs at a time: callers wait up to `timeoutMs` for it and otherwise get the last good value,
 * so slow probes never pile up behind dashboard refreshes.
 */
export class HostProbes {
  private worker?: Worker;
  private readonly inFlight = new Map<HostProbeName, Pending>();
  private readonly last = new Map<HostProbeName, unknown>();

  constructor(private readonly workerFile = path.join(__dirname, 'host-probe.worker.js')) {}

  async get<K extends HostProbeName, F = HostProbeResults[K]>(name: K, fallback: F, timeoutMs = 3000): Promise<HostProbeResults[K] | F> {
    const pending = this.inFlight.get(name)?.promise ?? this.start(name);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    });
    try {
      return (await Promise.race([pending, timeout])) as HostProbeResults[K];
    } catch {
      return (this.last.get(name) as HostProbeResults[K] | undefined) ?? fallback;
    } finally {
      clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    const worker = this.worker;
    this.worker = undefined;
    await worker?.terminate();
  }

  private start(name: HostProbeName): Promise<unknown> {
    let resolve!: (value: unknown) => void;
    let reject!: (err: Error) => void;
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // Callers that timed out are no longer listening; a late failure must not be unhandled.
    promise.catch(() => undefined);
    this.inFlight.set(name, { promise, resolve, reject });
    try {
      this.ensureWorker().postMessage(name);
    } catch (err) {
      this.settle(name, undefined, err as Error);
    }
    return promise;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(this.workerFile);
    worker.unref();
    worker.on('message', (msg: { name: HostProbeName; value?: unknown; error?: string }) =>
      this.settle(msg.name, msg.value, msg.error === undefined ? undefined : new Error(msg.error)),
    );
    const fail = (err: Error) => {
      if (this.worker === worker) this.worker = undefined;
      for (const name of [...this.inFlight.keys()]) this.settle(name, undefined, err);
    };
    worker.on('error', fail);
    worker.on('exit', (code) => fail(new Error(`Host probe worker exited with code ${code}`)));
    this.worker = worker;
    return worker;
  }

  private settle(name: HostProbeName, value: unknown, error?: Error): void {
    const pending = this.inFlight.get(name);
    if (!pending) return;
    this.inFlight.delete(name);
    if (error) {
      pending.reject(error);
      return;
    }
    this.last.set(name, value);
    pending.resolve(value);
  }
}

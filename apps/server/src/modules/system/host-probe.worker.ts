import { parentPort } from 'node:worker_threads';
import si from 'systeminformation';

/**
 * Runs systeminformation probes off the API's main thread. Several of them shell out with
 * execSync (netsh/PowerShell on Windows, ip/nmcli on Linux), which would otherwise stall every
 * in-flight request for seconds at a time.
 */
const probes = {
  load: () => si.currentLoad(),
  mem: () => si.mem(),
  fs: () => si.fsSize(),
  net: () => si.networkStats(),
};

parentPort?.on('message', (name: keyof typeof probes) => {
  const probe = probes[name];
  if (!probe) {
    parentPort?.postMessage({ name, error: `Unknown probe "${String(name)}"` });
    return;
  }
  probe()
    .then((value) => parentPort?.postMessage({ name, value }))
    .catch((err: unknown) => parentPort?.postMessage({ name, error: err instanceof Error ? err.message : String(err) }));
});

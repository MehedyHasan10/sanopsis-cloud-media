import { spawn } from 'node:child_process';

export interface RunOptions {
  timeoutMs: number;
  maxOutputBytes?: number;
  /** Called with stderr lines (ffmpeg progress parsing). */
  onStderr?: (line: string) => void;
  signal?: AbortSignal;
  cwd?: string;
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

/**
 * Runs an external media tool (ffmpeg, ffprobe, pdftoppm, gs) with a hard timeout, an output
 * cap and no shell. Arguments are passed as an array, so user input is never interpreted by a
 * shell. On Linux the process runs at lower CPU priority.
 */
export function runProcess(command: string, args: string[], options: RunOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const useNice = process.platform === 'linux';
    const child = spawn(useNice ? 'nice' : command, useNice ? ['-n', '10', command, ...args] : args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: options.cwd,
      windowsHide: true,
      env: { PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: process.env.HOME ?? '/tmp', TMPDIR: process.env.TMPDIR ?? '/tmp' },
    });
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let settled = false;
    const max = options.maxOutputBytes ?? 512 * 1024 * 1024;
    const finish = (err?: Error, out?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(out!);
    };
    const kill = (reason: string) => {
      child.kill('SIGKILL');
      finish(new ProcessError(`${command} ${reason}`, null, stderr.slice(-4000)));
    };
    const timer = setTimeout(() => kill(`timed out after ${options.timeoutMs} ms`), options.timeoutMs);
    const onAbort = () => kill('was cancelled');
    options.signal?.addEventListener('abort', onAbort);

    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > max) return kill('produced too much output');
      chunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderr = (stderr + text).slice(-20_000);
      if (options.onStderr) for (const line of text.split(/\r|\n/)) if (line) options.onStderr(line);
    });
    child.on('error', (err) => finish(new ProcessError(`${command} could not start: ${err.message}`, null, '')));
    child.on('close', (code) => {
      if (code === 0) finish(undefined, Buffer.concat(chunks, size));
      else finish(new ProcessError(`${command} exited with code ${code}: ${stderr.trim().split('\n').slice(-3).join(' | ')}`, code, stderr.slice(-4000)));
    });
  });
}

/** Counting semaphore with a bounded wait, used to cap concurrent CPU-heavy renders. */
export class Semaphore {
  private active = 0;
  private readonly waiting: { resolve: () => void; timer: NodeJS.Timeout }[] = [];

  constructor(private readonly capacity: number) {}

  get inUse(): number {
    return this.active;
  }

  get queued(): number {
    return this.waiting.length;
  }

  async acquire(timeoutMs: number, maxQueue = 200): Promise<() => void> {
    if (this.active < this.capacity) {
      this.active++;
      return () => this.release();
    }
    if (this.waiting.length >= maxQueue) throw new Error('queue full');
    await new Promise<void>((resolve, reject) => {
      const entry = {
        resolve,
        timer: setTimeout(() => {
          const i = this.waiting.indexOf(entry);
          if (i >= 0) this.waiting.splice(i, 1);
          reject(new Error('timeout'));
        }, timeoutMs),
      };
      this.waiting.push(entry);
    });
    this.active++;
    return () => this.release();
  }

  private release(): void {
    this.active--;
    const next = this.waiting.shift();
    if (next) {
      clearTimeout(next.timer);
      next.resolve();
    }
  }
}

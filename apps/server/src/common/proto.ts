import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Locates the repository's `proto/` directory in development and in containers. */
export function protoDir(): string {
  const candidates = [process.env.PROTO_DIR, resolve(process.cwd(), 'proto'), resolve(process.cwd(), '../../proto'), resolve(__dirname, '../../../../proto'), resolve(__dirname, '../../proto')].filter(Boolean) as string[];
  const found = candidates.find((dir) => existsSync(join(dir, 'cloudmedia')));
  if (!found) throw new Error(`Cannot find the proto directory (looked in ${candidates.join(', ')}); set PROTO_DIR`);
  return found;
}

export function protoPath(relative: string): string {
  return join(protoDir(), relative);
}

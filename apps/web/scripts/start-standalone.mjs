// Runs the standalone production server locally the same way the Docker image does:
// copies static assets next to server.js, then starts it. Usage: npm run start (after build).
import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const app = resolve(import.meta.dirname, '..');
const standalone = resolve(app, '.next/standalone/apps/web');
if (!existsSync(resolve(standalone, 'server.js'))) {
  console.error('No standalone build found. Run `npm run build` first.');
  process.exit(1);
}
cpSync(resolve(app, '.next/static'), resolve(standalone, '.next/static'), { recursive: true });
if (existsSync(resolve(app, 'public'))) cpSync(resolve(app, 'public'), resolve(standalone, 'public'), { recursive: true });
process.env.PORT ??= '3000';
process.env.HOSTNAME ??= '0.0.0.0';
process.chdir(app);
await import(pathToFileURL(resolve(standalone, 'server.js')).href);

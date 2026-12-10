#!/usr/bin/env node
// Creates `.env` from `.env.example`, replacing every `change_me` secret with a random value.
// Refuses to overwrite an existing .env unless `--force` is given.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, '.env');
if (existsSync(target) && !process.argv.includes('--force')) {
  console.error('.env already exists; pass --force to regenerate (this rotates every secret).');
  process.exit(1);
}

const secrets = {
  JWT_SECRET: randomBytes(48).toString('hex'),
  MASTER_KEY: randomBytes(32).toString('hex'),
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  REDIS_PASSWORD: randomBytes(24).toString('hex'),
  S3_ACCESS_KEY: 'cm' + randomBytes(9).toString('hex'),
  S3_SECRET_KEY: randomBytes(30).toString('hex'),
};

let text = readFileSync(join(root, '.env.example'), 'utf8');
for (const [key, value] of Object.entries(secrets)) {
  text = text.replace(new RegExp(`^${key}=change_me$`, 'm'), `${key}=${value}`);
}
text = text
  .replace(/^DATABASE_URL=.*$/m, `DATABASE_URL=postgresql://cloudmedia:${secrets.POSTGRES_PASSWORD}@127.0.0.1:55432/cloudmedia`)
  .replace(/^REDIS_URL=.*$/m, `REDIS_URL=redis://:${secrets.REDIS_PASSWORD}@127.0.0.1:56379`);

writeFileSync(target, text, { mode: 0o600 });
console.log('Wrote .env with freshly generated secrets.');

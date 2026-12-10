import { BadRequestException } from '@nestjs/common';
import { Algorithm, hash, verify } from '@node-rs/argon2';

// OWASP-recommended Argon2id parameters (19 MiB, 2 iterations, 1 lane).
const OPTIONS = { algorithm: Algorithm.Argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 256;

const COMMON = new Set([
  'password1234',
  'password12345',
  '123456789012',
  'qwertyuiop12',
  'letmein12345',
  'iloveyou1234',
  'administrator',
  'welcome12345',
  'changeme1234',
  'passw0rd1234',
]);

/** Throws a 400 with a human-readable reason when the password is too weak. */
export function assertPasswordStrength(password: unknown, email?: string): asserts password is string {
  if (typeof password !== 'string') throw new BadRequestException('Password is required');
  if (password.length < PASSWORD_MIN_LENGTH) throw new BadRequestException(`Password must be at least ${PASSWORD_MIN_LENGTH} characters`);
  if (password.length > PASSWORD_MAX_LENGTH) throw new BadRequestException(`Password must be at most ${PASSWORD_MAX_LENGTH} characters`);
  if (COMMON.has(password.toLowerCase())) throw new BadRequestException('Password is too common');
  if (new Set(password).size < 5) throw new BadRequestException('Password is too repetitive');
  const local = email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && password.toLowerCase().includes(local)) {
    throw new BadRequestException('Password must not contain your email address');
  }
}

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// Verifying against a real hash when the account does not exist keeps response times uniform.
let dummyHash: Promise<string> | undefined;
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hash('cloudmedia-timing-equaliser', OPTIONS);
  await verifyPassword(await dummyHash, password);
}

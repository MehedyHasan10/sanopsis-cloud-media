'use server';
// Server action that mints a short-lived upload token. Runs on the server with CLOUDMEDIA_API_SECRET;
// the browser only ever receives the token.
import { cookies } from 'next/headers';
import { getCloudMediaClient } from '@cloudmedia/sdk/next';
import type { UploadTokenResponse } from '@cloudmedia/sdk';

const MAX_BYTES = 20 * 1024 * 1024;
const ALLOWED_FORMATS = ['jpg', 'png', 'webp', 'avif', 'gif', 'mp4'];

export async function createUploadToken(input: { filename: string; size: number; type?: string; folder?: string }): Promise<UploadTokenResponse> {
  // 1. Authorise. Replace with your auth (NextAuth/Auth.js, Clerk, your own session…).
  const session = (await cookies()).get('session')?.value;
  if (!session && process.env.NODE_ENV === 'production') throw new Error('Not signed in');

  // 2. Validate what the browser asked for.
  if (!Number.isFinite(input.size) || input.size <= 0 || input.size > MAX_BYTES) throw new Error('File too large');
  const folder = input.folder === 'nextjs-example' ? input.folder : 'nextjs-example';

  // 3. Constrain the token: folder, size and formats are enforced by CloudMedia.
  return getCloudMediaClient().createUploadToken({ folder, maxBytes: MAX_BYTES, allowedFormats: ALLOWED_FORMATS, tags: ['nextjs'], expiresIn: 600 });
}

// POST /api/upload-token → { token, expiresAt, uploadUrl, header }
// Used by <UploadButton> / useUpload({ tokenEndpoint }). Server-only: reads CLOUDMEDIA_* env incl. the secret.
import { cookies } from 'next/headers';
import { createUploadTokenHandler } from '@cloudmedia/sdk/next';

export const runtime = 'nodejs';

export const POST = createUploadTokenHandler({
  // Return false → 401; return an object → constraints for this user (they override `defaults`).
  authorize: async () => {
    const session = (await cookies()).get('session')?.value;
    if (!session && process.env.NODE_ENV === 'production') return false;
    return { folder: 'nextjs-example' };
  },
  defaults: { maxBytes: 20 * 1024 * 1024, allowedFormats: ['jpg', 'png', 'webp', 'avif', 'gif'], tags: ['nextjs'], expiresIn: 600 },
  // The browser may not choose anything else (folder, public id, access …).
  allowClientOptions: [],
  maxBytes: 20 * 1024 * 1024,
});

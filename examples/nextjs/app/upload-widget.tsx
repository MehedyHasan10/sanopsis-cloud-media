'use client';
// Client upload component: gets a token from the server action, uploads straight to CloudMedia
// with XHR progress, then shows the result. Also shows <UploadButton> using the route handler.
import { useState } from 'react';
import { CloudMediaImage, UploadButton, useUpload } from '@cloudmedia/sdk/react';
import type { AssetDto } from '@cloudmedia/sdk';
import { createUploadToken } from './actions';

export function UploadWidget({ folder }: { folder: string }) {
  const [uploaded, setUploaded] = useState<AssetDto[]>([]);
  const { upload, progress, status, error, abort } = useUpload({
    // Option A: server action (no API route needed).
    getToken: (file) => createUploadToken({ filename: file.name, size: file.size, type: file.type, folder }),
    fields: { tags: ['nextjs', 'widget'] },
    onSuccess: (asset) => setUploaded((list) => [asset, ...list]),
  });

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <label>
        Choose an image (server action token):{' '}
        <input
          type="file"
          accept="image/*,video/mp4"
          disabled={status === 'uploading'}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            if (file) void upload(file, { altText: file.name }).catch(() => undefined);
            e.currentTarget.value = '';
          }}
        />
      </label>

      {status === 'uploading' && (
        <div>
          <progress max={1} value={progress} /> {Math.round(progress * 100)}% <button onClick={abort}>Cancel</button>
        </div>
      )}
      {status === 'error' && error && (
        <p role="alert" style={{ color: 'crimson' }}>
          Upload failed: {error.message} {error.requestId ? `(request ${error.requestId})` : ''}
        </p>
      )}

      {/* Option B: drop-in button using the route handler at /api/upload-token (from the provider). */}
      <UploadButton accept="image/*" onUploaded={(asset) => setUploaded((list) => [asset, ...list])}>
        Upload via route handler
      </UploadButton>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {uploaded.map((asset) => (
          <CloudMediaImage key={asset.id} publicId={asset.publicId} width={160} height={160} options={{ crop: 'fill', gravity: 'auto' }} alt={asset.filename} />
        ))}
      </div>
    </div>
  );
}

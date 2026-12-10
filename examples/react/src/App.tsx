// React (no framework) usage of @cloudmedia/sdk/react. Works with any bundler (Vite, webpack, Parcel…):
// render <App /> with react-dom's createRoot — see main.tsx.
import { useState } from 'react';
import {
  CloudMediaImage,
  CloudMediaProvider,
  CloudMediaVideo,
  UploadButton,
  useCloudMediaUrl,
  useUpload,
} from '@cloudmedia/sdk/react';
import type { AssetDto } from '@cloudmedia/sdk';

// Public values only. The token endpoint is YOUR backend (see ../server/token-server.mjs).
const MEDIA_URL = 'https://media.example.com';
const CLOUD_NAME = 'acme';
const TOKEN_ENDPOINT = 'http://localhost:4000/api/upload-token';

function Gallery({ assets }: { assets: AssetDto[] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>
      {assets.map((asset) =>
        asset.category === 'VIDEO' ? (
          // Poster = first frame (so_0,f_jpg); HLS first (Safari/iOS), MP4 fallback.
          <CloudMediaVideo key={asset.id} publicId={asset.publicId} hls muted playsInline width={200} transformation={{ width: 640 }} />
        ) : (
          <CloudMediaImage
            key={asset.id}
            publicId={asset.publicId}
            width={200}
            height={200}
            options={{ crop: 'fill', gravity: 'auto' }}
            alt={asset.altText ?? asset.filename}
            style={{ width: '100%', height: 'auto', borderRadius: 8 }}
          />
        ),
      )}
    </div>
  );
}

function CustomUploader({ onUploaded }: { onUploaded: (asset: AssetDto) => void }) {
  const { upload, progress, status, error, abort, reset } = useUpload({ fields: { tags: ['react-example'] }, onSuccess: onUploaded });
  return (
    <div>
      <input
        type="file"
        accept="image/*,video/*"
        disabled={status === 'uploading'}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          if (file) upload(file).catch(() => undefined);
        }}
      />
      {status === 'uploading' && (
        <>
          <progress max={1} value={progress} /> <button onClick={abort}>Cancel</button>
        </>
      )}
      {status === 'error' && (
        <p role="alert">
          {error?.message} <button onClick={reset}>Dismiss</button>
        </p>
      )}
    </div>
  );
}

function Hero() {
  const url = useCloudMediaUrl();
  return (
    <header
      style={{
        height: 240,
        backgroundSize: 'cover',
        backgroundImage: `url(${url('marketing/hero', { width: 1600, height: 480, crop: 'fill', gravity: 'auto', quality: 'auto', format: 'webp' })})`,
      }}
    />
  );
}

export function App() {
  const [assets, setAssets] = useState<AssetDto[]>([]);
  const add = (asset: AssetDto) => setAssets((list) => [asset, ...list]);
  return (
    <CloudMediaProvider mediaUrl={MEDIA_URL} cloudName={CLOUD_NAME} tokenEndpoint={TOKEN_ENDPOINT}>
      <Hero />
      <h1>CloudMedia React example</h1>
      {/* Drop-in button: picks files, fetches a token, uploads with progress. */}
      <UploadButton accept="image/*" multiple onUploaded={add} renderProgress={(p) => `Uploading ${Math.round(p * 100)}%`}>
        Upload images
      </UploadButton>
      <CustomUploader onUploaded={add} />
      <Gallery assets={assets} />
      <h2>Static image with responsive srcset</h2>
      <CloudMediaImage publicId="products/shoe" width={480} height={320} options={{ crop: 'fill' }} alt="Red shoe" sizes="(max-width: 480px) 100vw, 480px" />
    </CloudMediaProvider>
  );
}

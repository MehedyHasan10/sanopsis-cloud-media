// Server component: lists the latest images with the server-side client and renders them with
// next/image (CloudMedia loader from next.config.ts) and <CloudMediaImage>.
import Image from 'next/image';
import { CloudMediaImage } from '@cloudmedia/sdk/react';
import { getCloudMediaClient, signedMediaUrl } from '@cloudmedia/sdk/next';
import type { AssetDto } from '@cloudmedia/sdk';
import { UploadWidget } from './upload-widget';

export const dynamic = 'force-dynamic';

const FOLDER = 'nextjs-example';

async function latestImages(): Promise<AssetDto[]> {
  try {
    const page = await getCloudMediaClient().assets.list({ folder: FOLDER, category: 'IMAGE', sort: 'createdAt', order: 'desc', pageSize: 12 });
    return page.items;
  } catch (err) {
    console.error('CloudMedia list failed', err);
    return [];
  }
}

export default async function Home() {
  const images = await latestImages();
  const first = images[0];
  // Signed URL for a SIGNED/PRIVATE asset — generated on the server, expires in 10 minutes.
  const signed = first ? await signedMediaUrl(first.publicId, { width: 800, format: 'jpg', expiresIn: 600 }) : null;

  return (
    <main>
      <h1>CloudMedia × Next.js</h1>

      <section>
        <h2>Upload</h2>
        <UploadWidget folder={FOLDER} />
      </section>

      <section>
        <h2>next/image with the CloudMedia loader</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 16 }}>
          {images.map((asset) => (
            <figure key={asset.id} style={{ margin: 0 }}>
              {/* src is the public id; the loader adds w_<width>,c_limit,q_auto,f_auto */}
              <Image src={asset.publicId} alt={asset.altText ?? asset.filename} width={440} height={330} sizes="(max-width: 600px) 100vw, 220px" style={{ width: '100%', height: 'auto' }} />
              <figcaption style={{ fontSize: 12 }}>{asset.publicId}</figcaption>
            </figure>
          ))}
          {images.length === 0 && <p>No images yet — upload one above.</p>}
        </div>
      </section>

      {first && (
        <section>
          <h2>&lt;CloudMediaImage&gt; (srcset + smart crop)</h2>
          <CloudMediaImage publicId={first.publicId} width={600} height={400} options={{ crop: 'fill', gravity: 'auto' }} alt={first.altText ?? 'Latest upload'} />
          <p>
            Signed URL (server-side only): <code style={{ wordBreak: 'break-all' }}>{signed}</code>
          </p>
        </section>
      )}
    </main>
  );
}

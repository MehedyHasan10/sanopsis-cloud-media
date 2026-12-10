// CloudMedia Node.js quick start: upload → list → transformation URL → signed URL → delete.
//
//   cp .env.example .env   # fill in your project credentials
//   npm install && npm run quickstart -- ./photo.jpg
//
import { CloudMedia, CloudMediaApiError } from '@cloudmedia/sdk';

const file = process.argv[2];
if (!file) {
  console.error('usage: node quickstart.mjs <path-to-image>');
  process.exit(1);
}

// Reads CLOUDMEDIA_API_URL, CLOUDMEDIA_MEDIA_URL, CLOUDMEDIA_CLOUD_NAME, CLOUDMEDIA_API_KEY, CLOUDMEDIA_API_SECRET.
const cm = CloudMedia.fromEnv();

try {
  // 1. Upload (files > 32 MiB automatically use resumable multipart sessions).
  const asset = await cm.upload(file, {
    folder: 'examples/node',
    tags: ['example', 'sdk'],
    altText: 'Uploaded by the Node.js example',
    eager: [{ width: 400, height: 400, crop: 'fill', gravity: 'auto' }],
    onProgress: ({ ratio }) => process.stdout.write(`\rupload ${Math.round(ratio * 100)}%`),
  });
  console.log(`\nuploaded ${asset.publicId} (${asset.format}, ${asset.size} bytes, status ${asset.status})`);

  // 2. List the folder (auto-pagination with for await).
  for await (const item of cm.assets.iterate({ folder: 'examples/node', sort: 'createdAt', order: 'desc' })) {
    console.log(` - ${item.publicId}  ${item.width ?? '?'}x${item.height ?? '?'}  tags=${item.tags.join(',')}`);
  }

  // 3. Transformation URL (no network): 600x400 smart crop, auto quality, WebP.
  console.log('thumbnail:', cm.url(asset.publicId, { width: 600, height: 400, crop: 'fill', gravity: 'auto', quality: 'auto', format: 'webp' }));
  console.log('srcset   :', cm.srcset(asset.publicId, { widths: [320, 640, 960], crop: 'fill', aspectRatio: '3:2', format: 'webp' }));

  // 4. Signed URL, valid for 10 minutes (needed for SIGNED / PRIVATE assets).
  await cm.assets.update(asset.id, { access: 'PRIVATE' });
  console.log('signed   :', cm.url(asset.publicId, { width: 800, format: 'jpg', signed: true, expiresIn: 600 }));

  // Render a derivative ahead of time and inspect it.
  const derivative = await cm.assets.transform(asset.id, { width: 1200, format: 'avif' });
  console.log('derivative:', derivative.url, derivative.size, 'bytes', derivative.cached ? '(cached)' : '');

  // 5. Delete (recycle bin), then purge permanently.
  await cm.assets.delete(asset.id);
  await cm.assets.purge(asset.id);
  console.log('deleted', asset.id);
} catch (err) {
  if (err instanceof CloudMediaApiError) {
    console.error(`\nCloudMedia API error ${err.statusCode}: ${err.message} (request ${err.requestId})`, err.details ?? '');
  } else {
    console.error(err);
  }
  process.exitCode = 1;
}

'use client';
// next/image custom loader. Only public values here — this file ships to the browser.
import { createCloudMediaLoader } from '@cloudmedia/sdk/next';

export default createCloudMediaLoader({
  mediaUrl: process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL,
  cloudName: process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME,
  // Optional defaults merged into every image URL, e.g. smart cropping:
  // transformation: { crop: 'fill', gravity: 'auto' },
});

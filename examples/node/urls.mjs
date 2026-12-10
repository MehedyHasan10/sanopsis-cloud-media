// URL building only — runs offline, no credentials needed for unsigned URLs.
//   node urls.mjs
import { CloudMedia, buildTransformation } from '@cloudmedia/sdk';

const cm = new CloudMedia({
  mediaUrl: process.env.CLOUDMEDIA_MEDIA_URL ?? 'https://media.example.com',
  cloudName: process.env.CLOUDMEDIA_CLOUD_NAME ?? 'acme',
  // Signing needs the key + secret; only ever on a server.
  apiKey: process.env.CLOUDMEDIA_API_KEY ?? 'demo_key',
  apiSecret: process.env.CLOUDMEDIA_API_SECRET ?? 'demo_secret',
});

const show = (label, value) => console.log(label.padEnd(14), value);

show('original', cm.url('products/shoe', { format: 'jpg' }));
show('fill 500x300', cm.url('products/shoe', { width: 500, height: 300, crop: 'fill', gravity: 'auto', format: 'webp' }));
show('chain', cm.url('products/shoe', { transformation: [{ width: 1000, crop: 'limit' }, { effect: 'grayscale' }], format: 'jpg' }));
show('watermark', cm.url('products/shoe', { width: 1200, watermark: { publicId: 'brand/logo', gravity: 'south_east', opacity: 60, scale: 15 }, format: 'jpg' }));
show('text', cm.url('banners/sale', { text: { text: 'SALE -50%', size: 72, color: 'white', gravity: 'center' }, format: 'png' }));
show('named', cm.url('products/shoe', { named: 'thumbnail', format: 'webp' }));
show('video poster', cm.url('promo/launch', { category: 'video', transformation: { startOffset: 3, format: 'jpg' }, format: 'jpg' }));
show('HLS', cm.url('promo/launch', { category: 'video', format: 'm3u8' }));
show('pdf page', cm.url('docs/catalog', { category: 'document', page: 2, width: 800, format: 'png' }));
show('signed', cm.url('private/contract', { category: 'document', format: 'pdf', signed: true, expiresIn: 300 }));
show('srcset', cm.srcset('products/shoe', { widths: [320, 640], crop: 'fill', aspectRatio: '1:1', format: 'webp' }));
show('string', buildTransformation({ aspectRatio: '16:9', crop: 'fill', width: 1280, quality: 80, effects: ['sharpen:50'] }));

import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  images: {
    // Every <Image> goes through CloudMedia: resizing, format negotiation (f_auto) and caching
    // happen on the CloudMedia delivery origin instead of the Next.js server.
    loader: 'custom',
    loaderFile: './cloudmedia-loader.ts',
    deviceSizes: [320, 480, 640, 768, 1024, 1280, 1600, 1920],
  },
};

export default nextConfig;

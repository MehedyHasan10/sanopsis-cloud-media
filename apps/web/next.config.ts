import path from 'node:path';
import { loadEnvConfig } from '@next/env';
import type { NextConfig } from 'next';

/**
 * The monorepo keeps one `.env` at the repository root. Next only reads `.env*` files from the
 * app directory, so load the root files explicitly. Variables already present in the process
 * environment (Docker / systemd / CI) always win, so a production image is configured purely
 * at runtime — nothing deployment-specific is inlined into the build.
 */
const monorepoRoot = path.resolve(__dirname, '..', '..');
loadEnvConfig(monorepoRoot, process.env.NODE_ENV !== 'production', { info: () => {}, error: console.error });

/**
 * Static security headers. The Content-Security-Policy is NOT set here on purpose: it must list
 * the API/media origins of the deployment and carry a per-request script nonce, so it is built at
 * request time in `proxy.ts` from the runtime environment (headers() in next.config are frozen at
 * build time, which would bake one deployment's domains into the image).
 */
const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()',
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: monorepoRoot,
  turbopack: { root: monorepoRoot },
  transpilePackages: ['@cloudmedia/shared'],
  poweredByHeader: false,
  reactStrictMode: true,
  images: { unoptimized: true },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;

import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { readRuntimeConfig } from '@/lib/runtime-config';
import { Providers } from './providers';
import './globals.css';

// Configuration (API/media origins, app name, hosts) is read from the environment per request,
// and the CSP nonce is per request, so every route renders dynamically.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { appName } = readRuntimeConfig();
  return {
    title: { default: appName, template: `%s · ${appName}` },
    description: `${appName} — upload, transform, optimize and deliver images, videos, audio and documents.`,
    applicationName: appName,
    robots: { index: false, follow: false },
    icons: { icon: '/icon.svg' },
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#020617' },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const config = readRuntimeConfig();
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh">
        <Providers config={config} nonce={nonce}>
          {children}
        </Providers>
      </body>
    </html>
  );
}

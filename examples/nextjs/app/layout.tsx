import type { ReactNode } from 'react';
import { CloudMediaProvider } from '@cloudmedia/sdk/react';

export const metadata = { title: 'CloudMedia × Next.js' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', margin: '2rem auto', maxWidth: 1100, padding: '0 1rem' }}>
        {/* Public delivery config for the React components; no secrets here. */}
        <CloudMediaProvider
          mediaUrl={process.env.NEXT_PUBLIC_CLOUDMEDIA_MEDIA_URL}
          cloudName={process.env.NEXT_PUBLIC_CLOUDMEDIA_CLOUD_NAME}
          tokenEndpoint="/api/upload-token"
        >
          {children}
        </CloudMediaProvider>
      </body>
    </html>
  );
}

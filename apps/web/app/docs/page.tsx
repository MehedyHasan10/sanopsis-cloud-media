import type { Metadata } from 'next';
import { PublicDocsView } from '@/components/docs/public-docs-view';

export const metadata: Metadata = {
  title: 'Developer Documentation',
  description: 'REST API, uploads, transformations, delivery URLs and webhooks.',
};

export default function DocsPage() {
  return <PublicDocsView />;
}

'use client';

import { cn } from '@/lib/utils';
import { DocsProvider } from './docs-context';
import type { DocsValues } from './docs-values';
import { AssetsSection } from './sections/assets';
import { AuthenticationSection } from './sections/authentication';
import { DeliverySection } from './sections/delivery';
import { ErrorsSection } from './sections/errors';
import { QuickStartSection } from './sections/quick-start';
import { TransformationsSection } from './sections/transformations';
import { UploadingSection } from './sections/uploading';
import { WebhooksSection } from './sections/webhooks';
import { DOCS_TOC, DocsToc, DocsTocMobile } from './toc';

const LAYOUTS = {
  /** Full-width public page: side table of contents from 1024 px. */
  page: { grid: 'lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[15rem_minmax(0,1fr)]', aside: 'hidden lg:block', mobile: 'lg:hidden' },
  /** Inside the dashboard shell (sidebar takes room): side table of contents from 1280 px. */
  shell: { grid: 'xl:grid xl:grid-cols-[13rem_minmax(0,1fr)] xl:gap-10 2xl:grid-cols-[15rem_minmax(0,1fr)]', aside: 'hidden xl:block', mobile: 'xl:hidden' },
} as const;

/**
 * The developer documentation, rendered both publicly (/docs, `<variables>` in examples) and inside
 * the dashboard (/developers, the selected project's values).
 */
export function DocsContent({
  values,
  layout = 'page',
  mobileTocClassName,
}: {
  values: DocsValues;
  layout?: keyof typeof LAYOUTS;
  mobileTocClassName?: string;
}) {
  const classes = LAYOUTS[layout];
  return (
    <DocsProvider value={values}>
      <div className={classes.grid}>
        <aside className={classes.aside}>
          <DocsToc items={DOCS_TOC} className="sticky top-20 max-h-[calc(100dvh-6rem)] overflow-y-auto pb-6" />
        </aside>
        <div className="min-w-0">
          <DocsTocMobile items={DOCS_TOC} className={cn('mb-8', classes.mobile, mobileTocClassName)} />
          <div className="space-y-12">
            <QuickStartSection />
            <AuthenticationSection />
            <UploadingSection />
            <AssetsSection />
            <TransformationsSection />
            <DeliverySection />
            <WebhooksSection />
            <ErrorsSection />
          </div>
        </div>
      </div>
    </DocsProvider>
  );
}

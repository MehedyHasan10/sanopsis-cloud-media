'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { DocsValues } from './docs-values';

const DocsContext = createContext<DocsValues | null>(null);

export function DocsProvider({ value, children }: { value: DocsValues; children: ReactNode }) {
  return <DocsContext.Provider value={value}>{children}</DocsContext.Provider>;
}

/** Values the documentation examples are rendered with (real project values or `<variables>`). */
export function useDocs(): DocsValues {
  const value = useContext(DocsContext);
  if (!value) throw new Error('useDocs must be used inside <DocsProvider>');
  return value;
}

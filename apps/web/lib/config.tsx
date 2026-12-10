'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { configureApi } from '@/lib/api/client';

/**
 * Deployment configuration read from the server environment at request time (see app/layout.tsx)
 * and handed to the browser. Nothing here is inlined at build time, so one image serves any domain.
 */
export interface RuntimeConfig {
  /** Public REST origin, e.g. https://api.cloud.example.com (no trailing slash). */
  apiUrl: string;
  /** Public media delivery origin, e.g. https://media.example.com. */
  mediaUrl: string;
  /** Dashboard origin. */
  webUrl: string;
  appName: string;
  adminHost: string | null;
  docsHost: string | null;
  statusHost: string | null;
}

const ConfigContext = createContext<RuntimeConfig | null>(null);

export function ConfigProvider({ config, children }: { config: RuntimeConfig; children: ReactNode }) {
  // Configure the API singleton synchronously, before any child issues a request.
  useState(() => {
    configureApi({ apiUrl: config.apiUrl });
    return null;
  });
  return <ConfigContext.Provider value={config}>{children}</ConfigContext.Provider>;
}

export function useConfig(): RuntimeConfig {
  const value = useContext(ConfigContext);
  if (!value) throw new Error('useConfig must be used inside <ConfigProvider>');
  return value;
}

/** `${apiUrl}/api/docs` — interactive OpenAPI documentation served by the API. */
export function useApiDocsUrl(): string {
  return `${useConfig().apiUrl}/api/docs`;
}

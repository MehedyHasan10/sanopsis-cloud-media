import type { EnvironmentKind, ProjectDto } from '@cloudmedia/shared';
import type { RuntimeConfig } from '@/lib/config';
import { siteUrl } from '@/components/auth/site-links';

/** Clearly marked variables used in examples when no real value is known (and always for secrets). */
export const PLACEHOLDERS = {
  apiKey: '<api_key>',
  apiSecret: '<api_secret>',
  cloudName: '<cloud_name>',
  projectId: '<project_id>',
  webhookSecret: '<webhook_secret>',
  assetId: '<asset_id>',
  customDomain: '<custom_domain>',
} as const;

/** Every value the documentation examples are rendered with. */
export interface DocsValues {
  appName: string;
  /** Public API origin, e.g. https://api.example.com */
  apiUrl: string;
  /** REST base: `${apiUrl}/api/v1` */
  apiBase: string;
  /** Media delivery origin. */
  mediaUrl: string;
  cloudName: string;
  projectId: string;
  /** Options for `buildDeliveryUrl` (`baseUrl` + optional `cloudName`). */
  delivery: { baseUrl: string; cloudName?: string };
  /** Delivery prefix shown in prose (project delivery base URL or `${mediaUrl}/<cloud_name>`). */
  deliveryBase: string;
  /** Verified custom domain of the selected project, if any. */
  customDomain: string | null;
  /** True when examples use a real project's values. */
  live: boolean;
  project: { name: string; environment: EnvironmentKind; cloudName: string } | null;
  links: {
    apiKeys: string;
    webhooks: string;
    presets: string;
    studio: string;
    apiReference: string;
    openApi: string;
    status: string;
  };
}

function orPlaceholder(value: string, placeholder: string): string {
  return value.trim().replace(/\/+$/, '') || placeholder;
}

/**
 * Builds the example values. `project` is the effective (environment) project selected in the
 * dashboard; without it (public docs) every project-specific value is a `<variable>`.
 */
export function buildDocsValues(config: RuntimeConfig, options: { project?: ProjectDto | null; inApp: boolean }): DocsValues {
  const apiUrl = orPlaceholder(config.apiUrl, '<API_URL>');
  const mediaUrl = orPlaceholder(config.mediaUrl, '<MEDIA_URL>');
  const project = options.project ?? null;
  const dashboard = (path: string) => (options.inApp ? path : siteUrl(config, 'dashboard', path));
  const links = {
    apiKeys: dashboard('/api-keys'),
    webhooks: dashboard('/webhooks'),
    presets: dashboard('/upload-presets'),
    studio: dashboard('/studio'),
    apiReference: `${apiUrl}/api/docs`,
    openApi: `${apiUrl}/api/docs/openapi.json`,
    status: siteUrl(config, 'status'),
  };
  const base = {
    appName: config.appName,
    apiUrl,
    apiBase: `${apiUrl}/api/v1`,
    mediaUrl,
    links,
  };
  if (!project) {
    return {
      ...base,
      cloudName: PLACEHOLDERS.cloudName,
      projectId: PLACEHOLDERS.projectId,
      delivery: { baseUrl: mediaUrl, cloudName: PLACEHOLDERS.cloudName },
      deliveryBase: `${mediaUrl}/${PLACEHOLDERS.cloudName}`,
      customDomain: null,
      live: false,
      project: null,
    };
  }
  // deliveryBaseUrl already contains the cloud name segment (or is the verified custom domain).
  const deliveryBase = project.deliveryBaseUrl.replace(/\/+$/, '');
  return {
    ...base,
    cloudName: project.cloudName,
    projectId: project.id,
    delivery: { baseUrl: deliveryBase },
    deliveryBase,
    customDomain: project.customDomain && project.customDomainVerified ? project.customDomain : null,
    live: true,
    project: { name: project.name, environment: project.environment, cloudName: project.cloudName },
  };
}

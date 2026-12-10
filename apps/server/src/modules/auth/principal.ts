import type { ApiKeyScope } from '@cloudmedia/shared';

export interface UserPrincipal {
  kind: 'user';
  userId: string;
  email: string;
  sessionId: string;
  platformRole: 'USER' | 'SUPER_ADMIN';
  mfaVerified: boolean;
}

export interface ApiKeyPrincipal {
  kind: 'apiKey';
  apiKeyId: string;
  apiKey: string;
  projectId: string;
  organizationId: string;
  scopes: ApiKeyScope[];
}

/** Authorises one upload into one project with constraints, created by POST /upload/presigned. */
export interface UploadTokenPrincipal {
  kind: 'uploadToken';
  projectId: string;
  organizationId: string;
  issuedBy: { userId?: string; apiKeyId?: string };
  constraints: {
    folder?: string;
    publicId?: string;
    access?: 'PUBLIC' | 'SIGNED' | 'PRIVATE';
    tags?: string[];
    maxBytes?: number;
    allowedFormats?: string[];
    preset?: string;
  };
}

export type Principal = UserPrincipal | ApiKeyPrincipal | UploadTokenPrincipal;

export function isUser(p: Principal | undefined): p is UserPrincipal {
  return p?.kind === 'user';
}

export function isSuperAdmin(p: Principal | undefined): boolean {
  return p?.kind === 'user' && p.platformRole === 'SUPER_ADMIN';
}

/** Fields recorded on audit entries and API request logs for the acting principal. */
export function actorOf(p: Principal | undefined): { actorUserId?: string; actorApiKeyId?: string; actorEmail?: string } {
  if (!p) return {};
  if (p.kind === 'user') return { actorUserId: p.userId, actorEmail: p.email };
  if (p.kind === 'apiKey') return { actorApiKeyId: p.apiKeyId };
  return { actorUserId: p.issuedBy.userId, actorApiKeyId: p.issuedBy.apiKeyId };
}

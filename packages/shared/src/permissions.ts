/**
 * Role-based access control matrix. Enforced server-side by ProjectAccessService /
 * OrganizationAccessService; the web app only uses it to hide controls.
 */

export const ORG_ROLES = ['OWNER', 'ADMIN', 'PROJECT_MANAGER', 'DEVELOPER', 'EDITOR', 'VIEWER'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export const ROLE_LABELS: Record<OrgRole, string> = {
  OWNER: 'Organization Owner',
  ADMIN: 'Administrator',
  PROJECT_MANAGER: 'Project Manager',
  DEVELOPER: 'Developer',
  EDITOR: 'Editor',
  VIEWER: 'Viewer',
};

export const PERMISSIONS = [
  'org:read',
  'org:update',
  'org:delete',
  'org:billing',
  'members:read',
  'members:manage',
  'project:create',
  'project:read',
  'project:update',
  'project:delete',
  'project:members',
  'assets:read',
  'assets:write',
  'assets:delete',
  'assets:publish',
  'upload',
  'transform',
  'keys:read',
  'keys:manage',
  'presets:manage',
  'webhooks:manage',
  'analytics:read',
  'audit:read',
  'jobs:read',
  'jobs:manage',
  'ai:use',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = new Set<Permission>(PERMISSIONS);
const without = (...excluded: Permission[]) => new Set(PERMISSIONS.filter((p) => !excluded.includes(p)));

const CONTENT: Permission[] = [
  'org:read',
  'members:read',
  'project:read',
  'assets:read',
  'assets:write',
  'assets:delete',
  'assets:publish',
  'upload',
  'transform',
  'analytics:read',
  'jobs:read',
  'ai:use',
];

export const ROLE_PERMISSIONS: Record<OrgRole, ReadonlySet<Permission>> = {
  OWNER: ALL,
  ADMIN: without('org:delete', 'org:billing'),
  PROJECT_MANAGER: new Set<Permission>([
    ...CONTENT,
    'project:create',
    'project:update',
    'project:members',
    'keys:read',
    'keys:manage',
    'presets:manage',
    'webhooks:manage',
    'audit:read',
    'jobs:manage',
  ]),
  DEVELOPER: new Set<Permission>([...CONTENT, 'keys:read', 'keys:manage', 'presets:manage', 'webhooks:manage', 'jobs:manage']),
  EDITOR: new Set<Permission>(CONTENT),
  VIEWER: new Set<Permission>(['org:read', 'members:read', 'project:read', 'assets:read', 'analytics:read', 'jobs:read']),
};

/** Roles that see every project in the organization, including restricted ones. */
export const ORG_WIDE_ROLES: readonly OrgRole[] = ['OWNER', 'ADMIN'];

export function roleHas(role: OrgRole, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

/** A role may only grant roles at or below its own rank (OWNER is highest). */
export function canAssignRole(actor: OrgRole, target: OrgRole): boolean {
  if (actor === 'OWNER') return true;
  if (target === 'OWNER') return false;
  return ORG_ROLES.indexOf(actor) <= ORG_ROLES.indexOf(target);
}

/** Scopes an API key can carry. Each maps 1:1 to a permission of the same name. */
export const API_KEY_SCOPES = [
  'assets:read',
  'assets:write',
  'assets:delete',
  'assets:publish',
  'upload',
  'transform',
  'analytics:read',
  'jobs:read',
  'ai:use',
  'presets:manage',
  'webhooks:manage',
] as const satisfies readonly Permission[];
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export const DEFAULT_API_KEY_SCOPES: readonly ApiKeyScope[] = [
  'assets:read',
  'assets:write',
  'assets:delete',
  'assets:publish',
  'upload',
  'transform',
  'analytics:read',
  'jobs:read',
];

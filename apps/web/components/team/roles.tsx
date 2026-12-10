import { Crown, Shield } from 'lucide-react';
import { canAssignRole, ORG_ROLES, ROLE_LABELS, type OrgRole, type Permission } from '@cloudmedia/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/** One-line explanation of each organization role (UI copy only; the matrix comes from ROLE_PERMISSIONS). */
export const ROLE_DESCRIPTIONS: Record<OrgRole, string> = {
  OWNER: 'Full control, including billing and deleting the organization.',
  ADMIN: 'Manages members, projects and settings across every project.',
  PROJECT_MANAGER: 'Creates projects and manages their settings, access, keys and webhooks.',
  DEVELOPER: 'Works with media plus API keys, upload presets, webhooks and jobs.',
  EDITOR: 'Uploads, edits, publishes and deletes media.',
  VIEWER: 'Read-only access to media, analytics and jobs.',
};

/** Human-readable labels for the permission matrix. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  'org:read': 'View the organization',
  'org:update': 'Edit organization settings',
  'org:delete': 'Delete the organization',
  'org:billing': 'Manage billing',
  'members:read': 'View members',
  'members:manage': 'Invite, remove and change member roles',
  'project:create': 'Create projects',
  'project:read': 'View projects',
  'project:update': 'Edit project settings',
  'project:delete': 'Delete projects',
  'project:members': 'Manage project access',
  'assets:read': 'View and download media',
  'assets:write': 'Edit media metadata, tags and folders',
  'assets:delete': 'Delete and restore media',
  'assets:publish': 'Change media access and share links',
  upload: 'Upload media',
  transform: 'Create transformations',
  'keys:read': 'View API keys',
  'keys:manage': 'Create and revoke API keys',
  'presets:manage': 'Manage upload presets and named transformations',
  'webhooks:manage': 'Manage webhooks',
  'analytics:read': 'View usage and analytics',
  'audit:read': 'View audit logs',
  'jobs:read': 'View processing jobs',
  'jobs:manage': 'Retry and cancel jobs',
  'ai:use': 'Use AI features',
};

export const PERMISSION_GROUPS: Array<{ label: string; permissions: Permission[] }> = [
  { label: 'Organization', permissions: ['org:read', 'org:update', 'org:delete', 'org:billing'] },
  { label: 'Members', permissions: ['members:read', 'members:manage'] },
  { label: 'Projects', permissions: ['project:read', 'project:create', 'project:update', 'project:delete', 'project:members'] },
  { label: 'Media', permissions: ['assets:read', 'upload', 'assets:write', 'assets:publish', 'assets:delete', 'transform', 'ai:use'] },
  { label: 'Developers', permissions: ['keys:read', 'keys:manage', 'presets:manage', 'webhooks:manage'] },
  { label: 'Monitoring', permissions: ['analytics:read', 'jobs:read', 'jobs:manage', 'audit:read'] },
];

/** Roles the actor may grant (a role can only grant roles at or below its own rank). */
export function assignableRoles(actor: OrgRole | null | undefined, { includeOwner = true }: { includeOwner?: boolean } = {}): OrgRole[] {
  if (!actor) return [];
  return ORG_ROLES.filter((role) => (includeOwner || role !== 'OWNER') && canAssignRole(actor, role));
}

const ROLE_BADGE_CLASS: Record<OrgRole, string> = {
  OWNER: 'border-primary/30 bg-primary/10 text-primary',
  ADMIN: 'border-info/30 bg-info/10 text-info',
  PROJECT_MANAGER: 'border-success/30 bg-success/10 text-success',
  DEVELOPER: '',
  EDITOR: '',
  VIEWER: 'text-muted-foreground',
};

export function RoleBadge({ role, className }: { role: OrgRole; className?: string }) {
  const Icon = role === 'OWNER' ? Crown : role === 'ADMIN' ? Shield : null;
  return (
    <Badge variant="outline" className={cn(ROLE_BADGE_CLASS[role], className)}>
      {Icon ? <Icon aria-hidden /> : null}
      {ROLE_LABELS[role]}
    </Badge>
  );
}

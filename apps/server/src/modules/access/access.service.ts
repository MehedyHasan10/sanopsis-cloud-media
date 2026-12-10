import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ORG_WIDE_ROLES, OrgRole, Permission, ROLE_PERMISSIONS } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import type { Organization, Project } from '../../generated/prisma/client';
import type { Principal } from '../auth/principal';

export interface ProjectAccess {
  project: Project;
  /** Effective role (null for API keys and super admins acting outside a membership). */
  role: OrgRole | null;
  permissions: Permission[];
}

export interface OrganizationAccess {
  organization: Organization;
  role: OrgRole | null;
  permissions: Permission[];
}

const ALL_PERMISSIONS = [...ROLE_PERMISSIONS.OWNER];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The single place where tenant isolation and RBAC are decided. Every project- or
 * organization-scoped operation obtains its project/org through these methods; callers never
 * trust a client-supplied id without them. Missing access is reported as 404 to avoid
 * disclosing the existence of other tenants' resources.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** Project id for the request: implied by API keys/upload tokens, required for users. */
  resolveProjectId(principal: Principal, requested?: string | null): string {
    if (principal.kind === 'apiKey' || principal.kind === 'uploadToken') {
      if (requested && requested !== principal.projectId) throw new NotFoundException('Project not found');
      return principal.projectId;
    }
    if (!requested) throw new BadRequestException('projectId is required (query parameter, body field or X-Project-Id header)');
    if (!UUID.test(requested)) throw new NotFoundException('Project not found');
    return requested;
  }

  async project(principal: Principal, projectId: string, permission: Permission): Promise<ProjectAccess> {
    if (!UUID.test(projectId)) throw new NotFoundException('Project not found');
    const project = await this.prisma.project.findFirst({ where: { id: projectId, deletedAt: null }, include: { organization: { select: { suspendedAt: true, deletedAt: true } } } });
    if (!project || project.organization.deletedAt) throw new NotFoundException('Project not found');
    const { organization, ...plain } = project;
    const suspended = !!project.suspendedAt || !!organization.suspendedAt;

    if (principal.kind === 'apiKey' || principal.kind === 'uploadToken') {
      if (principal.projectId !== projectId) throw new NotFoundException('Project not found');
      if (suspended) throw new ForbiddenException('This project is suspended');
      if (principal.kind === 'uploadToken') {
        if (permission !== 'upload') throw new ForbiddenException('Upload tokens can only upload files');
        return { project: plain, role: null, permissions: ['upload'] };
      }
      if (!(principal.scopes as string[]).includes(permission)) throw new ForbiddenException(`API key is missing the "${permission}" scope`);
      return { project: plain, role: null, permissions: principal.scopes };
    }

    if (principal.platformRole === 'SUPER_ADMIN') {
      return { project: plain, role: 'OWNER', permissions: ALL_PERMISSIONS };
    }
    const role = await this.effectiveProjectRole(principal.userId, plain);
    if (!role) throw new NotFoundException('Project not found');
    const permissions = [...ROLE_PERMISSIONS[role]];
    if (suspended && permission !== 'project:read' && permission !== 'assets:read' && permission !== 'analytics:read') {
      throw new ForbiddenException('This project is suspended');
    }
    if (!ROLE_PERMISSIONS[role].has(permission)) throw new ForbiddenException(`Your role (${role}) does not allow "${permission}"`);
    return { project: plain, role, permissions };
  }

  /** Effective role: owners/admins keep their org role; others use the project override. */
  async effectiveProjectRole(userId: string, project: Pick<Project, 'id' | 'organizationId' | 'visibility'>): Promise<OrgRole | null> {
    const [membership, projectMember] = await Promise.all([
      this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId: project.organizationId, userId } }, select: { role: true } }),
      this.prisma.projectMember.findUnique({ where: { projectId_userId: { projectId: project.id, userId } }, select: { role: true } }),
    ]);
    if (!membership) return null;
    const orgRole = membership.role as OrgRole;
    if (ORG_WIDE_ROLES.includes(orgRole)) return orgRole;
    if (projectMember) return projectMember.role as OrgRole;
    return project.visibility === 'ORGANIZATION' ? orgRole : null;
  }

  async organization(principal: Principal, organizationId: string, permission: Permission): Promise<OrganizationAccess> {
    if (principal.kind !== 'user') throw new ForbiddenException('Organization management requires a dashboard session');
    if (!UUID.test(organizationId)) throw new NotFoundException('Organization not found');
    const organization = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null } });
    if (!organization) throw new NotFoundException('Organization not found');
    if (principal.platformRole === 'SUPER_ADMIN') return { organization, role: 'OWNER', permissions: ALL_PERMISSIONS };
    const membership = await this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId, userId: principal.userId } } });
    if (!membership) throw new NotFoundException('Organization not found');
    const role = membership.role as OrgRole;
    if (organization.suspendedAt && permission !== 'org:read' && permission !== 'members:read') throw new ForbiddenException('This organization is suspended');
    if (!ROLE_PERMISSIONS[role].has(permission)) throw new ForbiddenException(`Your role (${role}) does not allow "${permission}"`);
    return { organization, role, permissions: [...ROLE_PERMISSIONS[role]] };
  }

  /** Ids of every project the principal may read. Used for cross-project lists and dashboards. */
  async readableProjectIds(principal: Principal, organizationId?: string): Promise<string[]> {
    if (principal.kind !== 'user') return [principal.projectId];
    if (principal.platformRole === 'SUPER_ADMIN' && organizationId) {
      return (await this.prisma.project.findMany({ where: { organizationId, deletedAt: null }, select: { id: true } })).map((p) => p.id);
    }
    const memberships = await this.prisma.membership.findMany({ where: { userId: principal.userId, ...(organizationId ? { organizationId } : {}) } });
    if (memberships.length === 0) return [];
    const projects = await this.prisma.project.findMany({
      where: { organizationId: { in: memberships.map((m) => m.organizationId) }, deletedAt: null },
      select: { id: true, organizationId: true, visibility: true, members: { where: { userId: principal.userId }, select: { role: true } } },
    });
    const roleByOrg = new Map(memberships.map((m) => [m.organizationId, m.role as OrgRole]));
    return projects
      .filter((p) => {
        const orgRole = roleByOrg.get(p.organizationId)!;
        return ORG_WIDE_ROLES.includes(orgRole) || p.visibility === 'ORGANIZATION' || p.members.length > 0;
      })
      .map((p) => p.id);
  }
}

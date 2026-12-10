import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { resolveTxt } from 'node:dns/promises';
import { canAssignRole, FORMATS, OrgRole, Permission, ProjectDto, ProjectMemberDto, ROLE_PERMISSIONS } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { RedisService } from '../../common/redis.service';
import { randomToken } from '../../common/crypto';
import { AccessService } from '../access/access.service';
import { OrganizationsService, slugify } from '../organizations/organizations.service';
import type { Principal } from '../auth/principal';
import type { AssetAccess, DuplicatePolicy, EnvironmentKind, Prisma, Project, ProjectVisibility } from '../../generated/prisma/client';

const CLOUD_NAME = /^[a-z0-9][a-z0-9-]{1,62}$/;
/** Path segments the media origin (or Nginx in front of it) uses for its own routes. */
export const RESERVED_CLOUD_NAMES = new Set(['metrics', 'healthz', 'health', 's', 'api', 'admin', 'status', 'docs', 'static', 'assets', 'www', 'media', 'cdn', 'favicon-ico', 'robots-txt']);
const SUPPORTED_EXTENSIONS = new Set(FORMATS.flatMap((f) => [f.format, ...f.extensions]));
const ENV_SUFFIX: Record<EnvironmentKind, string> = { PRODUCTION: '', STAGING: '-staging', DEVELOPMENT: '-dev' };
const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export interface ProjectSettingsInput {
  name?: string;
  description?: string | null;
  visibility?: ProjectVisibility;
  storageQuotaBytes?: number;
  bandwidthQuotaBytes?: number;
  maxFileSizeBytes?: number;
  allowedFormats?: string[];
  defaultAccess?: AssetAccess;
  duplicatePolicy?: DuplicatePolicy;
  strictTransformations?: boolean;
  corsOrigins?: string[];
  cacheMaxAge?: number | null;
  trashRetentionDays?: number;
  derivativeRetentionDays?: number;
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly organizations: OrganizationsService,
    private readonly redis: RedisService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  deliveryBaseUrl(project: Pick<Project, 'cloudName' | 'customDomain' | 'customDomainVerifiedAt'>): string {
    if (project.customDomain && project.customDomainVerifiedAt) {
      const scheme = this.config.MEDIA_URL.startsWith('https') ? 'https' : 'http';
      return `${scheme}://${project.customDomain}`;
    }
    return `${this.config.MEDIA_URL}/${project.cloudName}`;
  }

  async toDto(project: Project, role: OrgRole | null, permissions: Permission[]): Promise<ProjectDto> {
    const rootId = project.parentId ?? project.id;
    const family = await this.prisma.project.findMany({
      where: { OR: [{ id: rootId }, { parentId: rootId }], deletedAt: null },
      select: { id: true, environment: true, cloudName: true },
      orderBy: { createdAt: 'asc' },
    });
    return {
      id: project.id,
      organizationId: project.organizationId,
      parentId: project.parentId,
      environment: project.environment,
      environments: family.map((p) => ({ id: p.id, environment: p.environment, cloudName: p.cloudName })),
      name: project.name,
      slug: project.slug,
      cloudName: project.cloudName,
      description: project.description,
      visibility: project.visibility,
      storageQuotaBytes: Number(project.storageQuotaBytes),
      storageUsedBytes: Number(project.storageUsedBytes),
      bandwidthQuotaBytes: Number(project.bandwidthQuotaBytes),
      maxFileSizeBytes: Number(project.maxFileSizeBytes),
      allowedFormats: project.allowedFormats,
      defaultAccess: project.defaultAccess,
      duplicatePolicy: project.duplicatePolicy,
      strictTransformations: project.strictTransformations,
      corsOrigins: project.corsOrigins,
      customDomain: project.customDomain,
      customDomainVerified: !!project.customDomainVerifiedAt,
      customDomainToken: project.customDomainToken,
      cacheMaxAge: project.cacheMaxAge,
      trashRetentionDays: project.trashRetentionDays,
      derivativeRetentionDays: project.derivativeRetentionDays,
      suspended: !!project.suspendedAt,
      role,
      permissions,
      deliveryBaseUrl: this.deliveryBaseUrl(project),
      createdAt: project.createdAt.toISOString(),
    };
  }

  async list(principal: Principal, organizationId?: string): Promise<ProjectDto[]> {
    const ids = await this.access.readableProjectIds(principal, organizationId);
    if (ids.length === 0) return [];
    const projects = await this.prisma.project.findMany({ where: { id: { in: ids }, deletedAt: null }, orderBy: [{ createdAt: 'asc' }] });
    return Promise.all(
      projects.map(async (p) => {
        if (principal.kind !== 'user') return this.toDto(p, null, principal.kind === 'apiKey' ? principal.scopes : []);
        const role = principal.platformRole === 'SUPER_ADMIN' ? 'OWNER' : await this.access.effectiveProjectRole(principal.userId, p);
        return this.toDto(p, role, role ? [...ROLE_PERMISSIONS[role]] : []);
      }),
    );
  }

  async get(principal: Principal, id: string): Promise<ProjectDto> {
    const { project, role, permissions } = await this.access.project(principal, id, 'project:read');
    return this.toDto(project, role, permissions);
  }

  private async allocateCloudName(base: string): Promise<string> {
    const root = slugify(base, 40);
    for (let i = 0; i < 20; i++) {
      const candidate = i === 0 ? root : `${root.slice(0, 32)}-${Math.random().toString(36).slice(2, 7)}`;
      if (CLOUD_NAME.test(candidate) && !RESERVED_CLOUD_NAMES.has(candidate) && !(await this.prisma.project.findUnique({ where: { cloudName: candidate } }))) return candidate;
    }
    throw new ConflictException('Could not allocate a unique cloud name');
  }

  async create(principal: Principal, input: { organizationId: string; name: string; slug?: string; cloudName?: string; description?: string | null; environments?: EnvironmentKind[] } & ProjectSettingsInput): Promise<ProjectDto> {
    const { organization, role } = await this.access.organization(principal, input.organizationId, 'project:create');
    const name = input.name?.trim();
    if (!name || name.length > 120) throw new BadRequestException('Project name must be 1-120 characters');
    const limits = await this.organizations.effectiveLimits(organization);
    const count = await this.prisma.project.count({ where: { organizationId: organization.id, deletedAt: null, parentId: null } });
    if (count >= limits.maxProjects) throw new ForbiddenException(`This organization can have at most ${limits.maxProjects} projects`);

    const slug = (input.slug ?? slugify(name)).toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) throw new BadRequestException('Slug must be lowercase letters, digits and hyphens');
    if (await this.prisma.project.findFirst({ where: { organizationId: organization.id, slug, environment: 'PRODUCTION', deletedAt: null } })) {
      throw new ConflictException('A project with this slug already exists in the organization');
    }
    let cloudName: string;
    if (input.cloudName) {
      cloudName = input.cloudName.toLowerCase();
      if (!CLOUD_NAME.test(cloudName)) throw new BadRequestException('Cloud name must be 2-63 lowercase letters, digits or hyphens');
      if (RESERVED_CLOUD_NAMES.has(cloudName)) throw new BadRequestException(`"${cloudName}" is a reserved name`);
      if (await this.prisma.project.findUnique({ where: { cloudName } })) throw new ConflictException('This cloud name is already taken');
    } else {
      cloudName = await this.allocateCloudName(slug);
    }

    const defaults = await this.settings.defaults();
    const base = {
      organizationId: organization.id,
      name,
      slug,
      description: input.description?.trim().slice(0, 1000) || null,
      storageQuotaBytes: BigInt(Math.min(input.storageQuotaBytes ?? defaults.storageQuotaBytes, limits.storageQuotaBytes)),
      bandwidthQuotaBytes: BigInt(input.bandwidthQuotaBytes ?? defaults.bandwidthQuotaBytes),
      maxFileSizeBytes: BigInt(Math.min(input.maxFileSizeBytes ?? defaults.maxFileSizeBytes, limits.maxFileSizeBytes, this.config.MAX_UPLOAD_BYTES)),
      createdById: principal.kind === 'user' ? principal.userId : null,
      defaultAccess: defaults.defaultAccess,
      duplicatePolicy: defaults.duplicatePolicy,
      trashRetentionDays: defaults.trashRetentionDays,
      derivativeRetentionDays: defaults.derivativeRetentionDays,
      ...this.validateSettings(input),
    } satisfies Partial<Prisma.ProjectUncheckedCreateInput>;
    const project = await this.prisma.project.create({ data: { ...base, cloudName, environment: 'PRODUCTION' } });
    for (const env of new Set(input.environments ?? [])) {
      if (env === 'PRODUCTION') continue;
      await this.prisma.project.create({ data: { ...base, parentId: project.id, environment: env, cloudName: await this.allocateCloudName(`${cloudName}${ENV_SUFFIX[env]}`) } });
    }
    await this.audit.record({ category: 'DATA', action: 'project.created', organizationId: organization.id, projectId: project.id, targetType: 'project', targetId: project.id, metadata: { name, cloudName } });
    return this.toDto(project, role, role ? [...ROLE_PERMISSIONS[role]] : []);
  }

  async addEnvironment(principal: Principal, id: string, environment: EnvironmentKind): Promise<ProjectDto> {
    const { project } = await this.access.project(principal, id, 'project:update');
    const root = project.parentId ? await this.prisma.project.findUniqueOrThrow({ where: { id: project.parentId } }) : project;
    if (environment === 'PRODUCTION') throw new BadRequestException('Production is the root environment');
    if (await this.prisma.project.findFirst({ where: { parentId: root.id, environment, deletedAt: null } })) throw new ConflictException(`A ${environment.toLowerCase()} environment already exists`);
    const child = await this.prisma.project.create({
      data: {
        organizationId: root.organizationId,
        parentId: root.id,
        environment,
        name: root.name,
        slug: root.slug,
        cloudName: await this.allocateCloudName(`${root.cloudName}${ENV_SUFFIX[environment]}`),
        description: root.description,
        visibility: root.visibility,
        storageQuotaBytes: root.storageQuotaBytes,
        bandwidthQuotaBytes: root.bandwidthQuotaBytes,
        maxFileSizeBytes: root.maxFileSizeBytes,
        allowedFormats: root.allowedFormats,
        defaultAccess: root.defaultAccess,
        duplicatePolicy: root.duplicatePolicy,
        strictTransformations: root.strictTransformations,
        corsOrigins: root.corsOrigins,
        cacheMaxAge: root.cacheMaxAge,
        trashRetentionDays: root.trashRetentionDays,
        derivativeRetentionDays: root.derivativeRetentionDays,
        createdById: principal.kind === 'user' ? principal.userId : null,
      },
    });
    await this.audit.record({ category: 'DATA', action: 'project.environment_created', organizationId: root.organizationId, projectId: child.id, targetType: 'project', targetId: child.id, metadata: { environment } });
    return this.get(principal, child.id);
  }

  private validateSettings(input: ProjectSettingsInput): Partial<Prisma.ProjectUncheckedCreateInput> {
    const data: Partial<Prisma.ProjectUncheckedCreateInput> = {};
    if (input.visibility) data.visibility = input.visibility;
    if (input.defaultAccess) data.defaultAccess = input.defaultAccess;
    if (input.duplicatePolicy) data.duplicatePolicy = input.duplicatePolicy;
    if (input.strictTransformations !== undefined) data.strictTransformations = input.strictTransformations;
    if (input.allowedFormats) {
      const formats = [...new Set(input.allowedFormats.map((f) => f.toLowerCase().replace(/^\./, '')))];
      const unknown = formats.filter((f) => !SUPPORTED_EXTENSIONS.has(f));
      if (unknown.length) throw new BadRequestException(`Unsupported formats: ${unknown.join(', ')}`);
      data.allowedFormats = formats;
    }
    if (input.corsOrigins) {
      const origins = [...new Set(input.corsOrigins.map((o) => o.trim().replace(/\/+$/, '')))].filter(Boolean);
      for (const origin of origins) {
        if (origin !== '*' && !/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(origin)) throw new BadRequestException(`Invalid CORS origin: ${origin}`);
      }
      if (origins.length > 50) throw new BadRequestException('At most 50 CORS origins');
      data.corsOrigins = origins;
    }
    if (input.cacheMaxAge !== undefined) {
      if (input.cacheMaxAge !== null && (input.cacheMaxAge < 0 || input.cacheMaxAge > 31_536_000)) throw new BadRequestException('cacheMaxAge must be 0-31536000 seconds');
      data.cacheMaxAge = input.cacheMaxAge;
    }
    if (input.trashRetentionDays !== undefined) {
      if (input.trashRetentionDays < 1 || input.trashRetentionDays > 365) throw new BadRequestException('trashRetentionDays must be 1-365');
      data.trashRetentionDays = input.trashRetentionDays;
    }
    if (input.derivativeRetentionDays !== undefined) {
      if (input.derivativeRetentionDays < 1 || input.derivativeRetentionDays > 3650) throw new BadRequestException('derivativeRetentionDays must be 1-3650');
      data.derivativeRetentionDays = input.derivativeRetentionDays;
    }
    return data;
  }

  async update(principal: Principal, id: string, input: ProjectSettingsInput): Promise<ProjectDto> {
    const { project, role, permissions } = await this.access.project(principal, id, 'project:update');
    const organization = await this.prisma.organization.findUniqueOrThrow({ where: { id: project.organizationId }, include: { plan: true } });
    const limits = await this.organizations.effectiveLimits(organization);
    const data: Prisma.ProjectUncheckedUpdateInput = this.validateSettings(input);
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name || name.length > 120) throw new BadRequestException('Project name must be 1-120 characters');
      data.name = name;
    }
    if (input.description !== undefined) data.description = input.description?.trim().slice(0, 1000) || null;
    if (input.storageQuotaBytes !== undefined) {
      if (input.storageQuotaBytes < 1024 ** 2 || input.storageQuotaBytes > limits.storageQuotaBytes) {
        throw new BadRequestException(`storageQuotaBytes must be between 1 MiB and the organization limit (${limits.storageQuotaBytes})`);
      }
      data.storageQuotaBytes = BigInt(input.storageQuotaBytes);
    }
    if (input.bandwidthQuotaBytes !== undefined) {
      if (input.bandwidthQuotaBytes < 0) throw new BadRequestException('bandwidthQuotaBytes must be >= 0');
      data.bandwidthQuotaBytes = BigInt(input.bandwidthQuotaBytes);
    }
    if (input.maxFileSizeBytes !== undefined) {
      const max = Math.min(limits.maxFileSizeBytes, this.config.MAX_UPLOAD_BYTES);
      if (input.maxFileSizeBytes < 1024 || input.maxFileSizeBytes > max) throw new BadRequestException(`maxFileSizeBytes must be between 1 KiB and ${max}`);
      data.maxFileSizeBytes = BigInt(input.maxFileSizeBytes);
    }
    const updated = await this.prisma.project.update({ where: { id }, data });
    await this.invalidateDelivery(updated);
    await this.audit.record({ category: 'DATA', action: 'project.updated', organizationId: project.organizationId, projectId: id, targetType: 'project', targetId: id, metadata: { fields: Object.keys(data) } });
    return this.toDto(updated, role, permissions);
  }

  async remove(principal: Principal, id: string): Promise<void> {
    const { project } = await this.access.project(principal, id, 'project:delete');
    const now = new Date();
    await this.prisma.project.updateMany({ where: { OR: [{ id }, { parentId: id }], deletedAt: null }, data: { deletedAt: now } });
    await this.prisma.apiKey.updateMany({ where: { project: { OR: [{ id }, { parentId: id }] }, revokedAt: null }, data: { revokedAt: now } });
    await this.invalidateDelivery(project);
    await this.audit.record({ category: 'DATA', action: 'project.deleted', organizationId: project.organizationId, projectId: id, targetType: 'project', targetId: id });
  }

  /** Invalidates every signed URL issued by the platform for this project. */
  async rotateSigningKey(principal: Principal, id: string): Promise<ProjectDto> {
    const { project, role, permissions } = await this.access.project(principal, id, 'project:update');
    const updated = await this.prisma.project.update({ where: { id }, data: { signingKeyVersion: { increment: 1 } } });
    await this.invalidateDelivery(updated);
    await this.audit.record({ category: 'SECURITY', action: 'project.signing_key_rotated', organizationId: project.organizationId, projectId: id, targetType: 'project', targetId: id });
    return this.toDto(updated, role, permissions);
  }

  private async invalidateDelivery(project: Pick<Project, 'id' | 'cloudName' | 'customDomain'>): Promise<void> {
    await this.redis.client.publish('cm:invalidate', `project:${project.id}`);
    await this.redis.client.del(`cm:dproj:${project.cloudName}`, ...(project.customDomain ? [`cm:dproj:host:${project.customDomain}`] : []));
  }

  // ---------------------------------------------------------------------------------------------
  // Custom domains
  // ---------------------------------------------------------------------------------------------

  async setDomain(principal: Principal, id: string, domainInput: string | null): Promise<ProjectDto> {
    const { project, role, permissions } = await this.access.project(principal, id, 'project:update');
    let data: Prisma.ProjectUpdateInput;
    if (!domainInput) {
      data = { customDomain: null, customDomainToken: null, customDomainVerifiedAt: null };
    } else {
      const domain = domainInput.trim().toLowerCase().replace(/\.$/, '');
      if (!DOMAIN.test(domain)) throw new BadRequestException('Enter a valid domain name such as img.example.com');
      const reserved = [this.config.WEB_URL, this.config.API_URL, this.config.MEDIA_URL].map((u) => new URL(u).hostname);
      if (reserved.includes(domain)) throw new BadRequestException('This domain is reserved by the platform');
      const owner = await this.prisma.project.findUnique({ where: { customDomain: domain } });
      if (owner && owner.id !== id) throw new ConflictException('This domain is already used by another project');
      data = { customDomain: domain, customDomainToken: `cloudmedia-verify=${randomToken(18)}`, customDomainVerifiedAt: null };
    }
    const updated = await this.prisma.project.update({ where: { id }, data });
    await this.invalidateDelivery(project);
    await this.audit.record({ category: 'DATA', action: 'project.domain_changed', organizationId: project.organizationId, projectId: id, targetType: 'project', targetId: id, metadata: { domain: updated.customDomain } });
    return this.toDto(updated, role, permissions);
  }

  /** Checks for TXT `_cloudmedia.<domain>` containing the verification token. */
  async verifyDomain(principal: Principal, id: string): Promise<ProjectDto> {
    const { project, role, permissions } = await this.access.project(principal, id, 'project:update');
    if (!project.customDomain || !project.customDomainToken) throw new BadRequestException('Set a custom domain first');
    let records: string[] = [];
    try {
      records = (await resolveTxt(`_cloudmedia.${project.customDomain}`)).map((r) => r.join(''));
    } catch {
      records = [];
    }
    if (!records.includes(project.customDomainToken)) {
      throw new BadRequestException(`TXT record not found. Create TXT _cloudmedia.${project.customDomain} with value "${project.customDomainToken}" and try again.`);
    }
    const updated = await this.prisma.project.update({ where: { id }, data: { customDomainVerifiedAt: new Date() } });
    await this.invalidateDelivery(updated);
    await this.audit.record({ category: 'DATA', action: 'project.domain_verified', organizationId: project.organizationId, projectId: id, targetType: 'project', targetId: id, metadata: { domain: project.customDomain } });
    return this.toDto(updated, role, permissions);
  }

  // ---------------------------------------------------------------------------------------------
  // Project members (per-project role overrides)
  // ---------------------------------------------------------------------------------------------

  async members(principal: Principal, id: string): Promise<ProjectMemberDto[]> {
    await this.access.project(principal, id, 'project:read');
    const rows = await this.prisma.projectMember.findMany({ where: { projectId: id }, include: { user: true }, orderBy: { createdAt: 'asc' } });
    return rows.map((m) => ({ id: m.id, userId: m.userId, email: m.user.email, name: m.user.name, role: m.role as OrgRole, createdAt: m.createdAt.toISOString() }));
  }

  async setMember(principal: Principal, id: string, userId: string, role: OrgRole): Promise<ProjectMemberDto[]> {
    const { project, role: actorRole } = await this.access.project(principal, id, 'project:members');
    if (role === 'OWNER' || (actorRole && !canAssignRole(actorRole, role))) throw new ForbiddenException('You cannot assign this role');
    const membership = await this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId: project.organizationId, userId } } });
    if (!membership) throw new BadRequestException('The user must be a member of the organization first');
    await this.prisma.projectMember.upsert({ where: { projectId_userId: { projectId: id, userId } }, create: { projectId: id, userId, role }, update: { role } });
    await this.audit.record({ category: 'SECURITY', action: 'project.member_set', organizationId: project.organizationId, projectId: id, targetType: 'user', targetId: userId, metadata: { role } });
    return this.members(principal, id);
  }

  async removeMember(principal: Principal, id: string, userId: string): Promise<void> {
    const { project } = await this.access.project(principal, id, 'project:members');
    const result = await this.prisma.projectMember.deleteMany({ where: { projectId: id, userId } });
    if (result.count === 0) throw new NotFoundException('Member not found');
    await this.audit.record({ category: 'SECURITY', action: 'project.member_removed', organizationId: project.organizationId, projectId: id, targetType: 'user', targetId: userId });
  }
}

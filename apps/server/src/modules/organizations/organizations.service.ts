import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { canAssignRole, InvitationDto, MemberDto, OrganizationDto, OrgRole, ROLE_LABELS, ROLE_PERMISSIONS } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { randomToken, sha256 } from '../../common/crypto';
import { AccessService } from '../access/access.service';
import { MailService } from '../notifications/mail.service';
import type { Principal, UserPrincipal } from '../auth/principal';
import type { Organization, Plan, User } from '../../generated/prisma/client';

export function slugify(value: string, max = 48): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max) || 'workspace'
  );
}

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly mail: MailService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async uniqueSlug(base: string): Promise<string> {
    const root = slugify(base);
    for (let i = 0; i < 20; i++) {
      const candidate = i === 0 ? root : `${root.slice(0, 40)}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)}`;
      if (SLUG_PATTERN.test(candidate) && !(await this.prisma.organization.findUnique({ where: { slug: candidate } }))) return candidate;
    }
    throw new ConflictException('Could not allocate a unique slug');
  }

  private async defaultPlan(): Promise<Plan | null> {
    return this.prisma.plan.findFirst({ where: { isDefault: true, active: true } });
  }

  async effectiveLimits(org: Organization & { plan?: Plan | null }) {
    const defaults = await this.settings.defaults();
    const plan = org.plan ?? (org.planId ? await this.prisma.plan.findUnique({ where: { id: org.planId } }) : null);
    return {
      storageQuotaBytes: Number(org.storageQuotaBytes ?? plan?.storageQuotaBytes ?? defaults.storageQuotaBytes * 4),
      bandwidthQuotaBytes: Number(org.bandwidthQuotaBytes ?? plan?.bandwidthQuotaBytes ?? defaults.bandwidthQuotaBytes),
      maxProjects: org.maxProjects ?? plan?.maxProjects ?? defaults.maxProjects,
      maxMembers: plan?.maxMembers ?? 100,
      maxFileSizeBytes: Number(plan?.maxFileSizeBytes ?? defaults.maxFileSizeBytes),
    };
  }

  /** Every new account gets a workspace it owns so it can create projects immediately. */
  async createPersonalOrganization(user: User): Promise<Organization> {
    const plan = await this.defaultPlan();
    const name = `${user.name ?? user.email.split('@')[0]}'s Workspace`.slice(0, 120);
    return this.prisma.organization.create({
      data: { name, slug: await this.uniqueSlug(user.email.split('@')[0]!), planId: plan?.id, memberships: { create: { userId: user.id, role: 'OWNER' } } },
    });
  }

  async toDto(org: Organization & { plan?: Plan | null }, role: OrgRole | null): Promise<OrganizationDto> {
    const [projectCount, memberCount, limits] = await Promise.all([
      this.prisma.project.count({ where: { organizationId: org.id, deletedAt: null, parentId: null } }),
      this.prisma.membership.count({ where: { organizationId: org.id } }),
      this.effectiveLimits(org),
    ]);
    const plan = org.plan ?? (org.planId ? await this.prisma.plan.findUnique({ where: { id: org.planId } }) : null);
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      role,
      permissions: role ? [...ROLE_PERMISSIONS[role]] : [],
      plan: plan ? { code: plan.code, name: plan.name } : null,
      storageQuotaBytes: limits.storageQuotaBytes,
      bandwidthQuotaBytes: limits.bandwidthQuotaBytes,
      maxProjects: limits.maxProjects,
      projectCount,
      memberCount,
      suspended: !!org.suspendedAt,
      createdAt: org.createdAt.toISOString(),
    };
  }

  async list(user: UserPrincipal): Promise<OrganizationDto[]> {
    const memberships = await this.prisma.membership.findMany({
      where: { userId: user.userId, organization: { deletedAt: null } },
      include: { organization: { include: { plan: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(memberships.map((m) => this.toDto(m.organization, m.role as OrgRole)));
  }

  async get(principal: Principal, id: string): Promise<OrganizationDto> {
    const { organization, role } = await this.access.organization(principal, id, 'org:read');
    return this.toDto(organization, role);
  }

  async create(user: UserPrincipal, input: { name: string; slug?: string }): Promise<OrganizationDto> {
    const name = input.name?.trim();
    if (!name || name.length > 120) throw new BadRequestException('Name must be 1-120 characters');
    const owned = await this.prisma.membership.count({ where: { userId: user.userId, role: 'OWNER', organization: { deletedAt: null } } });
    if (owned >= 20 && user.platformRole !== 'SUPER_ADMIN') throw new ForbiddenException('You can own at most 20 organizations');
    let slug: string;
    if (input.slug) {
      slug = input.slug.toLowerCase();
      if (!SLUG_PATTERN.test(slug)) throw new BadRequestException('Slug must be 3-64 lowercase letters, digits or hyphens');
      if (await this.prisma.organization.findUnique({ where: { slug } })) throw new ConflictException('This slug is already taken');
    } else {
      slug = await this.uniqueSlug(name);
    }
    const plan = await this.defaultPlan();
    const org = await this.prisma.organization.create({
      data: { name, slug, planId: plan?.id, memberships: { create: { userId: user.userId, role: 'OWNER' } } },
      include: { plan: true },
    });
    await this.audit.record({ category: 'DATA', action: 'organization.created', organizationId: org.id, targetType: 'organization', targetId: org.id });
    return this.toDto(org, 'OWNER');
  }

  async update(principal: Principal, id: string, input: { name?: string; billingEmail?: string | null }): Promise<OrganizationDto> {
    const { role } = await this.access.organization(principal, id, 'org:update');
    const data: { name?: string; billingEmail?: string | null } = {};
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name || name.length > 120) throw new BadRequestException('Name must be 1-120 characters');
      data.name = name;
    }
    if (input.billingEmail !== undefined) data.billingEmail = input.billingEmail?.trim().toLowerCase() || null;
    const org = await this.prisma.organization.update({ where: { id }, data, include: { plan: true } });
    await this.audit.record({ category: 'DATA', action: 'organization.updated', organizationId: id, targetType: 'organization', targetId: id, metadata: data });
    return this.toDto(org, role);
  }

  async remove(principal: Principal, id: string): Promise<void> {
    await this.access.organization(principal, id, 'org:delete');
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.project.updateMany({ where: { organizationId: id, deletedAt: null }, data: { deletedAt: now } }),
      this.prisma.organization.update({ where: { id }, data: { deletedAt: now } }),
    ]);
    await this.audit.record({ category: 'DATA', action: 'organization.deleted', organizationId: id, targetType: 'organization', targetId: id });
  }

  // ---------------------------------------------------------------------------------------------
  // Members
  // ---------------------------------------------------------------------------------------------

  async members(principal: Principal, id: string): Promise<MemberDto[]> {
    await this.access.organization(principal, id, 'members:read');
    const rows = await this.prisma.membership.findMany({ where: { organizationId: id }, include: { user: true }, orderBy: { createdAt: 'asc' } });
    return rows.map((m) => ({
      id: m.id,
      userId: m.userId,
      email: m.user.email,
      name: m.user.name,
      role: m.role as OrgRole,
      twoFactorEnabled: !!m.user.twoFactorEnabledAt,
      lastLoginAt: m.user.lastLoginAt?.toISOString() ?? null,
      joinedAt: m.createdAt.toISOString(),
    }));
  }

  async updateMember(principal: Principal, id: string, memberId: string, role: OrgRole): Promise<MemberDto[]> {
    const { role: actorRole } = await this.access.organization(principal, id, 'members:manage');
    const member = await this.prisma.membership.findFirst({ where: { id: memberId, organizationId: id } });
    if (!member) throw new NotFoundException('Member not found');
    if (!actorRole || !canAssignRole(actorRole, role) || !canAssignRole(actorRole, member.role as OrgRole)) {
      throw new ForbiddenException('You cannot assign or change this role');
    }
    if (member.role === 'OWNER' && role !== 'OWNER') await this.assertAnotherOwner(id, member.userId);
    await this.prisma.membership.update({ where: { id: memberId }, data: { role } });
    await this.audit.record({ category: 'SECURITY', action: 'member.role_changed', organizationId: id, targetType: 'user', targetId: member.userId, metadata: { from: member.role, to: role } });
    return this.members(principal, id);
  }

  async removeMember(principal: Principal, id: string, memberId: string): Promise<void> {
    const member = await this.prisma.membership.findFirst({ where: { id: memberId, organizationId: id } });
    if (!member) throw new NotFoundException('Member not found');
    const leavingSelf = principal.kind === 'user' && principal.userId === member.userId;
    if (leavingSelf) await this.access.organization(principal, id, 'org:read');
    else {
      const { role } = await this.access.organization(principal, id, 'members:manage');
      if (!role || !canAssignRole(role, member.role as OrgRole)) throw new ForbiddenException('You cannot remove this member');
    }
    if (member.role === 'OWNER') await this.assertAnotherOwner(id, member.userId);
    await this.prisma.$transaction([
      this.prisma.projectMember.deleteMany({ where: { userId: member.userId, project: { organizationId: id } } }),
      this.prisma.membership.delete({ where: { id: memberId } }),
    ]);
    await this.audit.record({ category: 'SECURITY', action: leavingSelf ? 'member.left' : 'member.removed', organizationId: id, targetType: 'user', targetId: member.userId });
  }

  private async assertAnotherOwner(organizationId: string, userId: string): Promise<void> {
    const owners = await this.prisma.membership.count({ where: { organizationId, role: 'OWNER', userId: { not: userId } } });
    if (owners === 0) throw new BadRequestException('An organization must keep at least one owner');
  }

  // ---------------------------------------------------------------------------------------------
  // Invitations
  // ---------------------------------------------------------------------------------------------

  async invitations(principal: Principal, id: string): Promise<InvitationDto[]> {
    await this.access.organization(principal, id, 'members:manage');
    const rows = await this.prisma.invitation.findMany({ where: { organizationId: id }, orderBy: { createdAt: 'desc' }, take: 200 });
    return rows.map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role as OrgRole,
      expiresAt: i.expiresAt.toISOString(),
      acceptedAt: i.acceptedAt?.toISOString() ?? null,
      revokedAt: i.revokedAt?.toISOString() ?? null,
      createdAt: i.createdAt.toISOString(),
    }));
  }

  async invite(principal: Principal, id: string, emailInput: string, role: OrgRole): Promise<InvitationDto> {
    const { organization, role: actorRole } = await this.access.organization(principal, id, 'members:manage');
    if (!actorRole || !canAssignRole(actorRole, role)) throw new ForbiddenException('You cannot invite members with this role');
    const email = emailInput.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('A valid email address is required');
    const existingUser = await this.prisma.user.findUnique({ where: { email } });
    if (existingUser && (await this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId: id, userId: existingUser.id } } }))) {
      throw new ConflictException('This user is already a member');
    }
    const limits = await this.effectiveLimits(organization);
    if ((await this.prisma.membership.count({ where: { organizationId: id } })) >= limits.maxMembers) throw new ForbiddenException('Member limit reached for this organization');
    const token = randomToken(32);
    await this.prisma.invitation.updateMany({ where: { organizationId: id, email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    const invitation = await this.prisma.invitation.create({
      data: { organizationId: id, email, role, tokenHash: sha256(token), invitedById: principal.kind === 'user' ? principal.userId : null, expiresAt: new Date(Date.now() + 7 * 86_400_000) },
    });
    const inviter = principal.kind === 'user' ? principal.email : 'An administrator';
    await this.mail.send(email, { template: 'invitation', vars: { organization: organization.name, inviter, role: ROLE_LABELS[role], link: this.mail.link('/invite', { token }) } });
    await this.audit.record({ category: 'SECURITY', action: 'member.invited', organizationId: id, targetType: 'invitation', targetId: invitation.id, metadata: { email, role } });
    return (await this.invitations(principal, id)).find((i) => i.id === invitation.id)!;
  }

  async revokeInvitation(principal: Principal, id: string, invitationId: string): Promise<void> {
    await this.access.organization(principal, id, 'members:manage');
    const result = await this.prisma.invitation.updateMany({ where: { id: invitationId, organizationId: id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    if (result.count === 0) throw new NotFoundException('Invitation not found');
    await this.audit.record({ category: 'SECURITY', action: 'member.invitation_revoked', organizationId: id, targetType: 'invitation', targetId: invitationId });
  }

  async previewInvitation(token: string): Promise<{ organization: string; email: string; role: OrgRole; expiresAt: string }> {
    const invitation = await this.prisma.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { organization: true } });
    if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt < new Date() || invitation.organization.deletedAt) {
      throw new NotFoundException('This invitation is invalid or has expired');
    }
    return { organization: invitation.organization.name, email: invitation.email, role: invitation.role as OrgRole, expiresAt: invitation.expiresAt.toISOString() };
  }

  async acceptInvitation(user: UserPrincipal, token: string): Promise<OrganizationDto> {
    const invitation = await this.prisma.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { organization: { include: { plan: true } } } });
    if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt < new Date() || invitation.organization.deletedAt) {
      throw new NotFoundException('This invitation is invalid or has expired');
    }
    if (invitation.email !== user.email.toLowerCase()) throw new ForbiddenException(`This invitation was sent to ${invitation.email}. Sign in with that account to accept it.`);
    await this.prisma.$transaction([
      this.prisma.membership.upsert({
        where: { organizationId_userId: { organizationId: invitation.organizationId, userId: user.userId } },
        create: { organizationId: invitation.organizationId, userId: user.userId, role: invitation.role },
        update: {},
      }),
      this.prisma.invitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } }),
    ]);
    await this.audit.record({ category: 'SECURITY', action: 'member.joined', organizationId: invitation.organizationId, targetType: 'user', targetId: user.userId, metadata: { role: invitation.role } });
    return this.toDto(invitation.organization, invitation.role as OrgRole);
  }
}

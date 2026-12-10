import { BadRequestException, Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { ORG_WIDE_ROLES, OrgRole } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { PageQuery } from '../../common/pagination';
import { CurrentPrincipal, CurrentUser, Public, UserOnly } from '../auth/decorators';
import { isSuperAdmin, Principal, UserPrincipal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import { AssetPresenter } from '../assets/asset-presenter';
import { SystemService } from './system.service';
import { toAuditDto } from './audit-mapper';
import type { Prisma } from '../../generated/prisma/client';

class SearchQuery {
  @ApiPropertyOptional({ example: 'banner' }) @IsString() @MaxLength(200) q!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional({ example: 8 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) limit?: number;
}

class NotificationQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @Transform(({ value }) => (value === undefined ? undefined : value === 'true' || value === true)) @IsBoolean() unread?: boolean;
}

class ReadDto {
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() all?: boolean;
}

class AuditQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ enum: ['AUTH', 'SECURITY', 'DATA', 'ADMIN', 'SYSTEM'] }) @IsOptional() @IsIn(['AUTH', 'SECURITY', 'DATA', 'ADMIN', 'SYSTEM']) category?: 'AUTH' | 'SECURITY' | 'DATA' | 'ADMIN' | 'SYSTEM';
  @ApiPropertyOptional({ example: 'asset.deleted' }) @IsOptional() @IsString() @MaxLength(100) action?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() actorId?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
}

@ApiTags('System')
@Controller()
export class SystemController {
  constructor(
    private readonly system: SystemService,
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly presenter: AssetPresenter,
  ) {}

  @Public()
  @Get('system/status')
  @ApiOperation({ summary: 'Public platform status (components, maintenance, capabilities)' })
  status() {
    return this.system.status();
  }

  @ApiBearerAuth()
  @UserOnly()
  @Get('system/metrics')
  @ApiOperation({ summary: 'Host CPU/RAM/disk/network, processes, queues (host data for org owners/admins and super admins)' })
  async metrics(@CurrentUser() user: UserPrincipal) {
    const canSeeHost = isSuperAdmin(user) || (await this.prisma.membership.count({ where: { userId: user.userId, role: { in: [...ORG_WIDE_ROLES] as OrgRole[] } } })) > 0;
    return this.system.metrics(canSeeHost);
  }

  @ApiBearerAuth()
  @Get('search')
  @ApiOperation({ summary: 'Search projects, folders and assets across accessible projects' })
  async search(@CurrentPrincipal() principal: Principal, @Query() query: SearchQuery) {
    const q = query.q.trim();
    const limit = query.limit ?? 8;
    if (q.length < 1) throw new BadRequestException('q is required');
    const projectIds = await this.access.readableProjectIds(principal, query.organizationId);
    const contains = { contains: q, mode: 'insensitive' as const };
    const [projects, folders, assets] = await Promise.all([
      this.prisma.project.findMany({ where: { id: { in: projectIds }, OR: [{ name: contains }, { cloudName: contains }, { slug: contains }] }, take: limit, orderBy: { name: 'asc' } }),
      this.prisma.folder.findMany({ where: { projectId: { in: projectIds }, path: contains }, take: limit, orderBy: { path: 'asc' } }),
      this.prisma.asset.findMany({
        where: { projectId: { in: projectIds }, deletedAt: null, OR: [{ filename: contains }, { publicId: contains }, { title: contains }, { tags: { has: q.toLowerCase() } }] },
        include: { project: true, folder: { select: { path: true } } },
        take: limit,
        orderBy: { updatedAt: 'desc' },
      }),
    ]);
    return {
      query: q,
      projects: projects.map((p) => ({ id: p.id, name: p.name, cloudName: p.cloudName, organizationId: p.organizationId, environment: p.environment, parentId: p.parentId })),
      folders: folders.map((f) => ({ id: f.id, projectId: f.projectId, name: f.name, path: f.path })),
      assets: assets.map((a) => ({ id: a.id, projectId: a.projectId, publicId: a.publicId, filename: a.filename, category: a.category, format: a.format, size: Number(a.size), thumbnailUrl: this.presenter.thumbnailUrl(a.project, a), folderPath: a.folder?.path ?? null })),
    };
  }

  // ---- Notifications -------------------------------------------------------------------------

  @ApiBearerAuth()
  @UserOnly()
  @Get('notifications')
  async notifications(@CurrentUser() user: UserPrincipal, @Query() query: NotificationQuery) {
    const where: Prisma.NotificationWhereInput = { userId: user.userId, ...(query.unread ? { readAt: null } : {}) };
    const [rows, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId: user.userId, readAt: null } }),
    ]);
    return {
      items: rows.map((n) => ({ id: n.id, type: n.type, severity: n.severity as 'info', title: n.title, body: n.body, link: n.link, readAt: n.readAt?.toISOString() ?? null, createdAt: n.createdAt.toISOString() })),
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
      unreadCount,
    };
  }

  @ApiBearerAuth()
  @UserOnly()
  @Post('notifications/read')
  @HttpCode(200)
  async markRead(@CurrentUser() user: UserPrincipal, @Body() body: ReadDto) {
    if (!body.all && !body.ids?.length) throw new BadRequestException('Provide ids or all: true');
    const result = await this.prisma.notification.updateMany({ where: { userId: user.userId, readAt: null, ...(body.all ? {} : { id: { in: body.ids } }) }, data: { readAt: new Date() } });
    return { updated: result.count, unreadCount: await this.prisma.notification.count({ where: { userId: user.userId, readAt: null } }) };
  }

  // ---- Audit logs ----------------------------------------------------------------------------

  @ApiBearerAuth()
  @UserOnly()
  @Get('audit-logs')
  @ApiOperation({ summary: 'Activity log for an organization or project (requires audit:read)' })
  async audit(@CurrentPrincipal() principal: Principal, @Query() query: AuditQuery) {
    const where: Prisma.AuditLogWhereInput = {};
    if (query.projectId) {
      await this.access.project(principal, query.projectId, 'audit:read');
      where.projectId = query.projectId;
    } else if (query.organizationId) {
      await this.access.organization(principal, query.organizationId, 'audit:read');
      const projectIds = (await this.prisma.project.findMany({ where: { organizationId: query.organizationId }, select: { id: true } })).map((p) => p.id);
      where.OR = [{ organizationId: query.organizationId }, { projectId: { in: projectIds } }];
    } else if (!isSuperAdmin(principal)) {
      // Without a scope: the caller's own actions.
      where.actorUserId = principal.kind === 'user' ? principal.userId : '00000000-0000-0000-0000-000000000000';
    }
    if (query.category) where.category = query.category;
    if (query.action) where.action = { contains: query.action };
    if (query.actorId) where.actorUserId = query.actorId;
    if (query.from || query.to) where.createdAt = { ...(query.from ? { gte: new Date(query.from) } : {}), ...(query.to ? { lte: new Date(query.to) } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items: rows.map(toAuditDto), total, page: query.page, pageSize: query.pageSize, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) };
  }
}

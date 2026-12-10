import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { PageQuery } from '../../common/pagination';
import { CurrentUser, SuperAdminOnly, UserOnly } from '../auth/decorators';
import type { UserPrincipal } from '../auth/principal';
import { AdminService } from './admin.service';

const bool = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : value === true || value === 'true');

class UsersQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional({ enum: ['USER', 'SUPER_ADMIN'] }) @IsOptional() @IsIn(['USER', 'SUPER_ADMIN']) platformRole?: 'USER' | 'SUPER_ADMIN';
  @ApiPropertyOptional() @IsOptional() @Transform(bool) @IsBoolean() suspended?: boolean;
}

class UserPatch {
  @ApiPropertyOptional({ enum: ['USER', 'SUPER_ADMIN'] }) @IsOptional() @IsIn(['USER', 'SUPER_ADMIN']) platformRole?: 'USER' | 'SUPER_ADMIN';
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suspended?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

class OrgsQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(bool) @IsBoolean() suspended?: boolean;
}

const nullableInt = () => (target: object, key: string) => {
  IsOptional()(target, key);
  ValidateIf((_, v) => v !== null)(target, key);
  IsInt()(target, key);
  Min(0)(target, key);
};

class OrgPatch {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suspended?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() planId?: string | null;
  @ApiPropertyOptional({ nullable: true }) @nullableInt() storageQuotaBytes?: number | null;
  @ApiPropertyOptional({ nullable: true }) @nullableInt() bandwidthQuotaBytes?: number | null;
  @ApiPropertyOptional({ nullable: true }) @nullableInt() maxProjects?: number | null;
}

class ProjectsQuery extends OrgsQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
}

class ProjectPatch {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() suspended?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) storageQuotaBytes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) bandwidthQuotaBytes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1024) maxFileSizeBytes?: number;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) @Max(100_000) apiRateLimitPerMinute?: number | null;
}

class AssetsQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT', 'ARCHIVE']) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['UPLOADING', 'SCANNING', 'READY', 'QUARANTINED', 'FAILED']) status?: string;
}

class SettingBody {
  @ApiProperty({ type: Object }) @IsObject() value!: Record<string, unknown>;
}

class EmailTestBody {
  @ApiProperty() @IsEmail() to!: string;
}

class QueueJobsQuery extends PageQuery {
  @ApiPropertyOptional({ enum: ['waiting', 'active', 'completed', 'failed', 'delayed', 'paused'] }) @IsOptional() @IsIn(['waiting', 'active', 'completed', 'failed', 'delayed', 'paused']) state?: string;
}

class SystemLogsQuery {
  @ApiPropertyOptional({ enum: ['warn', 'error', 'fatal'] }) @IsOptional() @IsIn(['debug', 'info', 'warn', 'error', 'fatal']) level?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) cursor?: string;
  @ApiPropertyOptional({ example: 100 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) limit?: number;
}

class AuditQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsIn(['AUTH', 'SECURITY', 'DATA', 'ADMIN', 'SYSTEM']) category?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) action?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
}

class BackupBody {
  @ApiProperty({ enum: ['DATABASE', 'ASSETS', 'FULL'] }) @IsIn(['DATABASE', 'ASSETS', 'FULL']) kind!: 'DATABASE' | 'ASSETS' | 'FULL';
}

class RestoreBody {
  @ApiProperty({ description: 'Must equal the backup id' }) @IsString() confirm!: string;
  @ApiPropertyOptional({ enum: ['DATABASE', 'ASSETS', 'FULL'] }) @IsOptional() @IsIn(['DATABASE', 'ASSETS', 'FULL']) scope?: string;
}

@ApiTags('Admin')
@ApiBearerAuth()
@UserOnly()
@SuperAdminOnly()
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('users')
  users(@Query() q: UsersQuery) {
    return this.admin.users(q);
  }

  @Patch('users/:id')
  @ApiOperation({ summary: 'Suspend/unsuspend or change platform role (signs the user out)' })
  updateUser(@CurrentUser() admin: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UserPatch) {
    return this.admin.updateUser(admin, id, body);
  }

  @Post('users/:id/reset-2fa')
  @HttpCode(204)
  async reset2fa(@Param('id', ParseUUIDPipe) id: string) {
    await this.admin.resetTwoFactor(id);
  }

  @Delete('users/:id')
  @HttpCode(204)
  async deleteUser(@CurrentUser() admin: UserPrincipal, @Param('id', ParseUUIDPipe) id: string) {
    await this.admin.deleteUser(admin, id);
  }

  @Get('organizations')
  organizations(@Query() q: OrgsQuery) {
    return this.admin.organizationsList(q);
  }

  @Patch('organizations/:id')
  @ApiOperation({ summary: 'Suspend, change plan or override quotas (null = inherit from plan)' })
  updateOrganization(@Param('id', ParseUUIDPipe) id: string, @Body() body: OrgPatch) {
    return this.admin.updateOrganization(id, body);
  }

  @Get('projects')
  projects(@Query() q: ProjectsQuery) {
    return this.admin.projectsList(q);
  }

  @Patch('projects/:id')
  updateProject(@Param('id', ParseUUIDPipe) id: string, @Body() body: ProjectPatch) {
    return this.admin.updateProject(id, body);
  }

  @Get('assets')
  assets(@Query() q: AssetsQuery) {
    return this.admin.assetsList(q);
  }

  @Delete('assets/:id')
  @HttpCode(204)
  async purgeAsset(@Param('id', ParseUUIDPipe) id: string) {
    await this.admin.purgeAsset(id);
  }

  @Get('plans')
  plans() {
    return this.admin.plans();
  }

  @Post('plans')
  createPlan(@Body() body: Record<string, unknown>) {
    return this.admin.savePlan(null, body);
  }

  @Patch('plans/:id')
  updatePlan(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>) {
    return this.admin.savePlan(id, body);
  }

  @Delete('plans/:id')
  @HttpCode(204)
  async deletePlan(@Param('id', ParseUUIDPipe) id: string) {
    await this.admin.deletePlan(id);
  }

  @Get('settings/:key')
  @ApiOperation({ summary: 'maintenance | registration | features | formats | defaults | email | storage | backup' })
  getSetting(@Param('key') key: string) {
    return this.admin.getSetting(key);
  }

  @Put('settings/:key')
  putSetting(@CurrentUser() admin: UserPrincipal, @Param('key') key: string, @Body() body: SettingBody) {
    return this.admin.putSetting(admin, key, body.value);
  }

  @Post('settings/email/test')
  @HttpCode(200)
  testEmail(@Body() body: EmailTestBody) {
    return this.admin.testEmail(body.to);
  }

  @Get('queues')
  queues() {
    return this.admin.queueSummaries();
  }

  @Get('queues/:name/jobs')
  queueJobs(@Param('name') name: string, @Query() q: QueueJobsQuery) {
    return this.admin.queueJobs(name, q.state ?? 'failed', q.page, q.pageSize);
  }

  @Post('queues/:name/jobs/:id/retry')
  @HttpCode(200)
  retryJob(@Param('name') name: string, @Param('id') id: string) {
    return this.admin.retryQueueJob(name, id);
  }

  @Delete('queues/:name/jobs/:id')
  @HttpCode(204)
  async removeJob(@Param('name') name: string, @Param('id') id: string) {
    await this.admin.removeQueueJob(name, id);
  }

  @Post('queues/:name/pause')
  @HttpCode(200)
  pause(@Param('name') name: string) {
    return this.admin.setPaused(name, true);
  }

  @Post('queues/:name/resume')
  @HttpCode(200)
  resume(@Param('name') name: string) {
    return this.admin.setPaused(name, false);
  }

  @Get('workers')
  workers() {
    return this.admin.workers();
  }

  @Get('logs/system')
  systemLogs(@Query() q: SystemLogsQuery) {
    return this.admin.systemLogs({ ...q, limit: q.limit ?? 100 });
  }

  @Get('logs/security')
  securityLogs(@Query() q: AuditQuery) {
    return this.admin.auditLogs({ ...q, categories: ['AUTH', 'SECURITY'] });
  }

  @Get('logs/audit')
  auditLogs(@Query() q: AuditQuery) {
    return this.admin.auditLogs(q);
  }

  @Get('backups')
  backups(@Query() q: PageQuery) {
    return this.admin.backups(q.page, q.pageSize);
  }

  @Post('backups')
  createBackup(@CurrentUser() admin: UserPrincipal, @Body() body: BackupBody) {
    return this.admin.createBackup(admin, body.kind);
  }

  @Post('backups/:id/verify')
  @HttpCode(200)
  verifyBackup(@Param('id', ParseUUIDPipe) id: string) {
    return this.admin.verifyBackup(id);
  }

  @Post('backups/:id/restore')
  @HttpCode(202)
  @ApiOperation({ summary: 'Restore a backup (enables maintenance mode while running). Body.confirm must equal the backup id.' })
  restoreBackup(@CurrentUser() admin: UserPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() body: RestoreBody) {
    return this.admin.restoreBackup(admin, id, body.confirm, body.scope);
  }

  @Get('storage')
  storage() {
    return this.admin.storageReport();
  }
}

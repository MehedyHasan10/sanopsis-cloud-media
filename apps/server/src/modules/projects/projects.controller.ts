import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiBasicAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { ORG_ROLES, OrgRole } from '@cloudmedia/shared';
import { CurrentPrincipal, UserOnly } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { ProjectsService } from './projects.service';

const ENVIRONMENTS = ['DEVELOPMENT', 'STAGING', 'PRODUCTION'] as const;
const ACCESS = ['PUBLIC', 'SIGNED', 'PRIVATE'] as const;

class ProjectSettingsDto {
  @ApiPropertyOptional({ example: 'Marketing site' })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({ enum: ['ORGANIZATION', 'RESTRICTED'] })
  @IsOptional()
  @IsIn(['ORGANIZATION', 'RESTRICTED'])
  visibility?: 'ORGANIZATION' | 'RESTRICTED';

  @ApiPropertyOptional({ example: 53687091200 })
  @IsOptional()
  @IsInt()
  @Min(0)
  storageQuotaBytes?: number;

  @ApiPropertyOptional({ example: 0, description: 'Monthly delivery bandwidth quota; 0 = unlimited' })
  @IsOptional()
  @IsInt()
  @Min(0)
  bandwidthQuotaBytes?: number;

  @ApiPropertyOptional({ example: 104857600 })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxFileSizeBytes?: number;

  @ApiPropertyOptional({ example: ['jpg', 'png', 'webp', 'mp4', 'pdf'], description: 'Empty array = every supported format' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  allowedFormats?: string[];

  @ApiPropertyOptional({ enum: ACCESS })
  @IsOptional()
  @IsIn(ACCESS)
  defaultAccess?: (typeof ACCESS)[number];

  @ApiPropertyOptional({ enum: ['ALLOW', 'REJECT', 'REUSE'] })
  @IsOptional()
  @IsIn(['ALLOW', 'REJECT', 'REUSE'])
  duplicatePolicy?: 'ALLOW' | 'REJECT' | 'REUSE';

  @ApiPropertyOptional({ description: 'Only named transformations or signed URLs may create new derivatives' })
  @IsOptional()
  @IsBoolean()
  strictTransformations?: boolean;

  @ApiPropertyOptional({ example: ['https://www.example.com'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  corsOrigins?: string[];

  @ApiPropertyOptional({ nullable: true, example: 86400 })
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt()
  @Min(0)
  @Max(31_536_000)
  cacheMaxAge?: number | null;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsInt()
  trashRetentionDays?: number;

  @ApiPropertyOptional({ example: 90 })
  @IsOptional()
  @IsInt()
  derivativeRetentionDays?: number;
}

class CreateProjectDto extends ProjectSettingsDto {
  @ApiProperty()
  @IsUUID()
  organizationId!: string;

  @ApiProperty({ example: 'Marketing site' })
  @IsString()
  @Length(1, 120)
  declare name: string;

  @ApiPropertyOptional({ example: 'marketing' })
  @IsOptional()
  @IsString()
  @MaxLength(63)
  slug?: string;

  @ApiPropertyOptional({ example: 'acme-marketing', description: 'Globally unique delivery namespace' })
  @IsOptional()
  @IsString()
  @MaxLength(63)
  cloudName?: string;

  @ApiPropertyOptional({ enum: ENVIRONMENTS, isArray: true, example: ['STAGING', 'DEVELOPMENT'] })
  @IsOptional()
  @IsArray()
  @IsIn(ENVIRONMENTS, { each: true })
  environments?: (typeof ENVIRONMENTS)[number][];
}

class EnvironmentDto {
  @ApiProperty({ enum: ['DEVELOPMENT', 'STAGING'] })
  @IsIn(['DEVELOPMENT', 'STAGING'])
  environment!: 'DEVELOPMENT' | 'STAGING';
}

class DomainDto {
  @ApiProperty({ example: 'img.example.com', nullable: true })
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(253)
  domain!: string | null;
}

class ProjectMemberDto {
  @ApiProperty({ enum: ORG_ROLES.filter((r) => r !== 'OWNER') })
  @IsIn(ORG_ROLES)
  role!: OrgRole;
}

@ApiTags('Projects')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @ApiOperation({ summary: 'List accessible projects', description: 'With API credentials, returns the key\'s project only.' })
  @ApiQuery({ name: 'organizationId', required: false })
  list(@CurrentPrincipal() principal: Principal, @Query('organizationId') organizationId?: string) {
    return this.projects.list(principal, organizationId || undefined);
  }

  @UserOnly()
  @Post()
  @ApiOperation({ summary: 'Create a project, optionally with staging/development environments' })
  create(@CurrentPrincipal() principal: Principal, @Body() body: CreateProjectDto) {
    return this.projects.create(principal, body);
  }

  @Get(':id')
  get(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.get(principal, id);
  }

  @UserOnly()
  @Patch(':id')
  @ApiOperation({ summary: 'Update project settings, quotas and upload restrictions' })
  update(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: ProjectSettingsDto) {
    return this.projects.update(principal, id, body);
  }

  @UserOnly()
  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete a project (and its environments); assets are purged in the background' })
  async remove(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.projects.remove(principal, id);
  }

  @UserOnly()
  @Post(':id/environments')
  @ApiOperation({ summary: 'Add a staging or development environment' })
  addEnvironment(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: EnvironmentDto) {
    return this.projects.addEnvironment(principal, id, body.environment);
  }

  @UserOnly()
  @Post(':id/rotate-signing-key')
  @HttpCode(200)
  @ApiOperation({ summary: 'Invalidate every platform-issued signed URL for this project' })
  rotateSigningKey(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.rotateSigningKey(principal, id);
  }

  @UserOnly()
  @Put(':id/domain')
  @ApiOperation({ summary: 'Set (or clear with null) the custom delivery domain' })
  setDomain(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: DomainDto) {
    return this.projects.setDomain(principal, id, body.domain);
  }

  @UserOnly()
  @Post(':id/domain/verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Verify the custom domain via its DNS TXT record' })
  verifyDomain(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.verifyDomain(principal, id);
  }

  @UserOnly()
  @Get(':id/members')
  @ApiOperation({ summary: 'Project-level role overrides' })
  members(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.projects.members(principal, id);
  }

  @UserOnly()
  @Put(':id/members/:userId')
  setMember(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string, @Body() body: ProjectMemberDto) {
    return this.projects.setMember(principal, id, userId, body.role);
  }

  @UserOnly()
  @Delete(':id/members/:userId')
  @HttpCode(204)
  async removeMember(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Param('userId', ParseUUIDPipe) userId: string) {
    await this.projects.removeMember(principal, id, userId);
  }
}

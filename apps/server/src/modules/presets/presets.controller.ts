import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, ValidateIf } from 'class-validator';
import { FORMATS, NamedTransformationDto, parseTransformation, serializeTransformation, UploadPresetDto } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import { normalizeFolderPath } from '../folders/folders.service';
import { sanitizeTags } from '../uploads/uploads.service';
import type { NamedTransformation, Prisma, UploadPreset } from '../../generated/prisma/client';

const ACCESS = ['PUBLIC', 'SIGNED', 'PRIVATE'] as const;
const NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SUPPORTED = new Set(FORMATS.flatMap((f) => [f.format, ...f.extensions]));

class PresetFieldsDto {
  @ApiPropertyOptional({ example: 'product-images' }) @IsOptional() @Matches(NAME, { message: 'name must be lowercase letters, digits, "-" or "_"' }) name?: string;
  @ApiPropertyOptional({ description: 'Allow anonymous browser uploads using only the cloud name and preset name' }) @IsOptional() @IsBoolean() unsigned?: boolean;
  @ApiPropertyOptional({ nullable: true, example: 'products' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(200) folder?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(100) publicIdPrefix?: string | null;
  @ApiPropertyOptional({ enum: ACCESS, nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsIn(ACCESS) access?: (typeof ACCESS)[number] | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) tags?: string[];
  @ApiPropertyOptional({ example: ['jpg', 'png', 'webp'] }) @IsOptional() @IsArray() @IsString({ each: true }) allowedFormats?: string[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(1) maxFileSizeBytes?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() useFilename?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() uniqueFilename?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overwrite?: boolean;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(600) incomingTransformation?: string | null;
  @ApiPropertyOptional({ example: ['w_400,h_400,c_fill,f_webp'] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) eagerTransformations?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() aiTagging?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() moderation?: boolean;
}

class CreatePresetDto extends PresetFieldsDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiProperty({ example: 'product-images' }) @Matches(NAME) declare name: string;
}

class NamedFieldsDto {
  @ApiPropertyOptional({ example: 'thumbnail' }) @IsOptional() @Matches(NAME) name?: string;
  @ApiPropertyOptional({ example: 'w_300,h_300,c_thumb,g_auto,q_auto,f_auto' }) @IsOptional() @IsString() @MaxLength(600) transformation?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(500) description?: string | null;
}

class CreateNamedDto extends NamedFieldsDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiProperty() @Matches(NAME) declare name: string;
  @ApiProperty() @IsString() @MaxLength(600) declare transformation: string;
}

function presetDto(p: UploadPreset): UploadPresetDto {
  return {
    id: p.id,
    name: p.name,
    unsigned: p.unsigned,
    folder: p.folder,
    publicIdPrefix: p.publicIdPrefix,
    access: p.access,
    tags: p.tags,
    allowedFormats: p.allowedFormats,
    maxFileSizeBytes: p.maxFileSizeBytes === null ? null : Number(p.maxFileSizeBytes),
    useFilename: p.useFilename,
    uniqueFilename: p.uniqueFilename,
    overwrite: p.overwrite,
    incomingTransformation: p.incomingTransformation,
    eagerTransformations: p.eagerTransformations,
    aiTagging: p.aiTagging,
    moderation: p.moderation,
    createdAt: p.createdAt.toISOString(),
  };
}

function namedDto(n: NamedTransformation): NamedTransformationDto {
  return { id: n.id, name: n.name, transformation: n.transformation, description: n.description, createdAt: n.createdAt.toISOString() };
}

/** Canonicalises a transformation and rejects nested named transformations. */
function canonical(raw: string): string {
  const steps = parseTransformation(raw);
  if (steps.some((s) => s.named)) throw new BadRequestException('Presets cannot reference named transformations');
  return serializeTransformation(steps);
}

function presetData(input: PresetFieldsDto): Prisma.UploadPresetUncheckedUpdateInput {
  const data: Prisma.UploadPresetUncheckedUpdateInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.unsigned !== undefined) data.unsigned = input.unsigned;
  if (input.folder !== undefined) data.folder = input.folder === null ? null : normalizeFolderPath(input.folder) || null;
  if (input.publicIdPrefix !== undefined) data.publicIdPrefix = input.publicIdPrefix?.replace(/^\/+|\/+$/g, '') || null;
  if (input.access !== undefined) data.access = input.access;
  if (input.tags !== undefined) data.tags = sanitizeTags(input.tags);
  if (input.allowedFormats !== undefined) {
    const formats = [...new Set(input.allowedFormats.map((f) => f.toLowerCase().replace(/^\./, '')))];
    const unknown = formats.filter((f) => !SUPPORTED.has(f));
    if (unknown.length) throw new BadRequestException(`Unsupported formats: ${unknown.join(', ')}`);
    data.allowedFormats = formats;
  }
  if (input.maxFileSizeBytes !== undefined) data.maxFileSizeBytes = input.maxFileSizeBytes === null ? null : BigInt(input.maxFileSizeBytes);
  for (const key of ['useFilename', 'uniqueFilename', 'overwrite', 'aiTagging', 'moderation'] as const) if (input[key] !== undefined) data[key] = input[key];
  if (input.incomingTransformation !== undefined) data.incomingTransformation = input.incomingTransformation ? canonical(input.incomingTransformation) : null;
  if (input.eagerTransformations !== undefined) data.eagerTransformations = input.eagerTransformations.map(canonical);
  return data;
}

@ApiTags('Presets')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller()
export class PresetsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
  ) {}

  // ---- Upload presets ----------------------------------------------------------------------

  @Get('upload-presets')
  @ApiQuery({ name: 'projectId', required: false })
  async listPresets(@CurrentPrincipal() principal: Principal, @Query('projectId') projectId?: string, @Headers('x-project-id') header?: string) {
    const id = this.access.resolveProjectId(principal, projectId ?? header);
    await this.access.project(principal, id, 'assets:read');
    return (await this.prisma.uploadPreset.findMany({ where: { projectId: id }, orderBy: { name: 'asc' } })).map(presetDto);
  }

  @Post('upload-presets')
  @ApiOperation({ summary: 'Create an upload preset (folder, access, tags, formats, size limit, eager transformations, AI)' })
  async createPreset(@CurrentPrincipal() principal: Principal, @Body() body: CreatePresetDto, @Headers('x-project-id') header?: string) {
    const { projectId: requested, ...input } = body;
    const projectId = this.access.resolveProjectId(principal, requested ?? header);
    const { project } = await this.access.project(principal, projectId, 'presets:manage');
    if (await this.prisma.uploadPreset.findUnique({ where: { projectId_name: { projectId, name: input.name } } })) throw new ConflictException('A preset with this name already exists');
    const preset = await this.prisma.uploadPreset.create({ data: { ...(presetData(input) as Prisma.UploadPresetUncheckedCreateInput), projectId, name: input.name } });
    await this.audit.record({ category: 'DATA', action: 'upload_preset.created', organizationId: project.organizationId, projectId, targetType: 'upload_preset', targetId: preset.id });
    return presetDto(preset);
  }

  private async preset(principal: Principal, id: string, permission: 'assets:read' | 'presets:manage') {
    const preset = await this.prisma.uploadPreset.findUnique({ where: { id } });
    if (!preset) throw new NotFoundException('Upload preset not found');
    const { project } = await this.access.project(principal, preset.projectId, permission);
    return { preset, project };
  }

  @Get('upload-presets/:id')
  async getPreset(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return presetDto((await this.preset(principal, id, 'assets:read')).preset);
  }

  @Patch('upload-presets/:id')
  async updatePreset(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: PresetFieldsDto) {
    const { preset, project } = await this.preset(principal, id, 'presets:manage');
    if (body.name && body.name !== preset.name && (await this.prisma.uploadPreset.findUnique({ where: { projectId_name: { projectId: preset.projectId, name: body.name } } }))) {
      throw new ConflictException('A preset with this name already exists');
    }
    const updated = await this.prisma.uploadPreset.update({ where: { id }, data: presetData(body) });
    await this.audit.record({ category: 'DATA', action: 'upload_preset.updated', organizationId: project.organizationId, projectId: preset.projectId, targetType: 'upload_preset', targetId: id });
    return presetDto(updated);
  }

  @Delete('upload-presets/:id')
  @HttpCode(204)
  async deletePreset(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    const { preset, project } = await this.preset(principal, id, 'presets:manage');
    await this.prisma.uploadPreset.delete({ where: { id } });
    await this.audit.record({ category: 'DATA', action: 'upload_preset.deleted', organizationId: project.organizationId, projectId: preset.projectId, targetType: 'upload_preset', targetId: id });
  }

  // ---- Named transformations ---------------------------------------------------------------

  @Get('transformations')
  @ApiQuery({ name: 'projectId', required: false })
  async listNamed(@CurrentPrincipal() principal: Principal, @Query('projectId') projectId?: string, @Headers('x-project-id') header?: string) {
    const id = this.access.resolveProjectId(principal, projectId ?? header);
    await this.access.project(principal, id, 'assets:read');
    return (await this.prisma.namedTransformation.findMany({ where: { projectId: id }, orderBy: { name: 'asc' } })).map(namedDto);
  }

  @Post('transformations')
  @ApiOperation({ summary: 'Save a named transformation, usable in URLs as t_<name>' })
  async createNamed(@CurrentPrincipal() principal: Principal, @Body() body: CreateNamedDto, @Headers('x-project-id') header?: string) {
    const projectId = this.access.resolveProjectId(principal, body.projectId ?? header);
    const { project } = await this.access.project(principal, projectId, 'transform');
    if (await this.prisma.namedTransformation.findUnique({ where: { projectId_name: { projectId, name: body.name } } })) throw new ConflictException('A named transformation with this name already exists');
    const named = await this.prisma.namedTransformation.create({ data: { projectId, name: body.name, transformation: canonical(body.transformation), description: body.description ?? null } });
    await this.audit.record({ category: 'DATA', action: 'transformation.created', organizationId: project.organizationId, projectId, targetType: 'named_transformation', targetId: named.id, metadata: { name: named.name } });
    return namedDto(named);
  }

  private async named(principal: Principal, id: string, permission: 'assets:read' | 'transform') {
    const named = await this.prisma.namedTransformation.findUnique({ where: { id } });
    if (!named) throw new NotFoundException('Named transformation not found');
    const { project } = await this.access.project(principal, named.projectId, permission);
    return { named, project };
  }

  @Get('transformations/:id')
  async getNamed(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return namedDto((await this.named(principal, id, 'assets:read')).named);
  }

  @Patch('transformations/:id')
  @ApiOperation({ summary: 'Update a named transformation (existing cached derivatives regenerate on next request)' })
  async updateNamed(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: NamedFieldsDto) {
    const { named, project } = await this.named(principal, id, 'transform');
    if (body.name && body.name !== named.name && (await this.prisma.namedTransformation.findUnique({ where: { projectId_name: { projectId: named.projectId, name: body.name } } }))) {
      throw new ConflictException('A named transformation with this name already exists');
    }
    const updated = await this.prisma.namedTransformation.update({
      where: { id },
      data: { ...(body.name ? { name: body.name } : {}), ...(body.transformation ? { transformation: canonical(body.transformation) } : {}), ...(body.description !== undefined ? { description: body.description } : {}) },
    });
    await this.audit.record({ category: 'DATA', action: 'transformation.updated', organizationId: project.organizationId, projectId: named.projectId, targetType: 'named_transformation', targetId: id });
    return namedDto(updated);
  }

  @Delete('transformations/:id')
  @HttpCode(204)
  async deleteNamed(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    const { named, project } = await this.named(principal, id, 'transform');
    await this.prisma.namedTransformation.delete({ where: { id } });
    await this.audit.record({ category: 'DATA', action: 'transformation.deleted', organizationId: project.organizationId, projectId: named.projectId, targetType: 'named_transformation', targetId: id });
  }
}

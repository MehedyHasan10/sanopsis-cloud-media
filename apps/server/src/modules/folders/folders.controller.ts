import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import { FoldersService } from './folders.service';

class CreateFolderDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ example: 'campaigns' }) @IsOptional() @IsString() @MaxLength(64) name?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() parentId?: string | null;
  @ApiPropertyOptional({ example: 'marketing/2026/campaigns', description: 'Creates missing intermediate folders' }) @IsOptional() @IsString() @MaxLength(200) path?: string;
}

class UpdateFolderDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) name?: string;
  @ApiPropertyOptional({ nullable: true, description: 'null moves the folder to the root' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() parentId?: string | null;
}

@ApiTags('Folders')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller('folders')
export class FoldersController {
  constructor(
    private readonly folders: FoldersService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List folders (parentId=root for top level, omit for the whole tree)' })
  @ApiQuery({ name: 'projectId', required: false })
  @ApiQuery({ name: 'parentId', required: false })
  list(@CurrentPrincipal() principal: Principal, @Query('projectId') projectId?: string, @Query('parentId') parentId?: string, @Headers('x-project-id') header?: string) {
    return this.folders.list(principal, this.access.resolveProjectId(principal, projectId ?? header), parentId);
  }

  @Post()
  @ApiOperation({ summary: 'Create a folder by name + parent, or by full path' })
  create(@CurrentPrincipal() principal: Principal, @Body() body: CreateFolderDto, @Headers('x-project-id') header?: string) {
    const { projectId, ...input } = body;
    return this.folders.create(principal, this.access.resolveProjectId(principal, projectId ?? header), input);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename or move a folder (descendants and asset public ids follow)' })
  update(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateFolderDto) {
    return this.folders.update(principal, id, body);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete a folder tree; its assets go to the recycle bin' })
  remove(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.folders.remove(principal, id);
  }
}

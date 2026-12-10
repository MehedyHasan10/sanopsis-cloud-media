import { Body, Controller, Delete, Get, Headers, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, StreamableFile } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import archiver from 'archiver';
import type { Request, Response } from 'express';
import { HttpException, HttpStatus, Inject } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PageQuery } from '../../common/pagination';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import { StorageService } from '../storage/storage.service';
import { UploadsService } from '../uploads/uploads.service';
import { cleanupFiles, optionsFromFields, parseMultipart } from '../uploads/multipart';
import { AssetsService, BulkAction } from './assets.service';

const CATEGORIES = ['IMAGE', 'VIDEO', 'AUDIO', 'DOCUMENT', 'ARCHIVE'] as const;
const ACCESS = ['PUBLIC', 'SIGNED', 'PRIVATE'] as const;
const BULK: BulkAction[] = ['delete', 'restore', 'purge', 'move', 'copy', 'publish', 'unpublish', 'tag', 'untag', 'favorite', 'unfavorite'];
const bool = ({ value }: { value: unknown }) => (value === undefined ? undefined : value === true || value === 'true' || value === '1');

class AssetListQuery extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ description: 'Search file name, public id, title, alt text and tags' }) @IsOptional() @IsString() @MaxLength(200) q?: string;
  @ApiPropertyOptional({ enum: CATEGORIES }) @IsOptional() @IsIn(CATEGORIES) category?: (typeof CATEGORIES)[number];
  @ApiPropertyOptional() @IsOptional() @IsUUID() folderId?: string;
  @ApiPropertyOptional({ description: 'Folder path; empty string = root' }) @IsOptional() @IsString() @MaxLength(200) folder?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(bool) @IsBoolean() recursive?: boolean;
  @ApiPropertyOptional({ description: 'Comma-separated; all must match' }) @IsOptional() @IsString() tags?: string;
  @ApiPropertyOptional({ enum: ACCESS }) @IsOptional() @IsIn(ACCESS) access?: (typeof ACCESS)[number];
  @ApiPropertyOptional({ enum: ['UPLOADING', 'SCANNING', 'READY', 'QUARANTINED', 'FAILED'] }) @IsOptional() @IsIn(['UPLOADING', 'SCANNING', 'READY', 'QUARANTINED', 'FAILED']) status?: string;
  @ApiPropertyOptional({ example: 'jpg' }) @IsOptional() @IsString() @MaxLength(10) format?: string;
  @ApiPropertyOptional() @IsOptional() @Transform(bool) @IsBoolean() favorite?: boolean;
  @ApiPropertyOptional({ description: 'List the recycle bin' }) @IsOptional() @Transform(bool) @IsBoolean() trash?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsISO8601() to?: string;
  @ApiPropertyOptional({ enum: ['createdAt', 'updatedAt', 'filename', 'size'] }) @IsOptional() @IsIn(['createdAt', 'updatedAt', 'filename', 'size']) sort?: 'createdAt' | 'updatedAt' | 'filename' | 'size';
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) @IsOptional() @IsIn(['asc', 'desc']) order?: 'asc' | 'desc';
}

class UpdateAssetDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(255) filename?: string;
  @ApiPropertyOptional({ example: 'products/red-sneaker' }) @IsOptional() @IsString() @MaxLength(255) publicId?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() folderId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) tags?: string[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() title?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() description?: string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() altText?: string | null;
  @ApiPropertyOptional({ enum: ACCESS }) @IsOptional() @IsIn(ACCESS) access?: (typeof ACCESS)[number];
}

class ShareDto {
  @ApiPropertyOptional({ example: 86400, description: 'Seconds until expiry (omit for no expiry)' }) @IsOptional() @IsInt() @Min(60) @Max(365 * 86_400) expiresIn?: number;
  @ApiPropertyOptional({ example: 10 }) @IsOptional() @IsInt() @Min(1) maxDownloads?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MinLength(4) @MaxLength(128) password?: string;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() allowDownload?: boolean;
}

class SignedUrlDto {
  @ApiPropertyOptional({ example: 3600 }) @IsOptional() @IsInt() @Min(60) @Max(7 * 86_400) expiresIn?: number;
  @ApiPropertyOptional({ example: 'w_800,f_webp' }) @IsOptional() @IsString() @MaxLength(600) transformation?: string;
}

class CopyDto {
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() folderId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(255) publicId?: string;
}

class BulkDto {
  @ApiProperty({ enum: BULK }) @IsIn(BULK) action!: BulkAction;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsUUID() folderId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsArray() @IsString({ each: true }) tags?: string[];
}

class IdsDto {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids!: string[];
}

class QrQuery {
  @ApiPropertyOptional({ enum: ['png', 'svg'] }) @IsOptional() @IsIn(['png', 'svg']) format?: 'png' | 'svg';
  @ApiPropertyOptional({ example: 512 }) @IsOptional() @Type(() => Number) @IsInt() @Min(128) @Max(1024) size?: number;
}

@ApiTags('Assets')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller()
export class AssetsController {
  constructor(
    private readonly assets: AssetsService,
    private readonly access: AccessService,
    private readonly storage: StorageService,
    private readonly uploads: UploadsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('assets')
  @ApiOperation({ summary: 'Search and list assets', description: 'Filter by text, category, folder, tags, access, status, format, favorites, date range; recycle bin with trash=true.' })
  list(@CurrentPrincipal() principal: Principal, @Query() query: AssetListQuery, @Headers('x-project-id') header?: string) {
    const projectId = this.access.resolveProjectId(principal, query.projectId ?? header);
    return this.assets.list(principal, projectId, { ...query, tags: query.tags?.split(',').filter(Boolean) });
  }

  @Get('assets/duplicates')
  @ApiOperation({ summary: 'Groups of assets with identical content (SHA-256)' })
  @ApiQuery({ name: 'projectId', required: false })
  duplicates(@CurrentPrincipal() principal: Principal, @Query('projectId') projectId?: string, @Headers('x-project-id') header?: string) {
    return this.assets.duplicates(principal, this.access.resolveProjectId(principal, projectId ?? header));
  }

  @Get('tags')
  @ApiOperation({ summary: 'Tags used in a project with counts' })
  @ApiQuery({ name: 'projectId', required: false })
  tags(@CurrentPrincipal() principal: Principal, @Query('projectId') projectId?: string, @Headers('x-project-id') header?: string) {
    return this.assets.tags(principal, this.access.resolveProjectId(principal, projectId ?? header));
  }

  @Post('assets/bulk')
  @HttpCode(200)
  @ApiOperation({ summary: 'Apply an action to many assets; each succeeds or fails independently' })
  bulk(@CurrentPrincipal() principal: Principal, @Body() body: BulkDto) {
    return this.assets.bulk(principal, body);
  }

  @Post('assets/bulk/download')
  @HttpCode(200)
  @ApiOperation({ summary: 'Download many assets as a ZIP archive (streamed)' })
  async bulkDownload(@CurrentPrincipal() principal: Principal, @Body() body: IdsDto, @Res() res: Response) {
    const assets = await this.assets.forDownload(principal, body.ids);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="assets-${new Date().toISOString().slice(0, 10)}.zip"`);
    const zip = archiver('zip', { zlib: { level: 1 } });
    zip.on('error', () => res.destroy());
    res.on('close', () => zip.abort());
    zip.pipe(res);
    const used = new Set<string>();
    for (const asset of assets) {
      let name = `${asset.publicId}.${asset.extension}`;
      for (let i = 2; used.has(name); i++) name = `${asset.publicId}-${i}.${asset.extension}`;
      used.add(name);
      const object = await this.storage.driver.get(asset.objectKey);
      zip.append(object.body, { name, date: asset.updatedAt });
    }
    await zip.finalize();
  }

  @Get('assets/:id')
  get(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.get(principal, id);
  }

  @Patch('assets/:id')
  @ApiOperation({ summary: 'Rename, move, re-id, tag, describe or change access' })
  update(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateAssetDto) {
    return this.assets.update(principal, id, body);
  }

  @Delete('assets/:id')
  @ApiOperation({ summary: 'Move to the recycle bin, or delete permanently with ?permanent=true' })
  @ApiQuery({ name: 'permanent', required: false, type: Boolean })
  async remove(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Query('permanent') permanent: string | undefined, @Res({ passthrough: true }) res: Response) {
    if (permanent === 'true' || permanent === '1') {
      await this.assets.purge(principal, id, false);
      res.status(204);
      return;
    }
    return this.assets.trash(principal, id);
  }

  @Post('assets/:id/restore')
  @HttpCode(200)
  restore(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.restore(principal, id);
  }

  @Post('assets/:id/publish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Make the asset publicly accessible at its permanent URL' })
  publish(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.setAccess(principal, id, 'PUBLIC');
  }

  @Post('assets/:id/unpublish')
  @HttpCode(200)
  @ApiOperation({ summary: 'Revoke public access (cached derivatives and CDN copies are purged)' })
  unpublish(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.setAccess(principal, id, 'PRIVATE');
  }

  @Post('assets/:id/share')
  @ApiOperation({ summary: 'Create a revocable share link (optional expiry, download limit, password)' })
  share(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: ShareDto) {
    return this.assets.createShare(principal, id, body);
  }

  @Get('assets/:id/shares')
  shares(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.shares(principal, id);
  }

  @Delete('shares/:shareId')
  @HttpCode(204)
  async revokeShare(@CurrentPrincipal() principal: Principal, @Param('shareId', ParseUUIDPipe) shareId: string) {
    await this.assets.revokeShare(principal, shareId);
  }

  @Post('assets/:id/signed-url')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create an expiring signed delivery URL (works for private and signed assets)' })
  signedUrl(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: SignedUrlDto) {
    return this.assets.signedUrl(principal, id, body.expiresIn, body.transformation);
  }

  @Get('assets/:id/versions')
  versions(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.versions(principal, id);
  }

  @Post('assets/:id/versions/:version/restore')
  @HttpCode(200)
  restoreVersion(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Param('version', ParseIntPipe) version: number) {
    return this.assets.restoreVersion(principal, id, version);
  }

  @Put('assets/:id/file')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Replace the file content; keeps the public id/URL and records a new version' })
  async replace(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { asset } = await this.assets.load(principal, id, 'assets:write');
    if (asset.deletedAt) throw new HttpException('Restore the asset first', HttpStatus.BAD_REQUEST);
    const { fields, files } = await parseMultipart(req, { tempDir: this.config.tempDir, maxFiles: 1, maxFileBytes: this.config.MAX_UPLOAD_BYTES });
    try {
      if (files.length !== 1) throw new HttpException('Exactly one "file" part is required', HttpStatus.BAD_REQUEST);
      const result = await this.uploads.replace(principal, asset, files[0]!, null, optionsFromFields(fields), fields.comment);
      res.status(result.ready ? 200 : 202);
      return result.asset;
    } finally {
      await cleanupFiles(files);
    }
  }

  @Post('assets/:id/copy')
  copy(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: CopyDto) {
    return this.assets.copy(principal, id, body);
  }

  @Post('assets/:id/favorite')
  @HttpCode(200)
  favorite(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.setFavorite(principal, id, true);
  }

  @Delete('assets/:id/favorite')
  unfavorite(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.setFavorite(principal, id, false);
  }

  @Get('assets/:id/download')
  @ApiOperation({ summary: 'Download the original file' })
  async download(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Query('version') version: string | undefined, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { asset } = await this.assets.load(principal, id, 'assets:read');
    let key = asset.objectKey;
    let filename = asset.filename;
    let mime = asset.mime;
    if (version) {
      const v = await this.assets.versionRow(id, Number(version));
      key = v.objectKey;
      filename = v.filename;
      mime = v.mime;
    }
    const object = await this.storage.driver.get(key);
    res.set({
      'Content-Type': mime,
      'Content-Length': String(object.contentLength),
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    return new StreamableFile(object.body);
  }

  @Get('assets/:id/qr')
  @ApiOperation({ summary: 'QR code (PNG or SVG) of the public URL, or a 7-day signed URL for non-public assets' })
  async qr(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Query() query: QrQuery, @Res() res: Response) {
    const { body, contentType } = await this.assets.qr(principal, id, query.format ?? 'png', query.size ?? 512);
    res.set({ 'Content-Type': contentType, 'Cache-Control': 'private, max-age=300' }).send(body);
  }

  @Get('assets/:id/embed')
  @ApiOperation({ summary: 'HTML/Markdown embed code and responsive srcset' })
  embed(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.embed(principal, id);
  }

  @Get('assets/:id/derivatives')
  @ApiOperation({ summary: 'Generated derivatives: transformations, thumbnails, posters, HLS, pages' })
  derivatives(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.derivatives(principal, id);
  }
}

import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiBody, ApiConsumes, ApiHeader, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import type { Request, Response } from 'express';
import { HttpException, HttpStatus } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { RateLimiterService } from '../../common/rate-limiter';
import { AuthModes, AuthenticatedRequest, CurrentPrincipal, Public } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { CredentialsService } from '../credentials/credentials.service';
import { cleanupFiles, optionsFromFields, parseMultipart } from './multipart';
import { UploadsService } from './uploads.service';

const ACCESS = ['PUBLIC', 'SIGNED', 'PRIVATE'] as const;

class UploadOptionsDto {
  @ApiPropertyOptional({ example: 'marketing/2026' }) @IsOptional() @IsString() @MaxLength(200) folder?: string;
  @ApiPropertyOptional({ example: 'hero-banner' }) @IsOptional() @IsString() @MaxLength(255) publicId?: string;
  @ApiPropertyOptional({ enum: ACCESS }) @IsOptional() @IsIn(ACCESS) access?: (typeof ACCESS)[number];
  @ApiPropertyOptional({ example: ['campaign', 'summer'] }) @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) tags?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) title?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) altText?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) uploadPreset?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() overwrite?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() useFilename?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() uniqueFilename?: boolean;
  @ApiPropertyOptional({ example: ['w_400,h_400,c_fill,f_webp'] }) @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) eager?: string[];
}

class CreateSessionDto extends UploadOptionsDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiProperty({ example: 'launch-video.mp4' }) @IsString() @MaxLength(255) filename!: string;
  @ApiProperty({ example: 734003200 }) @IsInt() @Min(1) size!: number;
  @ApiPropertyOptional({ example: 16777216, description: '5-100 MiB; default 16 MiB' }) @IsOptional() @IsInt() @Min(5 * 1024 * 1024) @Max(100 * 1024 * 1024) partSize?: number;
}

class PresignDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) folder?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(255) publicId?: string;
  @ApiPropertyOptional({ enum: ACCESS }) @IsOptional() @IsIn(ACCESS) access?: (typeof ACCESS)[number];
  @ApiPropertyOptional() @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) tags?: string[];
  @ApiPropertyOptional({ example: 10485760 }) @IsOptional() @IsInt() @Min(1) maxBytes?: number;
  @ApiPropertyOptional({ example: ['jpg', 'png', 'webp'] }) @IsOptional() @IsArray() @IsString({ each: true }) allowedFormats?: string[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) uploadPreset?: string;
  @ApiPropertyOptional({ example: 600, description: 'Seconds (30-3600)' }) @IsOptional() @Type(() => Number) @IsInt() @Min(30) @Max(3600) expiresIn?: number;
}

const UPLOAD_FORM_SCHEMA: Parameters<typeof ApiBody>[0] = {
  schema: {
    type: 'object',
    required: ['file'],
    properties: {
      file: { type: 'string', format: 'binary' },
      projectId: { type: 'string', format: 'uuid', description: 'Required with dashboard sessions; implied by API keys' },
      folder: { type: 'string', example: 'products/shoes' },
      publicId: { type: 'string', example: 'red-sneaker' },
      access: { type: 'string', enum: [...ACCESS] },
      tags: { type: 'string', example: 'shoes,red' },
      title: { type: 'string' },
      description: { type: 'string' },
      altText: { type: 'string' },
      uploadPreset: { type: 'string' },
      overwrite: { type: 'boolean' },
      useFilename: { type: 'boolean' },
      uniqueFilename: { type: 'boolean' },
      eager: { type: 'string', example: 'w_400,h_400,c_fill;w_1200,f_webp' },
      wait: { type: 'boolean', description: 'Wait for the malware scan (default true)' },
      api_key: { type: 'string', description: 'Signed browser uploads only' },
      timestamp: { type: 'integer', description: 'Signed browser uploads only' },
      signature: { type: 'string', description: 'Signed browser uploads only' },
      cloudName: { type: 'string', description: 'Unsigned uploads with an unsigned upload preset' },
    },
  },
};

@ApiTags('Uploads')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller('upload')
export class UploadsController {
  constructor(
    private readonly uploads: UploadsService,
    private readonly credentials: CredentialsService,
    private readonly limiter: RateLimiterService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Resolves the caller: header credentials, upload token, signed form fields or unsigned preset. */
  private async principalFor(req: AuthenticatedRequest, fields: Record<string, string>): Promise<Principal> {
    if (req.principal) return req.principal;
    if (fields.signature && fields.api_key) {
      const { signature, api_key: apiKey, ...signed } = fields;
      return this.credentials.verifySignedUpload(apiKey, signed, signature);
    }
    const preset = fields.upload_preset ?? fields.uploadPreset;
    const cloud = fields.cloud_name ?? fields.cloudName;
    if (preset && cloud) {
      const rate = await this.limiter.consume('unsigned-upload', req.ip ?? 'unknown', 60, 3600);
      if (!rate.allowed) throw new HttpException('Too many unsigned uploads from this address', HttpStatus.TOO_MANY_REQUESTS);
      return this.uploads.unsignedPresetPrincipal(cloud, preset);
    }
    throw new UnauthorizedException('Authentication required: API credentials, X-Upload-Token, a signature, or an unsigned upload preset');
  }

  @Public()
  @AuthModes('user', 'apiKey', 'uploadToken')
  @Post()
  @ApiConsumes('multipart/form-data')
  @ApiBody(UPLOAD_FORM_SCHEMA)
  @ApiHeader({ name: 'X-Upload-Token', required: false, description: 'Token from POST /upload/presigned' })
  @ApiOperation({
    summary: 'Upload a file',
    description:
      'Streams the file, validates its real content type, enforces project limits/quotas, stores it, and queues malware scanning and processing. ' +
      'Returns 201 with a READY asset (and its permanent public URL when access is PUBLIC), or 202 if scanning is still running (poll GET /assets/:id).',
  })
  async upload(@Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response) {
    const { fields, files } = await parseMultipart(req, { tempDir: this.config.tempDir, maxFiles: 1, maxFileBytes: this.config.MAX_UPLOAD_BYTES });
    try {
      if (files.length !== 1) throw new HttpException('Exactly one "file" part is required', HttpStatus.BAD_REQUEST);
      const principal = await this.principalFor(req, fields);
      req.principal ??= principal;
      const result = await this.uploads.ingest(principal, fields.projectId || (req.headers['x-project-id'] as string | undefined), files[0]!, optionsFromFields(fields));
      res.status(result.outcome === 'duplicate' ? 200 : result.ready ? 201 : 202);
      return { ...result.asset, outcome: result.outcome };
    } finally {
      await cleanupFiles(files);
    }
  }

  @AuthModes('user', 'apiKey', 'uploadToken')
  @Post('bulk')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload up to 50 files in one request', description: 'Same fields as POST /upload; repeat the `files` part. Each file succeeds or fails independently.' })
  async bulk(@Req() req: AuthenticatedRequest, @CurrentPrincipal() principal: Principal) {
    const { fields, files } = await parseMultipart(req, { tempDir: this.config.tempDir, maxFiles: 50, maxFileBytes: this.config.MAX_UPLOAD_BYTES });
    try {
      if (files.length === 0) throw new HttpException('At least one "files" part is required', HttpStatus.BAD_REQUEST);
      const options = { ...optionsFromFields(fields), publicId: undefined };
      const results = [];
      for (const file of files) {
        try {
          const result = await this.uploads.ingest(principal, fields.projectId || (req.headers['x-project-id'] as string | undefined), file, options);
          results.push({ filename: file.filename, outcome: result.outcome, asset: result.asset });
        } catch (err) {
          const status = err instanceof HttpException ? err.getStatus() : 500;
          const body = err instanceof HttpException ? err.getResponse() : null;
          const message = typeof body === 'object' && body && 'message' in body ? String((body as { message: unknown }).message) : err instanceof Error && status < 500 ? err.message : 'Upload failed';
          results.push({ filename: file.filename, statusCode: status, error: message });
        }
      }
      return { succeeded: results.filter((r) => 'asset' in r).length, failed: results.filter((r) => 'error' in r).length, results };
    } finally {
      await cleanupFiles(files);
    }
  }

  @Post('presigned')
  @ApiOperation({ summary: 'Create a short-lived upload token for browsers', description: 'The browser sends the token as `X-Upload-Token` to POST /upload — the API secret never leaves your server. Constraints in the token cannot be overridden by the client.' })
  async presign(@CurrentPrincipal() principal: Principal, @Body() body: PresignDto, @Headers('x-project-id') header?: string) {
    const projectId = body.projectId ?? header ?? (principal.kind !== 'user' ? principal.projectId : undefined);
    if (!projectId) throw new HttpException('projectId is required', HttpStatus.BAD_REQUEST);
    const token = await this.credentials.createUploadToken(
      principal,
      projectId,
      { folder: body.folder, publicId: body.publicId, access: body.access, tags: body.tags, maxBytes: body.maxBytes, allowedFormats: body.allowedFormats, preset: body.uploadPreset },
      body.expiresIn ?? 600,
    );
    return { ...token, uploadUrl: `${this.config.API_URL}/api/v1/upload` };
  }

  @AuthModes('user', 'apiKey', 'uploadToken')
  @Post('sessions')
  @ApiOperation({ summary: 'Start a resumable multipart upload', description: 'Reserves quota and returns the part size and number of parts. Upload parts in any order and in parallel, then complete.' })
  createSession(@CurrentPrincipal() principal: Principal, @Body() body: CreateSessionDto, @Headers('x-project-id') header?: string) {
    const { projectId, ...input } = body;
    return this.uploads.createSession(principal, projectId ?? header, input);
  }

  @AuthModes('user', 'apiKey', 'uploadToken')
  @Get('sessions/:id')
  @ApiOperation({ summary: 'Get a multipart session and the parts already received (resume point)' })
  getSession(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return this.uploads.getSession(principal, id);
  }

  @AuthModes('user', 'apiKey', 'uploadToken')
  @Put('sessions/:id/parts/:partNumber')
  @ApiConsumes('application/octet-stream')
  @ApiHeader({ name: 'X-Part-Sha256', required: false, description: 'Hex SHA-256 of the part, verified server-side' })
  @ApiOperation({ summary: 'Upload one part (raw bytes). Re-uploading a part replaces it.' })
  uploadPart(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Param('partNumber', ParseIntPipe) partNumber: number, @Req() req: Request, @Headers('x-part-sha256') sha?: string) {
    return this.uploads.uploadPart(principal, id, partNumber, req, sha);
  }

  @AuthModes('user', 'apiKey', 'uploadToken')
  @Post('sessions/:id/complete')
  @ApiOperation({ summary: 'Assemble the parts, verify the content and create the asset' })
  async complete(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Query('wait') wait: string | undefined, @Res({ passthrough: true }) res: Response) {
    const result = await this.uploads.completeSession(principal, id, wait !== 'false');
    res.status(result.ready ? 201 : 202);
    return { ...result.asset, outcome: result.outcome };
  }

  @AuthModes('user', 'apiKey', 'uploadToken')
  @Delete('sessions/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Abort a multipart upload and release its reserved quota' })
  async abort(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    await this.uploads.abortSession(principal, id);
  }
}

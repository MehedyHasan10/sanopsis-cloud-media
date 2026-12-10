import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { parseTransformation, QUEUES, serializeTransformation } from '@cloudmedia/shared';
import { PrismaService } from '../../common/prisma.service';
import { QueueService } from '../../common/queue.service';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import { MediaProcessingClient } from '../delivery/media-client';
import { toJobDto } from '../jobs/jobs.service';
import { AssetPresenter, ASSET_INCLUDE } from './asset-presenter';
import { AssetsService } from './assets.service';

const AI_OPS = ['tag', 'caption', 'ocr', 'moderate', 'embed', 'remove_background', 'quality', 'detect', 'smart_crop'] as const;

class TransformDto {
  @ApiProperty({ example: 'w_800,h_600,c_fill,g_auto,q_auto,f_webp' }) @IsString() @MaxLength(600) transformation!: string;
}

class AiDto {
  @ApiProperty({ enum: AI_OPS, isArray: true, example: ['tag', 'caption', 'ocr'] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(9) @IsIn(AI_OPS, { each: true }) operations!: (typeof AI_OPS)[number][];
}

class VideoDto {
  @ApiProperty({ enum: ['transcode', 'hls', 'thumbnails', 'extract_audio'] }) @IsIn(['transcode', 'hls', 'thumbnails', 'extract_audio']) operation!: 'transcode' | 'hls' | 'thumbnails' | 'extract_audio';
  @ApiPropertyOptional({ enum: ['mp4', 'webm', 'mov'] }) @IsOptional() @IsIn(['mp4', 'webm', 'mov']) format?: 'mp4' | 'webm' | 'mov';
  @ApiPropertyOptional({ example: 720 }) @IsOptional() @IsInt() @Min(144) @Max(4320) height?: number;
  @ApiPropertyOptional({ enum: ['h264', 'h265', 'vp9', 'av1'] }) @IsOptional() @IsIn(['h264', 'h265', 'vp9', 'av1']) videoCodec?: 'h264' | 'h265' | 'vp9' | 'av1';
  @ApiPropertyOptional({ example: 'so_2,eo_12,br_1500k,fps_30', description: 'Advanced: any video transformation (trim, crop, bitrate, fps, watermark)' }) @IsOptional() @IsString() @MaxLength(600) transformation?: string;
  @ApiPropertyOptional({ example: 6 }) @IsOptional() @IsInt() @Min(1) @Max(20) count?: number;
  @ApiPropertyOptional({ enum: ['mp3', 'aac', 'm4a', 'ogg', 'wav', 'flac'] }) @IsOptional() @IsIn(['mp3', 'aac', 'm4a', 'ogg', 'wav', 'flac']) audioFormat?: string;
}

class AudioDto {
  @ApiProperty({ enum: ['mp3', 'aac', 'm4a', 'ogg', 'wav', 'flac'] }) @IsIn(['mp3', 'aac', 'm4a', 'ogg', 'wav', 'flac']) format!: string;
  @ApiPropertyOptional({ example: '192k' }) @IsOptional() @IsString() @MaxLength(10) bitrate?: string;
  @ApiPropertyOptional({ example: 'so_0,du_30' }) @IsOptional() @IsString() @MaxLength(200) transformation?: string;
}

class DocumentDto {
  @ApiProperty({ enum: ['compress', 'pages', 'convert'] }) @IsIn(['compress', 'pages', 'convert']) operation!: 'compress' | 'pages' | 'convert';
  @ApiPropertyOptional({ enum: ['screen', 'ebook', 'printer'] }) @IsOptional() @IsIn(['screen', 'ebook', 'printer']) quality?: 'screen' | 'ebook' | 'printer';
  @ApiPropertyOptional({ example: [1, 2, 3] }) @IsOptional() @IsArray() @ArrayMaxSize(200) @IsInt({ each: true }) pages?: number[];
  @ApiPropertyOptional({ enum: ['pdf', 'png', 'jpg'] }) @IsOptional() @IsIn(['pdf', 'png', 'jpg']) format?: 'pdf' | 'png' | 'jpg';
  @ApiPropertyOptional({ example: 1200 }) @IsOptional() @IsInt() @Min(100) @Max(4096) width?: number;
}

@ApiTags('Assets')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller('assets')
export class AssetOperationsController {
  constructor(
    private readonly assets: AssetsService,
    private readonly access: AccessService,
    private readonly media: MediaProcessingClient,
    private readonly presenter: AssetPresenter,
    private readonly queues: QueueService,
    private readonly prisma: PrismaService,
  ) {}

  private actor(principal: Principal) {
    return principal.kind === 'user' ? principal.userId : null;
  }

  @Post(':id/transform')
  @HttpCode(200)
  @ApiOperation({ summary: 'Render a transformation now and return its delivery URL', description: 'Uses the same derivative cache as the public origin. The URL is permanent for public assets and signed (1 hour) otherwise.' })
  async transform(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: TransformDto) {
    const { asset, project } = await this.assets.load(principal, id, 'transform');
    if (asset.deletedAt || asset.status !== 'READY') throw new BadRequestException('The asset is not ready');
    const steps = parseTransformation(body.transformation);
    const result = await this.media.renderImage(id, body.transformation);
    // Pin the negotiated format in the URL so the link serves exactly this rendition.
    const hasFormat = steps.some((s) => s.format && s.format !== 'auto');
    const urlTransformation = hasFormat ? serializeTransformation(steps) : [serializeTransformation(steps.map((s) => ({ ...s, format: s.format === 'auto' ? undefined : s.format }))), `f_${result.format}`].filter(Boolean).join(',');
    const ext = asset.category === 'IMAGE' ? asset.extension : result.format;
    const url = asset.access === 'PUBLIC' ? this.presenter.deliveryUrl(project, asset, urlTransformation, ext) : this.presenter.signedUrl(project, asset, 3600, urlTransformation, ext);
    return { url, size: result.size, width: result.width || null, height: result.height || null, format: result.format, cached: result.cached, transformation: urlTransformation, durationMs: result.durationMs };
  }

  @Post(':id/ai')
  @ApiOperation({ summary: 'Run AI analysis (tagging, captions/alt text, OCR, moderation, embeddings, quality, background removal)' })
  async ai(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: AiDto) {
    const { asset } = await this.assets.load(principal, id, 'ai:use');
    if (asset.category !== 'IMAGE' || asset.status !== 'READY' || asset.deletedAt) throw new BadRequestException('AI tools work on ready image assets');
    const analyze = body.operations.filter((o) => o !== 'remove_background');
    let first;
    if (body.operations.includes('remove_background')) {
      first = await this.queues.enqueue(QUEUES.ai, 'ai.remove_background', { assetId: id, version: asset.version }, { projectId: asset.projectId, assetId: id, createdById: this.actor(principal) });
    }
    if (analyze.length) {
      first = await this.queues.enqueue(QUEUES.ai, 'ai.analyze', { assetId: id, version: asset.version, operations: analyze }, { projectId: asset.projectId, assetId: id, createdById: this.actor(principal) });
    }
    return toJobDto(first!);
  }

  @Post(':id/video')
  @ApiOperation({ summary: 'Transcode, generate HLS, thumbnails or extract audio (asynchronous job)' })
  async video(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: VideoDto) {
    const { asset } = await this.assets.load(principal, id, 'transform');
    if (asset.category !== 'VIDEO' || asset.status !== 'READY' || asset.deletedAt) throw new BadRequestException('Video operations need a ready video asset');
    const meta = { projectId: asset.projectId, assetId: id, createdById: this.actor(principal) };
    switch (body.operation) {
      case 'hls':
        return toJobDto(await this.queues.enqueue(QUEUES.video, 'video.hls', { assetId: id, version: asset.version }, meta));
      case 'thumbnails':
        return toJobDto(await this.queues.enqueue(QUEUES.video, 'video.thumbnails', { assetId: id, version: asset.version, count: body.count ?? 6 }, meta));
      case 'extract_audio':
        return toJobDto(await this.queues.enqueue(QUEUES.video, 'video.extract_audio', { assetId: id, version: asset.version, format: body.audioFormat ?? 'mp3' }, meta));
      default: {
        const extra = body.transformation ? parseTransformation(body.transformation) : [];
        const base = { ...(body.height ? { height: body.height, crop: 'limit' as const } : {}), ...(body.videoCodec ? { videoCodec: body.videoCodec } : {}) };
        const steps = [{ ...extra.reduce((acc, s) => ({ ...acc, ...s }), {}), ...base }];
        const format = body.format ?? 'mp4';
        const transformation = serializeTransformation(steps.map((s) => ({ ...s, format: undefined })));
        return toJobDto(await this.queues.enqueue(QUEUES.video, 'video.transcode', { assetId: id, version: asset.version, transformation, canonical: `${transformation}|f_${format}`, format }, meta));
      }
    }
  }

  @Post(':id/audio')
  @ApiOperation({ summary: 'Convert or compress audio (asynchronous job)' })
  async audio(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: AudioDto) {
    const { asset } = await this.assets.load(principal, id, 'transform');
    if (asset.category !== 'AUDIO' || asset.status !== 'READY' || asset.deletedAt) throw new BadRequestException('Audio operations need a ready audio asset');
    const steps = [...(body.transformation ? parseTransformation(body.transformation) : []), ...(body.bitrate ? parseTransformation(`br_${body.bitrate}`) : [])];
    const transformation = serializeTransformation([steps.reduce((acc, s) => ({ ...acc, ...s }), {})].map((s) => ({ ...s, format: undefined })));
    return toJobDto(
      await this.queues.enqueue(QUEUES.audio, 'audio.convert', { assetId: id, version: asset.version, transformation, canonical: `${transformation}|f_${body.format}`, format: body.format }, { projectId: asset.projectId, assetId: id, createdById: this.actor(principal) }),
    );
  }

  @Post(':id/document')
  @ApiOperation({ summary: 'Compress a PDF, render pages to images, or convert Office files to PDF (asynchronous job)' })
  async document(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: DocumentDto) {
    const { asset } = await this.assets.load(principal, id, 'transform');
    if (asset.category !== 'DOCUMENT' || asset.status !== 'READY' || asset.deletedAt) throw new BadRequestException('Document operations need a ready document asset');
    const meta = { projectId: asset.projectId, assetId: id, createdById: this.actor(principal) };
    if (body.operation === 'compress') return toJobDto(await this.queues.enqueue(QUEUES.document, 'document.compress', { assetId: id, version: asset.version, preset: body.quality ?? 'ebook' }, meta));
    if (body.operation === 'convert') return toJobDto(await this.queues.enqueue(QUEUES.document, 'document.convert', { assetId: id, version: asset.version, format: 'pdf' }, meta));
    const pages = body.pages?.length ? body.pages : [1];
    return toJobDto(
      await this.queues.enqueue(QUEUES.document, 'document.pages', { assetId: id, version: asset.version, firstPage: Math.min(...pages), lastPage: Math.max(...pages), format: body.format === 'png' ? 'png' : 'jpg', width: body.width ?? 1200 }, meta),
    );
  }

  @Get(':id/similar')
  @ApiOperation({ summary: 'Visually similar images (CLIP embeddings via pgvector; perceptual hash fallback)' })
  async similar(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    const { asset, project } = await this.assets.load(principal, id, 'assets:read');
    const userId = this.actor(principal) ?? undefined;
    const hasEmbedding = await this.prisma.$queryRaw<{ ok: boolean }[]>`SELECT embedding IS NOT NULL AS ok FROM "Asset" WHERE id = ${id}::uuid`;
    if (hasEmbedding[0]?.ok) {
      const rows = await this.prisma.$queryRaw<{ id: string; score: number }[]>`
        SELECT b.id, 1 - (b.embedding <=> a.embedding) AS score FROM "Asset" a JOIN "Asset" b ON b."projectId" = a."projectId"
        WHERE a.id = ${id}::uuid AND b.id <> a.id AND b."deletedAt" IS NULL AND b.status = 'READY' AND b.embedding IS NOT NULL
        ORDER BY b.embedding <=> a.embedding LIMIT 24`;
      const assets = await this.prisma.asset.findMany({ where: { id: { in: rows.map((r) => r.id) } }, include: ASSET_INCLUDE });
      const dtos = await this.presenter.toDtos(project, assets, userId);
      return rows.map((r) => ({ asset: dtos.find((d) => d.id === r.id)!, score: Math.round(Number(r.score) * 1000) / 1000 })).filter((r) => r.asset && r.score >= 0.5);
    }
    if (!asset.phash) return [];
    // Hamming distance over 64-bit perceptual hashes.
    const candidates = await this.prisma.asset.findMany({ where: { projectId: asset.projectId, id: { not: id }, deletedAt: null, status: 'READY', phash: { not: null } }, select: { id: true, phash: true }, take: 10_000 });
    const target = BigInt(`0x${asset.phash}`);
    const scored = candidates
      .map((c) => {
        let x = target ^ BigInt(`0x${c.phash}`);
        let bits = 0;
        while (x) {
          bits += Number(x & 1n);
          x >>= 1n;
        }
        return { id: c.id, score: 1 - bits / 64 };
      })
      .filter((c) => c.score >= 0.8)
      .sort((a, b) => b.score - a.score)
      .slice(0, 24);
    const assets = await this.prisma.asset.findMany({ where: { id: { in: scored.map((s) => s.id) } }, include: ASSET_INCLUDE });
    const dtos = await this.presenter.toDtos(project, assets, userId);
    return scored.map((s) => ({ asset: dtos.find((d) => d.id === s.id)!, score: Math.round(s.score * 1000) / 1000 })).filter((r) => r.asset);
  }
}

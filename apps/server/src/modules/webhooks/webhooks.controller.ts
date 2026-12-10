import { BadRequestException, Body, Controller, Delete, Get, Headers, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBasicAuth, ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';
import { QUEUES, WEBHOOK_EVENTS, WebhookDeliveryDto, WebhookDto } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { QueueService } from '../../common/queue.service';
import { SecretBox, randomToken } from '../../common/crypto';
import { assertPublicHttpUrl } from '../../common/net';
import { uuidv7 } from '../../common/uuid';
import { PageQuery } from '../../common/pagination';
import { CurrentPrincipal } from '../auth/decorators';
import type { Principal } from '../auth/principal';
import { AccessService } from '../access/access.service';
import type { Webhook } from '../../generated/prisma/client';

class WebhookFieldsDto {
  @ApiPropertyOptional({ nullable: true, example: 'Production sync' }) @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) name?: string | null;
  @ApiPropertyOptional({ example: 'https://example.com/hooks/cloudmedia' }) @IsOptional() @IsString() @MaxLength(2000) url?: string;
  @ApiPropertyOptional({ enum: WEBHOOK_EVENTS, isArray: true }) @IsOptional() @IsArray() @ArrayMinSize(1) @IsIn(WEBHOOK_EVENTS, { each: true }) events?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

class CreateWebhookDto extends WebhookFieldsDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() projectId?: string;
  @ApiProperty() @IsString() @MaxLength(2000) declare url: string;
  @ApiProperty({ enum: WEBHOOK_EVENTS, isArray: true }) @IsArray() @ArrayMinSize(1) @IsIn(WEBHOOK_EVENTS, { each: true }) declare events: string[];
}

function dto(w: Webhook): WebhookDto {
  return {
    id: w.id,
    name: w.name,
    url: w.url,
    events: w.events,
    active: w.active,
    consecutiveFailures: w.consecutiveFailures,
    lastDeliveryAt: w.lastDeliveryAt?.toISOString() ?? null,
    lastStatusCode: w.lastStatusCode,
    createdAt: w.createdAt.toISOString(),
  };
}

@ApiTags('Webhooks')
@ApiBearerAuth()
@ApiBasicAuth()
@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly audit: AuditService,
    private readonly queues: QueueService,
    private readonly secretBox: SecretBox,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Rejects URLs that resolve to private/internal addresses (SSRF). */
  private async validateUrl(url: string): Promise<string> {
    try {
      const allowPrivate = !this.config.isProduction && process.env.WEBHOOKS_ALLOW_PRIVATE === 'true';
      const { url: parsed } = await assertPublicHttpUrl(url, allowPrivate);
      if (this.config.isProduction && parsed.protocol !== 'https:') throw new Error('Webhook URLs must use https');
      return parsed.toString();
    } catch (err) {
      throw new BadRequestException(`Invalid webhook URL: ${(err as Error).message}`);
    }
  }

  private async owned(principal: Principal, id: string) {
    const webhook = await this.prisma.webhook.findUnique({ where: { id } });
    if (!webhook) throw new NotFoundException('Webhook not found');
    const { project } = await this.access.project(principal, webhook.projectId, 'webhooks:manage');
    return { webhook, project };
  }

  @Get()
  @ApiQuery({ name: 'projectId', required: false })
  async list(@CurrentPrincipal() principal: Principal, @Query('projectId') projectId?: string, @Headers('x-project-id') header?: string) {
    const id = this.access.resolveProjectId(principal, projectId ?? header);
    await this.access.project(principal, id, 'webhooks:manage');
    return (await this.prisma.webhook.findMany({ where: { projectId: id }, orderBy: { createdAt: 'desc' } })).map(dto);
  }

  @Post()
  @ApiOperation({ summary: 'Create a webhook. The signing secret is returned once.', description: 'Deliveries are signed: X-CloudMedia-Signature: t=<unix>,v1=<hex HMAC_SHA256(secret, "<t>.<body>")>.' })
  async create(@CurrentPrincipal() principal: Principal, @Body() body: CreateWebhookDto, @Headers('x-project-id') header?: string) {
    const projectId = this.access.resolveProjectId(principal, body.projectId ?? header);
    const { project } = await this.access.project(principal, projectId, 'webhooks:manage');
    if ((await this.prisma.webhook.count({ where: { projectId } })) >= 25) throw new BadRequestException('A project can have at most 25 webhooks');
    const secret = `whsec_${randomToken(24)}`;
    const webhook = await this.prisma.webhook.create({
      data: { projectId, name: body.name ?? null, url: await this.validateUrl(body.url), events: [...new Set(body.events)], active: body.active ?? true, secretEncrypted: this.secretBox.encrypt(secret) },
    });
    await this.audit.record({ category: 'SECURITY', action: 'webhook.created', organizationId: project.organizationId, projectId, targetType: 'webhook', targetId: webhook.id, metadata: { url: webhook.url, events: webhook.events } });
    return { ...dto(webhook), secret };
  }

  @Get(':id')
  async get(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    return dto((await this.owned(principal, id)).webhook);
  }

  @Patch(':id')
  async update(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Body() body: WebhookFieldsDto) {
    const { webhook, project } = await this.owned(principal, id);
    const updated = await this.prisma.webhook.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.url ? { url: await this.validateUrl(body.url) } : {}),
        ...(body.events ? { events: [...new Set(body.events)] } : {}),
        ...(body.active !== undefined ? { active: body.active, ...(body.active ? { consecutiveFailures: 0 } : {}) } : {}),
      },
    });
    await this.audit.record({ category: 'SECURITY', action: 'webhook.updated', organizationId: project.organizationId, projectId: webhook.projectId, targetType: 'webhook', targetId: id });
    return dto(updated);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    const { webhook, project } = await this.owned(principal, id);
    await this.prisma.webhook.delete({ where: { id } });
    await this.audit.record({ category: 'SECURITY', action: 'webhook.deleted', organizationId: project.organizationId, projectId: webhook.projectId, targetType: 'webhook', targetId: id });
  }

  @Post(':id/rotate-secret')
  @HttpCode(200)
  @ApiOperation({ summary: 'Generate a new signing secret (returned once)' })
  async rotate(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    const { webhook, project } = await this.owned(principal, id);
    const secret = `whsec_${randomToken(24)}`;
    const updated = await this.prisma.webhook.update({ where: { id }, data: { secretEncrypted: this.secretBox.encrypt(secret) } });
    await this.audit.record({ category: 'SECURITY', action: 'webhook.secret_rotated', organizationId: project.organizationId, projectId: webhook.projectId, targetType: 'webhook', targetId: id });
    return { ...dto(updated), secret };
  }

  @Post(':id/test')
  @HttpCode(202)
  @ApiOperation({ summary: 'Queue a signed test delivery (event "webhook.test")' })
  async test(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string) {
    const { webhook } = await this.owned(principal, id);
    const payload = { id: uuidv7(), event: 'webhook.test', createdAt: new Date().toISOString(), projectId: webhook.projectId, data: { message: 'This is a test delivery from CloudMedia.' } };
    await this.queues.dispatch(QUEUES.webhook, 'deliver', { webhookId: id, payload }, { attempts: 1 });
    return { queued: true, deliveryId: payload.id };
  }

  @Get(':id/deliveries')
  @ApiOperation({ summary: 'Recent delivery attempts (30-day retention)' })
  async deliveries(@CurrentPrincipal() principal: Principal, @Param('id', ParseUUIDPipe) id: string, @Query() query: PageQuery) {
    await this.owned(principal, id);
    const where = { webhookId: id };
    const [rows, total] = await Promise.all([
      this.prisma.webhookDelivery.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.webhookDelivery.count({ where }),
    ]);
    const items: (WebhookDeliveryDto & { payload: unknown; responseSnippet: string | null })[] = rows.map((d) => ({
      id: d.id,
      event: d.event,
      success: d.success,
      statusCode: d.statusCode,
      error: d.error,
      durationMs: d.durationMs,
      attempt: d.attempt,
      payload: d.payload,
      responseSnippet: d.responseSnippet,
      createdAt: d.createdAt.toISOString(),
    }));
    return { items, total, page: query.page, pageSize: query.pageSize, totalPages: Math.max(1, Math.ceil(total / query.pageSize)) };
  }
}

import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createHmac } from 'node:crypto';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { PrismaService } from '../../common/prisma.service';
import { SettingsService } from '../../common/settings.service';
import { SecretBox } from '../../common/crypto';
import { assertPublicHttpUrl } from '../../common/net';
import { MailTemplate, renderMail } from '../../modules/notifications/mail.service';
import { PermanentJobError } from '../job-types';

const MAX_CONSECUTIVE_FAILURES = 50;

/** Signature header value: t=<unix>,v1=<hex HMAC_SHA256(secret, "<t>.<body>")>. */
export function webhookSignature(secret: string, body: string, timestamp: number): string {
  return `t=${timestamp},v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

@Injectable()
export class NotifyProcessor {
  private readonly logger = new Logger(NotifyProcessor.name);
  private transport?: { key: string; transporter: Transporter };

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly secretBox: SecretBox,
  ) {}

  /** SMTP transport from admin settings (if configured) or the environment. */
  private async transporter(): Promise<{ transporter: Transporter; from: string }> {
    const s = await this.settings.email();
    const host = s.host ?? this.config.SMTP_HOST;
    if (!host) throw new PermanentJobError('SMTP is not configured');
    const port = s.port ?? this.config.SMTP_PORT;
    const user = s.user ?? this.config.SMTP_USER;
    const pass = s.passwordEncrypted ? this.secretBox.decrypt(s.passwordEncrypted) : this.config.SMTP_PASSWORD;
    const secure = s.secure ?? this.config.SMTP_SECURE;
    const key = JSON.stringify([host, port, user, secure, !!pass]);
    if (this.transport?.key !== key) {
      this.transport = { key, transporter: nodemailer.createTransport({ host, port, secure, auth: user ? { user, pass } : undefined, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000 }) };
    }
    return { transporter: this.transport.transporter, from: s.from ?? this.config.MAIL_FROM };
  }

  async email(data: Record<string, unknown>) {
    const to = String(data.to ?? '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new PermanentJobError('Invalid recipient');
    const mail = renderMail(this.config.APP_NAME, data as unknown as MailTemplate);
    const { transporter, from } = await this.transporter();
    const info = await transporter.sendMail({ from, to, subject: mail.subject, text: mail.text, html: mail.html });
    return { messageId: info.messageId, template: data.template };
  }

  /**
   * Delivers one webhook event. The target host is resolved and checked against private ranges
   * immediately before connecting, and the connection is pinned to that address (no DNS
   * rebinding); redirects are not followed.
   */
  async webhook(data: Record<string, unknown>, attempt: number) {
    const webhook = await this.prisma.webhook.findUnique({ where: { id: String(data.webhookId) } });
    if (!webhook || !webhook.active) return { skipped: 'webhook removed or disabled' };
    const payload = data.payload as Record<string, unknown>;
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = webhookSignature(this.secretBox.decrypt(webhook.secretEncrypted), body, timestamp);
    const started = Date.now();
    let statusCode: number | undefined;
    let snippet = '';
    let error: string | undefined;
    try {
      const target = await assertPublicHttpUrl(webhook.url, !this.config.isProduction && process.env.WEBHOOKS_ALLOW_PRIVATE === 'true');
      const result = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const request = (target.url.protocol === 'https:' ? httpsRequest : httpRequest)(
          {
            host: target.address,
            family: target.family,
            servername: target.url.hostname,
            port: target.url.port || (target.url.protocol === 'https:' ? 443 : 80),
            path: `${target.url.pathname}${target.url.search}`,
            method: 'POST',
            headers: {
              Host: target.url.host,
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body),
              'User-Agent': `${this.config.APP_NAME}-Webhooks/1.0`,
              'X-CloudMedia-Event': String(payload.event),
              'X-CloudMedia-Delivery': String(payload.id),
              'X-CloudMedia-Signature': signature,
            },
            timeout: 10_000,
          },
          (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (chunk: string) => {
              if (text.length < 2048) text += chunk;
            });
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
          },
        );
        request.on('timeout', () => request.destroy(new Error('Timed out after 10s')));
        request.on('error', reject);
        request.end(body);
      });
      statusCode = result.status;
      snippet = result.body.slice(0, 1000);
      if (statusCode < 200 || statusCode >= 300) error = `HTTP ${statusCode}`;
    } catch (err) {
      error = (err as Error).message;
    }
    const success = !error;
    await this.prisma.webhookDelivery.create({ data: { webhookId: webhook.id, event: String(payload.event), payload: payload as object, success, statusCode, error, responseSnippet: snippet || null, durationMs: Date.now() - started, attempt } });
    const failures = success ? 0 : webhook.consecutiveFailures + 1;
    await this.prisma.webhook.update({
      where: { id: webhook.id },
      data: { lastDeliveryAt: new Date(), lastStatusCode: statusCode ?? null, consecutiveFailures: failures, ...(failures >= MAX_CONSECUTIVE_FAILURES ? { active: false } : {}) },
    });
    if (!success) {
      if (failures >= MAX_CONSECUTIVE_FAILURES) this.logger.warn(`Webhook ${webhook.id} disabled after ${failures} consecutive failures`);
      throw new Error(`Webhook delivery failed: ${error}`);
    }
    return { statusCode, durationMs: Date.now() - started };
  }
}

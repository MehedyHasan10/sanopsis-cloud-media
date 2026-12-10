import { Inject, Injectable } from '@nestjs/common';
import { QUEUES } from '@cloudmedia/shared';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { QueueService } from '../../common/queue.service';

export type MailTemplate =
  | { template: 'verify-email'; vars: { name: string; link: string } }
  | { template: 'reset-password'; vars: { name: string; link: string } }
  | { template: 'confirm-email-change'; vars: { name: string; link: string } }
  | { template: 'password-changed'; vars: { name: string } }
  | { template: 'two-factor-changed'; vars: { name: string; enabled: boolean } }
  | { template: 'invitation'; vars: { organization: string; inviter: string; role: string; link: string } }
  | { template: 'storage-alert'; vars: { level: string; usedPercent: number; detail: string } }
  | { template: 'test'; vars: Record<string, never> };

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function layout(appName: string, title: string, paragraphs: string[], action?: { label: string; link: string }): RenderedMail {
  const htmlBody = paragraphs.map((p) => `<p style="margin:0 0 14px;line-height:1.55">${escape(p)}</p>`).join('');
  const button = action
    ? `<p style="margin:22px 0"><a href="${escape(action.link)}" style="background:#4f46e5;color:#fff;padding:11px 18px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">${escape(action.label)}</a></p><p style="font-size:12px;color:#64748b;word-break:break-all">${escape(action.link)}</p>`
    : '';
  return {
    subject: `${title} — ${appName}`,
    text: [...paragraphs, action ? `${action.label}: ${action.link}` : ''].filter(Boolean).join('\n\n'),
    html: `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a"><div style="max-width:520px;margin:32px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:32px"><div style="font-weight:700;font-size:18px;color:#4f46e5;margin-bottom:20px">${escape(appName)}</div><h1 style="font-size:20px;margin:0 0 16px">${escape(title)}</h1>${htmlBody}${button}<p style="font-size:12px;color:#94a3b8;margin-top:28px">If you did not request this, you can ignore this email.</p></div></body></html>`,
  };
}

export function renderMail(appName: string, mail: MailTemplate): RenderedMail {
  switch (mail.template) {
    case 'verify-email':
      return layout(appName, 'Verify your email address', [`Hi ${mail.vars.name},`, 'Confirm your email address to activate your account. The link expires in 24 hours.'], { label: 'Verify email', link: mail.vars.link });
    case 'reset-password':
      return layout(appName, 'Reset your password', [`Hi ${mail.vars.name},`, 'We received a request to reset your password. The link expires in 1 hour and can be used once.'], { label: 'Choose a new password', link: mail.vars.link });
    case 'confirm-email-change':
      return layout(appName, 'Confirm your new email address', [`Hi ${mail.vars.name},`, 'Confirm this address to finish changing the email on your account.'], { label: 'Confirm email', link: mail.vars.link });
    case 'password-changed':
      return layout(appName, 'Your password was changed', [`Hi ${mail.vars.name},`, 'Your password was changed and all other sessions were signed out. If this was not you, reset your password immediately and contact your administrator.']);
    case 'two-factor-changed':
      return layout(appName, `Two-factor authentication ${mail.vars.enabled ? 'enabled' : 'disabled'}`, [`Hi ${mail.vars.name},`, `Two-factor authentication was ${mail.vars.enabled ? 'enabled' : 'disabled'} on your account.`]);
    case 'invitation':
      return layout(appName, `Join ${mail.vars.organization}`, [`${mail.vars.inviter} invited you to join ${mail.vars.organization} as ${mail.vars.role}.`, 'The invitation expires in 7 days.'], { label: 'Accept invitation', link: mail.vars.link });
    case 'storage-alert':
      return layout(appName, `Storage ${mail.vars.level}: ${mail.vars.usedPercent.toFixed(1)}% used`, [mail.vars.detail]);
    case 'test':
      return layout(appName, 'Test email', ['Your email configuration works.']);
  }
}

/** Queues transactional email; the worker renders and delivers it over SMTP. */
@Injectable()
export class MailService {
  constructor(
    private readonly queues: QueueService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async send(to: string, mail: MailTemplate): Promise<void> {
    await this.queues.dispatch(QUEUES.email, mail.template, { to, ...mail }, { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } });
  }

  link(path: string, params: Record<string, string>): string {
    return `${this.config.WEB_URL}${path}?${new URLSearchParams(params).toString()}`;
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
const REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_MAIL_FROM = 'Travel Route Planner <onboarding@resend.dev>';
const DEFAULT_FRONTEND_ORIGIN = 'http://localhost:5173';

export type MailLocale = 'vi' | 'en';

export interface PasswordResetEmailParams {
  to: string;
  displayName: string;
  resetUrl: string;
  locale: MailLocale;
}

export interface EmailVerificationEmailParams {
  to: string;
  displayName: string;
  verifyUrl: string;
  locale: MailLocale;
}

export interface MailSendResult {
  delivered: boolean;
  mode: 'resend' | 'console';
}

interface MailTemplate {
  subject: string;
  html: string;
  text: string;
}

@Injectable()
export class MailerService {
  private readonly logger = new Logger(MailerService.name);

  constructor(private readonly configService: ConfigService) {}

  buildFrontendActionUrl(path: '/reset-password' | '/verify-email', rawToken: string): string {
    return `${this.frontendOrigin()}${path}?token=${encodeURIComponent(rawToken)}`;
  }

  async sendPasswordResetEmail(
    params: PasswordResetEmailParams,
  ): Promise<MailSendResult> {
    const template = buildPasswordResetTemplate(params);
    return this.send({
      to: params.to,
      ...template,
      fallbackLabel: 'Password reset link',
      fallbackUrl: params.resetUrl,
    });
  }

  async sendEmailVerificationEmail(
    params: EmailVerificationEmailParams,
  ): Promise<MailSendResult> {
    const template = buildEmailVerificationTemplate(params);
    return this.send({
      to: params.to,
      ...template,
      fallbackLabel: 'Email verification link',
      fallbackUrl: params.verifyUrl,
    });
  }

  private async send(input: {
    to: string;
    subject: string;
    html: string;
    text: string;
    fallbackLabel: string;
    fallbackUrl: string;
  }): Promise<MailSendResult> {
    const apiKey = this.resendApiKey();
    if (apiKey === null) {
      this.logger.log(`${input.fallbackLabel} for ${input.to}: ${input.fallbackUrl}`);
      return { delivered: false, mode: 'console' };
    }

    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.mailFrom(),
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const body = await safeReadBody(response);
      this.logger.error(
        `Resend email delivery failed (status=${response.status}, body=${body})`,
      );
      throw new Error(`Resend email delivery failed with status ${response.status}`);
    }

    return { delivered: true, mode: 'resend' };
  }

  private resendApiKey(): string | null {
    const raw = this.configService.get<string>('RESEND_API_KEY');
    if (typeof raw !== 'string') {
      return null;
    }
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private mailFrom(): string {
    const raw = this.configService.get<string>('MAIL_FROM');
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      return DEFAULT_MAIL_FROM;
    }
    return raw.trim();
  }

  private frontendOrigin(): string {
    const configured = this.configService.get<string>('FRONTEND_URL');
    if (typeof configured === 'string' && configured.trim().length > 0) {
      return stripTrailingSlashes(configured.trim());
    }
    const corsOrigin = this.configService.get<string>('CORS_ORIGIN');
    if (typeof corsOrigin === 'string') {
      const first = corsOrigin
        .split(',')
        .map((origin) => origin.trim())
        .find((origin) => origin.length > 0);
      if (first) {
        return stripTrailingSlashes(first);
      }
    }
    return DEFAULT_FRONTEND_ORIGIN;
  }
}

function buildPasswordResetTemplate(params: PasswordResetEmailParams): MailTemplate {
  const safeName = escapeHtml(params.displayName);
  const safeUrl = escapeHtml(params.resetUrl);

  if (params.locale === 'en') {
    const subject = 'Reset your Travel Route Planner password';
    const text = [
      `Hi ${params.displayName},`,
      '',
      'We received a request to reset your Travel Route Planner password.',
      'Use the link below to set a new password. This link expires in 30 minutes.',
      '',
      params.resetUrl,
      '',
      'If you did not request this, you can safely ignore this email.',
    ].join('\n');
    const html = wrapEmailHtml({
      lang: 'en',
      preheader: 'Reset your password. This link expires in 30 minutes.',
      title: 'Reset your password',
      greeting: `Hi ${safeName},`,
      body: 'We received a request to reset your Travel Route Planner password. Click the button below to choose a new password.',
      ctaLabel: 'Reset password',
      ctaUrl: safeUrl,
      footnote:
        'This link expires in 30 minutes. If you did not request a password reset, you can safely ignore this email.',
      plainUrl: safeUrl,
    });
    return { subject, html, text };
  }

  const subject = 'Đặt lại mật khẩu Travel Route Planner';
  const text = [
    `Chào ${params.displayName},`,
    '',
    'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản Travel Route Planner của bạn.',
    'Hãy dùng liên kết bên dưới để tạo mật khẩu mới. Liên kết này sẽ hết hạn sau 30 phút.',
    '',
    params.resetUrl,
    '',
    'Nếu bạn không yêu cầu đặt lại mật khẩu, bạn có thể bỏ qua email này.',
  ].join('\n');
  const html = wrapEmailHtml({
    lang: 'vi',
    preheader: 'Đặt lại mật khẩu của bạn. Liên kết hết hạn sau 30 phút.',
    title: 'Đặt lại mật khẩu',
    greeting: `Chào ${safeName},`,
    body: 'Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản Travel Route Planner của bạn. Nhấn nút bên dưới để tạo mật khẩu mới.',
    ctaLabel: 'Đặt lại mật khẩu',
    ctaUrl: safeUrl,
    footnote:
      'Liên kết này sẽ hết hạn sau 30 phút. Nếu bạn không yêu cầu đặt lại mật khẩu, bạn có thể bỏ qua email này.',
    plainUrl: safeUrl,
  });
  return { subject, html, text };
}

function buildEmailVerificationTemplate(
  params: EmailVerificationEmailParams,
): MailTemplate {
  const safeName = escapeHtml(params.displayName);
  const safeUrl = escapeHtml(params.verifyUrl);

  if (params.locale === 'en') {
    const subject = 'Verify your Travel Route Planner email';
    const text = [
      `Hi ${params.displayName},`,
      '',
      'Please confirm your email address to finish setting up your Travel Route Planner account.',
      'This link expires in 24 hours.',
      '',
      params.verifyUrl,
      '',
      'If you did not create this account, you can ignore this email.',
    ].join('\n');
    const html = wrapEmailHtml({
      lang: 'en',
      preheader: 'Confirm your email address. This link expires in 24 hours.',
      title: 'Verify your email',
      greeting: `Hi ${safeName},`,
      body: 'Please confirm your email address to finish setting up your Travel Route Planner account.',
      ctaLabel: 'Verify email',
      ctaUrl: safeUrl,
      footnote:
        'This link expires in 24 hours. If you did not create this account, you can ignore this email.',
      plainUrl: safeUrl,
    });
    return { subject, html, text };
  }

  const subject = 'Xác thực email Travel Route Planner';
  const text = [
    `Chào ${params.displayName},`,
    '',
    'Vui lòng xác nhận địa chỉ email để hoàn tất thiết lập tài khoản Travel Route Planner của bạn.',
    'Liên kết này sẽ hết hạn sau 24 giờ.',
    '',
    params.verifyUrl,
    '',
    'Nếu bạn không tạo tài khoản này, bạn có thể bỏ qua email này.',
  ].join('\n');
  const html = wrapEmailHtml({
    lang: 'vi',
    preheader: 'Xác nhận địa chỉ email của bạn. Liên kết hết hạn sau 24 giờ.',
    title: 'Xác thực email',
    greeting: `Chào ${safeName},`,
    body: 'Vui lòng xác nhận địa chỉ email để hoàn tất thiết lập tài khoản Travel Route Planner của bạn.',
    ctaLabel: 'Xác thực email',
    ctaUrl: safeUrl,
    footnote:
      'Liên kết này sẽ hết hạn sau 24 giờ. Nếu bạn không tạo tài khoản này, bạn có thể bỏ qua email này.',
    plainUrl: safeUrl,
  });
  return { subject, html, text };
}

function wrapEmailHtml(input: {
  lang: MailLocale;
  preheader: string;
  title: string;
  greeting: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
  footnote: string;
  plainUrl: string;
}): string {
  return `<!doctype html>
<html lang="${input.lang}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(input.title)}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f5f7f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preheader)}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f5f7f7;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:12px;padding:32px 24px;">
            <tr>
              <td style="font-size:14px;line-height:20px;color:#0d9488;font-weight:700;letter-spacing:0.02em;">Travel Route Planner</td>
            </tr>
            <tr>
              <td style="padding-top:20px;font-size:24px;line-height:32px;font-weight:700;color:#111827;">${escapeHtml(input.title)}</td>
            </tr>
            <tr>
              <td style="padding-top:16px;font-size:16px;line-height:24px;color:#1f2937;">${input.greeting}</td>
            </tr>
            <tr>
              <td style="padding-top:12px;font-size:16px;line-height:24px;color:#374151;">${escapeHtml(input.body)}</td>
            </tr>
            <tr>
              <td style="padding-top:24px;padding-bottom:8px;">
                <a href="${input.ctaUrl}" style="display:inline-block;background-color:#0d9488;color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;line-height:20px;padding:12px 20px;border-radius:8px;">${escapeHtml(input.ctaLabel)}</a>
              </td>
            </tr>
            <tr>
              <td style="padding-top:20px;font-size:13px;line-height:20px;color:#6b7280;">${escapeHtml(input.footnote)}</td>
            </tr>
            <tr>
              <td style="padding-top:16px;font-size:12px;line-height:18px;color:#6b7280;word-break:break-word;">
                ${input.plainUrl}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, '');
}

async function safeReadBody(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.slice(0, 500);
  } catch {
    return '<unreadable>';
  }
}

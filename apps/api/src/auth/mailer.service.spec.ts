import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailerService } from './mailer.service.js';

function createService(configValues: Record<string, string | undefined>) {
  const config = {
    get: vi.fn((key: string) => configValues[key]),
  } as unknown as ConfigService;
  return { service: new MailerService(config), config };
}

describe('MailerService', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('builds frontend action URLs with encoded tokens and trimmed origin', () => {
    const { service } = createService({
      FRONTEND_URL: 'https://app.example.com/',
    });

    expect(
      service.buildFrontendActionUrl('/reset-password', 'tok/en+with space'),
    ).toBe('https://app.example.com/reset-password?token=tok%2Fen%2Bwith%20space');
  });

  it('falls back to console mode when RESEND_API_KEY is unset', async () => {
    const { service } = createService({
      RESEND_API_KEY: '   ',
      FRONTEND_URL: 'http://localhost:5173',
      MAIL_FROM: 'Travel Route Planner <noreply@example.com>',
    });
    const logSpy = vi.spyOn((service as unknown as { logger: { log: (...args: unknown[]) => void } }).logger, 'log');

    const result = await service.sendPasswordResetEmail({
      to: 'user@example.com',
      displayName: 'An',
      resetUrl: 'https://app.example.com/reset-password?token=abc',
      locale: 'vi',
    });

    expect(result).toEqual({ delivered: false, mode: 'console' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringContaining('https://app.example.com/reset-password?token=abc'),
    );
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('user@example.com'));
  });

  it('sends a Vietnamese password reset email via Resend with expected payload', async () => {
    const { service } = createService({
      RESEND_API_KEY: 're_test_key',
      FRONTEND_URL: 'https://app.example.com',
      MAIL_FROM: 'Travel Route Planner <noreply@example.com>',
    });
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: 'email-id' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await service.sendPasswordResetEmail({
      to: 'user@example.com',
      displayName: 'An <Nguyen>',
      resetUrl: 'https://app.example.com/reset-password?token=abc&x=1',
      locale: 'vi',
    });

    expect(result).toEqual({ delivered: true, mode: 'resend' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      Authorization: 'Bearer re_test_key',
      'Content-Type': 'application/json',
    });

    const body = JSON.parse(init.body as string) as {
      from: string;
      to: string[];
      subject: string;
      html: string;
      text: string;
    };
    expect(body.from).toBe('Travel Route Planner <noreply@example.com>');
    expect(body.to).toEqual(['user@example.com']);
    expect(body.subject).toContain('Đặt lại mật khẩu');
    expect(body.html).toContain('An &lt;Nguyen&gt;');
    expect(body.html).toContain('https://app.example.com/reset-password?token=abc&amp;x=1');
    expect(body.html).toContain('#0d9488');
    expect(body.html).toContain('30 phút');
    expect(body.text).toContain('An <Nguyen>');
    expect(body.text).toContain('https://app.example.com/reset-password?token=abc&x=1');
    expect(body.text).toContain('30 phút');
    expect(body.subject).toContain('Xếp Chuyến Đi');
    expect(body.html).toContain('Xếp Chuyến Đi');
    expect(body.text).toContain('Xếp Chuyến Đi');
    expect(body.subject).not.toContain('Travel Route Planner');
    expect(body.html).not.toContain('Travel Route Planner');
    expect(body.text).not.toContain('Travel Route Planner');
  });

  it('sends an English verification email via Resend', async () => {
    const { service } = createService({
      RESEND_API_KEY: 're_test_key',
      FRONTEND_URL: 'https://app.example.com',
      MAIL_FROM: 'Travel Route Planner <noreply@example.com>',
    });
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: 'email-id' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await service.sendEmailVerificationEmail({
      to: 'user@example.com',
      displayName: 'Alex "A"',
      verifyUrl: 'https://app.example.com/verify-email?token=xyz',
      locale: 'en',
    });

    expect(result).toEqual({ delivered: true, mode: 'resend' });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as {
      subject: string;
      html: string;
      text: string;
    };
    expect(body.subject).toBe('Verify your Travel Route Planner email');
    expect(body.html).toContain('Travel Route Planner');
    expect(body.html).toContain('Alex &quot;A&quot;');
    expect(body.html).toContain('24 hours');
    expect(body.html).toContain('Verify email');
    expect(body.text).toContain('24 hours');
    expect(body.text).toContain('https://app.example.com/verify-email?token=xyz');
  });

  it('throws on a non-2xx Resend response without leaking the API key', async () => {
    const { service } = createService({
      RESEND_API_KEY: 'super-secret-key',
      FRONTEND_URL: 'https://app.example.com',
      MAIL_FROM: 'Travel Route Planner <noreply@example.com>',
    });
    fetchMock.mockResolvedValue(
      new Response('provider error body', {
        status: 500,
        headers: { 'Content-Type': 'text/plain' },
      }),
    );
    const errorSpy = vi.spyOn((service as unknown as { logger: { error: (...args: unknown[]) => void } }).logger, 'error');

    await expect(
      service.sendEmailVerificationEmail({
        to: 'user@example.com',
        displayName: 'An',
        verifyUrl: 'https://app.example.com/verify-email?token=xyz',
        locale: 'vi',
      }),
    ).rejects.toThrow('Resend email delivery failed with status 500');

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = String(errorSpy.mock.calls[0]?.[0]);
    expect(logged).toContain('500');
    expect(logged).not.toContain('super-secret-key');
  });
});

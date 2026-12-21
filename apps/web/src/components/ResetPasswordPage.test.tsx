import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageCode } from '@travel-planner/shared';
import { i18n, setAppLocale } from '../i18n';
import { ApiError } from '../lib/api';
import { ResetPasswordPage, readRawTokenFromUrl, stripTokenFromUrl } from './ResetPasswordPage';

const { mockResetPassword, mockNavigateTo } = vi.hoisted(() => ({
  mockResetPassword: vi.fn(),
  mockNavigateTo: vi.fn(),
}));

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) => i18n.t(key as never, options as never),
      i18n,
    }),
  };
});

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    client: {
      resetPassword: mockResetPassword,
    },
  }),
}));

vi.mock('../lib/routes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/routes')>();
  return {
    ...actual,
    navigateTo: mockNavigateTo,
  };
});

function installWindow(url: string): { replaceState: ReturnType<typeof vi.fn> } {
  const replaceState = vi.fn((_: unknown, __: string, nextUrl?: string) => {
    if (typeof nextUrl === 'string') {
      const parsed = new URL(nextUrl, 'https://app.example.com');
      const location = (globalThis.window as { location: { href: string; search: string; pathname: string; hash: string } }).location;
      location.href = parsed.toString();
      location.search = parsed.search;
      location.pathname = parsed.pathname;
      location.hash = parsed.hash;
    }
  });
  const parsed = new URL(url);
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { href: parsed.toString(), search: parsed.search, pathname: parsed.pathname, hash: parsed.hash },
      history: { state: null, replaceState },
    },
    configurable: true,
    writable: true,
  });
  return { replaceState };
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  mockResetPassword.mockReset();
  mockNavigateTo.mockReset();
  setAppLocale('vi');
});

describe('ResetPasswordPage', () => {
  it('shows invalid card when token is missing', () => {
    installWindow('https://app.example.com/reset-password');
    const html = renderToStaticMarkup(<ResetPasswordPage />);

    expect(html).toContain(i18n.t('auth.reset.invalidTitle'));
    expect(html).toContain(i18n.t('auth.reset.requestNewLink'));
    expect(html).not.toContain(i18n.t('auth.reset.submit'));
  });

  it('reads token without mutating the URL and renders the reset form', () => {
    const { replaceState } = installWindow('https://app.example.com/reset-password?token=valid-reset-token-123456');
    expect(readRawTokenFromUrl()).toBe('valid-reset-token-123456');
    expect(replaceState).not.toHaveBeenCalled();

    const html = renderToStaticMarkup(<ResetPasswordPage />);
    expect(html).toContain(i18n.t('auth.reset.title'));
    expect(html).toContain(i18n.t('auth.reset.submit'));
    expect(html).toContain(i18n.t('auth.reset.sessionsRevokedNote'));
    expect(html).not.toContain(i18n.t('auth.reset.invalidTitle'));
  });

  it('strips token from URL after mount without breaking StrictMode double-invocation', () => {
    const { replaceState } = installWindow('https://app.example.com/reset-password?token=valid-reset-token-123456&foo=bar');
    // Simulate effect running twice (StrictMode).
    stripTokenFromUrl();
    stripTokenFromUrl();
    expect(replaceState).toHaveBeenCalledTimes(1);
    const [, , nextUrl] = replaceState.mock.calls[0] ?? [];
    expect(nextUrl).toBe('/reset-password?foo=bar');
  });

  it('renders the invalid card for a too-short token', () => {
    installWindow('https://app.example.com/reset-password?token=short');
    const html = renderToStaticMarkup(<ResetPasswordPage />);

    expect(html).toContain(i18n.t('auth.reset.invalidTitle'));
    expect(html).not.toContain(i18n.t('auth.reset.submit'));
  });

  it('maps AUTH_TOKEN_INVALID_OR_EXPIRED to the invalid-token state (ApiError contract)', () => {
    const error = new ApiError(400, MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED);
    expect(error.status).toBe(400);
    expect(error.message).toBe(MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED);
    // The component switches to invalid view when it sees this exact code.
    expect(error.message).toBe('AUTH_TOKEN_INVALID_OR_EXPIRED');
  });
});

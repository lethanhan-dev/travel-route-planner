import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageCode } from '@travel-planner/shared';
import { i18n, setAppLocale } from '../i18n';
import {
  VerifyEmailPage,
  requestVerifyEmailOnce,
  resetVerifyEmailCacheForTests,
} from './VerifyEmailPage';

const { mockVerifyEmail, mockRefreshProfile, mockNavigateTo, authState } = vi.hoisted(() => ({
  mockVerifyEmail: vi.fn(),
  mockRefreshProfile: vi.fn(),
  mockNavigateTo: vi.fn(),
  authState: { status: 'anonymous' as 'anonymous' | 'authenticated' },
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
    status: authState.status,
    client: {
      verifyEmail: mockVerifyEmail,
    },
    refreshProfile: mockRefreshProfile,
  }),
}));

vi.mock('../lib/routes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/routes')>();
  return {
    ...actual,
    navigateTo: mockNavigateTo,
  };
});

function installWindow(url: string): void {
  const parsed = new URL(url);
  Object.defineProperty(globalThis, 'window', {
    value: {
      location: { href: parsed.toString(), search: parsed.search, pathname: parsed.pathname, hash: parsed.hash },
      history: { state: null, replaceState: vi.fn() },
    },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window');
  resetVerifyEmailCacheForTests();
  mockVerifyEmail.mockReset();
  mockRefreshProfile.mockReset();
  mockNavigateTo.mockReset();
  authState.status = 'anonymous';
  setAppLocale('vi');
});

describe('VerifyEmailPage', () => {
  it('shows the error card when token is missing or too short', () => {
    installWindow('https://app.example.com/verify-email');
    const html = renderToStaticMarkup(<VerifyEmailPage />);

    expect(html).toContain(i18n.t('auth.verify.errorTitle'));
    expect(html).toContain(i18n.t(`messages.${MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED}`));
    expect(html).toContain(i18n.t('auth.reset.backToLogin'));
  });

  it('renders the missing-token error in English after switching locale', () => {
    setAppLocale('en');
    installWindow('https://app.example.com/verify-email');
    const html = renderToStaticMarkup(<VerifyEmailPage />);

    expect(html).toContain(i18n.t(`messages.${MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED}`));
    expect(html).toContain('Back to sign in');
  });

  it('shows resend hint and open-app CTA for authenticated users with an invalid token', () => {
    authState.status = 'authenticated';
    installWindow('https://app.example.com/verify-email?token=short');
    const html = renderToStaticMarkup(<VerifyEmailPage />);

    expect(html).toContain(i18n.t('auth.verify.errorTitle'));
    expect(html).toContain(i18n.t('auth.verify.resendHint'));
    expect(html).toContain(i18n.t('auth.verify.openApp'));
  });

  it('renders loading state initially when a valid-length token is present', () => {
    installWindow('https://app.example.com/verify-email?token=valid-verify-token-123456');
    const html = renderToStaticMarkup(<VerifyEmailPage />);

    expect(html).toContain(i18n.t('auth.verify.loading'));
    expect(html).toContain('animate-spin');
  });

  it('deduplicates concurrent or repeated verify calls for the same token (StrictMode-safe)', async () => {
    const verifyFn = vi.fn().mockResolvedValue(undefined);

    const first = requestVerifyEmailOnce('strict-token-123456', verifyFn);
    const second = requestVerifyEmailOnce('strict-token-123456', verifyFn);

    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(verifyFn).toHaveBeenCalledTimes(1);
    expect(verifyFn).toHaveBeenCalledWith('strict-token-123456');
  });
});

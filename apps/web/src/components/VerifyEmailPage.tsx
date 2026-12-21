import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Loader2, MapPinned } from 'lucide-react';
import { MessageCode } from '@travel-planner/shared';
import { useAuth } from '../contexts/AuthContext';
import { describeApiError } from '../lib/api';
import { navigateTo } from '../lib/routes';
import { readRawTokenFromUrl } from './ResetPasswordPage';
import { LanguageSwitcher } from './common';

const MIN_TOKEN_LENGTH = 16;

/** Deduplicates one-shot verify requests per token so React 19 StrictMode double-mounts never burn a token twice. */
const verifyRequests = new Map<string, Promise<void>>();

export function resetVerifyEmailCacheForTests(): void {
  verifyRequests.clear();
}

function stripTokenFromUrl(): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('token')) {
      return;
    }
    url.searchParams.delete('token');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // ignore
  }
}

export function requestVerifyEmailOnce(
  token: string,
  verifyFn: (value: string) => Promise<void>,
): Promise<void> {
  const existing = verifyRequests.get(token);
  if (existing) {
    return existing;
  }
  const promise = verifyFn(token);
  verifyRequests.set(token, promise);
  return promise;
}

type VerifyState = 'loading' | 'success' | 'error';

export function VerifyEmailPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { client, status, refreshProfile } = useAuth();
  const [token] = useState<string>(() => readRawTokenFromUrl());
  const [state, setState] = useState<VerifyState>(() =>
    token.length >= MIN_TOKEN_LENGTH ? 'loading' : 'error',
  );
  const [apiError, setApiError] = useState<unknown>(null);

  const errorMessage =
    apiError !== null
      ? describeApiError(apiError)
      : t(`messages.${MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED}`);

  useEffect(() => {
    stripTokenFromUrl();
  }, []);

  useEffect(() => {
    if (token.length < MIN_TOKEN_LENGTH) {
      return;
    }
    let cancelled = false;

    void requestVerifyEmailOnce(token, (raw) => client.verifyEmail(raw))
      .then(() => {
        if (cancelled) {
          return;
        }
        setState('success');
        void refreshProfile();
      })
      .catch((caught: unknown) => {
        if (cancelled) {
          return;
        }
        setApiError(caught);
        setState('error');
      });

    return () => {
      cancelled = true;
    };
  }, [client, refreshProfile, token]);

  return (
    <div className="relative flex min-h-full items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-brand-700 px-4 py-10">
      <div className="absolute right-4 top-4">
        <LanguageSwitcher tone="dark" />
      </div>
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 text-white ring-1 ring-white/25 backdrop-blur">
            <MapPinned className="h-6 w-6" />
          </span>
          <h1 className="text-xl font-semibold tracking-tight text-white">{t('common.appName')}</h1>
          <p className="text-xs text-white/70">{t('auth.tagline')}</p>
        </div>

        <div className="rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-slate-900/5">
          {state === 'loading' ? (
            <div className="flex flex-col items-center space-y-3 py-4 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
              <p className="text-sm font-medium text-slate-700">{t('auth.verify.loading')}</p>
            </div>
          ) : null}

          {state === 'success' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                  {t('auth.verify.successTitle')}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {t('auth.verify.successDescription')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('/app')}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                {t('auth.verify.openApp')}
              </button>
            </div>
          ) : null}

          {state === 'error' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-100">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                  {t('auth.verify.errorTitle')}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {errorMessage}
                </p>
                {status === 'authenticated' ? (
                  <p className="mt-2 text-xs leading-relaxed text-slate-500">
                    {t('auth.verify.resendHint')}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => navigateTo(status === 'authenticated' ? '/app' : '/app?auth=login')}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                {status === 'authenticated'
                  ? t('auth.verify.openApp')
                  : t('auth.reset.backToLogin')}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default VerifyEmailPage;

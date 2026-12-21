import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, Lock, MapPinned } from 'lucide-react';
import { MessageCode } from '@travel-planner/shared';
import { useAuth } from '../contexts/AuthContext';
import { ApiError, describeApiError } from '../lib/api';
import { navigateTo } from '../lib/routes';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  evaluatePasswordStrength,
} from '../lib/password-strength';
import { Field, PasswordStrengthBar } from './AuthView';
import { LanguageSwitcher } from './common';

const MIN_TOKEN_LENGTH = 16;

export function readRawTokenFromUrl(): string {
  if (typeof window === 'undefined') {
    return '';
  }
  try {
    return new URLSearchParams(window.location.search).get('token')?.trim() ?? '';
  } catch {
    return '';
  }
}

export function stripTokenFromUrl(): void {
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

type ViewState = 'form' | 'success' | 'invalid';

export function ResetPasswordPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { client } = useAuth();
  const [token] = useState<string>(() => readRawTokenFromUrl());
  const [view, setView] = useState<ViewState>(() => (token.length >= MIN_TOKEN_LENGTH ? 'form' : 'invalid'));
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = evaluatePasswordStrength(newPassword);

  useEffect(() => {
    stripTokenFromUrl();
  }, []);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);

    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setError(t('auth.errors.passwordMin', { min: PASSWORD_MIN_LENGTH }));
      return;
    }
    if (newPassword.length > PASSWORD_MAX_LENGTH) {
      setError(t('auth.errors.passwordMax', { max: PASSWORD_MAX_LENGTH }));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(t('auth.errors.passwordMismatch'));
      return;
    }

    setPending(true);
    try {
      await client.resetPassword({ token, newPassword });
      setView('success');
    } catch (caught) {
      if (
        caught instanceof ApiError &&
        caught.status === 400 &&
        caught.message === MessageCode.AUTH_TOKEN_INVALID_OR_EXPIRED
      ) {
        setView('invalid');
        return;
      }
      setError(describeApiError(caught));
    } finally {
      setPending(false);
    }
  };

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
          {view === 'invalid' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 ring-1 ring-rose-100">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                  {t('auth.reset.invalidTitle')}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {t('auth.reset.invalidDescription')}
                </p>
              </div>
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={() => navigateTo('/app?auth=forgot')}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700"
                >
                  {t('auth.reset.requestNewLink')}
                </button>
                <button
                  type="button"
                  onClick={() => navigateTo('/app?auth=login')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-slate-800"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  {t('auth.reset.backToLogin')}
                </button>
              </div>
            </div>
          ) : null}

          {view === 'success' ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                  {t('auth.reset.successTitle')}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">
                  {t('auth.reset.successDescription')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('/app?auth=login')}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700"
              >
                {t('auth.reset.signInNow')}
              </button>
            </div>
          ) : null}

          {view === 'form' ? (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                  {t('auth.reset.title')}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  {t('auth.reset.description')}
                </p>
              </div>

              <form className="space-y-3" onSubmit={(event) => void onSubmit(event)}>
                <Field icon={<Lock className="h-4 w-4" />} label={t('auth.reset.newPasswordLabel')}>
                  <div className="flex w-full items-center gap-2">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      required
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.currentTarget.value)}
                      placeholder={t('auth.passwordRegisterPlaceholder', { min: PASSWORD_MIN_LENGTH })}
                      className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((current) => !current)}
                      aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                      className="shrink-0 text-slate-400 transition hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </Field>

                <PasswordStrengthBar
                  level={strength.level}
                  label={t(strength.labelKey)}
                  heading={t('auth.strengthLabel')}
                  percent={strength.percent}
                />

                <Field icon={<Lock className="h-4 w-4" />} label={t('auth.reset.confirmNewPasswordLabel')}>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                    placeholder={t('auth.confirmPasswordPlaceholder')}
                    className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                  />
                </Field>

                <p className="rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-500">
                  {t('auth.reset.sessionsRevokedNote')}
                </p>

                {error ? (
                  <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">
                    {error}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={pending}
                  className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {t('auth.reset.submit')}
                </button>
              </form>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default ResetPasswordPage;

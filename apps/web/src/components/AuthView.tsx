import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  MapPinned,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth, type OAuthOrigin } from '../contexts/AuthContext';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_STRENGTH_COLORS,
  evaluatePasswordStrength,
} from '../lib/password-strength';
import { LanguageSwitcher } from './common';

export type AuthMode = 'login' | 'register';

const FORGOT_COOLDOWN_SECONDS = 60;

export interface AuthFormProps {
  initialMode?: AuthMode;
  mode?: AuthMode;
  onModeChange?: (mode: AuthMode) => void;
  initialForgot?: boolean;
  submitRegisterLabel?: string;
  onSuccess?: () => void;
  oauthOrigin?: OAuthOrigin;
  externalError?: string | null;
  onClearExternalError?: () => void;
  onGoogleRedirectingChange?: (redirecting: boolean) => void;
}

export function GoogleLogo({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 48 48"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

export function AuthForm({
  initialMode = 'login',
  mode: controlledMode,
  onModeChange,
  initialForgot = false,
  submitRegisterLabel,
  onSuccess,
  oauthOrigin = 'auth-view',
  externalError,
  onClearExternalError,
  onGoogleRedirectingChange,
}: AuthFormProps): React.JSX.Element {
  const { t } = useTranslation();
  const {
    login,
    register,
    forgotPassword,
    error,
    pending,
    clearError,
    googleAuthEnabled,
    startGoogleLogin,
  } = useAuth();
  const [internalMode, setInternalMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [googleRedirecting, setGoogleRedirecting] = useState(false);
  const [forgotMode, setForgotMode] = useState(initialForgot);
  const [forgotPending, setForgotPending] = useState(false);
  const [forgotNotice, setForgotNotice] = useState<string | null>(null);
  const [forgotCooldown, setForgotCooldown] = useState(0);

  const mode = controlledMode ?? internalMode;
  const strength = evaluatePasswordStrength(password);

  useEffect(() => {
    if (initialForgot) {
      setForgotMode(true);
    }
  }, [initialForgot]);

  useEffect(() => {
    if (controlledMode === 'register') {
      setForgotMode(false);
      setForgotNotice(null);
      setLocalError(null);
    }
  }, [controlledMode]);

  useEffect(() => {
    if (forgotCooldown <= 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      setForgotCooldown((value) => (value > 0 ? value - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [forgotCooldown]);

  /**
   * Wipes every field so autofilled or cached credentials from the previous mode
   * can never leak into the other form (browsers happily refill hidden inputs).
   */
  const resetFields = useCallback((): void => {
    setEmail('');
    setPassword('');
    setConfirmPassword('');
    setDisplayName('');
    setShowPassword(false);
    setRememberMe(false);
    setLocalError(null);
  }, []);

  const switchMode = (next: AuthMode): void => {
    if (next === mode) {
      return;
    }
    resetFields();
    setForgotMode(false);
    setForgotNotice(null);
    setForgotCooldown(0);
    if (controlledMode !== undefined) {
      onModeChange?.(next);
    } else {
      setInternalMode(next);
    }
    clearError();
    onClearExternalError?.();
    setGoogleRedirecting(false);
    onGoogleRedirectingChange?.(false);
  };

  const openForgotMode = (): void => {
    setForgotMode(true);
    setForgotNotice(null);
    setLocalError(null);
    clearError();
    onClearExternalError?.();
  };

  const closeForgotMode = (): void => {
    setForgotMode(false);
    setForgotNotice(null);
    setForgotCooldown(0);
    setLocalError(null);
    clearError();
    onClearExternalError?.();
  };

  const handleGoogleClick = (): void => {
    if (pending || googleRedirecting) {
      return;
    }
    setLocalError(null);
    clearError();
    onClearExternalError?.();
    setGoogleRedirecting(true);
    onGoogleRedirectingChange?.(true);
    startGoogleLogin(oauthOrigin);
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setLocalError(null);

    if (mode === 'login') {
      // Deliberately no client-side length check: the server returns the clearer
      // "wrong email or password" message for any bad credential pair.
      const ok = await login({ email: email.trim(), password, rememberMe });
      if (ok) {
        onSuccess?.();
      }
      return;
    }

    if (displayName.trim().length === 0) {
      setLocalError(t('auth.errors.displayNameRequired'));
      return;
    }
    if (password.length < PASSWORD_MIN_LENGTH) {
      setLocalError(t('auth.errors.passwordMin', { min: PASSWORD_MIN_LENGTH }));
      return;
    }
    if (password.length > PASSWORD_MAX_LENGTH) {
      setLocalError(t('auth.errors.passwordMax', { max: PASSWORD_MAX_LENGTH }));
      return;
    }
    if (password !== confirmPassword) {
      setLocalError(t('auth.errors.passwordMismatch'));
      return;
    }
    const ok = await register({
      email: email.trim(),
      password,
      displayName: displayName.trim(),
    });
    if (ok) {
      onSuccess?.();
    }
  };

  const onForgotSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (forgotPending || forgotCooldown > 0) {
      return;
    }
    setLocalError(null);
    setForgotNotice(null);
    clearError();
    onClearExternalError?.();
    setForgotPending(true);
    const result = await forgotPassword(email);
    setForgotPending(false);
    if (result.ok) {
      setForgotNotice(t('auth.forgot.sentNotice'));
      setForgotCooldown(FORGOT_COOLDOWN_SECONDS);
      return;
    }
    setLocalError(result.error ?? t('messages.UNKNOWN_ERROR'));
  };

  const message = localError ?? externalError ?? error;

  if (forgotMode && mode === 'login') {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={closeForgotMode}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 transition hover:text-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          {t('auth.forgot.backToLogin')}
        </button>

        <div>
          <h2 className="text-lg font-semibold tracking-tight text-slate-900">
            {t('auth.forgot.title')}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            {t('auth.forgot.description')}
          </p>
        </div>

        <form className="space-y-3" onSubmit={(event) => void onForgotSubmit(event)}>
          <Field icon={<Mail className="h-4 w-4" />} label={t('auth.email')}>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
              placeholder={t('auth.emailPlaceholder')}
              className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
          </Field>

          {message ? (
            <p
              role="alert"
              className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600"
            >
              {message}
            </p>
          ) : null}

          {forgotNotice ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium leading-relaxed text-emerald-800"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{forgotNotice}</span>
            </div>
          ) : null}

          <button
            type="submit"
            disabled={forgotPending || forgotCooldown > 0}
            className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {forgotPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {forgotCooldown > 0
              ? t('auth.forgot.resendCooldown', { seconds: forgotCooldown })
              : t('auth.forgot.submit')}
          </button>
        </form>
      </div>
    );
  }

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => switchMode('login')}
          className={`rounded-lg py-1.5 text-xs font-semibold transition ${
            mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
          }`}
        >
          {t('auth.loginTab')}
        </button>
        <button
          type="button"
          onClick={() => switchMode('register')}
          className={`rounded-lg py-1.5 text-xs font-semibold transition ${
            mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
          }`}
        >
          {t('auth.registerTab')}
        </button>
      </div>

      {googleAuthEnabled ? (
        <>
          <button
            type="button"
            onClick={handleGoogleClick}
            disabled={pending || googleRedirecting}
            className="flex w-full items-center justify-center gap-2 min-h-[44px] rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {googleRedirecting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <GoogleLogo className="h-[18px] w-[18px] shrink-0" />
            )}
            {t('auth.continueWithGoogle')}
          </button>
          <div className="my-3 flex items-center gap-3">
            <span className="h-px flex-1 bg-slate-200" />
            <span className="text-[11px] font-medium text-slate-400">{t('auth.orUseEmail')}</span>
            <span className="h-px flex-1 bg-slate-200" />
          </div>
        </>
      ) : null}

      <form
        key={mode}
        className="space-y-3"
        autoComplete={mode === 'register' ? 'off' : 'on'}
        onSubmit={(event) => void onSubmit(event)}
      >
        {mode === 'register' ? (
          <Field icon={<User className="h-4 w-4" />} label={t('auth.displayName')}>
            <input
              type="text"
              autoComplete="name"
              required
              value={displayName}
              onChange={(event) => setDisplayName(event.currentTarget.value)}
              placeholder={t('auth.displayNamePlaceholder')}
              className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
          </Field>
        ) : null}

        <Field icon={<Mail className="h-4 w-4" />} label={t('auth.email')}>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
            placeholder={t('auth.emailPlaceholder')}
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
        </Field>

        <Field icon={<Lock className="h-4 w-4" />} label={t('auth.password')}>
          <div className="flex w-full items-center gap-2">
            <input
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              placeholder={
                mode === 'login'
                  ? t('auth.passwordLoginPlaceholder')
                  : t('auth.passwordRegisterPlaceholder', { min: PASSWORD_MIN_LENGTH })
              }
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

        {mode === 'register' ? (
          <>
            <PasswordStrengthBar
              level={strength.level}
              label={t(strength.labelKey)}
              heading={t('auth.strengthLabel')}
              percent={strength.percent}
            />
            <Field icon={<ShieldCheck className="h-4 w-4" />} label={t('auth.confirmPassword')}>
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
          </>
        ) : null}

        {mode === 'login' ? (
          <div className="flex items-center justify-between gap-2 rounded-lg px-0.5 py-0.5">
            <label className="flex cursor-pointer select-none items-center gap-2">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(event) => setRememberMe(event.currentTarget.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-brand-600"
              />
              <span className="text-[11px] font-medium text-slate-500">{t('auth.rememberMe')}</span>
            </label>
            <button
              type="button"
              onClick={openForgotMode}
              className="text-[11px] font-semibold text-brand-600 transition hover:text-brand-700"
            >
              {t('auth.forgotPasswordLink')}
            </button>
          </div>
        ) : null}

        {message ? (
          <p
            role="alert"
            className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600"
          >
            {message}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={pending || googleRedirecting}
          className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {mode === 'login' ? t('auth.submitLogin') : (submitRegisterLabel ?? t('auth.submitRegister'))}
        </button>
      </form>
    </>
  );
}

export interface AuthViewProps {
  initialForgot?: boolean;
}

export function AuthView({ initialForgot = false }: AuthViewProps): React.JSX.Element {
  const { t } = useTranslation();
  const { enterGuestMode, pending } = useAuth();
  const [googleRedirecting, setGoogleRedirecting] = useState(false);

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
          <p className="text-xs text-white/70">
            {t('auth.tagline')}
          </p>
        </div>

        <div className="rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-slate-900/5">
          <AuthForm
            oauthOrigin="auth-view"
            initialForgot={initialForgot}
            onGoogleRedirectingChange={setGoogleRedirecting}
          />
          <div className="mt-3 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={enterGuestMode}
              disabled={pending || googleRedirecting}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60"
            >
              {t('guest.tryAsGuest')}
            </button>
          </div>
        </div>

        <p className="mt-5 text-center text-[11px] text-white/50">
          {t('auth.footerNote')}
        </p>
      </div>
    </div>
  );
}

export function PasswordStrengthBar({
  level,
  label,
  heading,
  percent,
}: {
  level: 1 | 2 | 3 | 4;
  label: string;
  heading: string;
  percent: number;
}): React.JSX.Element {
  return (
    <div className="space-y-1 px-0.5">
      <div className="flex items-center justify-between text-xs font-semibold">
        <span className="text-slate-700">{heading}</span>
        <span className="text-slate-500">{label}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
        <div
          className={`h-full rounded-full transition-all duration-200 ${PASSWORD_STRENGTH_COLORS[level]}`}
          style={{ width: `${percent}%` }}
          role="progressbar"
          aria-label={heading}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
        />
      </div>
    </div>
  );
}

export function Field({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <label className="block rounded-xl border border-slate-200 bg-white px-3 py-2 transition focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/15">
      <span className="mb-0.5 flex items-center gap-1.5 text-xs font-semibold text-slate-700">
        {icon}
        {label}
      </span>
      {children}
    </label>
  );
}

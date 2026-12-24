import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  MailWarning,
  ShieldAlert,
  UserCog,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/password-strength';
import { Modal } from './common';
import { GoogleLogo } from './AuthView';

export interface AccountModalProps {
  open: boolean;
  onClose: () => void;
}

const NAME_MAX_LENGTH = 80;
const RESEND_COOLDOWN_SECONDS = 60;

export function AccountModal({ open, onClose }: AccountModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const { user, pending, updateProfile, changePassword, logoutAll, resendVerification } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [verifyPending, setVerifyPending] = useState(false);
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifyCooldown, setVerifyCooldown] = useState(0);
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Every open starts from the server state so a cancelled edit never lingers.
  useEffect(() => {
    if (!open) {
      return;
    }
    setDisplayName(user?.displayName ?? '');
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setProfileNotice(null);
    setProfileError(null);
    setVerifyNotice(null);
    setVerifyError(null);
    setPasswordNotice(null);
    setPasswordError(null);
    setSessionError(null);
  }, [open, user?.displayName]);

  useEffect(() => {
    if (verifyCooldown <= 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      setVerifyCooldown((value) => (value > 0 ? value - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [verifyCooldown]);

  const handleResendVerification = async (): Promise<void> => {
    if (verifyPending || verifyCooldown > 0) {
      return;
    }
    setVerifyError(null);
    setVerifyNotice(null);
    setVerifyPending(true);
    const result = await resendVerification();
    setVerifyPending(false);
    if (result.ok) {
      setVerifyNotice(t('account.verificationSentNotice'));
      setVerifyCooldown(RESEND_COOLDOWN_SECONDS);
      return;
    }
    setVerifyError(result.error ?? t('messages.UNKNOWN_ERROR'));
  };

  const requiresCurrentPassword = user?.hasPassword === true;

  const submitProfile = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setProfileError(null);
    setProfileNotice(null);
    const trimmed = displayName.trim();
    if (trimmed.length === 0) {
      setProfileError(t('auth.errors.displayNameRequired'));
      return;
    }
    if (trimmed.length > NAME_MAX_LENGTH) {
      setProfileError(t('auth.errors.displayNameMax', { max: NAME_MAX_LENGTH }));
      return;
    }
    if (await updateProfile(trimmed)) {
      setProfileNotice(t('account.profileSaved'));
      return;
    }
    setProfileError(t('account.profileError'));
  };

  const submitPassword = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordNotice(null);
    if (requiresCurrentPassword && currentPassword.length === 0) {
      setPasswordError(t('account.currentPasswordRequired'));
      return;
    }
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setPasswordError(t('account.newPasswordMin', { min: PASSWORD_MIN_LENGTH }));
      return;
    }
    if (newPassword.length > PASSWORD_MAX_LENGTH) {
      setPasswordError(t('account.newPasswordMax', { max: PASSWORD_MAX_LENGTH }));
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError(t('auth.errors.passwordMismatch'));
      return;
    }
    const ok = await changePassword({
      ...(requiresCurrentPassword ? { currentPassword } : {}),
      newPassword,
    });
    if (!ok) {
      setPasswordError(t('account.passwordChangeError'));
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordNotice(t('account.passwordChanged'));
  };

  const submitLogoutAll = async (): Promise<void> => {
    setSessionError(null);
    try {
      await logoutAll();
      onClose();
    } catch {
      setSessionError(t('account.logoutAllError'));
    }
  };

  return (
    <Modal
      open={open}
      title={t('account.title')}
      description={user?.email ?? undefined}
      onClose={onClose}
      widthClass="max-w-xl"
      bodyMaxHeightClass="max-h-[82vh]"
    >
      <div className="space-y-3.5">
        {/* ------------------------------------------------------- profile */}
        <form className="space-y-2" onSubmit={(event) => void submitProfile(event)}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle icon={<UserCog className="h-3.5 w-3.5" />} label={t('account.profileSection')} />
            <div className="flex flex-wrap items-center gap-1.5">
              {user?.emailVerified === true ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  {t('account.emailVerifiedBadge')}
                </span>
              ) : null}
              {user?.googleLinked === true ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                  <GoogleLogo className="h-3.5 w-3.5 shrink-0" />
                  {t('account.googleLinkedBadge')}
                </span>
              ) : null}
            </div>
          </div>
          {user && !user.emailVerified ? (
            <div className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-start gap-2">
                  <MailWarning className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-xs font-semibold text-amber-900">
                      {t('account.emailUnverifiedTitle')}
                    </p>
                    <p className="text-[11px] leading-snug text-amber-800/90">
                      {t('account.emailUnverifiedHint')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  disabled={verifyPending || verifyCooldown > 0}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 transition hover:bg-amber-100/60 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {verifyPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  {verifyCooldown > 0
                    ? t('account.resendCooldown', { seconds: verifyCooldown })
                    : t('account.resendVerificationButton')}
                </button>
              </div>
              <Notice kind="error" message={verifyError} />
              <Notice kind="success" message={verifyNotice} />
            </div>
          ) : null}
          <div>
            <label
              htmlFor="account-display-name"
              className="mb-1 block text-xs font-semibold text-slate-700"
            >
              {t('auth.displayName')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="account-display-name"
                type="text"
                required
                maxLength={NAME_MAX_LENGTH}
                value={displayName}
                onChange={(event) => setDisplayName(event.currentTarget.value)}
                placeholder={t('auth.displayNamePlaceholder')}
                className="min-w-0 flex-1 rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-1.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
              />
              <button
                type="submit"
                disabled={pending}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
              >
                {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {t('common.saveChanges')}
              </button>
            </div>
          </div>
          <Notice kind="error" message={profileError} />
          <Notice kind="success" message={profileNotice} />
        </form>

        {/* ------------------------------------------------------ password */}
        <form className="space-y-2 border-t border-slate-100 pt-3.5" onSubmit={(event) => void submitPassword(event)}>
          <SectionTitle icon={<KeyRound className="h-3.5 w-3.5" />} label={t('account.passwordSection')} />
          {requiresCurrentPassword ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-700">
                  {t('account.currentPassword')}
                </span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.currentTarget.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-1.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-700">
                  {t('account.newPassword')}
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.currentTarget.value)}
                  placeholder={t('auth.passwordRegisterPlaceholder', { min: PASSWORD_MIN_LENGTH })}
                  className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-1.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-700">
                  {t('auth.confirmPassword')}
                </span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                  placeholder={t('auth.confirmPasswordPlaceholder')}
                  className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-1.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
              </label>
            </div>
          ) : (
            <>
              <p className="rounded-lg bg-sky-50 px-3 py-1.5 text-[11px] leading-snug text-sky-700">
                {t('account.noPasswordNotice')}
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-slate-700">
                    {t('account.newPassword')}
                  </span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.currentTarget.value)}
                    placeholder={t('auth.passwordRegisterPlaceholder', { min: PASSWORD_MIN_LENGTH })}
                    className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-1.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-semibold text-slate-700">
                    {t('auth.confirmPassword')}
                  </span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                    placeholder={t('auth.confirmPasswordPlaceholder')}
                    className="w-full rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-1.5 text-sm font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                  />
                </label>
              </div>
            </>
          )}
          <Notice kind="error" message={passwordError} />
          <Notice kind="success" message={passwordNotice} />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
            >
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {t('account.changePasswordButton')}
            </button>
          </div>
        </form>

        {/* ------------------------------------------------------- sessions */}
        <div className="space-y-2 border-t border-slate-100 pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <SectionTitle icon={<ShieldAlert className="h-3.5 w-3.5" />} label={t('account.sessionsSection')} />
              <p className="mt-0.5 text-[11px] leading-snug text-slate-500">
                {t('account.sessionsDescription')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void submitLogoutAll()}
              disabled={pending}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t('account.logoutAllButton')}
            </button>
          </div>
          <Notice kind="error" message={sessionError} />
        </div>
      </div>
    </Modal>
  );
}

function SectionTitle({
  icon,
  label,
}: {
  icon: React.ReactNode;
  label: string;
}): React.JSX.Element {
  return (
    <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
      {icon}
      {label}
    </p>
  );
}

function Notice({
  kind,
  message,
}: {
  kind: 'error' | 'success';
  message: string | null;
}): React.JSX.Element | null {
  if (!message) {
    return null;
  }
  const tone =
    kind === 'error' ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-700';
  return (
    <p role="alert" className={`rounded-lg px-3 py-2 text-xs font-medium ${tone}`}>
      {message}
    </p>
  );
}

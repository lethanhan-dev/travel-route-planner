import { useEffect, useState } from 'react';
import { KeyRound, Loader2, LogOut, ShieldAlert, UserCog } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../lib/password-strength';
import { Modal } from './common';

export interface AccountModalProps {
  open: boolean;
  onClose: () => void;
}

const NAME_MAX_LENGTH = 80;

export function AccountModal({ open, onClose }: AccountModalProps): React.JSX.Element | null {
  const { user, pending, updateProfile, changePassword, logoutAll } = useAuth();

  const [displayName, setDisplayName] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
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
    setPasswordNotice(null);
    setPasswordError(null);
    setSessionError(null);
  }, [open, user?.displayName]);

  const requiresCurrentPassword = user?.hasPassword === true;

  const submitProfile = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setProfileError(null);
    setProfileNotice(null);
    const trimmed = displayName.trim();
    if (trimmed.length === 0) {
      setProfileError('Vui lòng nhập tên hiển thị.');
      return;
    }
    if (trimmed.length > NAME_MAX_LENGTH) {
      setProfileError(`Tên hiển thị không được vượt quá ${NAME_MAX_LENGTH} ký tự.`);
      return;
    }
    if (await updateProfile(trimmed)) {
      setProfileNotice('Đã cập nhật tên hiển thị.');
      return;
    }
    setProfileError('Không cập nhật được tên hiển thị.');
  };

  const submitPassword = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setPasswordError(null);
    setPasswordNotice(null);
    if (requiresCurrentPassword && currentPassword.length === 0) {
      setPasswordError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setPasswordError(`Mật khẩu mới phải có ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`);
      return;
    }
    if (newPassword.length > PASSWORD_MAX_LENGTH) {
      setPasswordError(`Mật khẩu mới không được vượt quá ${PASSWORD_MAX_LENGTH} ký tự.`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Mật khẩu nhập lại không khớp.');
      return;
    }
    const ok = await changePassword({
      ...(requiresCurrentPassword ? { currentPassword } : {}),
      newPassword,
    });
    if (!ok) {
      setPasswordError('Không đổi được mật khẩu. Vui lòng kiểm tra lại mật khẩu hiện tại.');
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setPasswordNotice('Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.');
  };

  const submitLogoutAll = async (): Promise<void> => {
    setSessionError(null);
    try {
      await logoutAll();
      onClose();
    } catch {
      setSessionError('Không đăng xuất được mọi thiết bị. Vui lòng thử lại.');
    }
  };

  return (
    <Modal
      open={open}
      title="Tài khoản của bạn"
      description={user?.email ?? undefined}
      onClose={onClose}
      widthClass="max-w-lg"
    >
      <div className="space-y-5">
        {/* ------------------------------------------------------- profile */}
        <form className="space-y-2" onSubmit={(event) => void submitProfile(event)}>
          <SectionTitle icon={<UserCog className="h-3.5 w-3.5" />} label="Thông tin cá nhân" />
          <label className="block">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Tên hiển thị
            </span>
            <input
              type="text"
              required
              maxLength={NAME_MAX_LENGTH}
              value={displayName}
              onChange={(event) => setDisplayName(event.currentTarget.value)}
              placeholder="Nguyễn Văn A"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
            />
          </label>
          <Notice kind="error" message={profileError} />
          <Notice kind="success" message={profileNotice} />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
            >
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Lưu thay đổi
            </button>
          </div>
        </form>

        <div className="border-t border-slate-100" />

        {/* ------------------------------------------------------ password */}
        <form className="space-y-2" onSubmit={(event) => void submitPassword(event)}>
          <SectionTitle icon={<KeyRound className="h-3.5 w-3.5" />} label="Đổi mật khẩu" />
          {requiresCurrentPassword ? (
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Mật khẩu hiện tại
              </span>
              <input
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.currentTarget.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
              />
            </label>
          ) : (
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-[11px] leading-relaxed text-sky-700">
              Tài khoản này chưa có mật khẩu. Đặt mật khẩu mới để có thể đăng nhập bằng email.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Mật khẩu mới
              </span>
              <input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.currentTarget.value)}
                placeholder="Tối thiểu 8 ký tự"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                Nhập lại mật khẩu
              </span>
              <input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                placeholder="Nhập lại mật khẩu"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/15"
              />
            </label>
          </div>
          <Notice kind="error" message={passwordError} />
          <Notice kind="success" message={passwordNotice} />
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
            >
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Đổi mật khẩu
            </button>
          </div>
        </form>

        <div className="border-t border-slate-100" />

        {/* ------------------------------------------------------- sessions */}
        <div className="space-y-2">
          <SectionTitle icon={<ShieldAlert className="h-3.5 w-3.5" />} label="Thiết bị đã đăng nhập" />
          <p className="text-[11px] leading-relaxed text-slate-500">
            Đăng xuất khỏi tất cả thiết bị sẽ thu hồi mọi phiên đăng nhập, kể cả thiết bị này.
          </p>
          <Notice kind="error" message={sessionError} />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => void submitLogoutAll()}
              disabled={pending}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-50 px-3.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
            >
              <LogOut className="h-3.5 w-3.5" />
              Đăng xuất tất cả thiết bị
            </button>
          </div>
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
    <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500">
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

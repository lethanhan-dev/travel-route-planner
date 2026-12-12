import { useState } from 'react';
import { Eye, EyeOff, Loader2, Lock, Mail, MapPinned, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

type AuthMode = 'login' | 'register';

export function AuthView(): React.JSX.Element {
  const { login, register, error, pending, clearError } = useAuth();
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const switchMode = (next: AuthMode): void => {
    setMode(next);
    setLocalError(null);
    clearError();
  };

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setLocalError(null);
    if (mode === 'register' && displayName.trim().length === 0) {
      setLocalError('Vui lòng nhập tên hiển thị.');
      return;
    }
    if (password.length < 8) {
      setLocalError('Mật khẩu phải có ít nhất 8 ký tự.');
      return;
    }
    if (mode === 'login') {
      await login({ email: email.trim(), password });
      return;
    }
    await register({ email: email.trim(), password, displayName: displayName.trim() });
  };

  const message = localError ?? error;

  return (
    <div className="flex min-h-full items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-brand-700 px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15 text-white ring-1 ring-white/25 backdrop-blur">
            <MapPinned className="h-6 w-6" />
          </span>
          <h1 className="text-xl font-semibold tracking-tight text-white">Travel Route Planner</h1>
          <p className="text-xs text-white/70">
            Gom điểm đến thành cụm và tối ưu tuyến đường cho chuyến đi của bạn.
          </p>
        </div>

        <div className="rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-slate-900/5">
          <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              Đăng nhập
            </button>
            <button
              type="button"
              onClick={() => switchMode('register')}
              className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              Đăng ký
            </button>
          </div>

          <form className="space-y-3" onSubmit={(event) => void onSubmit(event)}>
            {mode === 'register' ? (
              <Field icon={<User className="h-4 w-4" />} label="Tên hiển thị">
                <input
                  type="text"
                  autoComplete="name"
                  required
                  value={displayName}
                  onChange={(event) => setDisplayName(event.currentTarget.value)}
                  placeholder="Nguyễn Văn A"
                  className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
              </Field>
            ) : null}

            <Field icon={<Mail className="h-4 w-4" />} label="Email">
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.currentTarget.value)}
                placeholder="ban@example.com"
                className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
            </Field>

            <Field icon={<Lock className="h-4 w-4" />} label="Mật khẩu">
              <div className="flex w-full items-center gap-2">
                <input
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.currentTarget.value)}
                  placeholder="Tối thiểu 8 ký tự"
                  className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                  className="shrink-0 text-slate-400 transition hover:text-slate-600"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </Field>

            {message ? (
              <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">
                {message}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={pending}
              className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {mode === 'login' ? 'Đăng nhập' : 'Tạo tài khoản'}
            </button>
          </form>
        </div>

        <p className="mt-5 text-center text-[11px] text-white/50">
          Dữ liệu được lưu trên máy chủ Travel Route Planner của bạn.
        </p>
      </div>
    </div>
  );
}

function Field({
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
      <span className="mb-0.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
        {icon}
        {label}
      </span>
      {children}
    </label>
  );
}

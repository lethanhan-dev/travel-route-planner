import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { Toast, ToastKind } from '../hooks/useTripPlanner';
import { getAppLocale, setAppLocale, SUPPORTED_LOCALES, type AppLocale } from '../i18n';

/* ------------------------------------------------------------------ Modal */

export interface ModalProps {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
  /** Max height class applied to the scrollable modal body wrapper. */
  bodyMaxHeightClass?: string;
  /** Keeps the dialog mounted (but hidden) so unsaved inputs are preserved. */
  minimized?: boolean;
  /** Whether clicking the outside backdrop dismisses the dialog. Defaults to `true`. */
  closeOnBackdropClick?: boolean;
}

/**
 * Centered dialog shell. Rendered above every Leaflet pane (`z-[1100]`) and
 * above the floating map controls (`z-[1000]`).
 */
export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  widthClass = 'max-w-md',
  bodyMaxHeightClass = 'max-h-[65vh]',
  minimized = false,
  closeOnBackdropClick = true,
}: ModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  useEffect(() => {
    if (!open || minimized) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, minimized, onClose]);

  if (!open) {
    return null;
  }
  if (minimized) {
    return <div className="hidden">{children}</div>;
  }
  return (
    <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-slate-950/45 p-3 backdrop-blur-sm sm:p-6">
      {closeOnBackdropClick ? (
        <button
          type="button"
          aria-label={t('common.close')}
          className="absolute inset-0 h-full w-full cursor-default"
          onClick={onClose}
        />
      ) : (
        <div className="absolute inset-0 h-full w-full" aria-hidden="true" />
      )}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative z-[1101] w-full ${widthClass} overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-slate-900/10`}
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-slate-900">{title}</h2>
            {description ? (
              <p className="mt-0.5 text-xs text-slate-500">{description}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.closeDialog')}
            className="rounded-full p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className={`${bodyMaxHeightClass} overflow-y-auto px-5 py-4 thin-scrollbar`}>{children}</div>
        {footer ? (
          <footer className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- ConfirmModal */

export interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

/** Small yes/no dialog used before destructive actions such as deleting a trip. */
export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onClose,
}: ConfirmModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  return (
    <Modal
      open={open}
      title={title}
      onClose={onClose}
      widthClass="max-w-sm"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-50"
          >
            {cancelLabel ?? t('common.cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`rounded-xl px-3 py-1.5 text-xs font-semibold text-white transition disabled:opacity-60 ${
              destructive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-brand-600 hover:bg-brand-700'
            }`}
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-slate-600">{message}</p>
    </Modal>
  );
}

/* ------------------------------------------------------------------ Toast */

const TOAST_ICON: Record<ToastKind, ReactNode> = {
  success: <CheckCircle2 className="h-4 w-4 text-emerald-500" />,
  error: <AlertTriangle className="h-4 w-4 text-rose-500" />,
  info: <Info className="h-4 w-4 text-sky-500" />,
};

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: Toast | null;
  onDismiss: () => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  if (!toast) {
    return null;
  }
  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-[1200] flex justify-center px-4 sm:top-auto sm:bottom-8">
      <div
        className="pointer-events-auto flex max-w-md items-start gap-2.5 rounded-2xl bg-slate-900/95 px-4 py-3 text-sm text-white shadow-xl ring-1 ring-white/10"
        role="status"
      >
        <span className="mt-0.5 shrink-0">{TOAST_ICON[toast.kind]}</span>
        <span className="flex-1 leading-snug">{toast.message}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t('common.closeNotice')}
          className="shrink-0 rounded-full p-0.5 text-white/60 transition hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- Slider */

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  /** Short helper line rendered under the track. */
  hint?: string;
  onChange: (value: number) => void;
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  suffix = '',
  hint,
  onChange,
}: SliderProps): React.JSX.Element {
  return (
    <label className="block select-none">
      <span className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
        <span>{label}</span>
        <span className="text-slate-900">
          {value}
          {suffix}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-slate-200 accent-brand-600"
      />
      {hint ? <span className="mt-1 block text-[11px] leading-snug text-slate-500">{hint}</span> : null}
    </label>
  );
}

/* ------------------------------------------------------------- Segmented */

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

export interface SegmentedProps<T extends string> {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
}: SegmentedProps<T>): React.JSX.Element {
  const pad = size === 'sm' ? 'px-2 py-1 text-[11px]' : 'px-3 py-1.5 text-xs';
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className="inline-flex w-full items-center gap-1 rounded-xl bg-slate-100 p-1"
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`${pad} inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg font-semibold transition ${
              active
                ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-900/5'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {option.icon}
            <span className="truncate">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------- misc */

export function Spinner({ className = 'h-4 w-4' }: { className?: string }): React.JSX.Element {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`}
      aria-hidden="true"
    />
  );
}

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  action?: ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-8 text-center">
      <span className="text-slate-300">{icon}</span>
      <p className="text-sm font-medium text-slate-600">{title}</p>
      <p className="max-w-[26ch] text-xs leading-relaxed text-slate-400">{hint}</p>
      {action ? (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">{action}</div>
      ) : null}
    </div>
  );
}

/** Compact VI | EN toggle persisted in localStorage via `setAppLocale`. */
export function LanguageSwitcher({
  tone = 'light',
}: {
  tone?: 'light' | 'dark';
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const active: AppLocale = i18n.resolvedLanguage === 'en' ? 'en' : getAppLocale();
  const wrapperClass =
    tone === 'dark'
      ? 'bg-white/15 ring-1 ring-white/20'
      : 'bg-slate-100';

  return (
    <div
      role="group"
      aria-label={t('common.languageAria')}
      className={`inline-flex shrink-0 items-center rounded-lg p-0.5 ${wrapperClass}`}
    >
      {SUPPORTED_LOCALES.map((locale) => {
        const selected = active === locale;
        const buttonClass =
          tone === 'dark'
            ? selected
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-white/75 hover:text-white'
            : selected
              ? 'bg-white text-slate-900 shadow-sm'
              : 'text-slate-500 hover:text-slate-700';
        return (
          <button
            key={locale}
            type="button"
            aria-pressed={selected}
            onClick={() => setAppLocale(locale)}
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide transition ${buttonClass}`}
          >
            {locale}
          </button>
        );
      })}
    </div>
  );
}

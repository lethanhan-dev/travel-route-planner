import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Copy, RefreshCw, Share2 } from 'lucide-react';
import { renderSVG } from 'uqr';
import type { Trip, TripShareStatus } from '@travel-planner/shared';
import { describeApiError } from '../lib/api';
import { buildShareUrl } from '../lib/routes';
import { Modal } from './common';

export interface ShareTripModalProps {
  open: boolean;
  trip: Trip | null;
  spotsCount: number;
  clustersCount: number;
  isGuest: boolean;
  onUpdateShare: (enabled: boolean, regenerate?: boolean) => Promise<TripShareStatus | null>;
  onOpenAuth: (mode?: 'login' | 'register', reason?: 'default' | 'limit') => void;
  onClose: () => void;
}

interface ShareAction {
  enabled: boolean;
  regenerate: boolean;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy textarea copy fallback.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const succeeded = document.execCommand('copy');
    document.body.removeChild(textarea);
    return succeeded;
  } catch {
    return false;
  }
}

export function ShareTripModal({
  open,
  trip,
  spotsCount,
  clustersCount,
  isGuest,
  onUpdateShare,
  onOpenAuth,
  onClose,
}: ShareTripModalProps): React.JSX.Element {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<'toggle' | 'regenerate' | null>(null);
  const lastAttemptRef = useRef<ShareAction | null>(null);

  const shareUrl = useMemo(
    () => (trip?.shareToken ? buildShareUrl(trip.shareToken) : null),
    [trip?.shareToken],
  );
  const enabled = shareUrl !== null;
  const pending = pendingAction !== null;

  useEffect(() => {
    setCopied(false);
    setConfirmRegenerate(false);
    setError(null);
    setPendingAction(null);
    lastAttemptRef.current = null;
  }, [open, trip?.id]);

  useEffect(() => {
    setCopied(false);
    setConfirmRegenerate(false);
  }, [shareUrl]);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 2_000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const runUpdate = async (enabledNext: boolean, regenerate = false): Promise<void> => {
    const action: ShareAction = { enabled: enabledNext, regenerate };
    lastAttemptRef.current = action;
    setPendingAction(regenerate ? 'regenerate' : 'toggle');
    setError(null);
    setConfirmRegenerate(false);
    try {
      await onUpdateShare(enabledNext, regenerate || undefined);
    } catch (caught) {
      setError(describeApiError(caught));
    } finally {
      setPendingAction(null);
    }
  };

  const handleRetry = (): void => {
    const action = lastAttemptRef.current;
    if (!action) {
      return;
    }
    void runUpdate(action.enabled, action.regenerate);
  };

  const handleCopy = async (): Promise<void> => {
    if (!shareUrl) {
      return;
    }
    const succeeded = await copyTextToClipboard(shareUrl);
    if (succeeded) {
      setCopied(true);
    }
  };

  const handleNativeShare = async (): Promise<void> => {
    if (!trip || !shareUrl) {
      return;
    }
    try {
      await navigator.share({ title: trip.title, url: shareUrl });
    } catch (caught) {
      if (caught instanceof DOMException && caught.name === 'AbortError') {
        return;
      }
    }
  };

  const qrDataUri = useMemo(
    () =>
      shareUrl
        ? 'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(renderSVG(shareUrl, { ecc: 'M', border: 1 }))
        : null,
    [shareUrl],
  );

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const footer = isGuest ? undefined : (
    <div className="flex w-full flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {enabled ? (
          confirmRegenerate ? (
            <>
              <span className="text-[11px] font-medium text-amber-800">
                {t('share.regenerateConfirmText')}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => void runUpdate(true, true)}
                className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {t('share.regenerateConfirmAction')}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => setConfirmRegenerate(false)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => setConfirmRegenerate(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${pendingAction === 'regenerate' ? 'animate-spin' : ''}`}
              />
              {t('share.regenerateButton')}
            </button>
          )
        ) : null}
      </div>
      <button
        type="button"
        onClick={onClose}
        className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
      >
        {t('common.close')}
      </button>
    </div>
  );

  return (
    <Modal
      open={open && trip !== null}
      title={t('share.modalTitle')}
      description={
        trip
          ? t('share.modalSubtitle', {
              title: trip.title,
              spots: spotsCount,
              clusters: clustersCount,
            })
          : undefined
      }
      onClose={onClose}
      widthClass="max-w-md"
      footer={footer}
    >
      {trip === null ? null : isGuest ? (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
            <Share2 className="h-5 w-5" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {t('share.guestNoticeTitle')}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              {t('share.guestNoticeBody')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenAuth('register', 'default');
            }}
            className="inline-flex w-full items-center justify-center rounded-xl bg-brand-600 px-3.5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-[0.99]"
          >
            {t('share.guestSignInCta')}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900">{t('share.toggleLabel')}</p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                {t('share.toggleHint')}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={enabled}
              aria-label={t('share.toggleLabel')}
              disabled={pending}
              onClick={() => void runUpdate(!enabled)}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
                enabled ? 'bg-brand-600' : 'bg-slate-200'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                  enabled ? 'translate-x-[22px]' : 'translate-x-0.5'
                }`}
              />
            </button>
          </div>

          {error !== null ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11.5px] font-medium text-rose-700"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <p className="min-w-0 flex-1 leading-snug">{error}</p>
              <button
                type="button"
                disabled={pending}
                onClick={handleRetry}
                className="shrink-0 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 ring-1 ring-rose-200 transition hover:bg-rose-100 disabled:opacity-60"
              >
                {t('share.retryButton')}
              </button>
            </div>
          ) : null}

          {enabled && shareUrl ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={shareUrl}
                  aria-label={t('share.copyUrlAria')}
                  onFocus={(event) => event.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-xl border border-slate-300/90 bg-slate-50/70 px-3 py-2 text-xs font-medium text-slate-900 focus:border-brand-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-[0.99]"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? t('share.copiedButton') : t('share.copyButton')}
                </button>
              </div>

              {canNativeShare ? (
                <button
                  type="button"
                  onClick={() => void handleNativeShare()}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  {t('share.nativeShareButton')}
                </button>
              ) : null}

              <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
                {qrDataUri ? (
                  <img
                    src={qrDataUri}
                    alt={t('share.qrAlt', { title: trip.title })}
                    className="h-24 w-24 shrink-0 rounded-lg border border-slate-200 bg-white p-1"
                  />
                ) : null}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900">{t('share.qrTitle')}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{t('share.qrSubtitle')}</p>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
    </Modal>
  );
}

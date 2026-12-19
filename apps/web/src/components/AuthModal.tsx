import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { GUEST_MAX_TRIPS } from '../lib/guestStore';
import { Modal } from './common';
import { AuthForm, type AuthMode } from './AuthView';

export interface AuthModalProps {
  open: boolean;
  initialMode?: 'login' | 'register';
  reason?: 'default' | 'limit';
  dirtyTripCount: number;
  onClose: () => void;
}

export function AuthModal({
  open,
  initialMode = 'login',
  reason = 'default',
  dirtyTripCount,
  onClose,
}: AuthModalProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const { oauthModalError, clearOAuthModalError } = useAuth();
  const [mode, setMode] = useState<AuthMode>(initialMode);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
    }
  }, [open, initialMode]);

  const handleClose = (): void => {
    clearOAuthModalError();
    onClose();
  };

  const title =
    mode === 'register' ? t('guest.modalTitleRegister') : t('guest.modalTitleLogin');

  return (
    <Modal
      open={open}
      title={title}
      description={t('guest.modalDescription')}
      onClose={handleClose}
      widthClass="max-w-md"
      bodyMaxHeightClass="max-h-[calc(100dvh-6.5rem)]"
    >
      <div className="space-y-2.5">
        {reason === 'limit' ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            {t('guest.limitNotice', { limit: GUEST_MAX_TRIPS })}
          </div>
        ) : null}

        {dirtyTripCount > 0 ? (
          <div className="flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            {t('guest.migrationNotice', { count: dirtyTripCount })}
          </div>
        ) : null}

        <AuthForm
          initialMode={initialMode}
          mode={mode}
          onModeChange={setMode}
          submitRegisterLabel={dirtyTripCount > 0 ? t('guest.submitRegisterAndSave') : undefined}
          onSuccess={handleClose}
          oauthOrigin="auth-modal"
          externalError={oauthModalError}
          onClearExternalError={clearOAuthModalError}
        />

        <div className="border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={handleClose}
            className="w-full text-center text-xs font-semibold text-slate-500 transition hover:text-slate-700"
          >
            {t('guest.continueAsGuest')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

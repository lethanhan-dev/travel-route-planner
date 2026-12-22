import { useTranslation } from 'react-i18next';
import { PlusCircle, Sparkles } from 'lucide-react';
import { Modal } from './common';

export interface WelcomeChoiceModalProps {
  open: boolean;
  onLoadSample: () => void;
  onCreateTrip: () => void;
  onClose: () => void;
}

export function WelcomeChoiceModal({
  open,
  onLoadSample,
  onCreateTrip,
  onClose,
}: WelcomeChoiceModalProps): React.JSX.Element | null {
  const { t } = useTranslation();

  return (
    <Modal
      open={open}
      title={t('onboarding.title')}
      description={t('onboarding.description')}
      onClose={onClose}
      widthClass="max-w-lg"
      closeOnBackdropClick={false}
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={onLoadSample}
            className="group rounded-2xl border border-brand-200 bg-brand-50/50 p-4 text-left transition hover:border-brand-400 hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
              <Sparkles className="h-5 w-5" />
            </span>
            <span className="mt-3 block text-[13px] font-semibold text-slate-900">
              {t('onboarding.loadSampleTitle')}
            </span>
            <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">
              {t('onboarding.loadSampleDesc')}
            </span>
          </button>

          <button
            type="button"
            onClick={onCreateTrip}
            className="group rounded-2xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-300 hover:bg-slate-50/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30"
          >
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600 transition group-hover:bg-brand-100 group-hover:text-brand-700">
              <PlusCircle className="h-5 w-5" />
            </span>
            <span className="mt-3 block text-[13px] font-semibold text-slate-900">
              {t('onboarding.createTripTitle')}
            </span>
            <span className="mt-1 block text-[11px] leading-relaxed text-slate-500">
              {t('onboarding.createTripDesc')}
            </span>
          </button>
        </div>

        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-400 transition hover:bg-slate-50 hover:text-slate-600"
          >
            {t('onboarding.dismiss')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

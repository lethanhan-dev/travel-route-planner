import { useTranslation } from 'react-i18next';
import { ArrowLeft, Map as MapIcon } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { navigateTo } from '../lib/routes';
import { LanguageSwitcher } from './common';

export function PrivacyPage(): React.JSX.Element {
  const { t } = useTranslation();
  const { status } = useAuth();
  const isAuthenticated = status === 'authenticated';

  const sections = [
    { title: t('privacy.section1Title'), body: t('privacy.section1Body') },
    { title: t('privacy.section2Title'), body: t('privacy.section2Body') },
    { title: t('privacy.section3Title'), body: t('privacy.section3Body') },
    { title: t('privacy.section4Title'), body: t('privacy.section4Body') },
    { title: t('privacy.section5Title'), body: t('privacy.section5Body') },
  ];

  return (
    <div className="min-h-full w-full bg-slate-50 pt-16 text-slate-900">
      <header className="fixed inset-x-0 top-0 z-50 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm transform-gpu">
        <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
          <button
            type="button"
            onClick={() => navigateTo(isAuthenticated ? '/app' : '/welcome')}
            className="flex min-w-0 items-center gap-2"
          >
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm">
              <MapIcon className="h-5 w-5" />
            </span>
            <span className="truncate text-[15px] font-bold text-slate-900">
              {t('landing.meta.brand')}
            </span>
          </button>
          <div className="flex items-center gap-2">
            <LanguageSwitcher />
            {!isAuthenticated ? (
              <button
                type="button"
                onClick={() => navigateTo('/welcome')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                <span className="hidden sm:inline">{t('privacy.backToWelcome')}</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => navigateTo('/app')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700"
            >
              {t('privacy.openApp')}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl overflow-x-clip px-4 py-12 sm:px-6 sm:py-16">
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
          {t('privacy.title')}
        </h1>
        <p className="mt-2 text-xs font-medium text-slate-400">{t('privacy.updated')}</p>
        <p className="mt-4 text-sm leading-relaxed text-slate-600">{t('privacy.intro')}</p>

        <div className="mt-8 space-y-4">
          {sections.map((section, index) => (
            <section key={section.title} className="rounded-2xl border border-slate-200/80 bg-white p-6">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-sm font-bold text-brand-700">
                  {index + 1}
                </span>
                <h2 className="text-base font-semibold text-slate-900">{section.title}</h2>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">{section.body}</p>
            </section>
          ))}
        </div>

        <div className="mt-10 flex flex-col gap-3 sm:flex-row">
          {!isAuthenticated ? (
            <button
              type="button"
              onClick={() => navigateTo('/welcome')}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-6 py-3 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4" />
              {t('privacy.backToWelcome')}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => navigateTo('/app')}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
          >
            {t('privacy.openApp')}
          </button>
        </div>
      </main>
    </div>
  );
}

export default PrivacyPage;

import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { isMessageCode, type MessageRef } from '@travel-planner/shared';
import vi from './locales/vi.json';
import en from './locales/en.json';

export type AppLocale = 'vi' | 'en';

export const DEFAULT_LOCALE: AppLocale = 'vi';
export const SUPPORTED_LOCALES: readonly AppLocale[] = ['vi', 'en'];
export const LOCALE_STORAGE_KEY = 'travel-route-planner.locale';

export const resources = {
  vi: { translation: vi },
  en: { translation: en },
} as const;

function isAppLocale(value: unknown): value is AppLocale {
  return value === 'vi' || value === 'en';
}

function readStoredLocale(): AppLocale {
  try {
    if (typeof globalThis.localStorage === 'undefined') {
      return DEFAULT_LOCALE;
    }
    const stored = globalThis.localStorage.getItem(LOCALE_STORAGE_KEY);
    return isAppLocale(stored) ? stored : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

function syncDocumentLang(locale: AppLocale): void {
  if (typeof globalThis.document !== 'undefined') {
    if (globalThis.document.documentElement) {
      globalThis.document.documentElement.lang = locale;
    }
    globalThis.document.title = resources[locale].translation.common.appName;
  }
}

const initialLocale = readStoredLocale();

void i18n.use(initReactI18next).init({
  resources,
  lng: initialLocale,
  fallbackLng: DEFAULT_LOCALE,
  interpolation: {
    escapeValue: false,
  },
});

syncDocumentLang(initialLocale);

export function getAppLocale(): AppLocale {
  const current = i18n.resolvedLanguage ?? i18n.language;
  return isAppLocale(current) ? current : DEFAULT_LOCALE;
}

export function setAppLocale(locale: AppLocale): void {
  if (!isAppLocale(locale)) {
    return;
  }
  void i18n.changeLanguage(locale);
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    }
  } catch {
    /* storage can be unavailable in private mode */
  }
  syncDocumentLang(locale);
}

/**
 * Translates a known {@link MessageCode} (or {@link MessageRef}) via `messages.<CODE>`.
 * Arbitrary prose strings are returned verbatim so raw third-party errors still surface.
 */
export function translateMessage(
  codeOrText: string | MessageRef,
  params?: Record<string, string | number>,
): string {
  if (typeof codeOrText !== 'string') {
    return translateMessage(codeOrText.code, codeOrText.params);
  }
  if (isMessageCode(codeOrText)) {
    const key = `messages.${codeOrText}` as const;
    return params ? i18n.t(key, params) : i18n.t(key);
  }
  return codeOrText;
}

export { i18n };
export default i18n;

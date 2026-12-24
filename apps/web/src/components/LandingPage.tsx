import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  Compass,
  Filter,
  Layers,
  Map as MapIcon,
  MapPin,
  Menu,
  Navigation,
  RefreshCw,
  Search,
  Share2,
  Sparkles,
  UserCheck,
  Users,
  Utensils,
  X,
  Zap,
} from 'lucide-react';
import { useAuth, type AuthStatus } from '../contexts/AuthContext';
import { countDirtyGuestTrips } from '../lib/guestStore';
import { navigateTo, readOneShotQueryParam } from '../lib/routes';
import { AuthModal } from './AuthModal';
import { LanguageSwitcher } from './common';
import { LandingCityPreview } from './LandingCityPreview';

export type LandingCtaMode = 'guest' | 'continue' | 'app';

export function resolveLandingCtaMode(status: AuthStatus, dirtyGuestCount: number): LandingCtaMode {
  if (status === 'authenticated') {
    return 'app';
  }
  if (dirtyGuestCount > 0) {
    return 'continue';
  }
  return 'guest';
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function scrollToSection(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const NAV_ANCHORS = [
  { id: 'cach-dung', key: 'landing.nav.howItWorks' },
  { id: 'vi-sao', key: 'landing.nav.whyUse' },
  { id: 'tinh-nang', key: 'landing.nav.features' },
] as const;

type FeatureChipKind = 'pill' | 'status' | 'sync';

interface FeatureItem {
  title: string;
  desc: string;
  icon: React.JSX.Element;
  chips: string[];
  chipKind: FeatureChipKind;
}

const BEFORE_ROUTE_POINTS = '30,90 70,30 40,55 110,25 90,80 160,40';

const BEFORE_PINS: readonly (readonly [number, number])[] = [
  [30, 90],
  [70, 30],
  [40, 55],
  [110, 25],
  [90, 80],
  [160, 40],
];

export interface LandingPageProps {
  initialAuthOpen?: boolean;
  initialAuthMode?: 'login' | 'register';
  initialAuthForgot?: boolean;
}

export function LandingPage({
  initialAuthOpen = false,
  initialAuthMode = 'login',
  initialAuthForgot = false,
}: LandingPageProps = {}): React.JSX.Element {
  const { t } = useTranslation();
  const { status, enterGuestMode, oauthModalError } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [showMobileBar, setShowMobileBar] = useState(false);
  const [authModal, setAuthModal] = useState<{
    open: boolean;
    mode: 'login' | 'register';
    initialForgot: boolean;
  }>({
    open: initialAuthOpen,
    mode: initialAuthMode,
    initialForgot: initialAuthForgot,
  });

  useEffect(() => {
    if (initialAuthOpen) {
      setAuthModal({
        open: true,
        mode: initialAuthMode,
        initialForgot: initialAuthForgot,
      });
    }
  }, [initialAuthOpen, initialAuthMode, initialAuthForgot]);

  useEffect(() => {
    const requested = readOneShotQueryParam('auth');
    if (requested === 'login' || requested === 'register') {
      setAuthModal({ open: true, mode: requested, initialForgot: false });
    } else if (requested === 'forgot') {
      setAuthModal({ open: true, mode: 'login', initialForgot: true });
    }
  }, []);

  useEffect(() => {
    if (oauthModalError && status !== 'authenticated') {
      setAuthModal({ open: true, mode: 'login', initialForgot: false });
    }
  }, [oauthModalError, status]);

  const openLoginModal = (): void => {
    setMenuOpen(false);
    setAuthModal({ open: true, mode: 'login', initialForgot: false });
  };

  const openApp = (): void => {
    setMenuOpen(false);
    if (status === 'anonymous') {
      enterGuestMode();
    }
    navigateTo('/app');
  };

  const handleCloseAuthModal = (): void => {
    setAuthModal((current) => ({ ...current, open: false, initialForgot: false }));
    if (status === 'anonymous') {
      enterGuestMode();
      navigateTo('/welcome', true);
    }
  };

  const handleContinueAsGuest = (): void => {
    setAuthModal((current) => ({ ...current, open: false, initialForgot: false }));
    enterGuestMode();
    navigateTo('/app');
  };

  const handleAuthSuccess = (): void => {
    setAuthModal((current) => ({ ...current, open: false, initialForgot: false }));
    navigateTo('/app');
  };

  useEffect(() => {
    const onScroll = (): void => setShowMobileBar(window.scrollY > 420);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const dirtyGuestCount = countDirtyGuestTrips();
  const ctaMode = resolveLandingCtaMode(status, dirtyGuestCount);
  const ctaLabel =
    ctaMode === 'app'
      ? t('landing.cta.openApp')
      : ctaMode === 'continue'
        ? t('landing.cta.continue')
        : t('landing.cta.primary');

  const card1Tags = readStringArray(t('landing.hero.card1Tags', { returnObjects: true }));

  const stripItems = [
    { label: t('landing.strip.fast'), icon: <Zap className="h-5 w-5" /> },
    { label: t('landing.strip.noLogin'), icon: <UserCheck className="h-5 w-5" /> },
    { label: t('landing.strip.nearby'), icon: <MapPin className="h-5 w-5" /> },
    { label: t('landing.strip.googleMaps'), icon: <Navigation className="h-5 w-5" /> },
  ];

  const steps = [
    { title: t('landing.steps.step1Title'), desc: t('landing.steps.step1Desc'), icon: <MapPin className="h-5 w-5" /> },
    { title: t('landing.steps.step2Title'), desc: t('landing.steps.step2Desc'), icon: <Layers className="h-5 w-5" /> },
    { title: t('landing.steps.step3Title'), desc: t('landing.steps.step3Desc'), icon: <ArrowUpDown className="h-5 w-5" /> },
    { title: t('landing.steps.step4Title'), desc: t('landing.steps.step4Desc'), icon: <Navigation className="h-5 w-5" /> },
  ];

  const compareItems = [
    { before: t('landing.compare.item1Before'), after: t('landing.compare.item1After') },
    { before: t('landing.compare.item2Before'), after: t('landing.compare.item2After') },
    { before: t('landing.compare.item3Before'), after: t('landing.compare.item3After') },
    { before: t('landing.compare.item4Before'), after: t('landing.compare.item4After') },
  ];

  const features: FeatureItem[] = [
    {
      title: t('landing.features.f1Title'),
      desc: t('landing.features.f1Desc'),
      icon: <Search className="h-5 w-5" />,
      chips: [t('landing.features.f1Chip1'), t('landing.features.f1Chip2'), t('landing.features.f1Chip3')],
      chipKind: 'pill',
    },
    {
      title: t('landing.features.f2Title'),
      desc: t('landing.features.f2Desc'),
      icon: <CalendarDays className="h-5 w-5" />,
      chips: [t('landing.features.f2Chip1')],
      chipKind: 'status',
    },
    {
      title: t('landing.features.f3Title'),
      desc: t('landing.features.f3Desc'),
      icon: <Compass className="h-5 w-5" />,
      chips: [
        t('landing.features.f3Chip1'),
        t('landing.features.f3Chip2'),
        t('landing.features.f3Chip3'),
      ],
      chipKind: 'pill',
    },
    {
      title: t('landing.features.f4Title'),
      desc: t('landing.features.f4Desc'),
      icon: <Filter className="h-5 w-5" />,
      chips: [
        t('landing.features.f4Chip1'),
        t('landing.features.f4Chip2'),
        t('landing.features.f4Chip3'),
      ],
      chipKind: 'pill',
    },
    {
      title: t('landing.features.f5Title'),
      desc: t('landing.features.f5Desc'),
      icon: <Share2 className="h-5 w-5" />,
      chips: [
        t('landing.features.f5Chip1'),
        t('landing.features.f5Chip2'),
        t('landing.features.f5Chip3'),
        t('landing.features.f5Chip4'),
      ],
      chipKind: 'pill',
    },
    {
      title: t('landing.features.f6Title'),
      desc: t('landing.features.f6Desc'),
      icon: <Sparkles className="h-5 w-5" />,
      chips: [t('landing.features.f6Chip1')],
      chipKind: 'pill',
    },
  ];

  const faqItems = [
    { question: t('landing.faq.q1'), answer: t('landing.faq.a1') },
    { question: t('landing.faq.q2'), answer: t('landing.faq.a2') },
    { question: t('landing.faq.q3'), answer: t('landing.faq.a3') },
    { question: t('landing.faq.q4'), answer: t('landing.faq.a4') },
    { question: t('landing.faq.q5'), answer: t('landing.faq.a5') },
    { question: t('landing.faq.q6'), answer: t('landing.faq.a6') },
    { question: t('landing.faq.q7'), answer: t('landing.faq.a7') },
  ];

  return (
    <div className="min-h-full w-full bg-slate-50 pt-16 text-slate-900">
      {/* ------------------------------------------------------------ navbar */}
      <header className="fixed inset-x-0 top-0 z-50 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm transform-gpu">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:gap-3 sm:px-6">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="flex min-w-0 items-center gap-2"
          >
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-600 text-white shadow-sm sm:h-9 sm:w-9">
              <MapIcon className="h-4 w-4 sm:h-5 sm:w-5" />
            </span>
            <span className="truncate text-[13px] font-bold text-slate-900 sm:text-[15px]">
              {t('landing.meta.brand')}
            </span>
          </button>

          <nav className="hidden items-center gap-1 md:flex">
            {NAV_ANCHORS.map((anchor) => (
              <button
                key={anchor.id}
                type="button"
                onClick={() => scrollToSection(anchor.id)}
                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
              >
                {t(anchor.key)}
              </button>
            ))}
          </nav>

          <div className="hidden items-center gap-2 md:flex">
            <LanguageSwitcher />
            {status !== 'authenticated' ? (
              <button
                type="button"
                onClick={openLoginModal}
                className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
              >
                {t('landing.nav.login')}
              </button>
            ) : null}
            <button
              type="button"
              onClick={openApp}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700"
            >
              {ctaLabel}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 md:hidden">
            <button
              type="button"
              onClick={openApp}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-brand-600 px-2.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700"
            >
              {t('landing.nav.startNow')}
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen((current) => !current)}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? t('landing.nav.closeMenuAria') : t('landing.nav.openMenuAria')}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-600 transition hover:bg-slate-100"
            >
              {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {menuOpen ? (
          <div className="border-t border-slate-200/70 bg-white px-4 py-3 shadow-lg md:hidden">
            <div className="space-y-1">
              {NAV_ANCHORS.map((anchor) => (
                <button
                  key={anchor.id}
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    scrollToSection(anchor.id);
                  }}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-100"
                >
                  {t(anchor.key)}
                </button>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 border-t border-slate-100 pt-3">
              <LanguageSwitcher />
              {status !== 'authenticated' ? (
                <button
                  type="button"
                  onClick={openLoginModal}
                  className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  {t('landing.nav.login')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      <main className="overflow-x-clip">
        {/* ------------------------------------------------------------ hero */}
        <section className="relative overflow-hidden bg-gradient-to-b from-emerald-50/90 via-teal-50/45 to-white">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div
              className="absolute -left-24 -top-32 h-[28rem] w-[28rem] rounded-full"
              style={{ background: 'radial-gradient(circle, rgba(16,185,129,0.20), transparent 70%)' }}
            />
            <div
              className="absolute -right-16 -top-24 h-[24rem] w-[24rem] rounded-full"
              style={{ background: 'radial-gradient(circle, rgba(20,184,166,0.18), transparent 70%)' }}
            />
            <div
              className="absolute bottom-0 left-1/2 h-[20rem] w-[40rem] -translate-x-1/2 rounded-full"
              style={{
                background: 'radial-gradient(ellipse at center, rgba(167,243,208,0.22), transparent 70%)',
              }}
            />
            <div
              className="absolute inset-0"
              style={{
                backgroundImage: 'radial-gradient(rgba(100,116,139,0.10) 1px, transparent 1px)',
                backgroundSize: '22px 22px',
              }}
            />
            <svg
              className="absolute inset-0 h-full w-full"
              viewBox="0 0 1440 600"
              preserveAspectRatio="xMidYMid slice"
              fill="none"
            >
              <path
                d="M-100 520 C 250 300, 500 620, 800 420 S 1300 260, 1540 420"
                stroke="rgba(13,148,136,0.11)"
                strokeWidth="1.5"
              />
              <path
                d="M-100 560 C 250 340, 500 660, 800 460 S 1300 300, 1540 460"
                stroke="rgba(13,148,136,0.09)"
                strokeWidth="1.5"
              />
              <path
                d="M-100 600 C 300 380, 600 700, 900 500 S 1400 340, 1540 500"
                stroke="rgba(16,185,129,0.10)"
                strokeWidth="1.5"
              />
              <path
                d="M 120 180 C 300 120, 480 300, 700 220 S 1100 140, 1320 240"
                stroke="rgba(13,148,136,0.24)"
                strokeWidth="1.5"
                strokeDasharray="4 6"
              />
              <circle cx="120" cy="180" r="9" fill="rgba(20,184,166,0.18)" />
              <circle cx="120" cy="180" r="4.5" fill="#14b8a6" />
              <circle cx="1320" cy="240" r="9" fill="rgba(20,184,166,0.18)" />
              <circle cx="1320" cy="240" r="4.5" fill="#14b8a6" />
              <path
                d="M 180 420 C 380 360, 560 520, 780 440 S 1150 340, 1340 430"
                stroke="rgba(16,185,129,0.24)"
                strokeWidth="1.5"
                strokeDasharray="4 6"
              />
              <circle cx="180" cy="420" r="9" fill="rgba(16,185,129,0.18)" />
              <circle cx="180" cy="420" r="4.5" fill="#10b981" />
              <circle cx="1340" cy="430" r="9" fill="rgba(16,185,129,0.18)" />
              <circle cx="1340" cy="430" r="4.5" fill="#10b981" />
            </svg>
          </div>

          <div className="relative mx-auto max-w-6xl px-4 pb-12 pt-8 sm:px-6 sm:pb-20 sm:pt-14">
            <div className="mx-auto max-w-4xl text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/90 bg-emerald-50/90 px-3 py-1 text-xs font-semibold text-brand-700">
                {t('landing.hero.badge')}
              </span>
              <h1 className="mt-4 text-balance text-[23px] font-bold leading-[1.22] tracking-tight text-slate-900 min-[420px]:text-[26px] sm:mt-5 sm:text-4xl lg:text-[48px] lg:leading-[1.15]">
                {t('landing.hero.headlineLine1')}
                <br />
                <span className="bg-gradient-to-r from-brand-700 via-brand-600 to-emerald-500 bg-clip-text text-transparent">
                  {t('landing.hero.headlineLine2')}
                </span>
              </h1>
              <p className="mx-auto mt-3.5 max-w-2xl text-balance text-sm leading-relaxed text-slate-600 sm:mt-4 sm:text-base">
                {t('landing.hero.subtitle')}
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-600">
                  <Utensils className="h-3.5 w-3.5 text-brand-600" />
                  {t('landing.hero.useCase1')}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-600">
                  <Compass className="h-3.5 w-3.5 text-brand-600" />
                  {t('landing.hero.useCase2')}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1.5 text-xs font-medium text-slate-600">
                  <Users className="h-3.5 w-3.5 text-brand-600" />
                  {t('landing.hero.useCase3')}
                </span>
              </div>
              <div className="mt-6 flex flex-col items-center justify-center gap-2.5 sm:mt-7 sm:flex-row sm:gap-3">
                <button
                  type="button"
                  onClick={openApp}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 py-3 text-sm font-semibold text-white shadow-md shadow-brand-600/20 transition hover:bg-brand-700 sm:w-auto"
                >
                  {ctaLabel}
                  <ArrowRight className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('cach-dung')}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-6 py-3 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 sm:w-auto"
                >
                  {t('landing.hero.ctaSecondary')}
                </button>
              </div>
            </div>

            <div className="mt-10 grid grid-cols-1 items-stretch gap-3 sm:mt-12 md:grid-cols-[1fr_auto_1fr_auto_1fr] md:gap-2.5">
              {/* Card 1 */}
              <div className="flex flex-col rounded-2xl border border-slate-200/80 bg-white/95 p-4 shadow-sm sm:p-5">
                <p className="text-sm font-semibold text-slate-900">
                  {t('landing.hero.card1Title')}
                </p>
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                  <Search className="h-4 w-4 shrink-0 text-slate-400" />
                  <span className="truncate text-xs text-slate-400">
                    {t('landing.hero.card1Input')}
                  </span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {card1Tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              <div className="hidden items-center justify-center text-slate-300 md:flex">
                <ArrowRight className="h-5 w-5" />
              </div>

              {/* Card 2 */}
              <div className="flex flex-col rounded-2xl border border-slate-200/80 bg-white/95 p-4 shadow-sm sm:p-5">
                <p className="text-sm font-semibold text-slate-900">
                  {t('landing.hero.card2Title')}
                </p>
                <div className="mt-3 space-y-1.5 rounded-xl bg-slate-50 p-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                      <MapPin className="h-3.5 w-3.5 text-brand-600" />
                      {t('landing.hero.card2AreaLabel')}
                    </span>
                  </div>
                  {[
                    {
                      label: t('landing.hero.card2Spot1'),
                      day: t('landing.hero.card2Day1'),
                      color: '#0D9488',
                    },
                    {
                      label: t('landing.hero.card2Spot2'),
                      day: t('landing.hero.card2Day2'),
                      color: '#EA580C',
                    },
                    {
                      label: t('landing.hero.card2Spot3'),
                      day: t('landing.hero.card2Day3'),
                      color: '#4F46E5',
                    },
                  ].map((row) => (
                    <div
                      key={row.label}
                      className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: row.color }}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-slate-700">
                        {row.label}
                      </span>
                      <span
                        className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold text-white"
                        style={{ backgroundColor: row.color }}
                      >
                        {row.day}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="hidden items-center justify-center text-slate-300 md:flex">
                <ArrowRight className="h-5 w-5" />
              </div>

              {/* Card 3 */}
              <div className="flex flex-col rounded-2xl border border-slate-200/80 bg-white/95 p-4 shadow-sm sm:p-5">
                <p className="text-sm font-semibold text-slate-900">
                  {t('landing.hero.card3Title')}
                </p>
                <div className="relative mt-3 h-[112px] overflow-hidden rounded-xl bg-[#f2f5ee]">
                  <svg viewBox="0 0 200 110" aria-hidden="true" className="h-full w-full">
                    <rect x="0" y="0" width="200" height="110" fill="#f2f5ee" />
                    <ellipse cx="40" cy="26" rx="24" ry="15" fill="#d9f2e1" />
                    <rect x="150" y="14" width="26" height="16" rx="2" fill="#eaece5" />
                    <rect x="24" y="72" width="30" height="18" rx="2" fill="#eaece5" />
                    <path
                      d="M 140 0 C 158 28, 130 60, 158 86 L 172 110 L 200 110 L 200 0 Z"
                      fill="#bae6fd"
                      stroke="#93c5fd"
                      strokeWidth="1"
                    />
                    <line x1="88" y1="0" x2="88" y2="110" stroke="#dfe6dc" strokeWidth="4" strokeLinecap="round" />
                    <line x1="88" y1="0" x2="88" y2="110" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
                    <line x1="0" y1="68" x2="200" y2="68" stroke="#dfe6dc" strokeWidth="4" strokeLinecap="round" />
                    <line x1="0" y1="68" x2="200" y2="68" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
                    <polyline
                      points="32,50 56,32 80,46"
                      fill="none"
                      stroke="#0d9488"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="32" cy="50" r="6" fill="#0d9488" stroke="#ffffff" strokeWidth="1.5" />
                    <text x="32" y="50" textAnchor="middle" dy="0.35em" fontSize="6.5" fontWeight="700" fill="#ffffff">
                      1
                    </text>
                    <circle cx="56" cy="32" r="6" fill="#0d9488" stroke="#ffffff" strokeWidth="1.5" />
                    <text x="56" y="32" textAnchor="middle" dy="0.35em" fontSize="6.5" fontWeight="700" fill="#ffffff">
                      2
                    </text>
                    <circle cx="80" cy="46" r="6" fill="#0d9488" stroke="#ffffff" strokeWidth="1.5" />
                    <text x="80" y="46" textAnchor="middle" dy="0.35em" fontSize="6.5" fontWeight="700" fill="#ffffff">
                      3
                    </text>
                    <polyline
                      points="110,76 138,92 166,74"
                      fill="none"
                      stroke="#ea580c"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="110" cy="76" r="6" fill="#ea580c" stroke="#ffffff" strokeWidth="1.5" />
                    <circle cx="166" cy="74" r="6" fill="#ea580c" stroke="#ffffff" strokeWidth="1.5" />
                    <polyline
                      points="112,34 140,22 170,40"
                      fill="none"
                      stroke="#4f46e5"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="112" cy="34" r="6" fill="#4f46e5" stroke="#ffffff" strokeWidth="1.5" />
                    <circle cx="170" cy="40" r="6" fill="#4f46e5" stroke="#ffffff" strokeWidth="1.5" />
                    <circle cx="96" cy="58" r="9" fill="rgba(59,130,246,0.22)" className="animate-pulse" />
                    <circle cx="96" cy="58" r="4" fill="#2563eb" stroke="#ffffff" strokeWidth="1.5" />
                  </svg>
                  <span className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-slate-600 shadow-sm ring-1 ring-slate-900/5">
                    <Compass className="h-3 w-3 text-brand-600" />
                    {t('landing.hero.card3CompassLabel')}
                  </span>
                </div>
                <div className="mt-3 space-y-2">
                  <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2">
                    <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-700">
                      {t('landing.hero.card3RouteLabel')}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2">
                    <Check className="h-4 w-4 shrink-0 text-emerald-500" />
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                      {t('landing.hero.card3Badge')}
                    </span>
                  </div>
                </div>
                <div className="mt-auto pt-3">
                  <span className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-sm">
                    {t('landing.hero.card3Button')}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------ trust strip */}
        <section className="border-y border-slate-200/70 bg-white">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-3 px-4 py-6 sm:px-6 lg:grid-cols-4 lg:gap-6 lg:py-7">
            {stripItems.map((item) => (
              <div
                key={item.label}
                className="flex items-center gap-2.5 rounded-xl border border-slate-200/70 bg-slate-50/70 px-3 py-2.5 text-left lg:justify-center lg:border-0 lg:bg-transparent lg:p-0"
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-600">
                  {item.icon}
                </span>
                <span className="text-xs font-semibold leading-snug text-slate-700 sm:text-sm">
                  {item.label}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* --------------------------------------------- interactive preview */}
        <section className="bg-slate-50/90">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
            <div className="mx-auto max-w-2xl text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                {t('landing.preview.eyebrow')}
              </span>
              <h2 className="mt-2 text-balance text-xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {t('landing.preview.title')}
              </h2>
              <p className="mt-2.5 text-sm text-slate-600 sm:mt-3 sm:text-base">
                {t('landing.preview.subtitle')}
              </p>
            </div>
            <div className="mt-7 sm:mt-8">
              <LandingCityPreview />
            </div>
          </div>
        </section>

        {/* ---------------------------------------------------------- steps */}
        <section id="cach-dung" className="scroll-mt-20 border-t border-slate-200/70 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
            <div className="mx-auto max-w-2xl text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                {t('landing.steps.eyebrow')}
              </span>
              <h2 className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {t('landing.steps.title')}
              </h2>
            </div>
            <div className="mt-8 grid grid-cols-1 gap-3.5 sm:mt-10 sm:grid-cols-2 sm:gap-5 lg:grid-cols-4">
              {steps.map((step, index) => (
                <div
                  key={step.title}
                  className="relative flex h-full flex-col rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-200/60">
                      {step.icon}
                    </span>
                    <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-bold tabular-nums text-brand-700">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                  </div>
                  <h3 className="mt-3.5 text-sm font-semibold text-slate-900">{step.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500 sm:text-[13px]">
                    {step.desc}
                  </p>
                  {index < steps.length - 1 ? (
                    <span
                      aria-hidden="true"
                      className="absolute right-[-1.25rem] top-1/2 hidden h-px w-5 -translate-y-1/2 border-t-2 border-dashed border-slate-200 lg:block"
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* -------------------------------------------------------- compare */}
        <section
          id="vi-sao"
          className="scroll-mt-20 bg-gradient-to-b from-emerald-50/55 via-teal-50/30 to-slate-50/80"
        >
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
            <div className="mx-auto max-w-2xl text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                {t('landing.compare.eyebrow')}
              </span>
              <h2 className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {t('landing.compare.title')}
              </h2>
            </div>
            <div className="mt-5 flex items-center justify-center gap-6 text-xs font-semibold sm:mt-6">
              <span className="inline-flex items-center gap-1.5 text-slate-400">
                <X className="h-3.5 w-3.5" />
                {t('landing.compare.beforeLabel')}
              </span>
              <span className="inline-flex items-center gap-1.5 text-brand-700">
                <Check className="h-3.5 w-3.5" />
                {t('landing.compare.afterLabel')}
              </span>
            </div>

            <div className="mt-7 grid items-stretch gap-4 sm:mt-8 md:grid-cols-2">
              <div className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex min-h-[28px] items-center gap-2">
                  <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-500">
                    <X className="h-3.5 w-3.5" />
                  </span>
                  <span className="text-sm font-semibold text-slate-700">
                    {t('landing.compare.beforeVisualTitle')}
                  </span>
                </div>
                <div className="mt-auto pt-3">
                  <div className="rounded-xl bg-slate-50 p-2">
                  <svg viewBox="0 0 200 120" aria-hidden="true" className="h-auto w-full">
                    <rect x="0" y="0" width="200" height="120" fill="#f2f5ee" />
                    <polyline
                      points={BEFORE_ROUTE_POINTS}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="1.5"
                      strokeDasharray="4 4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    {BEFORE_PINS.map(([cx, cy], index) => (
                      <g key={index}>
                        <circle cx={cx} cy={cy} r="8" fill="#f43f5e" stroke="#ffffff" strokeWidth="2" />
                        <text
                          x={cx}
                          y={cy}
                          textAnchor="middle"
                          dy="0.35em"
                          fontSize="8"
                          fontWeight="700"
                          fill="#ffffff"
                        >
                          {index + 1}
                        </text>
                      </g>
                    ))}
                  </svg>
                  </div>
                </div>
              </div>

              <div className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex min-h-[28px] flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                    <span className="truncate text-sm font-semibold text-slate-700">
                      {t('landing.compare.afterVisualTitle')}
                    </span>
                  </div>
                  <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200/70">
                    <Check className="h-3 w-3" />
                    {t('landing.compare.afterVisualBadge')}
                  </span>
                </div>
                <div className="mt-auto pt-3">
                  <div className="rounded-xl bg-slate-50 p-2">
                  <svg viewBox="0 0 200 120" aria-hidden="true" className="h-auto w-full">
                    <rect x="0" y="0" width="200" height="120" fill="#f2f5ee" />
                    <ellipse cx="40" cy="30" rx="24" ry="15" fill="#d9f2e1" />
                    <rect x="34" y="72" width="34" height="18" rx="2" fill="#eaece5" />
                    <path
                      d="M 148 0 C 168 30, 138 62, 166 90 L 200 120 L 200 0 Z"
                      fill="#bae6fd"
                      stroke="#93c5fd"
                      strokeWidth="1"
                    />
                    <line x1="74" y1="0" x2="74" y2="120" stroke="#dfe6dc" strokeWidth="4" strokeLinecap="round" />
                    <line x1="74" y1="0" x2="74" y2="120" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
                    <line x1="0" y1="72" x2="200" y2="72" stroke="#dfe6dc" strokeWidth="4" strokeLinecap="round" />
                    <line x1="0" y1="72" x2="200" y2="72" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" />
                    <polyline
                      points="30,55 60,35 90,50"
                      fill="none"
                      stroke="#0d9488"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="30" cy="55" r="8" fill="#0d9488" stroke="#ffffff" strokeWidth="2" />
                    <text x="30" y="55" textAnchor="middle" dy="0.35em" fontSize="8" fontWeight="700" fill="#ffffff">
                      1
                    </text>
                    <circle cx="60" cy="35" r="8" fill="#0d9488" stroke="#ffffff" strokeWidth="2" />
                    <text x="60" y="35" textAnchor="middle" dy="0.35em" fontSize="8" fontWeight="700" fill="#ffffff">
                      2
                    </text>
                    <circle cx="90" cy="50" r="8" fill="#0d9488" stroke="#ffffff" strokeWidth="2" />
                    <text x="90" y="50" textAnchor="middle" dy="0.35em" fontSize="8" fontWeight="700" fill="#ffffff">
                      3
                    </text>
                    <polyline
                      points="120,80 150,95"
                      fill="none"
                      stroke="#ea580c"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <circle cx="120" cy="80" r="8" fill="#ea580c" stroke="#ffffff" strokeWidth="2" />
                    <text x="120" y="80" textAnchor="middle" dy="0.35em" fontSize="8" fontWeight="700" fill="#ffffff">
                      1
                    </text>
                    <circle cx="150" cy="95" r="8" fill="#ea580c" stroke="#ffffff" strokeWidth="2" />
                    <text x="150" y="95" textAnchor="middle" dy="0.35em" fontSize="8" fontWeight="700" fill="#ffffff">
                      2
                    </text>
                  </svg>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-3.5 sm:mt-8 sm:grid-cols-2 sm:gap-4">
              {compareItems.map((item) => (
                <div
                  key={item.before}
                  className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] sm:p-5"
                >
                  <div className="flex items-start gap-2.5 text-slate-500">
                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                      <X className="h-3.5 w-3.5" />
                    </span>
                    <p className="text-sm leading-relaxed">{item.before}</p>
                  </div>
                  <div className="mt-3 flex items-start gap-2.5 text-brand-700">
                    <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                    <p className="text-sm font-medium leading-relaxed">{item.after}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------- features */}
        <section id="tinh-nang" className="scroll-mt-20 border-t border-slate-200/70 bg-white">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
            <div className="mx-auto max-w-2xl text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                {t('landing.features.eyebrow')}
              </span>
              <h2 className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {t('landing.features.title')}
              </h2>
            </div>
            <div className="mt-8 grid grid-cols-1 gap-4 sm:mt-10 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3">
              {features.map((feature) => (
                <div
                  key={feature.title}
                  className="flex items-start gap-3.5 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-brand-200 hover:shadow-sm sm:gap-4 sm:p-6"
                >
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600 ring-1 ring-brand-200/60 sm:h-11 sm:w-11">
                    {feature.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-slate-900 sm:text-base">
                      {feature.title}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500 sm:mt-1.5 sm:text-sm">
                      {feature.desc}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-1.5 sm:mt-4">
                      {feature.chips.map((chip) => (
                        <span
                          key={chip}
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                            feature.chipKind === 'status'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {feature.chipKind === 'status' ? (
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          ) : null}
                          {feature.chipKind === 'sync' ? (
                            <RefreshCw className="h-3 w-3 text-slate-400" />
                          ) : null}
                          {chip}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------ faq */}
        <section className="bg-slate-50/90">
          <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
            <div className="text-center">
              <span className="text-xs font-bold uppercase tracking-wider text-brand-600">
                {t('landing.faq.eyebrow')}
              </span>
              <h2 className="mt-2 text-xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                {t('landing.faq.title')}
              </h2>
            </div>
            <div className="mt-7 divide-y divide-slate-200 rounded-2xl border border-slate-200/80 bg-white sm:mt-8">
              {faqItems.map((item, index) => {
                const isOpen = openFaq === index;
                const panelId = `faq-panel-${index}`;
                return (
                  <div key={item.question}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => setOpenFaq(isOpen ? null : index)}
                      className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left"
                    >
                      <span className="text-sm font-semibold text-slate-900">{item.question}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-slate-400 transition-transform duration-200 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    <div
                      id={panelId}
                      className={`grid transition-all duration-200 ease-out ${
                        isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <p className="px-5 pb-4 text-sm leading-relaxed text-slate-600">
                          {item.answer}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* -------------------------------------------------------- final cta */}
        <section className="bg-white px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
          <div className="mx-auto max-w-5xl rounded-3xl bg-gradient-to-r from-brand-600 via-teal-600 to-emerald-500 px-5 py-10 text-center shadow-xl sm:px-8 sm:py-14">
            <h2 className="text-xl font-bold text-white sm:text-3xl">{t('landing.cta.title')}</h2>
            <p className="mx-auto mt-2.5 max-w-xl text-sm text-brand-50 sm:mt-3 sm:text-base">
              {t('landing.cta.subtitle')}
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <button
                type="button"
                onClick={openApp}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white px-6 py-3 text-sm font-semibold text-brand-700 shadow-sm transition hover:bg-brand-50 sm:w-auto"
              >
                {ctaLabel}
                <ArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('cach-dung')}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/40 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/10 sm:w-auto"
              >
                {t('landing.cta.secondary')}
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* ------------------------------------------------------------ footer */}
      <footer className="border-t border-slate-200/70 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-4 px-4 pt-8 pb-24 sm:px-6 md:flex-row md:justify-between md:pb-10">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-brand-600 text-white">
              <MapIcon className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold text-slate-900">{t('landing.meta.brand')}</span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => navigateTo('/privacy')}
              className="text-xs font-medium text-slate-500 transition hover:text-slate-900"
            >
              {t('landing.footer.privacy')}
            </button>
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="text-xs font-medium text-slate-500 transition hover:text-slate-900"
            >
              {t('landing.footer.backToTop')}
            </button>
          </div>
          <p className="text-xs text-slate-400">{t('landing.footer.copyright')}</p>
        </div>
      </footer>

      {/* -------------------------------------------- mobile floating CTA */}
      <div
        className={`fixed inset-x-0 bottom-0 z-40 border-t border-slate-200/80 bg-white/95 px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur-md transition-transform duration-200 md:hidden ${
          showMobileBar ? 'translate-y-0' : 'translate-y-full pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={openApp}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 py-3 text-sm font-semibold text-white shadow-md shadow-brand-600/20 transition hover:bg-brand-700"
        >
          {ctaLabel}
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <AuthModal
        open={authModal.open}
        initialMode={authModal.mode}
        initialForgot={authModal.initialForgot}
        dirtyTripCount={dirtyGuestCount}
        onClose={handleCloseAuthModal}
        onContinueAsGuest={handleContinueAsGuest}
        onSuccess={handleAuthSuccess}
      />
    </div>
  );
}

export default LandingPage;

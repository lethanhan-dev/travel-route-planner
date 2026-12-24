import { lazy, Suspense, useEffect, useRef } from 'react';
import { useAuth } from './contexts/AuthContext';
import { countDirtyGuestTrips } from './lib/guestStore';
import { hasOAuthParams, navigateTo, shouldRedirectToApp, useAppRoute } from './lib/routes';

const PlannerApp = lazy(() => import('./PlannerApp'));
const LandingPage = lazy(() => import('./components/LandingPage'));
const PrivacyPage = lazy(() => import('./components/PrivacyPage'));
const SharedTripPage = lazy(() => import('./components/SharedTripPage'));
const ResetPasswordPage = lazy(() => import('./components/ResetPasswordPage'));
const VerifyEmailPage = lazy(() => import('./components/VerifyEmailPage'));

const SUSPENSE_FALLBACK = (
  <div className="flex h-full items-center justify-center bg-slate-50 text-slate-600">
    <span className="text-sm font-medium">…</span>
  </div>
);

export function App(): React.JSX.Element {
  const { status } = useAuth();
  const route = useAppRoute();

  const initialOAuthRef = useRef<boolean>(
    typeof window !== 'undefined' && hasOAuthParams(window.location.search),
  );

  useEffect(() => {
    if (shouldRedirectToApp(route, status, countDirtyGuestTrips(), initialOAuthRef.current)) {
      navigateTo('/app', true);
    }
  }, [route, status]);

  if (route === 'shared') {
    return (
      <Suspense fallback={SUSPENSE_FALLBACK}>
        <SharedTripPage />
      </Suspense>
    );
  }

  if (route === 'reset-password') {
    return (
      <Suspense fallback={SUSPENSE_FALLBACK}>
        <ResetPasswordPage />
      </Suspense>
    );
  }

  if (route === 'verify-email') {
    return (
      <Suspense fallback={SUSPENSE_FALLBACK}>
        <VerifyEmailPage />
      </Suspense>
    );
  }

  if (route === 'root' && initialOAuthRef.current) {
    return (
      <Suspense fallback={SUSPENSE_FALLBACK}>
        <PlannerApp />
      </Suspense>
    );
  }

  if ((route === 'root' || route === 'welcome') && status === 'loading') {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 text-slate-600">
        <span className="text-sm font-medium">…</span>
      </div>
    );
  }

  if (route === 'welcome' && status === 'authenticated') {
    return SUSPENSE_FALLBACK;
  }

  if (route === 'app') {
    return (
      <Suspense fallback={SUSPENSE_FALLBACK}>
        <PlannerApp />
      </Suspense>
    );
  }

  if (
    (route === 'welcome' && status !== 'authenticated') ||
    (route === 'root' && (status === 'anonymous' || (status === 'guest' && countDirtyGuestTrips() === 0)))
  ) {
    return (
      <Suspense fallback={SUSPENSE_FALLBACK}>
        <LandingPage initialAuthOpen={status === 'anonymous'} />
      </Suspense>
    );
  }

  if (route === 'privacy') {
    return (
      <Suspense fallback={SUSPENSE_FALLBACK}>
        <PrivacyPage />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={SUSPENSE_FALLBACK}>
      <PlannerApp />
    </Suspense>
  );
}

export default App;

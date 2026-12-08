import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { applySeo } from './lib/seo.ts';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './lib/authContext.tsx';
import { readStoredSession } from './lib/authSnapshot.ts';
import { resolveAuthRouteState } from './lib/authRouting.ts';
import { AppLayout } from './components/Layout.tsx';
import { BillingBlockerModal } from './components/BillingBlockerModal.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';

// Route-level code splitting: the landing page (SEO/LCP surface) stays in the
// main bundle; every other page loads on demand.
const lazyPage = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  React.lazy(async () => ({ default: (await load())[name] }));
const AuthPage = lazyPage(() => import('./pages/AuthPage.tsx'), 'AuthPage');
const OnboardingPage = lazyPage(() => import('./pages/OnboardingPage.tsx'), 'OnboardingPage');
const DashboardPage = lazyPage(() => import('./pages/DashboardPage.tsx'), 'DashboardPage');
const CustomersPage = lazyPage(() => import('./pages/CustomersPage.tsx'), 'CustomersPage');
const JobsPage = lazyPage(() => import('./pages/JobsPage.tsx'), 'JobsPage');
const JobDetailPage = lazyPage(() => import('./pages/JobDetailPage.tsx'), 'JobDetailPage');
const InstallerPwaPage = lazyPage(() => import('./pages/InstallerPwaPage.tsx'), 'InstallerPwaPage');
const DnspListPage = lazyPage(() => import('./pages/ModuleListPages.tsx'), 'DnspListPage');
const HandoversListPage = lazyPage(() => import('./pages/ModuleListPages.tsx'), 'HandoversListPage');
const InvoicesListPage = lazyPage(() => import('./pages/ModuleListPages.tsx'), 'InvoicesListPage');
const QuotesPage = lazyPage(() => import('./pages/ModuleListPages.tsx'), 'QuotesPage');
const StcListPage = lazyPage(() => import('./pages/ModuleListPages.tsx'), 'StcListPage');
const ComplaintsPage = lazyPage(() => import('./pages/ServiceComplaintsPages.tsx'), 'ComplaintsPage');
const ServicePage = lazyPage(() => import('./pages/ServiceComplaintsPages.tsx'), 'ServicePage');
const SettingsPage = lazyPage(() => import('./pages/SettingsPage.tsx'), 'SettingsPage');
const ReferenceAdminPage = lazyPage(() => import('./pages/ReferenceAdminPage.tsx'), 'ReferenceAdminPage');
const PlatformAdminPage = lazyPage(() => import('./pages/PlatformAdminPage.tsx'), 'PlatformAdminPage');
const AdminLoginPage = lazyPage(() => import('./pages/AdminLoginPage.tsx'), 'AdminLoginPage');
const OperationsPage = lazyPage(() => import('./pages/OperationsPage.tsx'), 'OperationsPage');
const AcceptancePage = lazyPage(() => import('./pages/AcceptancePage.tsx'), 'AcceptancePage');
const PrivacyPage = lazyPage(() => import('./pages/LegalPage.tsx'), 'PrivacyPage');
const TermsPage = lazyPage(() => import('./pages/LegalPage.tsx'), 'TermsPage');
const StcTrustPage = lazyPage(() => import('./pages/StcTrustPage.tsx'), 'StcTrustPage');
const ManualPage = lazyPage(() => import('./pages/ManualPage.tsx'), 'ManualPage');
const GuidesPage = lazyPage(() => import('./pages/GuidesPage.tsx'), 'GuidesPage');
const GuidePage = lazyPage(() => import('./pages/GuidesPage.tsx'), 'GuidePage');
const CalculatorPage = lazyPage(() => import('./pages/CalculatorPage.tsx'), 'CalculatorPage');
const PricingPage = lazyPage(() => import('./pages/PricingPage.tsx'), 'PricingPage');
const MfaChallengePage = lazyPage(() => import('./pages/MfaChallengePage.tsx'), 'MfaChallengePage');
const GrowthPage = lazyPage(() => import('./pages/GrowthPage.tsx'), 'GrowthPage');
const CustomerPortalPage = lazyPage(() => import('./pages/CustomerPortalPage.tsx'), 'CustomerPortalPage');

const SeoHead: React.FC = () => {
  const { pathname } = useLocation();
  React.useEffect(() => { applySeo(pathname); }, [pathname]);
  return null;
};

const AppRoutes: React.FC = () => {
  const {
    loading,
    profileLoading,
    profileResolved,
    profileError,
    session,
    activeCompany,
    schemaNotInitialized,
    activeMembership,
    platformAdmin,
    platformAdminResolved,
    mfaRequired,
    refreshProfile,
    signOut,
  } = useAuth();
  const routeState = resolveAuthRouteState({
    loading,
    hasSession: Boolean(session),
    hasActiveCompany: Boolean(activeCompany),
    schemaNotInitialized,
    profileLoading,
    profileResolved,
    profileError: Boolean(profileError),
    mfaRequired,
  });

  if (routeState === 'loading' || routeState === 'resolving-profile') {
    // Round 4, bug 1 + round 6 sign-in race — not one big auth rewrite:
    // (a) a returning user with a fresh auth snapshot skips this branch
    // entirely (authContext seeds loading=false from the snapshot);
    // (b) on a first-ever load with a valid stored session but no snapshot
    // yet (or while a fresh sign-in's /me profile/company lookup is
    // still resolving), render the app shell with a small inline
    // "Signing you in…"
    // note instead of a blank full-page splash, so the wait is not a
    // blank screen. Without a stored session the user is most likely
    // logged out, so keep the neutral splash — the login page follows
    // right after and the shell must not flash to a logged-out visitor.
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50" role="status" aria-live="polite">
        <div className="text-center space-y-2.5">
          <div className="h-9 w-9 rounded-lg bg-[#0B1F3A] mx-auto animate-pulse" />
          <p className="text-xs font-semibold text-slate-600">
            {session || readStoredSession() ? 'Checking your workspace…' : 'Loading SolarOps AU...'}
          </p>
        </div>
      </div>
    );
  }

  if (routeState === 'mfa-challenge') {
    // AAL1 session + verified TOTP factor: only the challenge screen,
    // no workspace shell or data, until the code verifies (AAL2).
    return <MfaChallengePage />;
  }

  if (routeState === 'profile-error') {
    return (
      <AppLayout>
        <div className="mx-auto max-w-lg rounded-lg border border-red-200 bg-white p-6 text-center">
          <h1 className="text-lg font-bold text-[#0B1F3A]">Couldn’t load your workspace</h1>
          <p className="mt-2 text-sm text-slate-600">
            {profileError || 'Your company membership could not be loaded. Please try again.'}
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => void refreshProfile()}
              className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E]"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Sign out
            </button>
          </div>
        </div>
      </AppLayout>
    );
  }

  if (routeState === 'signed-out') {
    return (
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<AuthPage />} />
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route path="/admin" element={<Navigate to="/admin/login" replace />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/stc-trust" element={<StcTrustPage />} />
        <Route path="/calculator" element={<CalculatorPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/manual" element={<ManualPage />} />
        <Route path="/guides" element={<GuidesPage />} />
        <Route path="/guides/:slug" element={<GuidePage />} />
        <Route path="/accept/:token" element={<AcceptancePage />} />
        <Route path="/portal/:token" element={<CustomerPortalPage />} />
        {['/dashboard', '/jobs', '/jobs/:id', '/customers', '/quotes', '/dnsps', '/installs', '/stc', '/handovers', '/invoices', '/service', '/complaints', '/operations', '/growth', '/settings', '/admin/reference', '/onboarding'].map((path) => (
          <Route key={path} path={path} element={<Navigate to="/login" replace />} />
        ))}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    );
  }

  if (routeState === 'onboarding') {
    return (
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/admin/login" element={<AdminLoginPage />} />
        {platformAdmin && <Route path="/admin" element={<PlatformAdminPage />} />}
        {!platformAdmin && (
          <Route
            path="/admin"
            element={
              platformAdminResolved ? (
                <Navigate to="/admin/login" replace />
              ) : (
                <div className="min-h-screen flex items-center justify-center bg-slate-50" role="status" aria-live="polite">
                  <p className="text-xs font-semibold text-slate-600">Checking admin access…</p>
                </div>
              )
            }
          />
        )}
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/stc-trust" element={<StcTrustPage />} />
        <Route path="/calculator" element={<CalculatorPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/manual" element={<ManualPage />} />
        <Route path="/guides" element={<GuidesPage />} />
        <Route path="/guides/:slug" element={<GuidePage />} />
        <Route path="/accept/:token" element={<AcceptancePage />} />
        <Route path="/portal/:token" element={<CustomerPortalPage />} />
        <Route path="/" element={<Navigate to="/onboarding" replace />} />
        <Route path="*" element={<NotFoundPage homeTo="/onboarding" homeLabel="Continue setup" />} />
      </Routes>
    );
  }

  const defaultRoute = activeMembership?.role === 'INSTALLER' ? '/installs' : '/dashboard';

  return (
    <Routes>
      <Route path="/admin/login" element={<AdminLoginPage />} />
      {platformAdmin && <Route path="/admin" element={<PlatformAdminPage />} />}
      {!platformAdmin && (
        <Route
          path="/admin"
          element={
            platformAdminResolved ? (
              <Navigate to="/admin/login" replace />
            ) : (
              // Optimistic workspace render before /me returns: platform
              // admin status is not known yet, so wait instead of
              // bouncing an admin to the login page and back.
              <div className="min-h-screen flex items-center justify-center bg-slate-50" role="status" aria-live="polite">
                <p className="text-xs font-semibold text-slate-600">Checking admin access…</p>
              </div>
            )
          }
        />
      )}
      <Route
        path="/*"
        element={(
          <>
          {activeMembership?.billing && (
            <BillingBlockerModal
              billing={activeMembership.billing}
              canManageBilling={activeMembership.role === 'OWNER'}
            />
          )}
          <AppLayout>
            <Routes>
              <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/jobs" element={<JobsPage />} />
        <Route path="/jobs/:id" element={<JobDetailPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/quotes" element={<QuotesPage />} />
        <Route path="/dnsps" element={<DnspListPage />} />
        <Route path="/installs" element={<InstallerPwaPage />} />
        <Route path="/stc" element={<StcListPage />} />
        <Route path="/handovers" element={<HandoversListPage />} />
        <Route path="/invoices" element={<InvoicesListPage />} />
        <Route path="/service" element={<ServicePage />} />
        <Route path="/complaints" element={<ComplaintsPage />} />
        <Route path="/operations" element={<OperationsPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/stc-trust" element={<StcTrustPage />} />
        <Route path="/calculator" element={<CalculatorPage />} />
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="/manual" element={<ManualPage />} />
        <Route path="/guides" element={<GuidesPage />} />
        <Route path="/guides/:slug" element={<GuidePage />} />
        <Route path="/accept/:token" element={<AcceptancePage />} />
        <Route path="/portal/:token" element={<CustomerPortalPage />} />
        <Route path="/growth" element={<GrowthPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/admin/reference" element={<ReferenceAdminPage />} />
              <Route path="/" element={<Navigate to={defaultRoute} replace />} />
              <Route path="*" element={<NotFoundPage homeTo={defaultRoute} homeLabel="Back to dashboard" />} />
            </Routes>
          </AppLayout>
          </>
        )}
      />
    </Routes>
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user" transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}>
      <BrowserRouter>
        <SeoHead />
        <AuthProvider>
          <React.Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-slate-50" role="status" aria-live="polite">
                <p className="text-xs font-semibold text-slate-600">Loading SolarOps AU...</p>
              </div>
            }
          >
            <AppRoutes />
          </React.Suspense>
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}

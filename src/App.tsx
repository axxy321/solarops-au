import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './lib/authContext.tsx';
import { readStoredSession } from './lib/authSnapshot.ts';
import { resolveAuthRouteState } from './lib/authRouting.ts';
import { AppLayout } from './components/Layout.tsx';
import { BillingBlockerModal } from './components/BillingBlockerModal.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { OnboardingPage } from './pages/OnboardingPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { CustomersPage } from './pages/CustomersPage.tsx';
import { JobsPage } from './pages/JobsPage.tsx';
import { JobDetailPage } from './pages/JobDetailPage.tsx';
import { InstallerPwaPage } from './pages/InstallerPwaPage.tsx';
import {
  DnspListPage,
  HandoversListPage,
  InvoicesListPage,
  QuotesPage,
  StcListPage,
} from './pages/ModuleListPages.tsx';
import { ComplaintsPage, ServicePage } from './pages/ServiceComplaintsPages.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { ReferenceAdminPage } from './pages/ReferenceAdminPage.tsx';
import { PlatformAdminPage } from './pages/PlatformAdminPage.tsx';
import { AdminLoginPage } from './pages/AdminLoginPage.tsx';
import { OperationsPage } from './pages/OperationsPage.tsx';
import { AcceptancePage } from './pages/AcceptancePage.tsx';
import { PrivacyPage, TermsPage } from './pages/LegalPage.tsx';
import { StcTrustPage } from './pages/StcTrustPage.tsx';
import { ManualPage } from './pages/ManualPage.tsx';
import { MfaChallengePage } from './pages/MfaChallengePage.tsx';
import { GrowthPage } from './pages/GrowthPage.tsx';
import { CustomerPortalPage } from './pages/CustomerPortalPage.tsx';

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
        <Route path="/manual" element={<ManualPage />} />
        <Route path="/accept/:token" element={<AcceptancePage />} />
        <Route path="/portal/:token" element={<CustomerPortalPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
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
        <Route path="/manual" element={<ManualPage />} />
        <Route path="/accept/:token" element={<AcceptancePage />} />
        <Route path="/portal/:token" element={<CustomerPortalPage />} />
        <Route path="*" element={<Navigate to="/onboarding" replace />} />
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
        <Route path="/manual" element={<ManualPage />} />
        <Route path="/accept/:token" element={<AcceptancePage />} />
        <Route path="/portal/:token" element={<CustomerPortalPage />} />
        <Route path="/growth" element={<GrowthPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/admin/reference" element={<ReferenceAdminPage />} />
              <Route path="*" element={<Navigate to={defaultRoute} replace />} />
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
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
    </MotionConfig>
  );
}

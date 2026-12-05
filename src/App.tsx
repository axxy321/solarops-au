import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AuthProvider, useAuth } from './lib/authContext.tsx';
import { AppLayout } from './components/Layout.tsx';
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

const AppRoutes: React.FC = () => {
  const { loading, session, activeCompany, schemaNotInitialized, activeMembership } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-2.5">
          <div className="h-9 w-9 rounded-lg bg-[#0B1F3A] mx-auto animate-pulse" />
          <p className="text-xs font-semibold text-slate-600">Loading SolarOps AU...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/login" element={<AuthPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  if (schemaNotInitialized || !activeCompany) {
    return (
      <Routes>
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="*" element={<Navigate to="/onboarding" replace />} />
      </Routes>
    );
  }

  const defaultRoute = activeMembership?.role === 'INSTALLER' ? '/installs' : '/dashboard';

  return (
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
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="/admin/reference" element={<ReferenceAdminPage />} />
        <Route path="*" element={<Navigate to={defaultRoute} replace />} />
      </Routes>
    </AppLayout>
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

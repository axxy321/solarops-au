import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  Briefcase,
  Building2,
  ClipboardList,
  Database,
  FileCheck2,
  FileSpreadsheet,
  HardHat,
  HelpCircle,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  TrendingUp,
  Users,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import { prefetchListForRoute } from '../lib/api.ts';
import { InstallerBottomNav } from './InstallerBottomNav.tsx';
import { Logo } from './Logo.tsx';
import { SkipLink, SkipLinkProvider } from './SkipLink.tsx';
import { OfflineSyncBanner, PWAInstallButton } from './PWAInstall.tsx';
import { formatStatusLabel } from './UI.tsx';

interface NavGroup {
  label: string;
  items: Array<{ to: string; label: string; icon: React.ComponentType<{ className?: string }> }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Operations',
    items: [
      { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/jobs', label: 'Jobs', icon: Briefcase },
      { to: '/customers', label: 'Customers', icon: Users },
      { to: '/quotes', label: 'Quotes', icon: FileSpreadsheet },
      { to: '/dnsps', label: 'DNSP', icon: Zap },
      { to: '/operations', label: 'Operations', icon: ClipboardList },
    ],
  },
  {
    label: 'Field & Claims',
    items: [
      { to: '/installs', label: 'Field Installs', icon: HardHat },
      { to: '/stc', label: 'STC Claims', icon: ShieldCheck },
      { to: '/handovers', label: 'Handovers', icon: FileCheck2 },
      { to: '/invoices', label: 'Invoices', icon: Receipt },
    ],
  },
  {
    label: 'Care & Workspace',
    items: [
      { to: '/growth', label: 'Growth', icon: TrendingUp },
      { to: '/service', label: 'Service', icon: Wrench },
      { to: '/complaints', label: 'Complaints', icon: AlertCircle },
      { to: '/settings', label: 'Settings', icon: Settings },
      { to: '/manual', label: 'Manual', icon: HelpCircle },
      { to: '/admin/reference', label: 'Reference Data', icon: Database },
    ],
  },
];

const ROUTE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/jobs': 'Jobs',
  '/customers': 'Customers',
  '/quotes': 'Quotes',
  '/dnsps': 'DNSP Approvals',
  '/operations': 'Operations',
  '/installs': 'Field Installs',
  '/stc': 'STC Claims',
  '/handovers': 'Handovers',
  '/invoices': 'Invoices',
  '/growth': 'Growth',
  '/service': 'Service',
  '/complaints': 'Complaints',
  '/settings': 'Settings',
  '/manual': 'Manual',
  '/admin/reference': 'Reference Data',
  '/admin': 'Platform Admin',
};

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { activeMembership, activeCompany, memberships, platformAdmin, switchCompany, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalSearch, setGlobalSearch] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  // Sign-out clears the session immediately (see authContext) and the app
  // routes to /login; this flag covers the brief moment before the layout
  // unmounts so the click is never silent (round 2, bug 4). The signed-out
  // confirmation (round 3, bug 6) is signalled two ways: a sessionStorage
  // flag (survives the signed-in → logged-out route switch, which drops
  // the URL param because /login is not a signed-in route) and the
  // ?signedOut=1 URL param (works for a direct /login?signedOut=1 load).
  // AuthPage reads both and clears them on mount.
  const handleSignOut = () => {
    setSigningOut(true);
    try {
      sessionStorage.setItem('solarops:signed-out', '1');
    } catch {
      // Storage unavailable — the URL param is the fallback.
    }
    navigate('/login?signedOut=1', { replace: true });
    void signOut();
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = globalSearch.trim();
    navigate(q ? `/jobs?q=${encodeURIComponent(q)}` : '/jobs');
  };

  const baseGroups: NavGroup[] =
    activeMembership?.role === 'INSTALLER'
      ? [
          {
            label: 'Field Crew',
            items: [
              { to: '/installs', label: 'Field Installs', icon: HardHat },
              { to: '/jobs', label: 'Assigned Jobs', icon: Briefcase },
              { to: '/manual', label: 'Manual', icon: HelpCircle },
            ],
          },
        ]
      : NAV_GROUPS;
  const visibleGroups: NavGroup[] = platformAdmin
    ? [
        ...baseGroups,
        {
          label: 'Platform',
          items: [{ to: '/admin', label: 'Platform Admin', icon: ShieldCheck }],
        },
      ]
    : baseGroups;

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const currentSection =
    location.pathname.startsWith('/jobs/')
      ? 'Job Record'
      : ROUTE_TITLES[location.pathname] || 'Workspace';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <SkipLink />
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 bg-[#0B1F3A] text-slate-200 shrink-0 border-r border-[#132C4E]">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-white/10">
          <Link to="/dashboard" aria-label="SolarOps AU dashboard">
            <Logo tone="light" markClassName="h-8 w-8" textClassName="text-base" />
          </Link>
        </div>

        <nav className="flex-1 overflow-y-auto py-5 px-3 space-y-6" aria-label="Primary Navigation">
          {visibleGroups.map((group) => (
            <div key={group.label}>
              <p className="px-3 mb-2 text-[11px] font-semibold text-slate-400">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onMouseEnter={() => prefetchListForRoute(item.to)}
                      onFocus={() => prefetchListForRoute(item.to)}
                      className={({ isActive }) =>
                        `relative flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150 whitespace-nowrap ${
                          isActive
                            ? 'text-white'
                            : 'text-slate-300 hover:bg-white/6 hover:text-white'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          {isActive && (
                            <motion.span
                              layoutId="sidebar-active-bg"
                              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                              className="absolute inset-0 rounded-lg bg-white/12 pointer-events-none"
                            />
                          )}
                          <Icon
                            className={`relative z-10 h-4 w-4 shrink-0 transition-colors ${
                              isActive ? 'text-amber-400' : 'text-slate-400'
                            }`}
                          />
                          <span className="relative z-10 truncate">{item.label}</span>
                        </>
                      )}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 p-4 text-xs text-slate-300 bg-[#071426]/40">
          <p className="font-semibold text-white truncate">{activeCompany?.name}</p>
          <p className="mt-0.5 text-slate-400 font-mono tabular-nums">
            ABN {activeCompany?.abn} · {activeCompany?.state}
          </p>
        </div>
      </aside>

      {/* Animated Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
              onClick={() => setMobileMenuOpen(false)}
            />
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="relative flex w-72 max-w-[85vw] flex-col bg-[#0B1F3A] text-slate-200 z-10 shadow-2xl"
            >
              <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
                <Logo tone="light" markClassName="h-8 w-8" textClassName="text-base" />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 text-slate-300 hover:text-white"
                  aria-label="Close navigation menu"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto py-5 px-3 space-y-5" aria-label="Mobile navigation">
                {visibleGroups.map((group) => (
                  <div key={group.label}>
                    <p className="px-3 mb-1.5 text-[11px] font-semibold text-slate-400">
                      {group.label}
                    </p>
                    <div className="space-y-0.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        return (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            onClick={() => setMobileMenuOpen(false)}
                            onMouseEnter={() => prefetchListForRoute(item.to)}
                            onFocus={() => prefetchListForRoute(item.to)}
                            className={({ isActive }) =>
                              `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                                isActive ? 'bg-white/15 text-white' : 'text-slate-300 hover:bg-white/8 hover:text-white'
                              }`
                            }
                          >
                            <Icon className="h-4 w-4 text-amber-400 shrink-0" />
                            <span>{item.label}</span>
                          </NavLink>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-6">
          <div className="flex items-center gap-4 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden rounded-md p-2 text-slate-600 hover:bg-slate-100 shrink-0"
              aria-label="Open menu"
              aria-expanded={mobileMenuOpen}
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap shrink-0">
              <span className="font-medium text-slate-400 truncate max-w-[160px]">
                {activeCompany?.name}
              </span>
              <span aria-hidden="true">/</span>
              <span className="font-semibold text-[#0B1F3A]">{currentSection}</span>
            </div>

            <form onSubmit={handleSearchSubmit} className="relative flex-1 max-w-md">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                aria-label="Search jobs by job number, customer, or address"
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search job #, customer, or address..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:bg-white focus:outline-none transition-colors"
              />
            </form>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton />

            {memberships.length > 1 && (
              <div className="hidden sm:flex items-center gap-1.5">
                <Building2 className="h-4 w-4 text-slate-400" />
                <select
                  aria-label="Switch company"
                  value={activeCompany?.id || ''}
                  onChange={(e) => switchCompany(e.target.value)}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
                >
                  {memberships.map((m) => (
                    <option key={m.company_id} value={m.company_id}>
                      {m.company.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-2.5 pl-3 border-l border-slate-200">
              <div className="hidden sm:block text-right">
                <p className="text-xs font-semibold text-slate-900 leading-tight">
                  {activeMembership?.full_name}
                </p>
                <p className="text-[11px] text-slate-500 leading-tight">{activeMembership?.role ? formatStatusLabel(activeMembership.role) : ''}</p>
              </div>
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B1F3A] text-xs font-bold text-amber-400 shrink-0">
                {(activeMembership?.full_name || 'U')
                  .split(' ')
                  .map((p) => p[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase()}
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                title={signingOut ? 'Signing out…' : 'Sign out'}
                aria-label="Sign out"
                className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 active:scale-[0.96] transition-all duration-150 disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <main id="main-content" className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          >
            {/* Round 19: pages rendered here already have the shell's skip
                link — a page-level SkipLink suppresses itself, and
                pages downgrade their own main element to a div so
                neither the link nor the target is duplicated. */}
            <SkipLinkProvider>{children}</SkipLinkProvider>
          </motion.div>
        </main>

        {/* Mobile spacer so page content is never hidden behind the fixed
            installer bottom nav (round 2, bug 10; round 3, bug 3: the
            spacer must match the nav's full height including the iPhone
            safe area, so it shares the .bottom-nav-height class). */}
        <div className="bottom-nav-height md:hidden shrink-0" aria-hidden="true" />
      </div>

      <InstallerBottomNav />
      <OfflineSyncBanner />
    </div>
  );
};

import React from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Barcode, CalendarDays, Camera, ClipboardCheck } from 'lucide-react';

export type InstallerNavTab = 'today' | 'job' | 'photos' | 'serials';

const NAV_ITEMS: Array<{
  k: InstallerNavTab;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { k: 'today', label: 'Today', Icon: CalendarDays },
  { k: 'job', label: 'Job', Icon: ClipboardCheck },
  { k: 'photos', label: 'Photos', Icon: Camera },
  { k: 'serials', label: 'Serials', Icon: Barcode },
];

/**
 * Shared installer bottom navigation (round 2, bug 10).
 *
 * It used to live only inside /installs, so a field user on any other
 * page — dashboard, jobs, job detail — never saw it, and an OWNER who
 * never visits /installs never saw it at all. It is now rendered by
 * AppLayout on every signed-in page on mobile (md:hidden; desktop keeps
 * the sidebar), and navigates to /installs with the chosen tab in the URL
 * (?tab=...), so the tab state survives navigation and reloads.
 *
 * It is not role-gated: /installs itself is open to every signed-in
 * role, and owners on a phone do field work too. An INSTALLER-role user
 * lands on /installs by default and sees the nav at the bottom of every
 * page on a phone-width viewport.
 */
export const InstallerBottomNav: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: InstallerNavTab | null =
    location.pathname === '/installs'
      ? tabParam === 'job' || tabParam === 'photos' || tabParam === 'serials'
        ? tabParam
        : 'today'
      : null;

  return (
    <nav
      aria-label="Installer Mobile Navigation"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-4 bottom-nav-height pb-safe"
    >
      {NAV_ITEMS.map(({ k, label, Icon }) => (
        <button
          key={k}
          type="button"
          aria-current={activeTab === k ? 'page' : undefined}
          onClick={() => {
            const jobId = searchParams.get('jobId');
            navigate(jobId ? `/installs?tab=${k}&jobId=${encodeURIComponent(jobId)}` : `/installs?tab=${k}`);
          }}
          className={`flex flex-col items-center justify-center min-h-[44px] ${
            activeTab === k ? 'text-[#0B1F3A] font-bold' : 'text-slate-500'
          }`}
        >
          <Icon className={`h-5 w-5 ${activeTab === k ? 'text-amber-600' : ''}`} />
          <span className="text-[11px] mt-0.5">{label}</span>
        </button>
      ))}
    </nav>
  );
};

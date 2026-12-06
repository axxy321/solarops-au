import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import type { JobStatus } from '../shared/types.ts';

export const PageHeader: React.FC<{
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-5 mb-7">
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-[#0B1F3A]">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-slate-600 max-w-2xl">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
  </div>
);

export const EmptyState: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}> = ({ icon, title, description, actionLabel, onAction }) => (
  <motion.div
    initial={{ opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
    className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center"
  >
    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-[#0B1F3A] mb-4">
      {icon}
    </div>
    <h2 className="text-base font-semibold text-[#0B1F3A]">{title}</h2>
    <p className="mt-1.5 max-w-md text-sm text-slate-600 leading-relaxed">{description}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-6 inline-flex items-center justify-center rounded-md bg-[#0B1F3A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E] active:scale-[0.98] whitespace-nowrap transition-all duration-150"
      >
        {actionLabel}
      </button>
    )}
  </motion.div>
);

export const ErrorState: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <motion.div
    initial={{ opacity: 0, y: -4 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.18 }}
    role="alert"
    className="rounded-xl border border-red-200 bg-red-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
  >
    <div className="flex items-start gap-3">
      <AlertTriangle className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
      <div>
        <h4 className="text-sm font-semibold text-red-900">Unable to load data</h4>
        <p className="mt-0.5 text-sm text-red-800">{message}</p>
      </div>
    </div>
    {onRetry && (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 rounded-md border border-red-300 bg-white px-3.5 py-2 text-xs font-semibold text-red-800 hover:bg-red-100 active:scale-[0.98] whitespace-nowrap shrink-0 transition-all duration-150"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        Retry
      </button>
    )}
  </motion.div>
);

export const TableSkeleton: React.FC<{ rows?: number; cols?: number }> = ({ rows = 5, cols = 5 }) => (
  <div role="status" aria-label="Loading" aria-busy="true" className="rounded-xl border border-slate-200 bg-white overflow-hidden">
    <div
      className="border-b border-slate-200 bg-slate-50 px-4 py-3 grid gap-4"
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: cols }).map((_, i) => (
        <div key={i} className="h-3.5 w-20 rounded bg-slate-200 animate-pulse" />
      ))}
    </div>
    <div className="divide-y divide-slate-100">
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          className="px-4 py-3.5 grid gap-4"
          style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: cols }).map((_, c) => (
            <div key={c} className="h-4 rounded bg-slate-100 animate-pulse" />
          ))}
        </div>
      ))}
    </div>
  </div>
);

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  LEAD: { label: 'Lead', color: 'text-slate-700' },
  SURVEY: { label: 'Site Survey', color: 'text-sky-800' },
  QUOTE: { label: 'Quote', color: 'text-indigo-800' },
  CONTRACT: { label: 'Contract', color: 'text-violet-800' },
  DNSP_PENDING: { label: 'DNSP Pending', color: 'text-amber-700' },
  DNSP_APPROVED: { label: 'DNSP Approved', color: 'text-emerald-700' },
  SCHEDULED: { label: 'Scheduled', color: 'text-sky-800' },
  INSTALLING: { label: 'Installing', color: 'text-amber-700' },
  EVIDENCE_REVIEW: { label: 'Evidence Review', color: 'text-amber-800' },
  STC_READY: { label: 'STC Ready', color: 'text-emerald-700' },
  STC_SUBMITTED: { label: 'STC Submitted', color: 'text-emerald-800' },
  HANDOVER_DONE: { label: 'Handover Done', color: 'text-teal-800' },
  INVOICED: { label: 'Invoiced', color: 'text-slate-800' },
  PAID: { label: 'Paid', color: 'text-emerald-700' },
  SERVICE: { label: 'Service', color: 'text-slate-700' },
  CANCELLED: { label: 'Cancelled', color: 'text-red-700' },
  DRAFT: { label: 'Draft', color: 'text-slate-600' },
  SENT: { label: 'Sent', color: 'text-sky-700' },
  ACCEPTED: { label: 'Accepted', color: 'text-emerald-700' },
  DECLINED: { label: 'Declined', color: 'text-red-700' },
  NOT_STARTED: { label: 'Not Started', color: 'text-slate-600' },
  SUBMITTED: { label: 'Submitted', color: 'text-sky-700' },
  WAITING_INFO: { label: 'Waiting Info', color: 'text-amber-700' },
  APPROVED: { label: 'Approved', color: 'text-emerald-700' },
  REJECTED: { label: 'Rejected', color: 'text-red-700' },
  NOT_REQUIRED: { label: 'Not Required', color: 'text-slate-700' },
  NOT_READY: { label: 'Not Ready', color: 'text-amber-700' },
  READY: { label: 'Ready', color: 'text-emerald-700' },
  FAILED: { label: 'Failed', color: 'text-red-700' },
  OVERDUE: { label: 'Overdue', color: 'text-red-700' },
  OPEN: { label: 'Open', color: 'text-amber-700' },
  IN_PROGRESS: { label: 'In Progress', color: 'text-sky-700' },
  RESOLVED: { label: 'Resolved', color: 'text-emerald-700' },
  DONE: { label: 'Completed', color: 'text-emerald-700' },
  PENDING: { label: 'Pending', color: 'text-amber-700' },
  OWNER: { label: 'Owner', color: 'text-slate-700' },
  ADMIN: { label: 'Admin', color: 'text-slate-700' },
  SALES: { label: 'Sales', color: 'text-slate-700' },
  DESIGNER: { label: 'Designer', color: 'text-slate-700' },
  INSTALLER: { label: 'Installer', color: 'text-slate-700' },
  OFFICE: { label: 'Office', color: 'text-slate-700' },
  VIEWER: { label: 'Viewer', color: 'text-slate-700' },
  INSTALL: { label: 'Install', color: 'text-slate-700' },
  DESIGN: { label: 'Design', color: 'text-slate-700' },
  BATTERY: { label: 'Battery', color: 'text-slate-700' },
  DESIGN_INSTALL: { label: 'Design + Install', color: 'text-slate-700' },
  PANEL: { label: 'Panel', color: 'text-slate-700' },
  INVERTER: { label: 'Inverter', color: 'text-slate-700' },
  LABOUR: { label: 'Labour', color: 'text-slate-700' },
  TRAVEL: { label: 'Travel', color: 'text-slate-700' },
  ADDER: { label: 'Site Adder', color: 'text-slate-700' },
  OTHER: { label: 'Other', color: 'text-slate-700' },
  RESIDENTIAL: { label: 'Residential', color: 'text-slate-700' },
  COMMERCIAL: { label: 'Commercial', color: 'text-slate-700' },
  STRATA: { label: 'Strata', color: 'text-slate-700' },
  RURAL: { label: 'Rural', color: 'text-slate-700' },
  FREE_TRIAL: { label: 'Free Trial', color: 'text-slate-700' },
  SOLO: { label: 'Solo', color: 'text-slate-700' },
  TEAM: { label: 'Team', color: 'text-slate-700' },
  BUSINESS: { label: 'Business', color: 'text-slate-700' },
  PAY_PER_JOB: { label: 'Pay Per Job', color: 'text-slate-700' },
  TRIALING: { label: 'Trialing', color: 'text-amber-700' },
  ACTIVE: { label: 'Active', color: 'text-emerald-700' },
  INACTIVE: { label: 'Inactive', color: 'text-slate-600' },
  PAST_DUE: { label: 'Past Due', color: 'text-red-700' },
  CANCELED: { label: 'Cancelled', color: 'text-red-700' },
  totp: { label: 'TOTP', color: 'text-slate-700' },
  verified: { label: 'Verified', color: 'text-emerald-700' },
  unverified: { label: 'Unverified', color: 'text-amber-700' },
};

export function formatStatusLabel(status: string): string {
  if (STATUS_LABELS[status]) return STATUS_LABELS[status].label;
  // Never show a raw SCREAMING_SNAKE enum to users.
  return status
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export const StatusText: React.FC<{ status: JobStatus | string }> = ({ status }) => {
  const meta = STATUS_LABELS[status] || { label: formatStatusLabel(status), color: 'text-slate-700' };
  return (
    <span className={`font-semibold text-xs whitespace-nowrap ${meta.color}`}>
      {meta.label}
    </span>
  );
};

export const Modal: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}> = ({ open, title, onClose, children, maxWidth = 'max-w-xl' }) => {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key !== 'Tab' || !panelRef.current) return;
      // Keep keyboard focus inside the dialog while it is open.
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus?.();
    };
  }, [open, onClose]);

  // Portal to body so transformed/backdrop-blur ancestors cannot become
  // the containing block for the fixed overlay and clip it off-screen.
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-950/55 backdrop-blur-[2px] px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
        >
          <motion.div
            ref={panelRef}
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className={`flex max-h-[calc(100dvh-2rem)] w-full ${maxWidth} flex-col rounded-xl border border-slate-200 bg-white shadow-xl`}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 id={titleId} className="text-base font-bold text-[#0B1F3A]">{title}</h2>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="flex h-10 w-10 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto p-6">{children}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
};

export const ConfirmModal: React.FC<{
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = true,
  busy = false,
  onCancel,
  onConfirm,
}) => (
  <Modal open={open} title={title} onClose={onCancel} maxWidth="max-w-md">
    <p className="text-sm text-slate-600 leading-relaxed">{description}</p>
    <div className="mt-6 flex items-center justify-end gap-3">
      <button
        type="button"
        disabled={busy}
        onClick={onCancel}
        className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 active:scale-[0.98] transition-all duration-150"
      >
        Cancel
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={onConfirm}
        className={`rounded-md px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 active:scale-[0.98] transition-all duration-150 ${
          destructive ? 'bg-red-700 hover:bg-red-800' : 'bg-[#0B1F3A] hover:bg-[#132C4E]'
        }`}
      >
        {busy ? 'Working...' : confirmLabel}
      </button>
    </div>
  </Modal>
);

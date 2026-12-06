import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, RefreshCw, WifiOff } from 'lucide-react';
import { getOfflineQueueCounts, syncOfflineQueue } from '../lib/offlineQueue.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return { isInstallable: Boolean(deferredPrompt), isInstalled, isIOS, install };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  useEffect(() => {
    const up = () => setIsOnline(true);
    const down = () => setIsOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return isOnline;
}

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 transition-colors"
      >
        <Download className="h-3.5 w-3.5 text-amber-600" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Download className="h-3.5 w-3.5 text-amber-600" />
          Install on iOS
        </button>
        {showIOSGuide && createPortal(
          // Portal to body: this button lives in the backdrop-blur header,
          // which would otherwise become the containing block for `fixed`
          // and push the modal above the viewport on iPhone.
          <div className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-950/60 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center" role="dialog" aria-modal="true" aria-label="Install SolarOps AU on iPhone or iPad" onClick={(e) => { if (e.target === e.currentTarget) setShowIOSGuide(false); }}>
            <div className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
              <h3 className="text-base font-bold text-slate-900">Install SolarOps AU on iPhone / iPad</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                1. Tap the <strong>Share</strong> button in Safari.<br />
                2. Scroll down and select <strong>Add to Home Screen</strong> for offline field access.
              </p>
              <button
                autoFocus
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-md bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E]"
              >
                Close
              </button>
            </div>
          </div>,
          document.body
        )}
      </>
    );
  }

  return null;
};

export const OfflineSyncBanner: React.FC<{ onSynced?: () => void }> = ({ onSynced }) => {
  const isOnline = useOnlineStatus();
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        const counts = await getOfflineQueueCounts();
        if (active) setPendingCount(counts.total);
      } catch {
        // IndexedDB unavailable
      }
    };
    check();
    const timer = setInterval(check, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (isOnline && pendingCount > 0 && !syncing) {
      setSyncing(true);
      syncOfflineQueue()
        .then((res) => {
          setPendingCount(res.remaining);
          if (res.synced > 0) onSynced?.();
        })
        .catch(() => {
          // Keep the pending banner visible; a later check retries.
        })
        .finally(() => setSyncing(false));
    }
  }, [isOnline, pendingCount, syncing, onSynced]);

  if (isOnline && pendingCount === 0) return null;

  return (
    <div role="status" className="fixed bottom-[calc(var(--bottom-nav-height)+0.75rem)] md:bottom-4 right-4 z-50 flex items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950 shadow-md">
      {!isOnline ? (
        <>
          <WifiOff className="h-4 w-4 text-amber-700 shrink-0" />
          <span>Offline Mode — Photos and serials are saved on this device ({pendingCount} pending)</span>
        </>
      ) : (
        <>
          <RefreshCw className={`h-4 w-4 text-amber-700 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
          <span>Sync Pending: {pendingCount} item(s)</span>
          <button
            type="button"
            disabled={syncing}
            onClick={async () => {
              setSyncing(true);
              try {
                const res = await syncOfflineQueue();
                setPendingCount(res.remaining);
                if (res.synced > 0) onSynced?.();
              } catch {
                // Keep the pending banner visible; the next auto-sync retries.
              } finally {
                setSyncing(false);
              }
            }}
            className="rounded bg-[#0B1F3A] px-2.5 py-1 text-white hover:bg-[#132C4E] disabled:opacity-50"
          >
            Sync Now
          </button>
        </>
      )}
    </div>
  );
};

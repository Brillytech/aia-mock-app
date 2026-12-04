import React, { useEffect, useState } from 'react';
import { Download, Share, X, Smartphone } from 'lucide-react';

const DISMISS_KEY = 'aia_pwa_prompt_dismissed_at';
const DISMISS_DAYS = 7;

function isStandaloneMode() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIosSafari() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const webkit = /WebKit/i.test(ua);
  const notOther = !/CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  return ios && webkit && notOther;
}

export default function PwaInstallPrompt({ hidden = false }) {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try {
      const ts = Number(localStorage.getItem(DISMISS_KEY) || 0);
      if (!ts) return false;
      return Date.now() - ts < DISMISS_DAYS * 24 * 60 * 60 * 1000;
    } catch {
      return false;
    }
  });
  const [installed, setInstalled] = useState(() => isStandaloneMode());
  const [iosReady, setIosReady] = useState(false);

  useEffect(() => {
    if (installed) return undefined;

    const onBeforeInstall = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    if (isIosSafari()) {
      setIosReady(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [installed]);

  if (hidden || installed || dismissed) return null;
  if (!deferredPrompt && !iosReady) return null;

  const dismiss = () => {
    setDismissed(true);
    setShowIosGuide(false);
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
  };

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      try {
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') setInstalled(true);
      } catch {
        /* ignore */
      }
      setDeferredPrompt(null);
    } else if (iosReady) {
      setShowIosGuide((v) => !v);
    }
  };

  return (
    <div className="rounded-2xl p-3.5 bg-zinc-950 dark:bg-[#0d0d10] border border-orange-500/35 text-white shadow-lg space-y-2.5">
      <div className="flex items-center gap-3">
        <div className="w-9 h-9 rounded-xl bg-orange-600/20 border border-orange-500/30 text-orange-400 flex items-center justify-center flex-shrink-0">
          <Smartphone className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold text-white truncate">Install AIA Academy App</p>
          <p className="text-[11px] text-zinc-400 leading-snug">
            Full-screen CBT exam room &amp; instant launch from your home screen.
          </p>
        </div>
        <button
          type="button"
          onClick={handleInstallClick}
          className="px-3 py-2 rounded-xl bg-orange-600 hover:bg-orange-500 text-white text-[11px] font-bold flex items-center gap-1.5 flex-shrink-0"
        >
          {deferredPrompt ? <Download className="w-3.5 h-3.5" /> : <Share className="w-3.5 h-3.5" />}
          <span>{deferredPrompt ? 'Install' : 'How'}</span>
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss install banner"
          className="p-1.5 rounded-lg text-zinc-500 hover:text-white flex-shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {showIosGuide && iosReady && (
        <div className="px-3 py-2.5 rounded-xl bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 leading-relaxed">
          On iPhone/iPad Safari: tap the <strong className="text-white">Share</strong> button at the bottom of your screen, then choose{' '}
          <strong className="text-orange-400">Add to Home Screen</strong>.
        </div>
      )}
    </div>
  );
}

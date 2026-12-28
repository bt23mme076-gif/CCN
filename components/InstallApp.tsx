'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@/lib/useTranslation';

// The app name and icon below are CCN's, so other operators' sites do not offer it.
const APP_HOSTS = ['www.ccnlive.in', 'ccnlive.in', 'localhost'];
const POPUP_CLOSED_KEY = 'ccn_app_popup_hidden_until';
const POPUP_CLOSED_MS = 7 * 24 * 60 * 60 * 1000;
const POPUP_DELAY_MS = 4000;

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// app/layout.tsx saves the browser's install prompt here, because it can
// arrive before React has loaded.
type InstallWindow = Window & { ccnInstallPrompt?: InstallPromptEvent | null };

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

// 'prompt': the browser can install the app, which it only offers when the app
// is not installed yet. 'ios': iPhones have no prompt, so we show the steps.
function useInstallOffer() {
  const [offer, setOffer] = useState<'prompt' | 'ios' | null>(null);

  useEffect(() => {
    const inApp =
      window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (!APP_HOSTS.includes(window.location.hostname) || inApp) return;

    const update = () =>
      setOffer((window as InstallWindow).ccnInstallPrompt ? 'prompt' : isIOS() ? 'ios' : null);
    update();
    window.addEventListener('ccn-install-change', update);
    return () => window.removeEventListener('ccn-install-change', update);
  }, []);

  return offer;
}

async function install() {
  const w = window as InstallWindow;
  const event = w.ccnInstallPrompt;
  if (!event) return;
  await event.prompt();
  await event.userChoice;
  // A prompt works only once. If it was refused, the browser sends a new one later.
  w.ccnInstallPrompt = null;
  window.dispatchEvent(new Event('ccn-install-change'));
}

export default function InstallApp({ className = '' }: { className?: string }) {
  const { language } = useTranslation();
  const offer = useInstallOffer();
  const [showSteps, setShowSteps] = useState(false);
  const hi = language === 'hi';

  if (!offer) return null;

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => (offer === 'ios' ? setShowSteps((v) => !v) : install())}
        className="w-full inline-flex items-center justify-center gap-3 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-left transition-colors"
      >
        <svg className="w-6 h-6 flex-shrink-0 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v11m0 0l-4-4m4 4l4-4" />
        </svg>
        <span>
          <span className="block font-semibold text-sm sm:text-base">
            {hi ? 'CCN App इंस्टॉल करें' : 'Install CCN App'}
          </span>
          <span className="block text-xs text-gray-300">
            {hi ? 'मुफ़्त · कुछ सेकंड में' : 'Free · takes a few seconds'}
          </span>
        </span>
      </button>
      {showSteps && (
        <p className="mt-3 max-w-xs mx-auto text-sm text-gray-200 text-center">
          {hi
            ? 'Safari में नीचे Share बटन दबाएँ, फिर "Add to Home Screen" चुनें।'
            : 'In Safari, tap the Share button, then choose "Add to Home Screen".'}
        </p>
      )}
    </div>
  );
}

// Android only. A card rather than a full-screen modal, so it never blocks a recharge.
export function InstallAppPopup() {
  const { language } = useTranslation();
  const offer = useInstallOffer();
  const [show, setShow] = useState(false);
  const hi = language === 'hi';

  useEffect(() => {
    if (offer !== 'prompt' || !/Android/.test(navigator.userAgent)) return;
    if (Number(localStorage.getItem(POPUP_CLOSED_KEY)) > Date.now()) return;
    const timer = setTimeout(() => setShow(true), POPUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [offer]);

  const close = () => {
    localStorage.setItem(POPUP_CLOSED_KEY, String(Date.now() + POPUP_CLOSED_MS));
    setShow(false);
  };

  if (!offer || !show) return null;

  return (
    <div
      role="dialog"
      aria-label={hi ? 'CCN Networks App इंस्टॉल करें' : 'Install the CCN Networks app'}
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-2xl bg-white p-4 shadow-2xl border border-gray-200 animate-fadeInUp"
    >
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-192.png" alt="" width={56} height={56} className="w-14 h-14 flex-shrink-0" />
        <div>
          <p className="font-bold text-brand-navy">CCN Networks App</p>
          <p className="text-sm text-gray-600">
            {hi ? 'अब रिचार्ज करें सीधे App से' : 'Recharge straight from the app'}
          </p>
        </div>
      </div>
      <div className="mt-4 flex gap-3">
        <button
          type="button"
          onClick={close}
          className="flex-1 py-3 rounded-xl font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 transition-colors"
        >
          {hi ? 'अभी नहीं' : 'Not now'}
        </button>
        <button
          type="button"
          onClick={() => {
            close();
            install();
          }}
          className="flex-1 py-3 rounded-xl font-semibold text-white bg-green-600 hover:bg-green-700 transition-colors"
        >
          {hi ? 'इंस्टॉल करें' : 'Install'}
        </button>
      </div>
    </div>
  );
}

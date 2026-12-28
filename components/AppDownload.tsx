'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@/lib/useTranslation';

// To release an update, replace public/ccn-app.apk. The link stays the same.
const APK = { href: '/ccn-app.apk', download: 'CCN-App.apk' };

// The app opens www.ccnlive.in only, so other operators' sites must not offer it.
const APP_HOSTS = ['www.ccnlive.in', 'ccnlive.in', 'localhost'];

const PACKAGE_ID = 'in.ccnlive.app';
const DAY_MS = 24 * 60 * 60 * 1000;
const POPUP_DELAY_MS = 4000;
const POPUP_CLOSED_KEY = 'ccn_app_popup_hidden_until';
const DOWNLOADED_KEY = 'ccn_app_downloaded_until';
const DOWNLOADED_EVENT = 'ccn-app-downloaded';

type RelatedAppsNavigator = Navigator & {
  getInstalledRelatedApps?: () => Promise<{ id?: string }[]>;
};

const isHidden = (key: string) => Number(localStorage.getItem(key)) > Date.now();
const hideFor = (key: string, days: number) =>
  localStorage.setItem(key, String(Date.now() + days * DAY_MS));

// Chrome on Android answers this from app/manifest.ts and the app's asset
// statements. Other browsers cannot tell, so they count as not installed.
async function isAppInstalled(): Promise<boolean> {
  try {
    const apps = await (navigator as RelatedAppsNavigator).getInstalledRelatedApps?.();
    return !!apps?.some((app) => app.id === PACKAGE_ID);
  } catch {
    return false;
  }
}

function markDownloaded() {
  // Where the browser can detect the app, only cover the time until it is
  // installed; someone who never installs it should be offered it again.
  const canDetect = 'getInstalledRelatedApps' in navigator && /Android/.test(navigator.userAgent);
  hideFor(DOWNLOADED_KEY, canDetect ? 1 : 90);
  window.dispatchEvent(new Event(DOWNLOADED_EVENT));
}

function canOfferApp(): boolean {
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  // Standalone means the page is already open inside the installed app.
  const inApp =
    window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches ||
    document.referrer.startsWith('android-app://in.ccnlive.app');
  return APP_HOSTS.includes(window.location.hostname) && !isIOS && !inApp;
}

// True once we know this visitor does not have the app yet.
function useAppOffer(): boolean {
  const [offer, setOffer] = useState(false);

  useEffect(() => {
    let active = true;
    const hide = () => {
      active = false;
      setOffer(false);
    };
    window.addEventListener(DOWNLOADED_EVENT, hide);
    if (canOfferApp() && !isHidden(DOWNLOADED_KEY)) {
      isAppInstalled().then((installed) => {
        if (active) setOffer(!installed);
      });
    }
    return () => {
      active = false;
      window.removeEventListener(DOWNLOADED_EVENT, hide);
    };
  }, []);

  return offer;
}

export default function AppDownload({ className = '' }: { className?: string }) {
  const { language } = useTranslation();
  const offer = useAppOffer();

  if (!offer) return null;

  return (
    <a
      {...APK}
      onClick={markDownloaded}
      className={`inline-flex items-center justify-center gap-3 px-5 py-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white text-left transition-colors ${className}`}
    >
      <svg className="w-6 h-6 flex-shrink-0 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M12 4v11m0 0l-4-4m4 4l4-4" />
      </svg>
      <span>
        <span className="block font-semibold text-sm sm:text-base">
          {language === 'hi' ? 'CCN App डाउनलोड करें' : 'Download CCN App'}
        </span>
        <span className="block text-xs text-gray-300">
          {language === 'hi' ? 'Android फ़ोन के लिए · 4 MB' : 'For Android phones · 4 MB'}
        </span>
      </span>
    </a>
  );
}

// Android only. A card rather than a full-screen modal, so it never blocks a recharge.
export function AppDownloadPopup() {
  const { language } = useTranslation();
  const offer = useAppOffer();
  const [show, setShow] = useState(false);
  const hi = language === 'hi';

  useEffect(() => {
    if (!offer || !/Android/.test(navigator.userAgent) || isHidden(POPUP_CLOSED_KEY)) return;
    const timer = setTimeout(() => setShow(true), POPUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [offer]);

  const close = () => {
    hideFor(POPUP_CLOSED_KEY, 7);
    setShow(false);
  };

  if (!offer || !show) return null;

  return (
    <div
      role="dialog"
      aria-label={hi ? 'CCN Networks App डाउनलोड करें' : 'Download the CCN Networks app'}
      className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-2xl bg-white p-4 shadow-2xl border border-gray-200 animate-fadeInUp"
    >
      <div className="flex items-center gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/ccn-app-icon.png" alt="" width={56} height={56} className="w-14 h-14 flex-shrink-0" />
        <div>
          <p className="font-bold text-brand-navy">CCN Networks App</p>
          <p className="text-sm text-gray-600">
            {hi ? 'अब रिचार्ज करें सीधे App से' : 'Recharge straight from the app'}
          </p>
          <p className="text-xs text-gray-500">{hi ? 'मुफ़्त · 4 MB' : 'Free · 4 MB'}</p>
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
        <a
          {...APK}
          onClick={markDownloaded}
          className="flex-1 py-3 rounded-xl font-semibold text-center text-white bg-green-600 hover:bg-green-700 transition-colors"
        >
          {hi ? 'डाउनलोड करें' : 'Download'}
        </a>
      </div>
    </div>
  );
}

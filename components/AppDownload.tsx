'use client';

import { useEffect, useState } from 'react';
import { useTranslation } from '@/lib/useTranslation';

// The app opens www.ccnlive.in only, so other operators' sites must not offer it.
const APP_HOSTS = ['www.ccnlive.in', 'ccnlive.in', 'localhost'];

// To release an update, replace public/ccn-app.apk. The link stays the same.
export default function AppDownload({ className = '' }: { className?: string }) {
  const { language } = useTranslation();
  const [show, setShow] = useState(false);

  useEffect(() => {
    const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
    // Standalone means the page is already open inside the installed app.
    const inApp = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
    setShow(APP_HOSTS.includes(window.location.hostname) && !isIOS && !inApp);
  }, []);

  if (!show) return null;

  return (
    <a
      href="/ccn-app.apk"
      download="CCN-App.apk"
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

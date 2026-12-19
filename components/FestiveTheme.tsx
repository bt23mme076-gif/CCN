'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useOperatorBranding } from '@/lib/useOperatorBranding';

// Christmas / New Year theme for the customer website.
// On by itself from 20 Dec to 2 Jan (India time), every year; off on admin,
// superadmin and the TV overlay pages. While on it:
// - adds a greeting strip at the top (customers can close it),
// - drops light snow over the page (none if the phone asks for reduced motion),
// - sets html[data-festive], which globals.css uses for the Santa hat on the
//   logo (.festive-hat) and the fairy lights under the header (.festive-lights).
// Add ?festive=1 to any page to see it outside those dates (kept for the tab).

const SKIP_PREFIXES = ['/admin', '/superadmin', '/tv'];
const PREVIEW_KEY = 'ccn_festive_preview';
const CLOSED_KEY = 'ccn_festive_bar_closed';

function istToday() {
  const parts = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date());
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

function inSeason({ month, day }: { month: number; day: number }) {
  return (month === 12 && day >= 20) || (month === 1 && day <= 2);
}

export default function FestiveTheme() {
  const pathname = usePathname() || '/';
  const branding = useOperatorBranding();
  const [active, setActive] = useState(false);
  const [year, setYear] = useState(0);
  const [barOpen, setBarOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const skip = SKIP_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + '/'));

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('festive') === '1') sessionStorage.setItem(PREVIEW_KEY, '1');
    if (params.get('festive') === '0') sessionStorage.removeItem(PREVIEW_KEY);
    const today = istToday();
    const on = !skip && (inSeason(today) || sessionStorage.getItem(PREVIEW_KEY) === '1');
    setActive(on);
    setYear(today.month === 12 ? today.year + 1 : today.year);
    setBarOpen(on && sessionStorage.getItem(CLOSED_KEY) !== '1');
    if (on) document.documentElement.dataset.festive = '1';
    else delete document.documentElement.dataset.festive;
    return () => { delete document.documentElement.dataset.festive; };
  }, [skip, pathname]);

  // Snow
  useEffect(() => {
    if (!active) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    let w = 0, h = 0, raf = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    type Flake = { x: number; y: number; r: number; vy: number; sway: number; phase: number; a: number };
    let flakes: Flake[] = [];

    const make = (anywhere: boolean): Flake => ({
      x: Math.random() * w,
      y: anywhere ? Math.random() * h : -10,
      r: 1 + Math.random() * 2.4,
      vy: 0.35 + Math.random() * 0.9,
      sway: 0.3 + Math.random() * 0.8,
      phase: Math.random() * Math.PI * 2,
      a: 0.45 + Math.random() * 0.45,
    });

    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = w < 640 ? 45 : 90;
      flakes = Array.from({ length: count }, () => make(true));
    };

    const tick = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#ffffff';
      // A soft blue edge so flakes still show on the light pages.
      ctx.shadowColor = 'rgba(40, 70, 120, 0.45)';
      ctx.shadowBlur = 2;
      for (const f of flakes) {
        f.phase += 0.01;
        f.y += f.vy;
        f.x += Math.sin(f.phase) * f.sway * 0.4;
        if (f.y > h + 5) Object.assign(f, make(false));
        if (f.x < -5) f.x = w + 5;
        if (f.x > w + 5) f.x = -5;
        ctx.globalAlpha = f.a;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) raf = requestAnimationFrame(tick);
    };

    resize();
    raf = requestAnimationFrame(tick);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active]);

  if (!active) return null;

  const closeBar = () => {
    sessionStorage.setItem(CLOSED_KEY, '1');
    setBarOpen(false);
  };

  return (
    <>
      {barOpen && (
        <div className="relative z-[51] flex items-center justify-center gap-2 px-10 py-2 text-center text-[13px] sm:text-sm font-semibold text-white"
          style={{ background: 'linear-gradient(90deg, #7f1d1d 0%, #b91c1c 30%, #166534 70%, #14532d 100%)', paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
          <span>
            🎄 Merry Christmas &amp; Happy New Year {year}!{' '}
            <span className="text-amber-200">{branding.name} परिवार की ओर से शुभकामनाएँ ✨</span>
          </span>
          <button type="button" onClick={closeBar} aria-label="Close greeting"
            className="absolute right-2 top-1/2 -translate-y-1/2 h-7 w-7 rounded-full text-white/80 hover:text-white hover:bg-white/15 text-lg leading-none">
            ×
          </button>
        </div>
      )}
      <canvas ref={canvasRef} aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-[60] h-full w-full" />
    </>
  );
}

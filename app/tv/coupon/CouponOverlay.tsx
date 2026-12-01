'use client';

import { useEffect, useState, type CSSProperties } from 'react';

interface CouponFeed {
  enabled: boolean;
  code?: string;
  percent?: number;
  maxDiscountPaise?: number;
  site?: string;
  operatorName?: string;
}

export type OverlayStyle = 'slide' | 'ticker' | 'chroma';
export type ChromaPosition = 'br' | 'bl' | 'tr' | 'tl' | 'center';

interface Props {
  overlayKey: string;
  style: OverlayStyle;
  lang: 'hi' | 'en';
  /** chroma only: where the code box sits */
  pos: ChromaPosition;
  /** chroma only: false = just the code, no "आज का कूपन • 5% छूट" line */
  showLabel: boolean;
}

// Pure green for keying. Everything drawn on top of it is solid and contains no
// green, with no shadows or see-through edges, so the key leaves a clean box.
const CHROMA_GREEN = '#00FF00';

// Re-checked every minute, so the new code appears on air within a minute of
// midnight and the overlay disappears soon after the coupon is switched off.
const REFRESH_MS = 60 * 1000;

const TEXT = {
  hi: {
    heading: 'आज का कूपन',
    offer: (p: number) => `ऑनलाइन रिचार्ज पर ${p}% छूट`,
    cap: (r: number) => `(अधिकतम ₹${r})`,
    howTo: (site: string) => `${site} पर रिचार्ज करते समय यह कोड डालें`,
    validity: 'सिर्फ आज रात 12 बजे तक • एक ग्राहक, महीने में एक बार',
    ticker: (code: string, p: number, site: string) =>
      `🎟️ आज का कूपन: ${code}   •   ${site} पर ऑनलाइन रिचार्ज करें और पाएं ${p}% छूट   •   सिर्फ आज रात 12 बजे तक   •   `,
  },
  en: {
    heading: "Today's Coupon",
    offer: (p: number) => `${p}% OFF on online recharge`,
    cap: (r: number) => `(up to ₹${r})`,
    howTo: (site: string) => `Enter this code while recharging at ${site}`,
    validity: 'Valid till 12 midnight tonight • Once per customer per month',
    ticker: (code: string, p: number, site: string) =>
      `🎟️ Today's coupon: ${code}   •   Recharge online at ${site} and get ${p}% OFF   •   Valid till midnight tonight   •   `,
  },
};

export default function CouponOverlay({ overlayKey, style, lang, pos, showLabel }: Props) {
  const [feed, setFeed] = useState<CouponFeed | null>(null);
  const [linkError, setLinkError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`/api/tv/coupon?key=${encodeURIComponent(overlayKey)}`, { cache: 'no-store' });
        if (cancelled) return;
        if (res.status === 403) { setLinkError(true); setFeed(null); return; }
        if (!res.ok) return; // keep showing the last good state on a hiccup
        setLinkError(false);
        setFeed(await res.json());
      } catch { /* network blip — try again next tick */ }
    };
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, [overlayKey]);

  const t = TEXT[lang];
  const live = feed && feed.enabled && feed.code ? feed : null;

  return (
    <>
      {/* The site's dark background and decorations are drawn on <body>; turn
          them off so OBS can lay this page transparently over the picture —
          or, for chroma, paint the whole page green to be keyed out. */}
      <style>{`
        html, body { background: ${style === 'chroma' ? CHROMA_GREEN : 'transparent'} !important; background-image: none !important; overflow: hidden !important; }
        body::before, body::after { display: none !important; }
        @keyframes tv-ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }
      `}</style>

      {linkError && (
        <div style={{ position: 'fixed', top: '2vh', left: '2vw', padding: '1vh 1.5vw', background: 'rgba(180,0,0,0.85)', color: '#fff', fontSize: '2vh', fontFamily: 'sans-serif', borderRadius: 8 }}>
          Overlay link is invalid — copy it again from Admin → Daily Coupon.
        </div>
      )}

      {live && style === 'slide' && <Slide feed={live} t={t} />}
      {live && style === 'ticker' && <Ticker feed={live} t={t} />}
      {live && style === 'chroma' && <ChromaCode feed={live} t={t} pos={pos} showLabel={showLabel} />}
    </>
  );
}

type Strings = (typeof TEXT)['hi'];

const CHROMA_POSITIONS: Record<ChromaPosition, CSSProperties> = {
  br: { right: '3vw', bottom: '5vh' },
  bl: { left: '3vw', bottom: '5vh' },
  tr: { right: '3vw', top: '5vh' },
  tl: { left: '3vw', top: '5vh' },
  center: { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' },
};

function ChromaCode({ feed, t, pos, showLabel }: { feed: CouponFeed; t: Strings; pos: ChromaPosition; showLabel: boolean }) {
  return (
    <div style={{
      position: 'fixed', ...CHROMA_POSITIONS[pos], textAlign: 'center',
      background: '#1a1a2e', border: '0.6vh solid #f77f00', borderRadius: '2vh', padding: '1.6vh 2.4vw',
      fontFamily: "'Inter', 'Nirmala UI', 'Noto Sans Devanagari', sans-serif", color: '#ffffff',
    }}>
      {showLabel && (
        <p style={{ margin: '0 0 0.8vh', fontSize: '3vh', fontWeight: 800, color: '#ffb703' }}>
          {t.heading} • {t.offer(feed.percent ?? 0)}
        </p>
      )}
      <p style={{ margin: 0, fontFamily: "'Courier New', monospace", fontWeight: 900, fontSize: '9vh', letterSpacing: '0.12em', lineHeight: 1 }}>
        {feed.code}
      </p>
    </div>
  );
}

function Slide({ feed, t }: { feed: CouponFeed; t: Strings }) {
  const capRupees = feed.maxDiscountPaise ? Math.round(feed.maxDiscountPaise / 100) : 0;
  return (
    <div style={{
      position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      textAlign: 'center', color: '#fff', fontFamily: "'Inter', 'Nirmala UI', 'Noto Sans Devanagari', sans-serif",
      background: 'radial-gradient(ellipse at 50% 30%, #3b1d5e 0%, #1a1a2e 55%, #0a0a1a 100%)',
    }}>
      {feed.operatorName && (
        <p style={{ fontSize: '3vh', letterSpacing: '0.3em', textTransform: 'uppercase', opacity: 0.75, margin: 0 }}>{feed.operatorName}</p>
      )}
      <p style={{ fontSize: '6vh', fontWeight: 800, margin: '2vh 0 3vh', color: '#ffb703' }}>🎟️ {t.heading}</p>
      <div style={{
        fontFamily: "'Courier New', monospace", fontWeight: 900, fontSize: '17vh', letterSpacing: '0.12em', lineHeight: 1,
        padding: '3vh 5vw', borderRadius: '3vh', border: '0.6vh dashed #f77f00', background: 'rgba(255,255,255,0.06)',
      }}>
        {feed.code}
      </div>
      <p style={{ fontSize: '7vh', fontWeight: 900, margin: '4vh 0 1vh', backgroundImage: 'linear-gradient(90deg, #ff8fa3, #ffb703)', WebkitBackgroundClip: 'text', color: 'transparent' }}>
        {t.offer(feed.percent ?? 0)} {capRupees > 0 && <span style={{ fontSize: '4vh' }}>{t.cap(capRupees)}</span>}
      </p>
      <p style={{ fontSize: '3.6vh', margin: '1vh 0', opacity: 0.9 }}>{t.howTo(feed.site ?? '')}</p>
      <p style={{ fontSize: '2.8vh', marginTop: '3vh', opacity: 0.65 }}>{t.validity}</p>
    </div>
  );
}

function Ticker({ feed, t }: { feed: CouponFeed; t: Strings }) {
  const segment = t.ticker(feed.code ?? '', feed.percent ?? 0, feed.site ?? '');
  // Two identical halves, each wider than the screen, so sliding by -50% loops seamlessly.
  const half = segment.repeat(3);
  return (
    <div style={{
      position: 'fixed', left: 0, right: 0, bottom: 0, height: '8vh', display: 'flex', alignItems: 'center', overflow: 'hidden',
      background: 'linear-gradient(90deg, #e63946, #f77f00)', boxShadow: '0 -0.5vh 2vh rgba(0,0,0,0.4)',
    }}>
      <div style={{
        display: 'flex', whiteSpace: 'nowrap', animation: 'tv-ticker 45s linear infinite',
        color: '#fff', fontWeight: 800, fontSize: '4.2vh', fontFamily: "'Inter', 'Nirmala UI', 'Noto Sans Devanagari', sans-serif",
      }}>
        <span>{half}</span>
        <span>{half}</span>
      </div>
    </div>
  );
}

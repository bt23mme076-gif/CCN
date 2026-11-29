'use client';

import { useEffect, useState } from 'react';
import type { AppliedCoupon } from '@/lib/couponMath';

interface CouponInputProps {
  applied: AppliedCoupon | null;
  onChange: (coupon: AppliedCoupon | null) => void;
  /** Guest Quick Recharge: the STB / mobile the customer entered. */
  identifier?: string;
  disabled?: boolean;
}

// Renders nothing unless the operator has switched the daily coupon on.
export default function CouponInput({ applied, onChange, identifier, disabled }: CouponInputProps) {
  const [available, setAvailable] = useState<{ percent: number } | null>(null);
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/coupon/check', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { enabled: false }))
      .then((d: { enabled?: boolean; percent?: number }) => {
        if (!cancelled && d.enabled) setAvailable({ percent: d.percent ?? 0 });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  if (!available) return null;

  const apply = async () => {
    if (!code.trim()) return;
    setChecking(true);
    setError('');
    try {
      const res = await fetch('/api/coupon/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim(), ...(identifier ? { identifier } : {}) }),
      });
      const d = await res.json();
      if (!res.ok) { setError(d.error || 'Invalid coupon code'); return; }
      onChange({ code: d.code, percent: d.percent, maxDiscountPaise: d.maxDiscountPaise });
    } catch {
      setError('Could not check the coupon. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  if (applied) {
    return (
      <div className="rounded-2xl px-4 py-3 flex items-center justify-between gap-3"
        style={{ background: 'rgba(74,222,128,0.1)', border: '1px solid rgba(74,222,128,0.35)' }}>
        <p className="text-sm text-green-200">
          🎟️ <span className="font-mono font-bold text-white">{applied.code}</span> applied · {applied.percent}% off
        </p>
        <button onClick={() => { onChange(null); setCode(''); }} disabled={disabled}
          className="text-xs text-gray-300 hover:text-white underline disabled:opacity-50">
          Remove
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl p-4" style={{ background: 'rgba(255,255,255,0.04)', border: '1px dashed rgba(247,127,0,0.45)' }}>
      <p className="text-xs font-bold uppercase tracking-wider text-orange-300 mb-2">
        🎟️ Have today&apos;s code from our channel? Get {available.percent}% off
      </p>
      <div className="flex gap-2">
        <input
          type="text"
          value={code}
          onChange={(e) => { setCode(e.target.value.toUpperCase()); setError(''); }}
          onKeyDown={(e) => e.key === 'Enter' && apply()}
          placeholder="Enter coupon code"
          maxLength={20}
          disabled={disabled || checking}
          className="flex-1 min-w-0 px-3 py-2.5 rounded-xl text-white placeholder-gray-500 text-sm font-mono tracking-widest outline-none"
          style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.15)' }}
        />
        <button onClick={apply} disabled={disabled || checking || !code.trim()}
          className="btn-gradient text-sm px-4 py-2.5 disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0">
          {checking ? '…' : 'Apply'}
        </button>
      </div>
      {error && <p className="text-xs text-red-300 mt-2">{error}</p>}
    </div>
  );
}

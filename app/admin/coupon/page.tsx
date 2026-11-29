'use client';

import { useCallback, useEffect, useState } from 'react';
import { formatCurrency, formatDateTime } from '@/lib/utils';

interface CouponData {
  todayCode: string;
  date: string;
  settings: { enabled: boolean; percent: number; maxDiscountPaise: number };
  month: { uses: number; discountPaise: number };
  recent: {
    id: string;
    code: string;
    discount_paise: number;
    created_at: string;
    customer_name: string | null;
    plan_name: string | null;
    amount: number | null;
    status: string | null;
  }[];
}

const cardStyle = { background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', backdropFilter: 'blur(10px)' };
const inputStyle = { background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.15)' };

export default function CouponPage() {
  const [data, setData] = useState<CouponData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [percent, setPercent] = useState('5');
  const [maxRupees, setMaxRupees] = useState('0');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/coupon', { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) { setLoadError(d.error || 'Failed to load coupon'); return; }
      setData(d);
      setEnabled(d.settings.enabled);
      setPercent(String(d.settings.percent));
      setMaxRupees(String(Math.round(d.settings.maxDiscountPaise / 100)));
      setLoadError('');
    } catch {
      setLoadError('Failed to load coupon');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch('/api/admin/coupon', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, percent: Number(percent), maxDiscountRupees: Number(maxRupees) || 0 }),
      });
      const d = await res.json();
      if (!res.ok) { setMessage({ ok: false, text: d.error || 'Failed to save' }); return; }
      setMessage({ ok: true, text: 'Saved' });
      load();
    } catch {
      setMessage({ ok: false, text: 'Failed to save' });
    } finally {
      setSaving(false);
    }
  };

  const copyCode = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.todayCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  if (loadError) {
    return (
      <div className="rounded-2xl p-8 text-center" style={cardStyle}>
        <p className="text-white font-semibold mb-1">Daily Coupon</p>
        <p className="text-red-300 text-sm">{loadError}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="w-10 h-10 border-2 border-t-transparent rounded-full animate-spin"
          style={{ borderColor: '#e63946', borderTopColor: 'transparent' }} />
      </div>
    );
  }

  const dateLabel = new Date(`${data.date}T00:00:00+05:30`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const maxLabel = data.settings.maxDiscountPaise > 0 ? ` (max ${formatCurrency(data.settings.maxDiscountPaise)})` : '';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-white mb-1">Daily Coupon</h1>
        <p className="text-gray-400 text-sm">Show today&apos;s code on your local channel. Customers enter it while recharging online to get a discount.</p>
      </div>

      {/* Today's code */}
      <div className="rounded-2xl p-6 sm:p-8 text-center"
        style={{ background: 'linear-gradient(135deg, rgba(230,57,70,0.18), rgba(247,127,0,0.12))', border: '1px solid rgba(247,127,0,0.35)' }}>
        <p className="text-xs font-bold uppercase tracking-widest text-orange-300 mb-2">Today&apos;s code · {dateLabel}</p>
        <p className="font-mono text-5xl sm:text-6xl font-black text-white tracking-[0.2em] mb-4 break-all">{data.todayCode}</p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button onClick={copyCode} className="btn-gradient text-sm px-5 py-2.5">
            {copied ? 'Copied ✓' : 'Copy code'}
          </button>
          <span className="px-3 py-1.5 rounded-full text-xs font-bold"
            style={data.settings.enabled
              ? { color: '#4ade80', background: 'rgba(74,222,128,0.12)' }
              : { color: '#f87171', background: 'rgba(248,113,113,0.12)' }}>
            {data.settings.enabled ? `ON · ${data.settings.percent}% off${maxLabel}` : 'OFF · customers can’t use it'}
          </span>
        </div>
        <p className="text-xs text-gray-400 mt-4">A new code is made automatically at 12:00 AM every night. Yesterday&apos;s code stops working.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Settings */}
        <div className="rounded-2xl p-5 sm:p-6 space-y-4" style={cardStyle}>
          <h2 className="text-white font-semibold">Settings</h2>
          <label className="flex items-center justify-between gap-4 cursor-pointer">
            <span className="text-sm text-gray-300">Coupon active</span>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="w-5 h-5 accent-orange-500" />
          </label>
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1.5">Discount (%)</label>
            <input type="number" min={1} max={50} value={percent} onChange={(e) => setPercent(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl text-white text-sm outline-none" style={inputStyle} />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-gray-400 mb-1.5">Maximum discount (₹)</label>
            <input type="number" min={0} value={maxRupees} onChange={(e) => setMaxRupees(e.target.value)}
              className="w-full px-4 py-2.5 rounded-xl text-white text-sm outline-none" style={inputStyle} />
            <p className="text-[11px] text-gray-500 mt-1">0 = no limit. Applies to the plan price only, not to dues.</p>
          </div>
          <p className="text-[11px] text-gray-500">Each customer can use a coupon once per calendar month, on plan recharges and Quick Recharge.</p>
          <div className="flex items-center gap-3">
            <button onClick={save} disabled={saving} className="btn-gradient text-sm px-5 py-2.5 disabled:opacity-50">
              {saving ? 'Saving…' : 'Save'}
            </button>
            {message && <span className={`text-sm ${message.ok ? 'text-green-400' : 'text-red-300'}`}>{message.text}</span>}
          </div>
        </div>

        {/* This month */}
        <div className="rounded-2xl p-5 sm:p-6" style={cardStyle}>
          <h2 className="text-white font-semibold mb-4">This month</h2>
          <div className="grid grid-cols-2 gap-3 mb-5">
            <div className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.04)' }}>
              <p className="text-2xl font-black text-white">{data.month.uses}</p>
              <p className="text-xs text-gray-400">paid recharges with coupon</p>
            </div>
            <div className="rounded-xl p-4" style={{ background: 'rgba(255,255,255,0.04)' }}>
              <p className="text-2xl font-black text-white">{formatCurrency(data.month.discountPaise)}</p>
              <p className="text-xs text-gray-400">total discount given</p>
            </div>
          </div>
          {data.recent.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-6">No coupon recharges yet this month.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {data.recent.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm"
                  style={{ background: 'rgba(255,255,255,0.03)' }}>
                  <div className="min-w-0">
                    <p className="text-white font-medium truncate">{r.customer_name ?? 'Customer'}</p>
                    <p className="text-[11px] text-gray-500 truncate">{r.plan_name} · {formatDateTime(new Date(r.created_at))}</p>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-green-400 font-semibold">−{formatCurrency(r.discount_paise)}</p>
                    {r.amount !== null && <p className="text-[11px] text-gray-500">paid {formatCurrency(r.amount)}</p>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

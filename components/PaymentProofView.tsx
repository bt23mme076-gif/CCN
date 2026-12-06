'use client';

import { useEffect, useState } from 'react';
import { formatCurrency } from '@/lib/utils';

export interface ProofSummary {
  utr: string | null;
  ai_read: boolean;
  amount_ok: boolean | null;
  date_ok: boolean | null;
  utr_reused: boolean;
  read_status: string | null;
  read_amount_paise: number | null;
}

type Badge = { ok: boolean | null; text: string };

function badgesFor(p: ProofSummary): Badge[] {
  if (!p.ai_read) {
    return [{ ok: null, text: p.amount_ok === false ? 'Not a payment screenshot?' : 'Not auto-checked — look at the screenshot' }];
  }
  const list: Badge[] = [
    p.amount_ok === null
      ? { ok: null, text: 'Amount not visible' }
      : p.amount_ok
        ? { ok: true, text: 'Amount matches' }
        : { ok: false, text: `Amount differs${p.read_amount_paise ? ` (${formatCurrency(p.read_amount_paise)})` : ''}` },
    p.date_ok === null
      ? { ok: null, text: 'Date not visible' }
      : { ok: p.date_ok, text: p.date_ok ? "Today's payment" : 'Old date' },
    p.utr_reused ? { ok: false, text: 'UTR used before' } : p.utr ? { ok: true, text: 'New UTR' } : { ok: null, text: 'No UTR found' },
  ];
  if (p.read_status === 'failed' || p.read_status === 'pending') list.push({ ok: false, text: `Shows "${p.read_status}"` });
  return list;
}

const colours = (ok: boolean | null) =>
  ok === true
    ? { color: '#4ade80', background: 'rgba(74,222,128,0.12)', border: '1px solid rgba(74,222,128,0.3)' }
    : ok === false
      ? { color: '#fca5a5', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.35)' }
      : { color: '#fcd34d', background: 'rgba(251,191,36,0.1)', border: '1px solid rgba(251,191,36,0.3)' };

// Admin: the checks on a customer's UPI payment screenshot, and a button to
// look at the screenshot itself (fetched with the admin's auth, shown in an overlay).
export default function PaymentProofView({ rechargeId, proof }: { rechargeId: string; proof: ProofSummary }) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => () => { if (imageUrl) URL.revokeObjectURL(imageUrl); }, [imageUrl]);

  const open = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/payment-proof/${encodeURIComponent(rechargeId)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Could not load the screenshot');
      setImageUrl(URL.createObjectURL(await res.blob()));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the screenshot');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 sm:justify-end">
      {badgesFor(proof).map((b) => (
        <span key={b.text} className="text-[11px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap" style={colours(b.ok)}>
          {b.ok === true ? '✅' : b.ok === false ? '⚠️' : '❔'} {b.text}
        </span>
      ))}
      <button onClick={open} disabled={loading}
        className="text-[11px] font-bold px-2.5 py-0.5 rounded-full text-white disabled:opacity-50"
        style={{ background: 'rgba(99,102,241,0.35)', border: '1px solid rgba(99,102,241,0.6)' }}>
        {loading ? '…' : '📸 Screenshot'}
      </button>
      {error && <span className="text-[11px] text-red-300">{error}</span>}

      {imageUrl && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/80" onClick={() => setImageUrl(null)}>
          <div className="relative max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageUrl} alt="Customer payment screenshot" className="w-full max-h-[80vh] object-contain rounded-xl bg-white" />
            {proof.utr && <p className="mt-2 text-center text-sm text-gray-200 font-mono">UTR: {proof.utr}</p>}
            <button onClick={() => setImageUrl(null)}
              className="absolute -top-3 -right-3 w-9 h-9 rounded-full bg-white text-black font-bold shadow-lg" aria-label="Close screenshot">
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

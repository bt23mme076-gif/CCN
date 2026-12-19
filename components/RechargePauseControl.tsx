'use client';

import { useEffect, useState } from 'react';

interface MsoPause { id: string; name: string; paused: boolean; message: string }

// Admin switch per MSO: pause customer recharges for that MSO while its own
// portal is down (other MSOs keep working). Rendered as a compact row inside
// the "Online recharge" card on the admin Online Recharge page (AvailabilityControl).
export default function RechargePauseControl() {
  const [msos, setMsos] = useState<MsoPause[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch('/api/admin/recharge-pause', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setMsos(d.msos || []))
      .catch(() => setError('Could not load MSO switches'));
  }, []);

  const save = async (mso: MsoPause, paused: boolean, askFirst = true) => {
    if (paused && askFirst && !confirm(`Pause all ${mso.name} recharges? ${mso.name} customers will not be able to pay until you turn this back on.`)) return;
    setSaving(mso.id);
    setError('');
    try {
      const res = await fetch('/api/admin/recharge-pause', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mso: mso.id, paused, message: mso.message }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Failed to update');
      setMsos((prev) => prev.map((m) => (m.id === mso.id ? { ...m, paused } : m)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update');
    } finally {
      setSaving(null);
    }
  };

  if (msos.length === 0 && !error) return null;

  return (
    <div className="mt-4 pt-4" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
      <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-2">MSO portals</p>
      {error && <p className="text-xs text-red-300 mb-2">{error}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {msos.map((m) => (
          <div key={m.id} className="rounded-xl px-3 py-2.5"
            style={{ background: m.paused ? 'rgba(239,68,68,0.1)' : 'rgba(0,0,0,0.2)', border: `1px solid ${m.paused ? 'rgba(239,68,68,0.4)' : 'rgba(255,255,255,0.06)'}` }}>
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-white min-w-0 truncate">
                <span className="font-bold">{m.name}</span>
                <span className="ml-2 text-xs font-semibold" style={{ color: m.paused ? '#fca5a5' : '#4ade80' }}>
                  {m.paused ? 'Paused' : 'Open'}
                </span>
              </p>
              <button type="button" onClick={() => save(m, !m.paused)} disabled={saving === m.id}
                aria-label={`${m.paused ? 'Resume' : 'Pause'} ${m.name} recharges`}
                className="relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
                style={{ background: m.paused ? '#ef4444' : '#22c55e' }}>
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${m.paused ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
            {m.paused && (
              <input
                type="text"
                value={m.message}
                maxLength={300}
                onChange={(e) => setMsos((prev) => prev.map((x) => (x.id === m.id ? { ...x, message: e.target.value } : x)))}
                onBlur={() => save(m, true, false)}
                placeholder={`Message for ${m.name} customers (optional)`}
                className="mt-2 w-full px-3 py-1.5 rounded-lg text-xs text-white outline-none placeholder:text-gray-500"
                style={{ background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' }}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

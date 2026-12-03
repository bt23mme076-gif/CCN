'use client';

import { useCallback, useEffect, useState } from 'react';

interface State {
  enabled: boolean;
  open: boolean;
  until: string | null;
  message: string;
  defaultMessage: string;
  leaseMinutes: number;
  telegramConfigured: boolean;
  webhookConnected: boolean;
}

const HOURS = [1, 2, 3, 4, 6, 8, 12];
const fieldStyle = { background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' };
const timeIst = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

// Admin side of the "only take online recharges while I'm around" switch.
// The Telegram bot asks the admin; a "haan" keeps recharge open for the chosen
// hours, silence closes it. Shown on the admin Pending page.
export default function AvailabilityControl() {
  const [s, setS] = useState<State | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/availability', { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) { setLoadError(d.error || 'Could not load'); return; }
      setS(d);
      setLoadError('');
    } catch {
      setLoadError('Could not load');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const call = async (label: string, method: 'PUT' | 'POST', body: object, okText: string) => {
    setBusy(label);
    setNote(null);
    try {
      const res = await fetch('/api/admin/availability', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Failed');
      setNote({ ok: true, text: okText });
      await load();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : 'Failed' });
    } finally {
      setBusy(null);
    }
  };

  if (loadError) {
    return (
      <div className="mb-4 rounded-2xl p-4 text-sm text-red-300" style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)' }}>
        Telegram availability: {loadError}
      </div>
    );
  }
  if (!s) return null;

  const save = (patch: Partial<State> = {}) => {
    const next = { ...s, ...patch };
    return call('save', 'PUT', { enabled: next.enabled, message: next.message, leaseMinutes: next.leaseMinutes }, 'Saved');
  };
  const closed = s.enabled && !s.open;

  return (
    <div className="mb-4 rounded-2xl p-4 sm:p-5"
      style={{
        background: closed ? 'rgba(239,68,68,0.08)' : 'rgba(255,255,255,0.04)',
        border: `1px solid ${closed ? 'rgba(239,68,68,0.4)' : s.enabled ? 'rgba(74,222,128,0.35)' : 'rgba(255,255,255,0.08)'}`,
      }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-white">📲 Telegram availability</h3>
          <p className="text-xs text-gray-400">
            Online recharge stays open only while you confirm on Telegram that you&apos;re available. If you don&apos;t reply, it closes and customers see your message.
          </p>
        </div>
        <button type="button" onClick={() => save({ enabled: !s.enabled })} disabled={busy !== null}
          aria-label={s.enabled ? 'Turn availability check off' : 'Turn availability check on'}
          className="relative inline-flex h-7 w-12 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
          style={{ background: s.enabled ? '#22c55e' : '#4b5563' }}>
          <span className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${s.enabled ? 'translate-x-6' : 'translate-x-1'}`} />
        </button>
      </div>

      {s.enabled && (
        <div className="mt-4 space-y-4">
          {/* Current state + manual override */}
          <div className="rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" style={{ background: 'rgba(0,0,0,0.2)' }}>
            <p className="text-sm font-semibold" style={{ color: s.open ? '#4ade80' : '#fca5a5' }}>
              {s.open && s.until ? `✅ Online recharge open until ${timeIst(s.until)}` : '⛔ Online recharge closed — customers see your message'}
            </p>
            <div className="flex gap-2">
              <button onClick={() => call('on', 'POST', { action: 'on' }, 'Recharge opened')} disabled={busy !== null}
                className="px-3 py-2 rounded-lg text-xs font-bold text-white disabled:opacity-50" style={{ background: '#16a34a' }}>
                I&apos;m available ({s.leaseMinutes / 60}h)
              </button>
              <button onClick={() => call('off', 'POST', { action: 'off' }, 'Recharge closed')} disabled={busy !== null}
                className="px-3 py-2 rounded-lg text-xs font-bold text-white disabled:opacity-50" style={{ background: '#dc2626' }}>
                Close now
              </button>
            </div>
          </div>

          {/* Settings */}
          <div className="grid gap-3 md:grid-cols-[180px_1fr]">
            <label className="block">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">Each &quot;haan&quot; keeps it open for</span>
              <select value={s.leaseMinutes} onChange={(e) => setS({ ...s, leaseMinutes: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-lg text-sm text-white outline-none" style={fieldStyle}>
                {HOURS.map((h) => <option key={h} value={h * 60} style={{ background: '#1a1a2e' }}>{h} hour{h > 1 ? 's' : ''}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-bold uppercase tracking-wider text-gray-400 mb-1">Message customers see while closed</span>
              <textarea value={s.message} maxLength={400} rows={2} placeholder={s.defaultMessage}
                onChange={(e) => setS({ ...s, message: e.target.value })}
                className="w-full px-3 py-2 rounded-lg text-sm text-white outline-none placeholder:text-gray-500 resize-none" style={fieldStyle} />
            </label>
          </div>
          <button onClick={() => save()} disabled={busy !== null}
            className="px-4 py-2 rounded-lg text-xs font-bold text-white disabled:opacity-50" style={{ background: 'linear-gradient(135deg, #e63946, #f77f00)' }}>
            {busy === 'save' ? 'Saving…' : 'Save settings'}
          </button>

          {/* Telegram setup */}
          <div className="rounded-xl p-3.5 text-xs space-y-2" style={{ background: 'rgba(0,0,0,0.2)' }}>
            {!s.telegramConfigured ? (
              <p className="text-red-300">Telegram bot is not set up on the server (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID). Until then only the buttons above work.</p>
            ) : (
              <>
                <p className={s.webhookConnected ? 'text-green-400' : 'text-yellow-300'}>
                  {s.webhookConnected ? '✅ Telegram replies are connected' : '⚠️ Telegram can send you messages, but your replies are not connected yet'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => call('connect', 'POST', { action: 'connect' }, 'Telegram replies connected')} disabled={busy !== null}
                    className="px-3 py-2 rounded-lg font-bold text-white disabled:opacity-50" style={{ background: '#0088cc' }}>
                    {s.webhookConnected ? 'Reconnect replies' : 'Connect Telegram replies'}
                  </button>
                  <button onClick={() => call('test', 'POST', { action: 'test' }, 'Sent — check Telegram and tap a button')} disabled={busy !== null}
                    className="px-3 py-2 rounded-lg font-bold text-gray-200 disabled:opacity-50" style={{ border: '1px solid rgba(255,255,255,0.2)' }}>
                    Send test question
                  </button>
                  <button onClick={() => call('morning', 'POST', { action: 'morning' }, 'Good-morning message sent — check Telegram')} disabled={busy !== null}
                    className="px-3 py-2 rounded-lg font-bold text-gray-200 disabled:opacity-50" style={{ border: '1px solid rgba(255,255,255,0.2)' }}>
                    Preview good-morning
                  </button>
                </div>
                <p className="text-gray-500">On Telegram reply <b>haan</b> to open, <b>nahi</b> to close, <b>status</b> to check. The bot asks again 20 min before closing, pings you when a customer tries to recharge while it&apos;s closed, and every morning around 8 AM sends a good-morning thought with the &quot;open recharge?&quot; buttons.</p>
              </>
            )}
          </div>
        </div>
      )}

      {note && <p className={`mt-3 text-xs ${note.ok ? 'text-green-400' : 'text-red-300'}`}>{note.text}</p>}
    </div>
  );
}

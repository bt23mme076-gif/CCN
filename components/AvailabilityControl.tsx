'use client';

import { useCallback, useEffect, useState } from 'react';
import RechargePauseControl from '@/components/RechargePauseControl';

interface State {
  enabled: boolean;
  open: boolean;
  until: string | null;
  message: string;
  defaultMessage: string;
  leaseMinutes: number;
  telegramConfigured: boolean;
  webhookConnected: boolean;
  webhookHost: string | null;
  webhookError: { message: string; at: string | null } | null;
}

const HOURS = [1, 2, 3, 4, 6, 8, 12];
const fieldStyle = { background: 'rgba(255,255,255,0.06)', border: '1px solid rgba(255,255,255,0.1)' };
const timeIst = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

function Toggle({ on, onClick, disabled, label }: { on: boolean; onClick: () => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label}
      className="relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50"
      style={{ background: on ? '#22c55e' : '#4b5563' }}>
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

// One "Online recharge" card, on the admin Online Recharge page:
// - top: is online recharge open right now, plus "I'm available" / "Close now"
// - middle: per-MSO pause switches (RechargePauseControl)
// - Settings (folded): the Telegram availability check, hours, closed message, Telegram setup
// The Telegram bot asks the admin; a "haan" keeps recharge open for the chosen
// hours, silence closes it.
export default function AvailabilityControl({ settingsOpen = false }: { settingsOpen?: boolean }) {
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

  const save = (patch: Partial<State> = {}) => {
    if (!s) return;
    const next = { ...s, ...patch };
    return call('save', 'PUT', { enabled: next.enabled, message: next.message, leaseMinutes: next.leaseMinutes }, 'Saved');
  };

  const closed = !!s && s.enabled && !s.open;
  const status = !s
    ? { color: '#9ca3af', title: loadError ? 'Status unavailable' : 'Loading…', sub: loadError }
    : closed
      ? { color: '#f87171', title: 'Closed', sub: 'Customers see your closed message' }
      : s.enabled && s.until
        ? { color: '#4ade80', title: `Open until ${timeIst(s.until)}`, sub: 'Telegram check is on' }
        : { color: '#4ade80', title: 'Open', sub: 'Telegram check is off, so it stays open' };

  const smallBtn = 'px-3 py-1.5 rounded-lg text-xs font-semibold text-gray-200 disabled:opacity-50 hover:bg-white/5 transition-colors';
  const smallBtnStyle = { border: '1px solid rgba(255,255,255,0.15)' };

  return (
    <section className="mb-6 rounded-2xl p-4 sm:p-5"
      style={{
        background: closed ? 'rgba(239,68,68,0.07)' : 'rgba(255,255,255,0.04)',
        border: `1px solid ${closed ? 'rgba(239,68,68,0.35)' : 'rgba(255,255,255,0.08)'}`,
      }}>
      {/* Status + quick actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="h-3 w-3 flex-shrink-0 rounded-full" style={{ background: status.color, boxShadow: `0 0 0 4px ${status.color}33` }} />
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-gray-500">Online recharge</p>
            <p className="text-lg font-bold leading-tight" style={{ color: status.color }}>{status.title}</p>
            {status.sub && <p className="text-xs text-gray-400">{status.sub}</p>}
          </div>
        </div>
        {s?.enabled && (
          <div className="flex gap-2">
            <button onClick={() => call('on', 'POST', { action: 'on' }, 'Recharge opened')} disabled={busy !== null}
              className="flex-1 sm:flex-none px-4 py-2 rounded-lg text-sm font-bold text-white disabled:opacity-50" style={{ background: '#16a34a' }}>
              {busy === 'on' ? 'Opening…' : `I'm available · ${s.leaseMinutes / 60}h`}
            </button>
            <button onClick={() => call('off', 'POST', { action: 'off' }, 'Recharge closed')} disabled={busy !== null || closed}
              className="flex-1 sm:flex-none px-4 py-2 rounded-lg text-sm font-bold text-white disabled:opacity-40" style={{ background: '#dc2626' }}>
              {busy === 'off' ? 'Closing…' : 'Close now'}
            </button>
          </div>
        )}
      </div>

      <RechargePauseControl />

      {/* Settings, folded away */}
      {s && (
        <details open={settingsOpen} className="group mt-4 pt-3" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
          <summary className="cursor-pointer select-none list-none flex items-center justify-between text-xs font-semibold text-gray-400 hover:text-gray-200">
            <span>⚙️ Settings &amp; Telegram</span>
            <span className="transition-transform group-open:rotate-180">▾</span>
          </summary>

          <div className="mt-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-white">Ask me on Telegram before taking recharges</p>
                <p className="text-xs text-gray-400">When on, recharge closes by itself if you don&apos;t reply.</p>
              </div>
              <Toggle on={s.enabled} onClick={() => save({ enabled: !s.enabled })} disabled={busy !== null}
                label={s.enabled ? 'Turn Telegram check off' : 'Turn Telegram check on'} />
            </div>

            {s.enabled && (
              <>
                <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
                  <label className="block">
                    <span className="block text-xs text-gray-400 mb-1">Each &quot;haan&quot; opens for</span>
                    <select value={s.leaseMinutes} onChange={(e) => setS({ ...s, leaseMinutes: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg text-sm text-white outline-none" style={fieldStyle}>
                      {HOURS.map((h) => <option key={h} value={h * 60} style={{ background: '#1a1a2e' }}>{h} hour{h > 1 ? 's' : ''}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="block text-xs text-gray-400 mb-1">Message customers see while closed</span>
                    <textarea value={s.message} maxLength={400} rows={2} placeholder={s.defaultMessage}
                      onChange={(e) => setS({ ...s, message: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg text-sm text-white outline-none placeholder:text-gray-500 resize-none" style={fieldStyle} />
                  </label>
                </div>
                <button onClick={() => save()} disabled={busy !== null}
                  className="px-4 py-2 rounded-lg text-xs font-bold text-white disabled:opacity-50" style={{ background: 'linear-gradient(135deg, #e63946, #f77f00)' }}>
                  {busy === 'save' ? 'Saving…' : 'Save'}
                </button>

                <div className="rounded-xl p-3 space-y-2.5" style={{ background: 'rgba(0,0,0,0.2)' }}>
                  {!s.telegramConfigured ? (
                    <p className="text-xs text-red-300">Telegram bot is not set up on the server (TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID). Until then only the buttons above work.</p>
                  ) : (
                    <>
                      <p className={`text-xs font-semibold ${s.webhookConnected ? 'text-green-400' : 'text-yellow-300'}`}>
                        {s.webhookConnected
                          ? '✅ Telegram replies connected'
                          : s.webhookHost
                            ? '⚠️ Telegram replies are not reaching this website. Tap Connect replies.'
                            : '⚠️ Telegram replies not connected yet'}
                      </p>
                      {s.webhookHost && (
                        <p className="text-[11px] text-gray-400 break-words">Replies go to: {s.webhookHost}</p>
                      )}
                      {s.webhookError && (
                        <p className="text-[11px] text-gray-400 break-words">
                          Last Telegram error{s.webhookError.at
                            ? ` (${new Date(s.webhookError.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' })})`
                            : ''}: {s.webhookError.message}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => call('connect', 'POST', { action: 'connect' }, 'Telegram replies connected')} disabled={busy !== null}
                          className={smallBtn} style={smallBtnStyle}>
                          {s.webhookConnected ? 'Reconnect' : 'Connect replies'}
                        </button>
                        <button onClick={() => call('test', 'POST', { action: 'test' }, 'Sent — check Telegram and tap a button')} disabled={busy !== null}
                          className={smallBtn} style={smallBtnStyle}>
                          Send test question
                        </button>
                        <button onClick={() => call('morning', 'POST', { action: 'morning' }, 'Good-morning message sent — check Telegram')} disabled={busy !== null}
                          className={smallBtn} style={smallBtnStyle}>
                          Preview good-morning
                        </button>
                      </div>
                      <p className="text-[11px] leading-relaxed text-gray-500">
                        Reply <b className="text-gray-300">haan</b> to open, <b className="text-gray-300">nahi</b> to close, <b className="text-gray-300">status</b> to check. The bot asks again 20 min before closing and every morning around 8 AM.
                      </p>
                    </>
                  )}
                </div>
              </>
            )}
          </div>
        </details>
      )}

      {note && <p className={`mt-3 text-xs ${note.ok ? 'text-green-400' : 'text-red-300'}`}>{note.text}</p>}
    </section>
  );
}

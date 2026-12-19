'use client';

import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { formatCurrency } from '@/lib/utils';
import { PremiumModal, PremiumButton } from '@/components/PortalUI';

interface UpiPaymentModalProps {
  upiLink: string;
  amount: number; // paise
  submitUtrUrl: string;
  onSubmitted: () => void;
  onCancel: () => void;
  title?: string;
  /** Ask for the payment screenshot (+ optional UTR). Off by default — the website uses plain "Confirm Payment". */
  requireScreenshot?: boolean;
}

// Shrinks the photo on the phone before upload: max 1280px, JPEG — a typical
// payment screenshot goes from a few MB to ~150 KB and still reads clearly.
async function compressScreenshot(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Could not open this image'));
      i.src = url;
    });
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not read this image');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// A fresh reference shown under every QR, so each QR looks newly generated.
// Display only: it is not put inside the UPI link and is not stored anywhere.
// No 0/O or 1/I, so it reads cleanly.
function newTxnCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return 'TXN' + Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

// A large, clean QR (with a proper quiet zone) and its txn code, nothing else.
// The on-screen QR is small (240px, thin margin) and many apps fail to read it from a photo.
async function buildQrCard(upiLink: string, txnCode: string): Promise<Blob> {
  const W = 720, H = 780, Q = 640;
  const qr = document.createElement('canvas');
  await QRCode.toCanvas(qr, upiLink, { width: Q, margin: 4, errorCorrectionLevel: 'M' });
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not create the QR image');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(qr, (W - Q) / 2, 30, Q, Q);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#222222';
  ctx.font = '700 40px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.fillText(txnCode, W / 2, 730);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the QR image'))), 'image/png'));
}

const isIOS = () =>
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export default function UpiPaymentModal({
  upiLink,
  amount,
  submitUtrUrl,
  onSubmitted,
  onCancel,
  title = 'Pay via Scan & Confirm',
  requireScreenshot = false,
}: UpiPaymentModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [utr, setUtr] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveHint, setSaveHint] = useState(false);

  const handleScreenshot = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setPreparing(true);
    try {
      setScreenshot(await compressScreenshot(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read this image');
    } finally {
      setPreparing(false);
    }
  };

  const upiId = new URLSearchParams(upiLink.split('?')[1] ?? '').get('pa') ?? '';

  const [txnCode, setTxnCode] = useState('');

  useEffect(() => {
    setTxnCode(newTxnCode());
    QRCode.toDataURL(upiLink, { width: 240, margin: 1 }).then(setQrDataUrl).catch(() => {});
  }, [upiLink]);

  const handleCopyUpiId = async () => {
    try {
      await navigator.clipboard.writeText(upiId);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable — nothing we can do silently.
    }
  };

  // iPhone: the share sheet's "Save Image" puts it in Photos (a download lands in Files).
  // Elsewhere: a normal PNG download; if the browser ignores it (in-app browsers), the hint
  // below tells them to long-press the QR instead.
  const handleSaveQr = async () => {
    setSaving(true);
    setSaveHint(false);
    const code = txnCode || newTxnCode();
    const fileName = `qr-${code}.png`;
    try {
      const blob = await buildQrCard(upiLink, code);
      const file = new File([blob], fileName, { type: 'image/png' });
      if (isIOS() && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'UPI QR Code' });
          return;
        } catch (e) {
          if (e instanceof DOMException && e.name === 'AbortError') return; // they closed the sheet
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setSaveHint(true);
    } catch {
      setSaveHint(true);
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    if (requireScreenshot && !screenshot) {
      setError('Please upload the screenshot of your payment first.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const res = await fetch(submitUtrUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requireScreenshot ? { screenshot, utr: utr.trim() || undefined } : { utr: 'N/A' }),
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Failed to submit');
      }
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PremiumModal title={title} subtitle="Scan with any UPI app" onClose={onCancel} closeDisabled={submitting}>
      <div className="text-center mb-4">
        <p className="text-[11px] uppercase tracking-wider font-semibold text-gray-400">Amount to pay</p>
        <p className="text-4xl font-extrabold text-white">{formatCurrency(amount)}</p>
      </div>

      <div className="flex justify-center mb-4">
        {qrDataUrl ? (
          <div className="p-3 bg-white rounded-2xl" style={{ boxShadow: '0 0 0 4px rgba(245,210,122,0.25), 0 12px 40px rgba(0,0,0,0.4)' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrDataUrl} alt="UPI QR Code" className="w-44 h-44 sm:w-48 sm:h-48" />
            {txnCode && (
              <p className="mt-1.5 text-center text-[11px] font-bold tracking-wider text-gray-800 font-mono">{txnCode}</p>
            )}
          </div>
        ) : (
          <div className="w-44 h-44 sm:w-48 sm:h-48 rounded-2xl flex items-center justify-center text-gray-400 text-sm"
            style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}>
            Loading QR…
          </div>
        )}
      </div>

      {upiId && (
        <div className="flex items-center justify-between gap-2 mb-3 px-3.5 py-2.5 rounded-xl"
          style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)' }}>
          <div className="min-w-0">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-gray-500">UPI ID</p>
            <p className="text-sm font-semibold text-white truncate font-mono">{upiId}</p>
          </div>
          <button type="button" onClick={handleCopyUpiId}
            className="flex-shrink-0 text-xs font-bold rounded-lg px-3 py-1.5 transition-colors"
            style={copied
              ? { color: '#4ade80', border: '1px solid rgba(74,222,128,0.5)' }
              : { color: '#f5d27a', border: '1px solid rgba(245,210,122,0.5)' }}>
            {copied ? '✓ Copied' : 'Copy'}
          </button>
        </div>
      )}

      {qrDataUrl && (
        <div className="mb-4">
          <button type="button" onClick={handleSaveQr} disabled={saving}
            className="block w-full text-center text-sm font-semibold py-2.5 rounded-xl text-gray-200 hover:bg-white/5 transition-colors disabled:opacity-60"
            style={{ border: '1px solid rgba(255,255,255,0.14)' }}>
            {saving ? 'Saving…' : '⬇ Save QR to Gallery'}
          </button>
          {saveHint && (
            <p className="mt-2 text-xs leading-relaxed text-gray-400 text-center">
              Check your Downloads folder. Not in your gallery? Press and hold the QR above and choose
              <span className="font-semibold text-gray-200"> Save image</span>, or copy the UPI ID to pay.
            </p>
          )}
        </div>
      )}

      <div className="rounded-xl px-3.5 py-3 mb-4 text-xs leading-relaxed text-gray-300"
        style={{ background: 'rgba(96,165,250,0.08)', border: '1px solid rgba(96,165,250,0.25)' }}>
        <p className="mb-1"><span className="font-bold text-white">1.</span> Scan the QR or use the UPI ID to pay <span className="font-bold text-white">exactly {formatCurrency(amount)}</span>.</p>
        {requireScreenshot ? (
          <p><span className="font-bold text-white">2.</span> Upload the <span className="font-bold text-white">screenshot</span> of the successful payment, then tap <span className="font-bold text-white">Confirm Payment</span>. We check every payment before activating.</p>
        ) : (
          <p><span className="font-bold text-white">2.</span> Tap <span className="font-bold text-white">Confirm Payment</span> — <span className="font-bold text-amber-300">only after</span> your UPI payment succeeds.</p>
        )}
      </div>

      {requireScreenshot && (
        <div className="mb-4 space-y-3">
          <label className="block cursor-pointer rounded-xl px-3.5 py-3 text-center transition-colors hover:bg-white/5"
            style={{ border: `1px dashed ${screenshot ? 'rgba(74,222,128,0.6)' : 'rgba(245,210,122,0.6)'}` }}>
            <input type="file" accept="image/*" className="hidden" disabled={submitting || preparing}
              onChange={(e) => handleScreenshot(e.target.files?.[0])} />
            {screenshot ? (
              <span className="flex items-center gap-3 text-left">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={screenshot} alt="Payment screenshot" className="w-12 h-16 object-cover rounded-md flex-shrink-0" />
                <span className="text-sm">
                  <span className="block font-semibold text-green-300">✓ Screenshot added</span>
                  <span className="block text-xs text-gray-400">Tap to change</span>
                </span>
              </span>
            ) : (
              <span className="text-sm font-semibold" style={{ color: '#f5d27a' }}>
                {preparing ? 'Preparing…' : '📸 Upload payment screenshot'}
              </span>
            )}
          </label>
          <input type="text" inputMode="numeric" value={utr} maxLength={30}
            onChange={(e) => setUtr(e.target.value)}
            placeholder="UTR / reference number (optional)"
            className="w-full px-3.5 py-2.5 rounded-xl text-sm text-white placeholder-gray-500 outline-none font-mono"
            style={{ background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)' }} />
        </div>
      )}

      {error && <p className="text-sm text-red-300 text-center mb-3">{error}</p>}

      <PremiumButton onClick={handleSubmit} disabled={submitting || preparing || (requireScreenshot && !screenshot)}>
        {submitting ? (requireScreenshot ? 'Checking payment…' : 'Submitting…') : 'Confirm Payment'}
      </PremiumButton>
    </PremiumModal>
  );
}

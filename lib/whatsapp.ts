import crypto from 'crypto';

// WhatsApp Cloud API (Meta). Configure on Vercel:
//   WHATSAPP_TOKEN            permanent System User token
//   WHATSAPP_PHONE_NUMBER_ID  the business number's "Phone number ID"
//   WHATSAPP_APP_SECRET       App → Settings → Basic → App secret (signs webhooks)
//   WHATSAPP_VERIFY_TOKEN     any random text, also typed into the webhook setup
//   WHATSAPP_GRAPH_VERSION    optional, defaults to v23.0
// Missing token / phone id → every send quietly does nothing.

const graphBase = () => `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || 'v23.0'}`;
const token = () => process.env.WHATSAPP_TOKEN || '';
const phoneId = () => process.env.WHATSAPP_PHONE_NUMBER_ID || '';

export function isWhatsAppConfigured(): boolean {
  return Boolean(token() && phoneId());
}

/** Checks Meta's X-Hub-Signature-256 header against the raw request body. */
export function verifyWhatsAppSignature(rawBody: string, header: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(`sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`);
  const given = Buffer.from(header);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

async function sendMessage(to: string, payload: Record<string, unknown>): Promise<boolean> {
  if (!isWhatsAppConfigured()) return false;
  try {
    const res = await fetch(`${graphBase()}/${phoneId()}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...payload }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error('WhatsApp send failed:', res.status, await res.text());
    return res.ok;
  } catch (error) {
    console.error('WhatsApp send error:', error);
    return false;
  }
}

export function sendWhatsAppText(to: string, body: string) {
  return sendMessage(to, { type: 'text', text: { body: body.slice(0, 4096), preview_url: false } });
}

/** Up to 3 tap-to-reply buttons. */
export function sendWhatsAppButtons(to: string, body: string, buttons: { id: string; title: string }[]) {
  return sendMessage(to, {
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: body.slice(0, 1024) },
      action: { buttons: buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })) },
    },
  });
}

/** A "choose one" list of up to 10 rows. */
export function sendWhatsAppList(
  to: string,
  body: string,
  buttonText: string,
  sectionTitle: string,
  rows: { id: string; title: string; description?: string }[],
) {
  return sendMessage(to, {
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: body.slice(0, 1024) },
      action: {
        button: buttonText.slice(0, 20),
        sections: [{
          title: sectionTitle.slice(0, 24),
          rows: rows.slice(0, 10).map((r) => ({
            id: r.id.slice(0, 200),
            title: r.title.slice(0, 24),
            ...(r.description ? { description: r.description.slice(0, 72) } : {}),
          })),
        }],
      },
    },
  });
}

/** Uploads an image to WhatsApp's media store; returns its media id. */
export async function uploadWhatsAppImage(bytes: Uint8Array, mime: 'image/png' | 'image/jpeg'): Promise<string | null> {
  if (!isWhatsAppConfigured()) return null;
  try {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mime);
    form.append('file', new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime }), mime === 'image/png' ? 'qr.png' : 'image.jpg');
    const res = await fetch(`${graphBase()}/${phoneId()}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token()}` },
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json();
    if (!res.ok || !data.id) {
      console.error('WhatsApp media upload failed:', res.status, data);
      return null;
    }
    return data.id as string;
  } catch (error) {
    console.error('WhatsApp media upload error:', error);
    return null;
  }
}

export function sendWhatsAppImage(to: string, mediaId: string, caption: string) {
  return sendMessage(to, { type: 'image', image: { id: mediaId, caption: caption.slice(0, 1024) } });
}

/** Downloads an image the customer sent (two steps: look up the URL, then fetch it with the token). */
export async function downloadWhatsAppMedia(mediaId: string): Promise<{ mime: string; bytes: Buffer } | null> {
  if (!isWhatsAppConfigured()) return null;
  try {
    const meta = await fetch(`${graphBase()}/${mediaId}`, {
      headers: { Authorization: `Bearer ${token()}` },
      signal: AbortSignal.timeout(10_000),
    });
    const info = await meta.json();
    if (!meta.ok || !info.url) return null;
    const file = await fetch(info.url, {
      headers: { Authorization: `Bearer ${token()}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!file.ok) return null;
    return { mime: String(info.mime_type || file.headers.get('content-type') || ''), bytes: Buffer.from(await file.arrayBuffer()) };
  } catch (error) {
    console.error('WhatsApp media download error:', error);
    return null;
  }
}

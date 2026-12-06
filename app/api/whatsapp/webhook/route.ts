import { NextRequest, NextResponse } from 'next/server';
import { verifyWhatsAppSignature } from '@/lib/whatsapp';
import { handleWhatsAppMessage, type InboundMessage } from '@/lib/whatsappBot';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // a screenshot is downloaded and read by AI before replying

// Meta calls GET once when the webhook is set up, to check WHATSAPP_VERIFY_TOKEN.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  if (verifyToken && p.get('hub.mode') === 'subscribe' && p.get('hub.verify_token') === verifyToken) {
    return new NextResponse(p.get('hub.challenge') ?? '', { status: 200, headers: { 'Content-Type': 'text/plain' } });
  }
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}

// Every customer message arrives here, signed with the app secret.
export async function POST(request: NextRequest) {
  const raw = await request.text();
  if (!verifyWhatsAppSignature(raw, request.headers.get('x-hub-signature-256'))) {
    return NextResponse.json({ error: 'Bad signature' }, { status: 401 });
  }

  let body: { entry?: { changes?: { value?: { messages?: InboundMessage[] } }[] }[] };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: true });
  }

  // Delivery/read receipts arrive here too (value.statuses) — ignored.
  const messages = (body.entry ?? []).flatMap((e) => (e.changes ?? []).flatMap((c) => c.value?.messages ?? []));
  for (const message of messages) {
    try {
      await handleWhatsAppMessage(message);
    } catch (error) {
      console.error('WhatsApp bot error:', error);
    }
  }
  // Always 200, or Meta keeps re-sending the same messages.
  return NextResponse.json({ ok: true });
}

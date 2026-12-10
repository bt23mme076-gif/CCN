import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import { requireAdminAuth } from '@/lib/auth';
import { db } from '@/lib/db';
import { paymentProofs, whatsappSessions } from '@/lib/db/schema';
import { desc, isNotNull } from 'drizzle-orm';
import { getOperatorBySubdomain } from '@/lib/db/tenant';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Admin-only check that the WhatsApp recharge bot is wired up end to end:
// env vars, the Meta token + app secret (validated against the Graph API),
// the number's status, the webhook subscription, the AI key, the database
// tables and when the last customer message arrived. Never returns secrets.
//
//   /api/admin/whatsapp/health?waba=<Messaging Account ID>

type Check = { check: string; ok: boolean | null; detail: string };

const REQUIRED_ENV = ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN', 'ANTHROPIC_API_KEY'];

async function graphGet(path: string, params: Record<string, string>) {
  const token = process.env.WHATSAPP_TOKEN ?? '';
  const secret = process.env.WHATSAPP_APP_SECRET;
  const query = new URLSearchParams(params);
  // appsecret_proof makes Meta check the app secret too: a wrong secret → error.
  if (secret) query.set('appsecret_proof', crypto.createHmac('sha256', secret).update(token).digest('hex'));
  const version = process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
  const res = await fetch(`https://graph.facebook.com/${version}/${path}?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

function graphError(data: { error?: { message?: string } }): string {
  const msg = data.error?.message ?? 'Unknown error from Meta';
  if (/appsecret_proof/i.test(msg)) return `${msg} → WHATSAPP_APP_SECRET is wrong (App settings → Basic → App secret).`;
  if (/access token|OAuth|session/i.test(msg)) return `${msg} → WHATSAPP_TOKEN is wrong or expired (generate a new System User token).`;
  if (/does not exist|Unsupported get request/i.test(msg)) return `${msg} → check the ID, and that the token has access to it.`;
  return msg;
}

export async function GET(request: NextRequest) {
  try {
    await requireAdminAuth();
  } catch {
    return NextResponse.json({ error: 'Log in to the admin panel first' }, { status: 401 });
  }

  const checks: Check[] = [];
  const add = (check: string, ok: boolean | null, detail: string) => checks.push({ check, ok, detail });

  // 1. Environment variables (presence only).
  for (const key of REQUIRED_ENV) add(`env ${key}`, Boolean(process.env[key]), process.env[key] ? 'set' : 'MISSING — add it in Vercel and redeploy');

  const hasMeta = Boolean(process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID);

  // 2. Token + app secret + phone number, in one Graph call.
  if (hasMeta) {
    try {
      const { ok, data } = await graphGet(process.env.WHATSAPP_PHONE_NUMBER_ID!, {
        fields: 'display_phone_number,verified_name,name_status,code_verification_status,quality_rating,platform_type',
      });
      if (ok) {
        add('Meta token + app secret', true, 'accepted by Meta');
        add('Phone number', data.platform_type === 'CLOUD_API',
          `${data.display_phone_number} • "${data.verified_name}" • name: ${data.name_status} • platform: ${data.platform_type}` +
          ` • quality: ${data.quality_rating}${data.platform_type === 'CLOUD_API' ? '' : ' → number is not registered on Cloud API'}`);
      } else {
        add('Meta token + app secret', false, graphError(data));
      }
    } catch (error) {
      add('Meta token + app secret', false, `Could not reach Meta: ${(error as Error).message}`);
    }
  }

  // 3. Is our app subscribed to the WhatsApp account's webhooks?
  const waba = request.nextUrl.searchParams.get('waba') || process.env.WHATSAPP_BUSINESS_ACCOUNT_ID;
  if (hasMeta && waba) {
    try {
      const { ok, data } = await graphGet(`${waba}/subscribed_apps`, {});
      if (ok) {
        const apps = (data.data ?? []) as { whatsapp_business_api_data?: { name?: string } }[];
        add('Webhook subscription (Subscribe webhooks)', apps.length > 0,
          apps.length ? `subscribed: ${apps.map((a) => a.whatsapp_business_api_data?.name ?? 'app').join(', ')}` : 'NOT subscribed → turn ON "Subscribe webhooks" in the app\'s WhatsApp setup');
      } else {
        add('Webhook subscription (Subscribe webhooks)', false, graphError(data));
      }
    } catch (error) {
      add('Webhook subscription (Subscribe webhooks)', false, `Could not reach Meta: ${(error as Error).message}`);
    }
  } else if (hasMeta) {
    add('Webhook subscription (Subscribe webhooks)', null, 'add ?waba=<Messaging Account ID> to the URL to check this');
  }

  add('Webhook callback URL to use in Meta', null, `${request.nextUrl.origin}/api/whatsapp/webhook`);

  // Does our own webhook answer Meta's verification with the configured token?
  if (process.env.WHATSAPP_VERIFY_TOKEN) {
    try {
      const challenge = crypto.randomBytes(6).toString('hex');
      const q = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': process.env.WHATSAPP_VERIFY_TOKEN, 'hub.challenge': challenge });
      const res = await fetch(`${request.nextUrl.origin}/api/whatsapp/webhook?${q}`, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
      const body = await res.text();
      add('Webhook verification (what Meta "Verify and save" does)', res.ok && body === challenge,
        res.ok && body === challenge ? 'answers correctly' : `got ${res.status} — redeploy after setting WHATSAPP_VERIFY_TOKEN`);
    } catch (error) {
      add('Webhook verification (what Meta "Verify and save" does)', false, (error as Error).message);
    }
  }

  // 4. AI key for reading screenshots (a model lookup, costs nothing).
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const client = new Anthropic({ timeout: 15_000, maxRetries: 0 });
      const model = await client.models.retrieve('claude-haiku-5-5');
      add('AI key (screenshot reading)', true, `works — ${model.id}`);
    } catch (error) {
      add('AI key (screenshot reading)', false, error instanceof Anthropic.APIError ? `${error.status}: ${error.message}` : (error as Error).message);
    }
  }

  // 5. Database tables the bot needs.
  try {
    await db.select({ id: whatsappSessions.wa_id }).from(whatsappSessions).limit(1);
    add('Table whatsapp_sessions', true, 'exists');
  } catch {
    add('Table whatsapp_sessions', false, 'missing → Super-admin → Run migrations');
  }
  try {
    await db.select({ id: paymentProofs.id }).from(paymentProofs).limit(1);
    add('Table payment_proofs', true, 'exists');
  } catch {
    add('Table payment_proofs', false, 'missing → Super-admin → Run migrations');
  }

  // 6. Operator the bot serves, for numbers not registered on the website.
  const sub = process.env.WHATSAPP_OPERATOR_SUBDOMAIN || process.env.DEFAULT_OPERATOR_SUBDOMAIN || 'ccn';
  const operator = await getOperatorBySubdomain(sub).catch(() => null);
  add('Bot operator', Boolean(operator), operator ? `${operator.name} (${sub})` : `no operator with subdomain "${sub}"`);

  // 7. Have customer messages actually arrived? (proves Meta → webhook → bot works)
  try {
    const [last] = await db.select({ at: whatsappSessions.last_inbound_at }).from(whatsappSessions)
      .where(isNotNull(whatsappSessions.last_inbound_at)).orderBy(desc(whatsappSessions.last_inbound_at)).limit(1);
    add('Last customer message received', last?.at ? true : null,
      last?.at ? new Date(last.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'none yet — send "Hi" to the number after setup');
  } catch {
    // table missing — already reported above
  }

  return NextResponse.json({
    allRequiredOk: checks.every((c) => c.ok !== false),
    checks,
  }, { headers: { 'Cache-Control': 'no-store' } });
}

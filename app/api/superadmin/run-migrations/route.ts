import { NextResponse } from 'next/server';
import { migrationClient } from '@/lib/db/index';
import { cookies } from 'next/headers';
import { verifyToken } from '@/lib/auth';

export const dynamic = 'force-dynamic';

async function authCheck() {
  const cookieStore = await cookies();
  const token = cookieStore.get('super_admin_token')?.value;
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'super_admin') return null;
  return payload;
}

// Runs the pending schema migrations that normally need a server terminal
// (add-upi-reference-column, add-due-amount-paise-column,
// add-deleted-at-columns, fix-admin-username-uniqueness) — all idempotent,
// safe to run more than once. Lets a super admin apply them from the
// dashboard on serverless hosts (Vercel) where there's no shell to run
// `npm run ...` from directly.
export async function POST() {
  if (!await authCheck()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const log: string[] = [];
  try {
    await migrationClient`ALTER TABLE recharges ADD COLUMN IF NOT EXISTS upi_reference TEXT;`;
    log.push('upi_reference column: ok');

    await migrationClient`ALTER TABLE recharges ADD COLUMN IF NOT EXISTS due_amount_paise INTEGER DEFAULT 0;`;
    log.push('due_amount_paise column: ok');

    await migrationClient`ALTER TABLE customers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;`;
    await migrationClient`ALTER TABLE recharges ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP;`;
    log.push('deleted_at columns: ok');

    await migrationClient`ALTER TABLE admins DROP CONSTRAINT IF EXISTS admins_username_key;`;
    await migrationClient`ALTER TABLE admins DROP CONSTRAINT IF EXISTS admins_username_unique;`;
    await migrationClient`
      CREATE UNIQUE INDEX IF NOT EXISTS admins_operator_username_idx
      ON admins (operator_id, username);
    `;
    log.push('admin username uniqueness: scoped to operator');

    const orphaned = await migrationClient`
      SELECT o.id, o.subdomain FROM operators o
      LEFT JOIN admins a ON a.operator_id = o.id
      WHERE a.id IS NULL;
    `;
    for (const row of orphaned) {
      await migrationClient`DELETE FROM operators WHERE id = ${row.id};`;
      log.push(`removed orphaned operator: ${row.subdomain}`);
    }
    if (orphaned.length === 0) log.push('no orphaned operators found');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS app_settings (
        id TEXT PRIMARY KEY DEFAULT 'global',
        payu_enabled BOOLEAN NOT NULL DEFAULT true,
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`
      INSERT INTO app_settings (id, payu_enabled) VALUES ('global', true)
      ON CONFLICT (id) DO NOTHING;
    `;
    log.push('app_settings table: ok');

    await migrationClient`ALTER TABLE customers ADD COLUMN IF NOT EXISTS payment_mode TEXT NOT NULL DEFAULT 'default';`;
    log.push('customers.payment_mode column: ok');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS stream_ad_packages (
        id TEXT PRIMARY KEY,
        operator_id TEXT REFERENCES operators(id),
        ad_type TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        price INTEGER NOT NULL,
        duration_days INTEGER NOT NULL DEFAULT 1,
        is_active BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`
      CREATE TABLE IF NOT EXISTS stream_ad_bookings (
        id TEXT PRIMARY KEY,
        operator_id TEXT REFERENCES operators(id),
        package_id TEXT REFERENCES stream_ad_packages(id) ON DELETE SET NULL,
        ad_type TEXT NOT NULL,
        package_name TEXT NOT NULL,
        duration_days INTEGER NOT NULL,
        amount INTEGER NOT NULL,
        advertiser_name TEXT NOT NULL,
        business_name TEXT,
        phone TEXT NOT NULL,
        banner_data TEXT NOT NULL,
        scroll_text TEXT,
        start_date TIMESTAMP,
        end_date TIMESTAMP,
        notes TEXT,
        admin_note TEXT,
        status TEXT NOT NULL,
        upi_reference TEXT,
        paid_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`CREATE INDEX IF NOT EXISTS stream_ad_bookings_status_idx ON stream_ad_bookings (status);`;
    log.push('stream ad tables: ok');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS recharge_pauses (
        id TEXT PRIMARY KEY,
        operator_id TEXT NOT NULL,
        mso TEXT NOT NULL,
        paused BOOLEAN NOT NULL DEFAULT false,
        message TEXT,
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    log.push('recharge_pauses table: ok');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS autopay_subscriptions (
        id TEXT PRIMARY KEY,
        operator_id TEXT REFERENCES operators(id),
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        connection_id TEXT REFERENCES customer_connections(id) ON DELETE CASCADE,
        plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
        plan_name TEXT NOT NULL,
        amount INTEGER NOT NULL,
        duration_days INTEGER NOT NULL,
        status TEXT NOT NULL,
        mandate_name TEXT NOT NULL,
        mandate_mobile TEXT NOT NULL,
        mandate_months INTEGER NOT NULL,
        qr_data TEXT,
        next_debit_date TIMESTAMP NOT NULL,
        last_debit_at TIMESTAMP,
        created_at TIMESTAMP NOT NULL DEFAULT now(),
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`CREATE INDEX IF NOT EXISTS autopay_customer_id_idx ON autopay_subscriptions (customer_id);`;
    await migrationClient`CREATE INDEX IF NOT EXISTS autopay_status_idx ON autopay_subscriptions (status);`;
    log.push('autopay_subscriptions table: ok');

    await migrationClient`ALTER TABLE admin_push_subscriptions ADD COLUMN IF NOT EXISTS operator_id TEXT REFERENCES operators(id);`;
    log.push('admin_push_subscriptions.operator_id column: ok');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS coupon_settings (
        operator_id TEXT PRIMARY KEY REFERENCES operators(id),
        enabled BOOLEAN NOT NULL DEFAULT false,
        discount_percent INTEGER NOT NULL DEFAULT 5,
        max_discount_paise INTEGER NOT NULL DEFAULT 0,
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`
      CREATE TABLE IF NOT EXISTS coupon_redemptions (
        id TEXT PRIMARY KEY,
        operator_id TEXT REFERENCES operators(id),
        customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
        recharge_id TEXT NOT NULL REFERENCES recharges(id) ON DELETE CASCADE,
        code TEXT NOT NULL,
        discount_percent INTEGER NOT NULL,
        discount_paise INTEGER NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`CREATE INDEX IF NOT EXISTS coupon_redemptions_customer_id_idx ON coupon_redemptions (customer_id);`;
    await migrationClient`CREATE INDEX IF NOT EXISTS coupon_redemptions_operator_id_idx ON coupon_redemptions (operator_id);`;
    log.push('daily coupon tables: ok');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS availability_settings (
        operator_id TEXT PRIMARY KEY REFERENCES operators(id),
        enabled BOOLEAN NOT NULL DEFAULT false,
        message TEXT,
        lease_minutes INTEGER NOT NULL DEFAULT 240,
        available_until TIMESTAMP,
        last_prompt_at TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    log.push('availability_settings table: ok');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS payment_proofs (
        id TEXT PRIMARY KEY,
        recharge_id TEXT NOT NULL UNIQUE REFERENCES recharges(id) ON DELETE CASCADE,
        operator_id TEXT REFERENCES operators(id),
        image_data TEXT NOT NULL,
        utr TEXT,
        typed_utr TEXT,
        read_amount_paise INTEGER,
        read_date TEXT,
        read_status TEXT,
        ai_read BOOLEAN NOT NULL DEFAULT false,
        amount_ok BOOLEAN,
        date_ok BOOLEAN,
        utr_reused BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`CREATE INDEX IF NOT EXISTS payment_proofs_utr_idx ON payment_proofs (utr);`;
    log.push('payment_proofs table: ok');

    await migrationClient`
      CREATE TABLE IF NOT EXISTS whatsapp_sessions (
        wa_id TEXT PRIMARY KEY,
        customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
        connection_id TEXT,
        state TEXT NOT NULL DEFAULT 'idle',
        recharge_id TEXT,
        last_message_id TEXT,
        last_inbound_at TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      );
    `;
    await migrationClient`CREATE INDEX IF NOT EXISTS whatsapp_sessions_customer_id_idx ON whatsapp_sessions (customer_id);`;
    log.push('whatsapp_sessions table: ok');

    return NextResponse.json({ success: true, log });
  } catch (error) {
    console.error('Run migrations error:', error);
    return NextResponse.json({ error: (error as Error).message, log }, { status: 500 });
  }
}

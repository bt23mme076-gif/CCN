import 'dotenv/config';
import { migrationClient } from '../../lib/db/index';

// Daily TV-channel coupon: per-operator settings + one row per order it was used on.
// Same SQL as the super-admin "Run migrations" button; safe to run more than once.
async function main() {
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
  console.log('coupon tables: ok');
  await migrationClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

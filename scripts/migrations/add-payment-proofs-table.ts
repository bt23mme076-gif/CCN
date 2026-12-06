import 'dotenv/config';
import { migrationClient } from '../../lib/db/index';

// UPI payment screenshots + what was read off them + the fraud checks.
// Same SQL as the super-admin "Run migrations" button; safe to run more than once.
async function main() {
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
  console.log('payment_proofs: ok');
  await migrationClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

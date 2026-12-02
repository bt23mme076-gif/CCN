import 'dotenv/config';
import { migrationClient } from '../../lib/db/index';

// Telegram availability switch: online recharge stays open only while the
// admin has confirmed they're around. Same SQL as the super-admin
// "Run migrations" button; safe to run more than once.
async function main() {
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
  console.log('availability_settings: ok');
  await migrationClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

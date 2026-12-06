import 'dotenv/config';
import { migrationClient } from '../../lib/db/index';

// WhatsApp recharge bot: one row per customer chat, holding where they are in
// the conversation. Same SQL as the super-admin "Run migrations" button.
async function main() {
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
  console.log('whatsapp_sessions: ok');
  await migrationClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

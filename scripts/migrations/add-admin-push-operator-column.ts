import 'dotenv/config';
import { migrationClient } from '../../lib/db/index';

// Tags each admin push subscription with its operator so payment alerts only
// reach that operator's admins. Existing rows stay NULL until the admin panel
// is next opened on that device (it re-subscribes and sets the operator).
async function main() {
  await migrationClient`ALTER TABLE admin_push_subscriptions ADD COLUMN IF NOT EXISTS operator_id TEXT REFERENCES operators(id);`;
  console.log('admin_push_subscriptions.operator_id: ok');
  await migrationClient.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

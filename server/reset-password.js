// Forgot the password? Run: docker compose exec porchlight node server/reset-password.js "Name" "new password"
// then: docker compose restart
// The running app keeps its settings in memory, so this leaves a note that it picks up when it next starts.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Accounts } from './accounts.js';
import { Store } from './store.js';

const [name, password] = process.argv.slice(2);
const dir = process.env.DATA_DIR ?? './data';
const accounts = new Accounts(new Store(dir));
const user = accounts.users.find((u) => u.name.toLowerCase() === name?.toLowerCase());
if (!user || !password) {
  console.log(`Usage: node server/reset-password.js "Name" "new password"\nPeople in this home: ${accounts.users.map((u) => u.name).join(', ') || 'nobody yet'}`);
  process.exit(1);
}
try {
  writeFileSync(join(dir, 'password-reset.json'), JSON.stringify({ id: user.id, password: await accounts.hash(password) }), { mode: 0o600 });
} catch (e) {
  console.log(e.message);
  process.exit(1);
}
console.log(`Almost done. Restart Porchlight (docker compose restart), then sign in as ${user.name} with the new password.`);

// Admin commands: node dist/cli.js <command> [args]
import { db, migrate } from './db.js';
import { runBackup } from './backup.js';
import { makeResetCode } from './routes/admin.js';

migrate();
const [cmd, arg] = process.argv.slice(2);
const user = () => {
  const u = db.prepare('SELECT id, username FROM users WHERE username = ?').get(arg) as { id: number; username: string } | undefined;
  if (!u) { console.error(`No user "${arg}"`); process.exit(1); }
  return u;
};

switch (cmd) {
  case 'make-super-admin': {
    const u = user();
    db.prepare('UPDATE users SET is_super_admin = 1 WHERE id = ?').run(u.id);
    console.log(`${u.username} is now a super admin`);
    break;
  }
  case 'reset-code': {
    const u = user();
    console.log(`Reset code for ${u.username} (valid 24h): ${makeResetCode(u.id, u.id)}`);
    break;
  }
  case 'backup-now':
    console.log('Wrote', await runBackup('manual'));
    break;
  default:
    console.log('Commands: make-super-admin <username> | reset-code <username> | backup-now');
}

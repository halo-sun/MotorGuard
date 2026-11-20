/**
 * MotorGuard — set a user's password
 *
 * Usage: npm run admin:password -w backend -- admin Admin@123
 *
 * Updates the existing account in place (no database reset, no data loss).
 * Refuses to run when NODE_ENV=production unless ALLOW_PROD_PASSWORD_RESET=1.
 */
import '../src/config/load-env';
import { initStore, closeStore, get, run } from '../src/database/query';
import { hashPassword } from '../src/auth/password';

const [username, password] = process.argv.slice(2);

if (!username || !password) {
  console.error('Usage: npm run admin:password -w backend -- <username> <password>');
  process.exit(1);
}
if (password.length < 8) {
  console.error('Password must be at least 8 characters.');
  process.exit(1);
}
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PROD_PASSWORD_RESET !== '1') {
  console.error('Refusing to reset a password in production. Set ALLOW_PROD_PASSWORD_RESET=1 to override.');
  process.exit(1);
}

initStore(process.env.DATABASE_PATH || './data/motorguard.db');
try {
  const existing = get<{ id: string }>('SELECT id FROM users WHERE username = ?', [username]);
  if (!existing) {
    console.error(`User '${username}' does not exist.`);
    process.exit(1);
  }
  run('UPDATE users SET password_hash = ? WHERE id = ?', [hashPassword(password), existing.id]);
  console.log(`Password updated for '${username}'.`);
} finally {
  closeStore();
}

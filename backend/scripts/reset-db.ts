/**
 * MotorGuard — reset local database
 *
 * Usage: npm run db:reset -w backend
 *
 * Deletes the local SQLite database file so the next boot re-runs schema
 * creation and first-boot bootstrap. Refuses to run when NODE_ENV=production.
 */
import '../src/config/load-env';
import path from 'node:path';
import fs from 'node:fs';

const rawPath = process.env.DATABASE_PATH || './data/motorguard.db';
const target = path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath);

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to reset the database in production.');
  process.exit(1);
}

let removed = 0;
for (const file of [target, target + '-wal', target + '-shm']) {
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
    console.log('Deleted ' + file);
    removed += 1;
  }
}

if (removed === 0) {
  console.log('No database found at ' + target + '. Nothing to reset.');
} else {
  console.log('Database reset complete. Restart the backend to reinitialize.');
}

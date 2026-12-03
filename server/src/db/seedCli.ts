import { mkdirSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import Database from 'better-sqlite3';
import { loadConfig, REPO_ROOT } from '../config/env';
import { seedDatabase } from './seed';

const config = loadConfig();
mkdirSync(dirname(config.dbPath), { recursive: true });

// Re-seed in place (schema.sql drops and recreates the tables) rather than deleting the file:
// on Windows the file cannot be removed while a running API holds it open.
const db = new Database(config.dbPath, { timeout: 5_000 });
try {
  const summary = seedDatabase(db);
  db.exec('VACUUM');
  console.log(`Seeded ${relative(REPO_ROOT, config.dbPath)}:`, summary);
} catch (err) {
  const code = (err as { code?: string }).code;
  if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED') {
    console.error('The database is busy. Stop the API (npm run dev) and run npm run db:seed again.');
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  db.close();
}

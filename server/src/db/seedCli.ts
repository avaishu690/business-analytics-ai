import { mkdirSync, rmSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import Database from 'better-sqlite3';
import { loadConfig, REPO_ROOT } from '../config/env';
import { seedDatabase } from './seed';

const config = loadConfig();
mkdirSync(dirname(config.dbPath), { recursive: true });
for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${config.dbPath}${suffix}`, { force: true });

const db = new Database(config.dbPath);
try {
  const summary = seedDatabase(db);
  console.log(`Seeded ${relative(REPO_ROOT, config.dbPath)}:`, summary);
} finally {
  db.close();
}

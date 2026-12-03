import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { DATE_WINDOW, SEED_COUNTS, seedDatabase } from './seed';

function seeded() {
  const db = new Database(':memory:');
  seedDatabase(db);
  return db;
}

const count = (db: Database.Database, table: string) =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

describe('seedDatabase', () => {
  it('creates the expected number of rows', () => {
    const db = seeded();
    expect(count(db, 'branches')).toBe(SEED_COUNTS.branches);
    expect(count(db, 'customers')).toBe(SEED_COUNTS.customers);
    expect(count(db, 'onboarding_applications')).toBe(SEED_COUNTS.applications);
    expect(count(db, 'transactions')).toBe(SEED_COUNTS.transactions);
  });

  it('is deterministic for the same seed', () => {
    const sample = (db: Database.Database) =>
      db.prepare('SELECT * FROM transactions ORDER BY id LIMIT 20').all();
    expect(sample(seeded())).toEqual(sample(seeded()));
  });

  it('keeps every date inside the reporting window', () => {
    const db = seeded();
    const range = db
      .prepare(
        `SELECT MIN(d) AS min, MAX(d) AS max FROM (
           SELECT submitted_at AS d FROM onboarding_applications
           UNION ALL SELECT txn_date FROM transactions
           UNION ALL SELECT created_at FROM customers)`,
      )
      .get() as { min: string; max: string };
    expect(range.min >= DATE_WINDOW.start).toBe(true);
    expect(range.max <= DATE_WINDOW.end).toBe(true);
  });

  it('gives each branch a different rejection rate', () => {
    const rates = seeded()
      .prepare(
        `SELECT branch_id, ROUND(AVG(status = 'REJECTED'), 4) AS rate
         FROM onboarding_applications WHERE status <> 'PENDING' GROUP BY branch_id`,
      )
      .all() as { rate: number }[];
    expect(new Set(rates.map((r) => r.rate)).size).toBe(SEED_COUNTS.branches);
  });
});

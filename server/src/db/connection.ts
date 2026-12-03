import Database from 'better-sqlite3';

/**
 * Opens the analytics database for the API. The connection is read-only at the driver level and
 * `query_only` is enabled as a second guard, so no statement can modify data.
 */
export function openReadonlyDatabase(path: string): Database.Database {
  let db: Database.Database;
  try {
    db = new Database(path, { readonly: true, fileMustExist: true });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot open database at ${path} (${reason}). Run "npm run db:seed" first.`);
  }
  db.pragma('query_only = ON');
  return db;
}

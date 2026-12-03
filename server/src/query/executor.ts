import type { DataRow } from '@cda/shared';
import type Database from 'better-sqlite3';
import { AppError } from '../errors/AppError';
import type { CompiledQuery } from './sqlCompiler';

export interface ExecutionResult {
  rows: DataRow[];
  truncated: boolean;
}

/**
 * Runs a compiled query. Refuses anything that is not a single read-only SELECT, even though the
 * compiler only produces SELECTs and the connection itself is read-only.
 */
export function executeQuery(db: Database.Database, query: CompiledQuery, limit: number): ExecutionResult {
  if (!/^\s*SELECT\s/i.test(query.sql)) {
    throw new AppError('QUERY_FAILED', 'Only read-only SELECT queries can be executed.');
  }

  let statement: Database.Statement;
  try {
    statement = db.prepare(query.sql);
  } catch (err) {
    throw new AppError('QUERY_FAILED', 'The query could not be prepared.', { cause: err });
  }
  if (!statement.reader) {
    throw new AppError('QUERY_FAILED', 'Only read-only SELECT queries can be executed.');
  }

  let rows: DataRow[];
  try {
    rows = statement.all(...query.params) as DataRow[];
  } catch (err) {
    throw new AppError('QUERY_FAILED', 'The query failed to run.', { cause: err });
  }

  const truncated = rows.length > limit;
  return { rows: truncated ? rows.slice(0, limit) : rows, truncated };
}

import Database from 'better-sqlite3';
import { beforeAll, describe, expect, it } from 'vitest';
import { CATALOG } from '../catalog/semanticCatalog';
import { AppError } from '../errors/AppError';
import { seedDatabase } from '../db/seed';
import { executeQuery } from './executor';
import { validatePlan } from './planValidator';
import { compilePlan, type CompiledQuery } from './sqlCompiler';

const MAX_ROWS = 500;
const compile = (plan: unknown) => compilePlan(validatePlan(plan, MAX_ROWS));

let db: Database.Database;
beforeAll(() => {
  db = new Database(':memory:');
  seedDatabase(db);
});

describe('compilePlan', () => {
  it('parameterises IN filters and the LIMIT', () => {
    const query = compile({
      dataset: 'onboarding',
      metrics: ['application_count'],
      dimensions: ['segment'],
      filters: [{ field: 'segment', op: 'in', value: ['retail', 'sme'] }],
      limit: 10,
    });
    expect(query.sql).toContain('WHERE a.segment IN (?, ?)');
    expect(query.sql).toMatch(/LIMIT \?$/);
    expect(query.params).toEqual(['RETAIL', 'SME', 10]);
  });

  it('adds joins in dependency order (customer before branch)', () => {
    const query = compile({ dataset: 'transactions', metrics: ['total_value'], dimensions: ['region'] });
    const customerJoin = query.sql.indexOf('JOIN customers c');
    const branchJoin = query.sql.indexOf('JOIN branches b');
    expect(customerJoin).toBeGreaterThan(-1);
    expect(branchJoin).toBeGreaterThan(customerJoin);
  });

  it('only adds joins that are needed', () => {
    const query = compile({ dataset: 'transactions', metrics: ['total_value'], dimensions: ['channel'] });
    expect(query.sql).not.toContain('JOIN');
  });

  it('never interpolates filter values into the SQL text', () => {
    const query = compile({
      dataset: 'transactions',
      metrics: ['total_value'],
      dimensions: ['customer'],
      filters: [
        { field: 'customer', op: 'eq', value: "O'Brien Traders" },
        { field: 'date', op: 'gte', value: '2026-01-01' },
      ],
    });
    expect(query.sql).not.toContain('Brien');
    expect(query.sql).not.toContain('2026-01-01');
    expect(query.params).toEqual(["O'Brien Traders", '2026-01-01', MAX_ROWS + 1]);
  });

  it('orders time series ascending by default', () => {
    const query = compile({ dataset: 'onboarding', metrics: ['application_count'], dimensions: ['month', 'segment'] });
    expect(query.sql).toContain('GROUP BY strftime(\'%Y-%m\', a.submitted_at), a.segment');
    expect(query.sql).toContain('ORDER BY "month" ASC, "segment" ASC');
  });

  it('orders categorical results by the first metric descending by default', () => {
    const query = compile({ dataset: 'onboarding', metrics: ['rejection_rate'], dimensions: ['branch'] });
    expect(query.sql).toContain('ORDER BY "rejection_rate" DESC, "branch" ASC');
  });

  it('uses the exact limit when the planner asked for one', () => {
    const query = compile({ dataset: 'transactions', metrics: ['total_value'], dimensions: ['customer'], limit: 5 });
    expect(query.fetchLimit).toBe(5);
    expect(query.params.at(-1)).toBe(5);
  });

  it('produces valid SQL for every metric and groupable dimension in the catalog', () => {
    for (const dataset of Object.values(CATALOG)) {
      for (const [dimensionId, dimension] of Object.entries(dataset.dimensions)) {
        if (!dimension.groupable) continue;
        const query = compile({ dataset: dataset.id, metrics: Object.keys(dataset.metrics).slice(0, 3), dimensions: [dimensionId] });
        expect(() => db.prepare(query.sql).all(...query.params)).not.toThrow();
      }
    }
  });
});

describe('executeQuery', () => {
  it('flags truncation when more rows exist than the limit', () => {
    const query = compilePlan(validatePlan({ dataset: 'transactions', metrics: ['total_value'], dimensions: ['date'] }, 10));
    const result = executeQuery(db, query, 10);
    expect(result.rows).toHaveLength(10);
    expect(result.truncated).toBe(true);
  });

  it('refuses statements that are not read-only SELECTs', () => {
    const malicious: CompiledQuery = { sql: 'DELETE FROM customers', params: [], columns: [], fetchLimit: 1 };
    expect(() => executeQuery(db, malicious, 1)).toThrow(AppError);
    const sneaky: CompiledQuery = {
      sql: 'SELECT 1; DROP TABLE customers',
      params: [],
      columns: [],
      fetchLimit: 1,
    };
    expect(() => executeQuery(db, sneaky, 1)).toThrow(AppError);
    expect((db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n).toBe(240);
  });
});

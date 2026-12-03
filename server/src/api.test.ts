import type { ApiFailure, ApiSuccess, ChatResult, DatasetsResponse } from '@cda/shared';
import Database from 'better-sqlite3';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MockPlanner } from './ai/mockPlanner';
import type { QueryPlanner } from './ai/types';
import { createApp } from './app';
import type { AppConfig } from './config/env';
import { seedDatabase } from './db/seed';

const config: AppConfig = {
  port: 0,
  clientOrigin: 'http://localhost:5173',
  dbPath: ':memory:',
  aiProvider: 'mock',
  maxRows: 500,
  rateLimitPerMin: 1000,
};

let db: Database.Database;
beforeAll(() => {
  db = new Database(':memory:');
  seedDatabase(db);
});

const appWith = (planner: QueryPlanner = new MockPlanner()) => createApp({ db, planner, config });
const ask = (question: unknown, planner?: QueryPlanner) =>
  request(appWith(planner)).post('/api/chat').send({ question });

const customerCount = () => (db.prepare('SELECT COUNT(*) AS n FROM customers').get() as { n: number }).n;

describe('POST /api/chat', () => {
  it('returns the top 5 customers by transaction value, matching a direct SQL query', async () => {
    const res = await ask('Show the top five customers by transaction value');
    expect(res.status).toBe(200);
    const body = res.body as ApiSuccess<ChatResult>;
    expect(body.success).toBe(true);
    expect(body.meta.requestId).toBe(res.headers['x-request-id']);
    expect(body.data.visualization).toBe('bar');
    expect(body.data.planner).toBe('mock');
    expect(body.data.rows).toHaveLength(5);

    const values = body.data.rows.map((r) => r.total_value as number);
    expect(values).toEqual([...values].sort((a, b) => b - a));

    const expected = db
      .prepare(
        `SELECT c.name AS customer, ROUND(SUM(t.amount), 2) AS total_value
         FROM transactions t JOIN customers c ON c.id = t.customer_id
         GROUP BY c.name ORDER BY total_value DESC LIMIT 5`,
      )
      .all();
    expect(body.data.rows).toEqual(expected);
    expect(body.data.answer).toMatch(/^Top 5 by total transaction value: /);
    expect(body.data.query.params).toEqual([5]);
  });

  it('answers a KPI question', async () => {
    const res = await ask('What is the overall approval rate?');
    expect(res.status).toBe(200);
    const data = (res.body as ApiSuccess<ChatResult>).data;
    expect(data.visualization).toBe('kpi');
    expect(data.kpis).toHaveLength(1);
    expect(data.kpis?.[0]).toMatchObject({ key: 'approval_rate', format: 'percent' });
    expect(data.answer).toMatch(/^Approval rate is \d+\.\d{2}%\.$/);
  });

  it('answers the other brief questions', async () => {
    const monthly = (await ask('Show monthly onboarding applications by customer segment')).body as ApiSuccess<ChatResult>;
    expect(monthly.data.visualization).toBe('line');
    expect(monthly.data.chart?.series.map((s) => s.label).sort()).toEqual(['CORPORATE', 'RETAIL', 'SME']);
    expect(monthly.data.chart?.data).toHaveLength(12);

    const branches = (await ask('Which branches have the highest rejection rate?')).body as ApiSuccess<ChatResult>;
    expect(branches.data.rows).toHaveLength(8);
    expect(branches.data.answer).toMatch(/ranks highest for rejection rate at \d+\.\d{2}%/);

    const compare = (await ask('Compare retail and SME onboarding volumes')).body as ApiSuccess<ChatResult>;
    expect(compare.data.rows.map((r) => r.segment)).toEqual(['RETAIL', 'SME']);
    expect(compare.data.query.params).toEqual(['RETAIL', 'SME', 501]);
  });

  it('rejects an empty question with 400', async () => {
    const res = await ask('   ');
    expect(res.status).toBe(400);
    const body = res.body as ApiFailure;
    expect(body).toMatchObject({ success: false, error: { code: 'VALIDATION_ERROR' } });
    expect(body.error.details?.join()).toMatch(/at least 3 characters/);
    expect(body.meta.requestId).toBeTruthy();
  });

  it('rejects malformed JSON and unexpected fields with 400', async () => {
    const malformed = await request(appWith())
      .post('/api/chat')
      .set('Content-Type', 'application/json')
      .send('{"question": "oops"');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');

    const extra = await request(appWith()).post('/api/chat').send({ question: 'Customers by region', sql: 'DROP TABLE x' });
    expect(extra.status).toBe(400);
    expect((extra.body as ApiFailure).error.details?.join()).toMatch(/sql/);
  });

  it('rejects oversized bodies with 413', async () => {
    const res = await request(appWith()).post('/api/chat').send({ question: 'x'.repeat(20_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('returns 422 with suggestions for off-topic questions', async () => {
    const res = await ask('What is the weather in Mumbai today?');
    expect(res.status).toBe(422);
    const body = res.body as ApiFailure;
    expect(body.error.code).toBe('UNSUPPORTED_QUESTION');
    expect(body.error.suggestions).toContain('Which branches have the highest rejection rate?');
  });

  it('returns 422 INVALID_PLAN for a malicious planner and leaves the data intact', async () => {
    const before = customerCount();
    const malicious: QueryPlanner = {
      name: 'evil',
      plan: async () => ({
        kind: 'plan',
        plan: {
          dataset: 'customers',
          metrics: ['customer_count'],
          dimensions: ['segment'],
          filters: [{ field: 'segment', op: 'eq', value: "RETAIL'; DROP TABLE customers; --" }],
          sql: 'DROP TABLE customers',
        },
      }),
    };
    const res = await ask('Customers by segment', malicious);
    expect(res.status).toBe(422);
    const body = res.body as ApiFailure;
    expect(body.error.code).toBe('INVALID_PLAN');
    expect(body.error.details?.length).toBeGreaterThan(0);
    expect(customerCount()).toBe(before);
  });

  it('returns 502 without leaking internals when the planner crashes', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const crashing: QueryPlanner = {
      name: 'crashing',
      plan: async () => {
        throw new Error('secret connection string at /srv/internal/planner.ts:42');
      },
    };
    const res = await ask('Customers by region', crashing);
    errorSpy.mockRestore();
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('AI_PROVIDER_ERROR');
    const raw = JSON.stringify(res.body);
    expect(raw).not.toMatch(/secret|internal|planner\.ts|stack/i);
  });
});

describe('other routes', () => {
  it('GET /api/datasets lists datasets, example questions and the planner', async () => {
    const res = await request(appWith()).get('/api/datasets');
    expect(res.status).toBe(200);
    const data = (res.body as ApiSuccess<DatasetsResponse>).data;
    expect(data.datasets.map((d) => d.id)).toEqual(['onboarding', 'transactions', 'customers', 'branches']);
    expect(data.exampleQuestions.length).toBeGreaterThanOrEqual(4);
    expect(data.planner).toBe('mock');
  });

  it('GET /api/health checks the database', async () => {
    const res = await request(appWith()).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ status: 'ok', database: 'ok', planner: 'mock' });
  });

  it('returns a 404 envelope for unknown routes and sets security headers', async () => {
    const res = await request(appWith()).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('rate-limits /api with a RATE_LIMITED envelope', async () => {
    const app = createApp({ db, planner: new MockPlanner(), config: { ...config, rateLimitPerMin: 2 } });
    await request(app).get('/api/datasets');
    await request(app).get('/api/datasets');
    const res = await request(app).get('/api/datasets');
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

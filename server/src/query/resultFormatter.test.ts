import type { DataRow } from '@cda/shared';
import { describe, expect, it } from 'vitest';
import { formatResult } from './resultFormatter';
import { validatePlan } from './planValidator';
import { compilePlan } from './sqlCompiler';

function format(plan: unknown, rows: DataRow[], notice?: string) {
  const validated = validatePlan(plan, 500);
  return formatResult({
    question: 'q',
    plan: validated,
    query: compilePlan(validated),
    rows,
    truncated: false,
    planner: 'mock',
    notice,
  });
}

describe('formatResult', () => {
  it('returns a KPI when there are no dimensions', () => {
    const result = format({ dataset: 'onboarding', metrics: ['approval_rate'] }, [{ approval_rate: 71.234 }]);
    expect(result.visualization).toBe('kpi');
    expect(result.kpis).toEqual([{ key: 'approval_rate', label: 'Approval rate', value: 71.234, format: 'percent' }]);
    expect(result.answer).toBe('Approval rate is 71.23%.');
  });

  it('ranks categories for a bar chart', () => {
    const result = format({ dataset: 'onboarding', metrics: ['rejection_rate'], dimensions: ['branch'] }, [
      { branch: 'Jaipur MI Road', rejection_rate: 34.97 },
      { branch: 'Kolkata Park Street', rejection_rate: 31.2 },
      { branch: 'Delhi Connaught Place', rejection_rate: 29.5 },
    ]);
    expect(result.visualization).toBe('bar');
    expect(result.answer).toBe(
      'Jaipur MI Road ranks highest for rejection rate at 34.97%, followed by Kolkata Park Street (31.20%) and Delhi Connaught Place (29.50%).',
    );
  });

  it('describes a top-N list and appends active filters', () => {
    const result = format(
      {
        dataset: 'transactions',
        metrics: ['total_value'],
        dimensions: ['customer'],
        filters: [{ field: 'segment', op: 'eq', value: 'SME' }],
        limit: 2,
      },
      [
        { customer: 'A', total_value: 2000 },
        { customer: 'B', total_value: 1000 },
      ],
    );
    expect(result.answer).toBe(
      'Top 2 by total transaction value: A (₹2,000) and B (₹1,000) (filtered by Customer segment = SME).',
    );
  });

  it('pivots two dimensions into s0..sN series on a line chart', () => {
    const result = format({ dataset: 'onboarding', metrics: ['application_count'], dimensions: ['month', 'segment'] }, [
      { month: '2026-01', segment: 'RETAIL', application_count: 50 },
      { month: '2026-01', segment: 'SME', application_count: 20 },
      { month: '2026-02', segment: 'RETAIL', application_count: 60 },
    ]);
    expect(result.visualization).toBe('line');
    expect(result.chart?.series).toEqual([
      { key: 's0', label: 'RETAIL' },
      { key: 's1', label: 'SME' },
    ]);
    expect(result.chart?.data).toEqual([
      { month: '2026-01', s0: 50, s1: 20 },
      { month: '2026-02', s0: 60 },
    ]);
    expect(result.answer).toContain('RETAIL leads overall with 110');
  });

  it('passes through the fallback notice and handles empty results', () => {
    const result = format({ dataset: 'customers', metrics: ['customer_count'], dimensions: ['city'] }, [], 'fallback used');
    expect(result.visualization).toBe('text');
    expect(result.answer).toBe('No matching data found.');
    expect(result.notice).toBe('fallback used');
  });
});

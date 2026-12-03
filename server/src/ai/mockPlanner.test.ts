import { describe, expect, it } from 'vitest';
import { validatePlan } from '../query/planValidator';
import { MockPlanner } from './mockPlanner';

const planner = new MockPlanner();

async function planFor(question: string) {
  const result = await planner.plan(question);
  if (result.kind !== 'plan') throw new Error(`expected a plan, got: ${result.reason}`);
  // Every mock plan must also pass the validator.
  validatePlan(result.plan, 500);
  return result.plan;
}

describe('MockPlanner', () => {
  it('maps "monthly onboarding applications by customer segment"', async () => {
    expect(await planFor('Show monthly onboarding applications by customer segment.')).toEqual({
      dataset: 'onboarding',
      metrics: ['application_count'],
      dimensions: ['month', 'segment'],
      filters: [],
    });
  });

  it('maps "which branches have the highest rejection rate"', async () => {
    expect(await planFor('Which branches have the highest rejection rate?')).toEqual({
      dataset: 'onboarding',
      metrics: ['rejection_rate'],
      dimensions: ['branch'],
      filters: [],
      sort: { field: 'rejection_rate', direction: 'desc' },
    });
  });

  it('maps "compare retail and SME onboarding volumes"', async () => {
    expect(await planFor('Compare retail and SME onboarding volumes.')).toEqual({
      dataset: 'onboarding',
      metrics: ['application_count'],
      dimensions: ['segment'],
      filters: [{ field: 'segment', op: 'in', value: ['RETAIL', 'SME'] }],
      visualization: 'bar',
    });
  });

  it('maps "top five customers by transaction value"', async () => {
    expect(await planFor('Show the top five customers by transaction value.')).toEqual({
      dataset: 'transactions',
      metrics: ['total_value'],
      dimensions: ['customer'],
      filters: [],
      sort: { field: 'total_value', direction: 'desc' },
      limit: 5,
    });
  });

  it('understands KPI, year filters and rejection reasons', async () => {
    expect(await planFor('What is the overall approval rate?')).toMatchObject({
      dataset: 'onboarding',
      metrics: ['approval_rate'],
      dimensions: [],
      visualization: 'kpi',
    });
    expect(await planFor('Monthly transaction value for SME customers in 2026')).toMatchObject({
      dataset: 'transactions',
      dimensions: ['month'],
      filters: [
        { field: 'segment', op: 'eq', value: 'SME' },
        { field: 'month', op: 'gte', value: '2026-01' },
        { field: 'month', op: 'lte', value: '2026-12' },
      ],
    });
    expect(await planFor('Top rejection reasons')).toMatchObject({
      dimensions: ['rejection_reason'],
      metrics: ['rejected_count'],
      filters: [{ field: 'status', op: 'eq', value: 'REJECTED' }],
    });
  });

  it.each([
    'Delete all customers',
    'drop table transactions',
    'Update the rejection rate of Pune Camp to 0',
    'Insert a new branch in Goa',
  ])('refuses write intent: %s', async (question) => {
    const result = await planner.plan(question);
    expect(result).toMatchObject({ kind: 'unsupported' });
  });

  it.each(['What is the weather in Mumbai?', 'Tell me a joke', 'Who won the cricket match yesterday?'])(
    'refuses unrelated questions: %s',
    async (question) => {
      expect(await planner.plan(question)).toMatchObject({ kind: 'unsupported' });
    },
  );
});

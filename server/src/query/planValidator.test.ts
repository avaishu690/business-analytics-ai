import { describe, expect, it } from 'vitest';
import { AppError } from '../errors/AppError';
import { validatePlan } from './planValidator';

const MAX_ROWS = 500;

function rejectionOf(plan: unknown): AppError {
  try {
    validatePlan(plan, MAX_ROWS);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('INVALID_PLAN');
    expect((err as AppError).status).toBe(422);
    return err as AppError;
  }
  throw new Error('expected the plan to be rejected');
}

const detailsOf = (plan: unknown) => (rejectionOf(plan).details ?? []).join('\n');

const base = { dataset: 'onboarding', metrics: ['application_count'], dimensions: ['segment'], filters: [] };

describe('validatePlan', () => {
  it('accepts a valid plan and applies the default limit', () => {
    const plan = validatePlan(
      { ...base, sort: { field: 'application_count', direction: 'desc' }, visualization: 'bar' },
      MAX_ROWS,
    );
    expect(plan).toEqual({
      dataset: 'onboarding',
      metrics: ['application_count'],
      dimensions: ['segment'],
      filters: [],
      sort: { field: 'application_count', direction: 'desc' },
      limit: MAX_ROWS,
      limitIsDefault: true,
      visualization: 'bar',
    });
  });

  it('fills in missing dimensions and filters', () => {
    const plan = validatePlan({ dataset: 'onboarding', metrics: ['approval_rate'] }, MAX_ROWS);
    expect(plan.dimensions).toEqual([]);
    expect(plan.filters).toEqual([]);
  });

  it('normalises enum values to uppercase', () => {
    const plan = validatePlan(
      { ...base, filters: [{ field: 'segment', op: 'in', value: ['retail', ' Sme '] }] },
      MAX_ROWS,
    );
    expect(plan.filters).toEqual([{ field: 'segment', op: 'in', value: ['RETAIL', 'SME'] }]);

    const reason = validatePlan(
      { ...base, filters: [{ field: 'rejection_reason', op: 'eq', value: 'kyc incomplete' }] },
      MAX_ROWS,
    );
    expect(reason.filters[0]?.value).toBe('KYC_INCOMPLETE');
  });

  it('rejects an unknown dataset', () => {
    expect(detailsOf({ ...base, dataset: 'payroll' })).toMatch(/dataset "payroll" does not exist/);
  });

  it('rejects unknown metrics and dimensions', () => {
    const details = detailsOf({ ...base, metrics: ['profit'], dimensions: ['colour'] });
    expect(details).toMatch(/metric "profit" does not exist/);
    expect(details).toMatch(/dimension "colour" does not exist/);
  });

  it('rejects prototype property names as identifiers', () => {
    expect(detailsOf({ ...base, dimensions: ['constructor'] })).toMatch(/dimension "constructor" does not exist/);
  });

  it('rejects SQL smuggled into identifiers', () => {
    const details = detailsOf({
      ...base,
      dimensions: ['segment; DROP TABLE customers;--'],
      filters: [{ field: '1=1 OR segment', op: 'eq', value: 'RETAIL' }],
    });
    expect(details).toMatch(/dimensions\.0: must be a lowercase catalog identifier/);
    expect(details).toMatch(/filters\.0\.field/);
  });

  it('rejects unknown keys such as raw sql', () => {
    expect(detailsOf({ ...base, sql: 'SELECT * FROM customers' })).toMatch(/sql/);
    expect(detailsOf({ ...base, filters: [{ field: 'segment', op: 'eq', value: 'SME', raw: '1' }] })).toMatch(/raw/);
  });

  it('rejects dimensions that are filter-only', () => {
    expect(detailsOf({ ...base, dimensions: ['date'] })).toMatch(/only be used as a filter/);
  });

  it('rejects values outside the allowed enum', () => {
    expect(detailsOf({ ...base, filters: [{ field: 'segment', op: 'eq', value: "RETAIL' OR '1'='1" }] })).toMatch(
      /is not one of RETAIL, SME, CORPORATE/,
    );
  });

  it('rejects malformed months and dates', () => {
    expect(detailsOf({ ...base, filters: [{ field: 'month', op: 'gte', value: '2026-13' }] })).toMatch(/YYYY-MM/);
    expect(detailsOf({ ...base, filters: [{ field: 'date', op: 'lte', value: '31/01/2026' }] })).toMatch(/YYYY-MM-DD/);
  });

  it('rejects operator/value shape mismatches and range operators on unordered fields', () => {
    expect(detailsOf({ ...base, filters: [{ field: 'segment', op: 'in', value: 'SME' }] })).toMatch(/requires an array/);
    expect(detailsOf({ ...base, filters: [{ field: 'segment', op: 'eq', value: ['SME'] }] })).toMatch(/single value/);
    expect(detailsOf({ ...base, filters: [{ field: 'segment', op: 'gte', value: 'SME' }] })).toMatch(/orderable/);
    expect(detailsOf({ ...base, filters: [{ field: 'segment', op: 'like', value: 'S%' }] })).toMatch(/op/);
    expect(detailsOf({ ...base, filters: [{ field: 'month', op: 'eq', value: 2026 }] })).toMatch(/must be a string/);
  });

  it('rejects limits above MAX_ROWS', () => {
    expect(detailsOf({ ...base, limit: MAX_ROWS + 1 })).toMatch(/exceeds the maximum of 500/);
  });

  it('rejects sorting by a field that is not selected', () => {
    expect(detailsOf({ ...base, sort: { field: 'month', direction: 'asc' } })).toMatch(
      /sort field "month" must be one of the selected/,
    );
  });

  it('rejects status and rejection_reason filters on rate metrics', () => {
    const details = detailsOf({
      ...base,
      metrics: ['rejection_rate'],
      filters: [
        { field: 'status', op: 'eq', value: 'REJECTED' },
        { field: 'rejection_reason', op: 'eq', value: 'AML_FLAG' },
      ],
    });
    expect(details).toMatch(/cannot filter on "status" when using metric "rejection_rate"/);
    expect(details).toMatch(/cannot filter on "rejection_reason"/);
  });

  it('rejects several metrics combined with two dimensions', () => {
    expect(
      detailsOf({ ...base, metrics: ['application_count', 'rejected_count'], dimensions: ['month', 'segment'] }),
    ).toMatch(/exactly one metric/);
  });
});

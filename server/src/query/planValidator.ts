import type { FilterOp, PlanSort, ScalarValue, Visualization } from '@cda/shared';
import { getDataset, getDimension, getMetric, CATALOG, type DimensionDef } from '../catalog/semanticCatalog';
import { AppError } from '../errors/AppError';
import { planSchema } from './planSchema';

export interface ValidatedFilter {
  field: string;
  op: FilterOp;
  /** Normalised values; `in` always carries an array, other operators a single string. */
  value: string | string[];
}

export interface ValidatedPlan {
  dataset: string;
  metrics: string[];
  dimensions: string[];
  filters: ValidatedFilter[];
  sort?: PlanSort;
  limit: number;
  /** True when the planner did not ask for a limit and MAX_ROWS was applied. */
  limitIsDefault: boolean;
  visualization?: Visualization;
}

function invalid(message: string, details: string[]): AppError {
  return new AppError('INVALID_PLAN', message, { details });
}

function normaliseValue(
  dim: DimensionDef,
  field: string,
  raw: ScalarValue,
  errors: string[],
): string | undefined {
  if (typeof raw !== 'string') {
    errors.push(`filter "${field}": value ${JSON.stringify(raw)} must be a string`);
    return undefined;
  }
  if (dim.allowedValues) {
    const value = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (!dim.allowedValues.includes(value)) {
      errors.push(`filter "${field}": "${raw}" is not one of ${dim.allowedValues.join(', ')}`);
      return undefined;
    }
    return value;
  }
  const value = raw.trim();
  if (dim.valuePattern && !dim.valuePattern.test(value)) {
    errors.push(`filter "${field}": "${raw}" has an invalid format${dim.valueHint ? ` (expected ${dim.valueHint})` : ''}`);
    return undefined;
  }
  return value;
}

/**
 * Turns untrusted planner output into a plan that only references catalog entries and carries
 * normalised, shape-checked values. Throws AppError(INVALID_PLAN) listing every problem found.
 */
export function validatePlan(raw: unknown, maxRows: number): ValidatedPlan {
  const parsed = planSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalid(
      'The generated query plan has an invalid structure.',
      parsed.error.issues.map((i) => `${i.path.map(String).join('.') || 'plan'}: ${i.message}`),
    );
  }
  const plan = parsed.data;

  const dataset = getDataset(plan.dataset);
  if (!dataset) {
    throw invalid('The generated query plan references an unknown dataset.', [
      `dataset "${plan.dataset}" does not exist (available: ${Object.keys(CATALOG).join(', ')})`,
    ]);
  }

  const errors: string[] = [];
  const dsName = `dataset "${dataset.id}"`;

  const metrics = [...new Set(plan.metrics)];
  if (metrics.length !== plan.metrics.length) errors.push('metrics: duplicates are not allowed');
  for (const id of metrics) {
    if (!getMetric(dataset, id)) {
      errors.push(`metric "${id}" does not exist in ${dsName} (available: ${Object.keys(dataset.metrics).join(', ')})`);
    }
  }

  const dimensions = [...new Set(plan.dimensions)];
  if (dimensions.length !== plan.dimensions.length) errors.push('dimensions: duplicates are not allowed');
  for (const id of dimensions) {
    const dim = getDimension(dataset, id);
    if (!dim) {
      errors.push(`dimension "${id}" does not exist in ${dsName} (available: ${Object.keys(dataset.dimensions).join(', ')})`);
    } else if (!dim.groupable) {
      errors.push(`dimension "${id}" can only be used as a filter, not for grouping`);
    }
  }
  if (dimensions.length === 2 && metrics.length > 1) {
    errors.push('when grouping by two dimensions, choose exactly one metric');
  }

  const blockedFilters = new Map<string, string>();
  for (const id of metrics) {
    for (const field of getMetric(dataset, id)?.disallowFiltersOn ?? []) blockedFilters.set(field, id);
  }

  const filters: ValidatedFilter[] = [];
  for (const filter of plan.filters) {
    const dim = getDimension(dataset, filter.field);
    if (!dim) {
      errors.push(`filter field "${filter.field}" does not exist in ${dsName}`);
      continue;
    }
    const blockingMetric = blockedFilters.get(filter.field);
    if (blockingMetric) {
      errors.push(`cannot filter on "${filter.field}" when using metric "${blockingMetric}"`);
      continue;
    }
    if ((filter.op === 'gte' || filter.op === 'lte') && !dim.orderable) {
      errors.push(`filter "${filter.field}": operator "${filter.op}" is only allowed on orderable fields`);
      continue;
    }
    const isArray = Array.isArray(filter.value);
    if (filter.op === 'in' && !isArray) {
      errors.push(`filter "${filter.field}": operator "in" requires an array of values`);
      continue;
    }
    if (filter.op !== 'in' && isArray) {
      errors.push(`filter "${filter.field}": operator "${filter.op}" requires a single value`);
      continue;
    }
    const rawValues = Array.isArray(filter.value) ? filter.value : [filter.value];
    const values = rawValues.map((v) => normaliseValue(dim, filter.field, v, errors));
    if (values.some((v) => v === undefined)) continue;
    const clean = values as string[];
    filters.push({
      field: filter.field,
      op: filter.op,
      value: filter.op === 'in' ? [...new Set(clean)] : (clean[0] as string),
    });
  }

  if (plan.sort && !metrics.includes(plan.sort.field) && !dimensions.includes(plan.sort.field)) {
    errors.push(`sort field "${plan.sort.field}" must be one of the selected metrics or dimensions`);
  }

  if (plan.limit !== undefined && plan.limit > maxRows) {
    errors.push(`limit ${plan.limit} exceeds the maximum of ${maxRows} rows`);
  }

  if (errors.length > 0) {
    throw invalid('The generated query plan failed validation.', errors);
  }

  return {
    dataset: dataset.id,
    metrics,
    dimensions,
    filters,
    ...(plan.sort ? { sort: plan.sort } : {}),
    limit: plan.limit ?? maxRows,
    limitIsDefault: plan.limit === undefined,
    ...(plan.visualization ? { visualization: plan.visualization } : {}),
  };
}

/** Returns validator error details instead of throwing (used for LLM self-repair). */
export function planErrors(raw: unknown, maxRows: number): string[] {
  try {
    validatePlan(raw, maxRows);
    return [];
  } catch (err) {
    if (err instanceof AppError) return err.details?.length ? err.details : [err.message];
    throw err;
  }
}

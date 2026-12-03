import type { QueryParam, ValueFormat } from '@cda/shared';
import { getDataset, getDimension, getJoin, getMetric, type DatasetDef } from '../catalog/semanticCatalog';
import { AppError } from '../errors/AppError';
import type { ValidatedFilter, ValidatedPlan } from './planValidator';

export interface CompiledColumn {
  key: string;
  label: string;
  kind: 'dimension' | 'metric';
  format?: ValueFormat;
  isTime?: boolean;
  additive?: boolean;
}

export interface CompiledQuery {
  sql: string;
  params: QueryParam[];
  columns: CompiledColumn[];
  /** Rows requested from SQLite (one extra when MAX_ROWS applies, to detect truncation). */
  fetchLimit: number;
}

function compilerBug(message: string): AppError {
  return new AppError('INTERNAL_ERROR', 'The query could not be built.', { cause: new Error(message) });
}

/** Orders required joins so that dependencies (e.g. customer before branch) come first. */
function resolveJoins(dataset: DatasetDef, needed: Set<string>): string[] {
  const ordered: string[] = [];
  const visiting = new Set<string>();
  const visit = (id: string) => {
    if (ordered.includes(id)) return;
    if (visiting.has(id)) throw compilerBug(`join cycle at ${id}`);
    const join = getJoin(dataset, id);
    if (!join) throw compilerBug(`unknown join ${id}`);
    visiting.add(id);
    for (const dependency of join.requires ?? []) visit(dependency);
    visiting.delete(id);
    ordered.push(id);
  };
  // Iterate in catalog declaration order for deterministic SQL.
  for (const id of Object.keys(dataset.joins)) if (needed.has(id)) visit(id);
  return ordered.map((id) => getJoin(dataset, id)?.sql ?? '');
}

function compileFilter(expr: string, filter: ValidatedFilter, params: QueryParam[]): string {
  if (filter.op === 'in') {
    const values = Array.isArray(filter.value) ? filter.value : [filter.value];
    params.push(...values);
    return `${expr} IN (${values.map(() => '?').join(', ')})`;
  }
  const value = Array.isArray(filter.value) ? filter.value[0] : filter.value;
  if (value === undefined) throw compilerBug(`filter ${filter.field} has no value`);
  params.push(value);
  switch (filter.op) {
    case 'eq':
      return `${expr} = ?`;
    case 'neq':
      return `${expr} IS NOT ?`;
    case 'gte':
      return `${expr} >= ?`;
    case 'lte':
      return `${expr} <= ?`;
  }
}

const quote = (identifier: string) => `"${identifier}"`;

/**
 * Builds a single parameterised SELECT from catalog fragments only. Identifiers in the plan were
 * validated against the catalog; values are always bound as `?` parameters.
 */
export function compilePlan(plan: ValidatedPlan): CompiledQuery {
  const dataset = getDataset(plan.dataset);
  if (!dataset) throw compilerBug(`unknown dataset ${plan.dataset}`);

  const neededJoins = new Set<string>();
  const columns: CompiledColumn[] = [];
  const select: string[] = [];
  const groupBy: string[] = [];

  for (const id of plan.dimensions) {
    const dim = getDimension(dataset, id);
    if (!dim) throw compilerBug(`unknown dimension ${id}`);
    dim.joins?.forEach((j) => neededJoins.add(j));
    select.push(`${dim.sql} AS ${quote(id)}`);
    groupBy.push(dim.sql);
    columns.push({ key: id, label: dim.label, kind: 'dimension', ...(dim.isTime ? { isTime: true } : {}) });
  }

  for (const id of plan.metrics) {
    const metric = getMetric(dataset, id);
    if (!metric) throw compilerBug(`unknown metric ${id}`);
    metric.joins?.forEach((j) => neededJoins.add(j));
    select.push(`${metric.sql} AS ${quote(id)}`);
    columns.push({
      key: id,
      label: metric.label,
      kind: 'metric',
      format: metric.format,
      additive: metric.additive ?? true,
    });
  }

  const params: QueryParam[] = [];
  const where: string[] = [];
  for (const filter of plan.filters) {
    const dim = getDimension(dataset, filter.field);
    if (!dim) throw compilerBug(`unknown filter field ${filter.field}`);
    dim.joins?.forEach((j) => neededJoins.add(j));
    where.push(compileFilter(dim.sql, filter, params));
  }

  const orderBy: string[] = [];
  if (plan.sort) {
    orderBy.push(`${quote(plan.sort.field)} ${plan.sort.direction.toUpperCase()}`);
  } else if (plan.dimensions.length > 0) {
    const timeDimension = columns.find((c) => c.kind === 'dimension' && c.isTime);
    const firstMetric = plan.metrics[0];
    if (timeDimension) orderBy.push(`${quote(timeDimension.key)} ASC`);
    else if (firstMetric) orderBy.push(`${quote(firstMetric)} DESC`);
  }
  // Deterministic tie-breaking on the remaining dimensions.
  for (const id of plan.dimensions) {
    if (!orderBy.some((o) => o.startsWith(`${quote(id)} `))) orderBy.push(`${quote(id)} ASC`);
  }

  const fetchLimit = plan.limitIsDefault ? plan.limit + 1 : plan.limit;
  params.push(fetchLimit);

  const lines = [
    `SELECT ${select.join(', ')}`,
    `FROM ${dataset.from}`,
    ...resolveJoins(dataset, neededJoins),
    ...(where.length ? [`WHERE ${where.join(' AND ')}`] : []),
    ...(groupBy.length ? [`GROUP BY ${groupBy.join(', ')}`] : []),
    ...(orderBy.length ? [`ORDER BY ${orderBy.join(', ')}`] : []),
    'LIMIT ?',
  ];

  return { sql: lines.join('\n'), params, columns, fetchLimit };
}

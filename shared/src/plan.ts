import type { Visualization } from './api';

export const FILTER_OPS = ['eq', 'neq', 'in', 'gte', 'lte'] as const;
export type FilterOp = (typeof FILTER_OPS)[number];

export type ScalarValue = string | number;
export type FilterValue = ScalarValue | ScalarValue[];

export interface PlanFilter {
  field: string;
  op: FilterOp;
  value: FilterValue;
}

export interface PlanSort {
  field: string;
  direction: 'asc' | 'desc';
}

/**
 * The only thing a planner (LLM or mock) is allowed to produce.
 * It names catalog identifiers; it never contains SQL.
 */
export interface QueryPlan {
  dataset: string;
  metrics: string[];
  dimensions: string[];
  filters: PlanFilter[];
  sort?: PlanSort;
  limit?: number;
  visualization?: Visualization;
}

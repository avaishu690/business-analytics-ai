import { FILTER_OPS, VISUALIZATIONS } from '@cda/shared';
import { z } from 'zod';

export const IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;

const identifier = z
  .string()
  .regex(IDENTIFIER_PATTERN, 'must be a lowercase catalog identifier (a-z, 0-9, _; max 40 chars)');

const scalar = z.union([z.string().max(100), z.number()]);

const filterSchema = z
  .object({
    field: identifier,
    op: z.enum(FILTER_OPS),
    value: z.union([scalar, z.array(scalar).min(1).max(20)]),
  })
  .strict();

/** Structural contract for planner output. Unknown keys (e.g. "sql") are rejected. */
export const planSchema = z
  .object({
    dataset: identifier,
    metrics: z.array(identifier).min(1).max(3),
    dimensions: z.array(identifier).max(2).default([]),
    filters: z.array(filterSchema).max(10).default([]),
    sort: z
      .object({
        field: identifier,
        direction: z.enum(['asc', 'desc']),
      })
      .strict()
      .optional(),
    limit: z.number().int().positive().optional(),
    visualization: z.enum(VISUALIZATIONS).optional(),
  })
  .strict();

export type ParsedPlan = z.infer<typeof planSchema>;

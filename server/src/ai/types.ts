export type PlannerOutcome =
  | { kind: 'plan'; plan: unknown }
  | { kind: 'unsupported'; reason: string };

export type PlannerResult = PlannerOutcome & {
  /** Which planner actually produced this result (e.g. "mock" or "llm:qwen/..."). */
  plannedBy?: string;
  /** User-friendly explanation when a fallback planner was used. */
  fallbackReason?: string;
};

/**
 * Turns a natural-language question into a QueryPlan. Output is ALWAYS treated as untrusted and
 * goes through the plan validator before anything touches the database.
 */
export interface QueryPlanner {
  /** Display name, e.g. "mock" or "llm:model (fallback: mock)". */
  readonly name: string;
  plan(question: string): Promise<PlannerResult>;
}

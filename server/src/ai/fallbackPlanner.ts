import { AppError } from '../errors/AppError';
import { LlmPlannerError } from './llmPlanner';
import type { PlannerResult, QueryPlanner } from './types';

export function friendlyFallbackReason(err: unknown): string {
  const suffix = 'so this answer came from the built-in keyword planner.';
  if (err instanceof LlmPlannerError) {
    switch (err.kind) {
      case 'rate_limited':
        return `The AI model is rate-limited right now, ${suffix}`;
      case 'timeout':
        return `The AI model took too long to respond, ${suffix}`;
      case 'bad_output':
        return `The AI model returned a plan that could not be used, ${suffix}`;
      case 'unavailable':
        return `The AI model is unavailable at the moment, ${suffix}`;
    }
  }
  return `The AI model failed unexpectedly, ${suffix}`;
}

/** Tries the primary (LLM) planner and falls back to the secondary (mock) planner on failure. */
export class FallbackPlanner implements QueryPlanner {
  readonly name: string;

  constructor(
    private readonly primary: QueryPlanner,
    private readonly fallback: QueryPlanner,
  ) {
    this.name = `${primary.name} (fallback: ${fallback.name})`;
  }

  async plan(question: string): Promise<PlannerResult> {
    try {
      const result = await this.primary.plan(question);
      return { ...result, plannedBy: result.plannedBy ?? this.primary.name };
    } catch (err) {
      const fallbackReason = friendlyFallbackReason(err);
      console.warn(`[planner] ${this.primary.name} failed, using ${this.fallback.name}:`, err instanceof Error ? err.message : err);
      const result = await this.fallback.plan(question);
      if (result.kind === 'unsupported') {
        throw new AppError('AI_PROVIDER_ERROR', 'The AI model is busy right now. Please retry in about 30 seconds.', {
          status: 503,
          details: [fallbackReason.replace(/, so .*$/, '.')],
        });
      }
      return { ...result, plannedBy: this.fallback.name, fallbackReason };
    }
  }
}

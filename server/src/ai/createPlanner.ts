import type { AppConfig } from '../config/env';
import { planErrors } from '../query/planValidator';
import { FallbackPlanner } from './fallbackPlanner';
import { LlmPlanner } from './llmPlanner';
import { MockPlanner } from './mockPlanner';
import type { QueryPlanner } from './types';

export function createPlanner(config: AppConfig): QueryPlanner {
  const mock = new MockPlanner();
  if (config.aiProvider !== 'llm' || !config.llm) return mock;
  const llm = new LlmPlanner({
    ...config.llm,
    maxRows: config.maxRows,
    validate: (plan) => planErrors(plan, config.maxRows),
  });
  return new FallbackPlanner(llm, mock);
}

import type { DatasetsResponse, HealthResponse } from '@cda/shared';
import type Database from 'better-sqlite3';
import { Router } from 'express';
import { z } from 'zod';
import { LlmPlannerError } from '../ai/llmPlanner';
import type { PlannerResult, QueryPlanner } from '../ai/types';
import { EXAMPLE_QUESTIONS, summarizeCatalog } from '../catalog/semanticCatalog';
import type { AppConfig } from '../config/env';
import { AppError } from '../errors/AppError';
import { sendSuccess } from '../http/envelope';
import { executeQuery } from '../query/executor';
import { validatePlan } from '../query/planValidator';
import { formatResult } from '../query/resultFormatter';
import { compilePlan } from '../query/sqlCompiler';

export interface ApiDeps {
  db: Database.Database;
  planner: QueryPlanner;
  config: AppConfig;
}

const chatRequestSchema = z
  .object({
    question: z
      .string({ error: 'question must be a string' })
      .trim()
      .min(3, 'question must be at least 3 characters')
      .max(500, 'question must be at most 500 characters'),
  })
  .strict();

const SUGGESTIONS = EXAMPLE_QUESTIONS.slice(0, 4);

function plannerFailure(err: unknown): AppError {
  if (err instanceof AppError) return err;
  if (err instanceof LlmPlannerError && (err.kind === 'rate_limited' || err.kind === 'timeout')) {
    return new AppError('AI_PROVIDER_ERROR', 'The AI model is busy right now. Please retry in about 30 seconds.', {
      status: 503,
      cause: err,
    });
  }
  return new AppError('AI_PROVIDER_ERROR', 'The AI planner could not process this question. Please try again.', {
    cause: err,
  });
}

export function createApiRouter({ db, planner, config }: ApiDeps): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
    } catch (err) {
      throw new AppError('QUERY_FAILED', 'Database is not available.', { status: 503, cause: err });
    }
    const body: HealthResponse = { status: 'ok', database: 'ok', planner: planner.name };
    sendSuccess(res, body);
  });

  router.get('/datasets', (_req, res) => {
    const body: DatasetsResponse = {
      datasets: summarizeCatalog(),
      exampleQuestions: [...EXAMPLE_QUESTIONS],
      planner: planner.name,
    };
    sendSuccess(res, body);
  });

  router.post('/chat', async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', 'Invalid request.', {
        details: parsed.error.issues.map((i) => (i.path.length ? `${i.path.map(String).join('.')}: ${i.message}` : i.message)),
      });
    }
    const { question } = parsed.data;

    let outcome: PlannerResult;
    try {
      outcome = await planner.plan(question);
    } catch (err) {
      throw plannerFailure(err);
    }
    if (outcome.kind === 'unsupported') {
      throw new AppError('UNSUPPORTED_QUESTION', outcome.reason, { suggestions: [...SUGGESTIONS] });
    }

    const plan = validatePlan(outcome.plan, config.maxRows);
    const query = compilePlan(plan);
    const { rows, truncated } = executeQuery(db, query, plan.limit);

    sendSuccess(
      res,
      formatResult({
        question,
        plan,
        query,
        rows,
        truncated,
        planner: outcome.plannedBy ?? planner.name,
        notice: outcome.fallbackReason,
      }),
    );
  });

  return router;
}

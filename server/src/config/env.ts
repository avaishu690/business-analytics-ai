import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalString = z.preprocess(emptyToUndefined, z.string().trim().min(1).optional());

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  DB_PATH: z.string().min(1).default('server/data/analyst.db'),
  AI_PROVIDER: z.enum(['auto', 'mock', 'llm']).default('auto'),
  LLM_BASE_URL: z.string().url().default('https://api.bazaarlink.ai/v1'),
  LLM_API_KEY: optionalString,
  LLM_MODEL: optionalString,
  LLM_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  MAX_ROWS: z.coerce.number().int().min(1).max(10_000).default(500),
  RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).max(10_000).default(30),
});

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

export interface AppConfig {
  port: number;
  clientOrigin: string;
  dbPath: string;
  /** Resolved provider: `auto` becomes `llm` only when an API key and model are configured. */
  aiProvider: 'mock' | 'llm';
  llm?: LlmConfig;
  maxRows: number;
  rateLimitPerMin: number;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function parseConfig(env: NodeJS.ProcessEnv): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.map(String).join('.')}: ${i.message}`);
    throw new ConfigError(`Invalid environment configuration:\n  ${problems.join('\n  ')}`);
  }
  const e = parsed.data;
  const hasLlmCredentials = Boolean(e.LLM_API_KEY && e.LLM_MODEL);
  if (e.AI_PROVIDER === 'llm' && !hasLlmCredentials) {
    throw new ConfigError('AI_PROVIDER=llm requires LLM_API_KEY and LLM_MODEL to be set.');
  }
  const aiProvider = e.AI_PROVIDER === 'mock' || !hasLlmCredentials ? 'mock' : 'llm';

  return {
    port: e.PORT,
    clientOrigin: e.CLIENT_ORIGIN,
    dbPath: isAbsolute(e.DB_PATH) ? e.DB_PATH : resolve(REPO_ROOT, e.DB_PATH),
    aiProvider,
    llm:
      aiProvider === 'llm' && e.LLM_API_KEY && e.LLM_MODEL
        ? {
            baseUrl: e.LLM_BASE_URL.replace(/\/+$/, ''),
            apiKey: e.LLM_API_KEY,
            model: e.LLM_MODEL,
            timeoutMs: e.LLM_TIMEOUT_MS,
          }
        : undefined,
    maxRows: e.MAX_ROWS,
    rateLimitPerMin: e.RATE_LIMIT_PER_MIN,
  };
}

/** Loads the repository-root `.env` (if present) and validates the environment. */
export function loadConfig(): AppConfig {
  loadDotenv({ path: resolve(REPO_ROOT, '.env'), quiet: true });
  return parseConfig(process.env);
}

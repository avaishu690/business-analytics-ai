import type { ErrorCode } from '@cda/shared';

const DEFAULT_STATUS: Record<ErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNSUPPORTED_QUESTION: 422,
  INVALID_PLAN: 422,
  QUERY_FAILED: 500,
  AI_PROVIDER_ERROR: 502,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
  NETWORK_ERROR: 503,
};

export interface AppErrorOptions {
  status?: number;
  details?: string[];
  suggestions?: string[];
  cause?: unknown;
}

/** An error whose code, message, details and suggestions are safe to show to API clients. */
export class AppError extends Error {
  override name = 'AppError';
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: string[];
  readonly suggestions?: string[];

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.code = code;
    this.status = options.status ?? DEFAULT_STATUS[code];
    this.details = options.details;
    this.suggestions = options.suggestions;
  }
}

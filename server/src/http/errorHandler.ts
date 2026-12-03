import type { ApiError } from '@cda/shared';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/AppError';
import { requestIdOf, sendFailure } from './envelope';

/** body-parser attaches a `type` to its errors; we map the ones clients can cause. */
function bodyParserError(err: unknown): AppError | undefined {
  if (typeof err !== 'object' || err === null || !('type' in err)) return undefined;
  switch ((err as { type: unknown }).type) {
    case 'entity.parse.failed':
      return new AppError('VALIDATION_ERROR', 'Request body must be valid JSON.');
    case 'entity.too.large':
      return new AppError('PAYLOAD_TOO_LARGE', 'Request body is too large (limit 10kb).');
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return new AppError('VALIDATION_ERROR', 'Unsupported request encoding.');
    default:
      return undefined;
  }
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
  next(new AppError('NOT_FOUND', `Route ${req.method} ${req.path} does not exist.`));
}

/** Central error handler: only AppError fields reach the client; everything else is logged. */
export function errorHandler(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }
  const appError = err instanceof AppError ? err : bodyParserError(err);
  if (!appError) {
    console.error(`[${requestIdOf(res)}] Unhandled error`, err);
    sendFailure(res, 500, { code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' });
    return;
  }
  if (appError.status >= 500) {
    console.error(`[${requestIdOf(res)}] ${appError.code}: ${appError.message}`, appError.cause ?? '');
  }
  const body: ApiError = { code: appError.code, message: appError.message };
  if (appError.details?.length) body.details = appError.details;
  if (appError.suggestions?.length) body.suggestions = appError.suggestions;
  sendFailure(res, appError.status, body);
}

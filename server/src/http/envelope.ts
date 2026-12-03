import { randomUUID } from 'node:crypto';
import type { ApiError, ApiFailure, ApiSuccess, ResponseMeta } from '@cda/shared';
import type { NextFunction, Request, Response } from 'express';

interface RequestContext {
  requestId: string;
  startedAt: number;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/** Assigns (or accepts a well-formed incoming) request id and echoes it as `X-Request-Id`. */
export function requestContext(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get('x-request-id');
  const requestId = incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : randomUUID();
  const context: RequestContext = { requestId, startedAt: performance.now() };
  res.locals.context = context;
  res.setHeader('X-Request-Id', requestId);
  next();
}

function meta(res: Response): ResponseMeta {
  const context = res.locals.context as RequestContext | undefined;
  return {
    requestId: context?.requestId ?? 'unknown',
    durationMs: context ? Math.round(performance.now() - context.startedAt) : 0,
  };
}

export function sendSuccess<T>(res: Response, data: T, status = 200): void {
  const body: ApiSuccess<T> = { success: true, data, meta: meta(res) };
  res.status(status).json(body);
}

export function sendFailure(res: Response, status: number, error: ApiError): void {
  const body: ApiFailure = { success: false, error, meta: meta(res) };
  res.status(status).json(body);
}

export function requestIdOf(res: Response): string {
  return (res.locals.context as RequestContext | undefined)?.requestId ?? 'unknown';
}

import cors from 'cors';
import express, { type Express } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { AppError } from './errors/AppError';
import { requestContext } from './http/envelope';
import { errorHandler, notFoundHandler } from './http/errorHandler';
import { createApiRouter, type ApiDeps } from './routes/api';

export type AppDeps = ApiDeps;

/** Builds the Express app. Dependencies are injected so tests can use an in-memory DB and stub planners. */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use(requestContext);
  app.use(helmet());
  app.use(cors({ origin: deps.config.clientOrigin, methods: ['GET', 'POST'], maxAge: 600 }));
  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      limit: deps.config.rateLimitPerMin,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      skip: (req) => req.path === '/health',
      handler: (_req, _res, next) =>
        next(new AppError('RATE_LIMITED', 'Too many requests. Please wait a minute and try again.')),
    }),
  );
  app.use(express.json({ limit: '10kb' }));

  app.use('/api', createApiRouter(deps));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

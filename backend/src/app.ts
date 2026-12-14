import cors from 'cors';
import express, { type Express } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import type { Config } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import type { AnalystService } from './query/service.js';
import { createApiRouter } from './routes/api.js';

export function createApp(deps: { service: AnalystService; config: Pick<Config, 'CORS_ORIGIN' | 'RATE_LIMIT_PER_MINUTE'> }): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: deps.config.CORS_ORIGIN.split(',').map((s) => s.trim()), methods: ['GET', 'POST'] }));
  app.use(express.json({ limit: '10kb' }));
  app.use(
    '/api',
    rateLimit({
      windowMs: 60_000,
      limit: deps.config.RATE_LIMIT_PER_MINUTE,
      standardHeaders: true,
      legacyHeaders: false,
      handler: (_req, res) => {
        res.status(429).json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' }, meta: { requestId: '', durationMs: 0 } });
      },
    }),
  );
  app.use('/api', createApiRouter(deps.service));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

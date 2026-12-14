import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { CATALOG, SUGGESTED_QUESTIONS } from '../catalog/catalog.js';
import { AppError } from '../errors.js';
import type { AnalystService } from '../query/service.js';
import { askRequestSchema, type ApiSuccess } from '../types.js';

const requestContext: RequestHandler = (_req, res, next) => {
  res.locals.requestId = randomUUID();
  res.locals.startedAt = Date.now();
  next();
};

function ok<T>(res: Parameters<RequestHandler>[1], data: T, extra: { planner?: string; note?: string } = {}): ApiSuccess<T> {
  return { ok: true, data, meta: { requestId: String(res.locals.requestId), durationMs: Date.now() - Number(res.locals.startedAt), ...extra } };
}

export function createApiRouter(service: AnalystService): Router {
  const router = Router();
  router.use(requestContext);

  router.get('/health', (_req, res) => {
    res.json(ok(res, { status: 'ok' }));
  });

  router.get('/datasets', (_req, res) => {
    res.json(
      ok(res, {
        datasets: CATALOG.map((d) => ({ name: d.name, label: d.label, description: d.description, columns: d.columns.map((c) => ({ name: c.name, label: c.label, type: c.type })) })),
        suggestedQuestions: SUGGESTED_QUESTIONS,
      }),
    );
  });

  router.post('/query', async (req, res, next) => {
    try {
      const parsed = askRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError('INVALID_REQUEST', 400, 'Invalid request.', parsed.error.issues.map((i) => i.message));
      }
      const { data, planner, note } = await service.ask(parsed.data.question, parsed.data.previousSpec);
      res.json(ok(res, data, { planner, ...(note ? { note } : {}) }));
    } catch (err) {
      next(err);
    }
  });

  return router;
}

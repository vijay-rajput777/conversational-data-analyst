import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../errors.js';
import type { ApiFailure } from '../types.js';

export const notFoundHandler: RequestHandler = (req, res) => {
  const body: ApiFailure = {
    ok: false,
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` },
    meta: { requestId: String(res.locals.requestId ?? ''), durationMs: 0 },
  };
  res.status(404).json(body);
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const meta = { requestId: String(res.locals.requestId ?? ''), durationMs: Date.now() - Number(res.locals.startedAt ?? Date.now()) };
  let status = 500;
  let error: ApiFailure['error'] = { code: 'INTERNAL_ERROR', message: 'Something went wrong on our side. Please try again.' };

  if (err instanceof AppError) {
    status = err.status;
    error = { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}), ...(err.suggestions ? { suggestions: err.suggestions } : {}) };
  } else if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.parse.failed') {
    status = 400;
    error = { code: 'INVALID_REQUEST', message: 'Request body is not valid JSON.' };
  } else if (err && typeof err === 'object' && 'type' in err && (err as { type?: string }).type === 'entity.too.large') {
    status = 413;
    error = { code: 'INVALID_REQUEST', message: 'Request body is too large.' };
  } else {
    console.error(`[${meta.requestId}] unhandled error:`, err);
  }
  const body: ApiFailure = { ok: false, error, meta };
  res.status(status).json(body);
};

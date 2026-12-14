import type { Config } from '../config/env.js';
import type { Db } from '../db/connection.js';
import { AppError, SpecValidationError } from '../errors.js';
import { querySpecSchema, type QueryPlanner, type QueryResponseData, type QuerySpec } from '../types.js';
import { compileSpec } from './compiler.js';
import { executeQuery } from './executor.js';
import { buildAnswer, buildColumns, chooseVisualization } from './presenter.js';
import { validateSpec } from './validator.js';
import { SUGGESTED_QUESTIONS } from '../catalog/catalog.js';

export interface AnalystService {
  ask(question: string, previousSpec?: QuerySpec): Promise<{ data: QueryResponseData; planner: string; note?: string }>;
}

export function createAnalystService(deps: { db: Db; planner: QueryPlanner; config: Pick<Config, 'MAX_ROWS'> }): AnalystService {
  return {
    async ask(question, previousSpec) {
      const plan = await deps.planner.plan(question, previousSpec);
      if (plan.kind === 'unsupported') {
        throw new AppError('UNSUPPORTED_QUESTION', 422, plan.reason, undefined, [...SUGGESTED_QUESTIONS.slice(0, 4)]);
      }

      // The plan is untrusted regardless of who produced it: re-parse, then validate semantically.
      const parsed = querySpecSchema.safeParse(plan.spec);
      if (!parsed.success) {
        throw new AppError('INVALID_QUERY_PLAN', 422, 'I could not turn that into a valid query.', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`), [...SUGGESTED_QUESTIONS.slice(0, 3)]);
      }
      let spec;
      try {
        spec = validateSpec(parsed.data);
      } catch (err) {
        if (err instanceof SpecValidationError) {
          throw new AppError('INVALID_QUERY_PLAN', 422, 'That question maps to a query that is not allowed or not possible.', err.issues, [...SUGGESTED_QUESTIONS.slice(0, 3)]);
        }
        throw err;
      }

      const compiled = compileSpec(spec);
      const { rows, truncated } = executeQuery(deps.db, compiled, deps.config.MAX_ROWS);
      const viz = chooseVisualization(spec, rows);
      const data: QueryResponseData = {
        question,
        answer: buildAnswer(spec, rows),
        dataset: spec.dataset,
        rationale: plan.rationale,
        spec,
        sql: compiled,
        result: { columns: buildColumns(spec), rows, rowCount: rows.length, truncated },
        visualization: viz,
      };
      return { data, planner: plan.planner, ...(plan.note ? { note: plan.note } : {}) };
    },
  };
}

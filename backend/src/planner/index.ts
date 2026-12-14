import type { Config } from '../config/env.js';
import type { PlanResult, QueryPlanner, QuerySpec } from '../types.js';
import { AnthropicPlanner } from './anthropicPlanner.js';
import { RuleBasedPlanner } from './ruleBasedPlanner.js';

/** Tries the LLM planner first; on any failure falls back to the deterministic planner. */
export class FallbackPlanner implements QueryPlanner {
  readonly name: string;
  constructor(
    private readonly primary: QueryPlanner,
    private readonly fallback: QueryPlanner,
  ) {
    this.name = `${primary.name}+${fallback.name}`;
  }

  async plan(question: string, previous?: QuerySpec): Promise<PlanResult> {
    try {
      return await this.primary.plan(question, previous);
    } catch (err) {
      console.error(`[planner] ${this.primary.name} failed:`, err instanceof Error ? err.message : err);
      const result = await this.fallback.plan(question, previous);
      return result.kind === 'spec'
        ? { ...result, note: `AI planner unavailable; used ${this.fallback.name} fallback.` }
        : result;
    }
  }
}

export function createPlanner(config: Config): QueryPlanner {
  const rules = new RuleBasedPlanner();
  if (config.LLM_PROVIDER === 'anthropic' && config.ANTHROPIC_API_KEY) {
    return new FallbackPlanner(new AnthropicPlanner(config.ANTHROPIC_API_KEY, config.ANTHROPIC_MODEL, config.LLM_TIMEOUT_MS), rules);
  }
  return rules;
}

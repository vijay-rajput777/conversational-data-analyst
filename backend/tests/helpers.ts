import { createApp } from '../src/app.js';
import { openWritable } from '../src/db/connection.js';
import { seedDatabase } from '../src/db/seed.js';
import { RuleBasedPlanner } from '../src/planner/ruleBasedPlanner.js';
import { createAnalystService } from '../src/query/service.js';

export function makeTestContext() {
  const db = openWritable(':memory:');
  seedDatabase(db);
  const planner = new RuleBasedPlanner(() => new Date('2026-12-14T00:00:00Z'));
  const config = { MAX_ROWS: 100, CORS_ORIGIN: 'http://localhost:5173', RATE_LIMIT_PER_MINUTE: 1000 };
  const service = createAnalystService({ db, planner, config });
  return { db, planner, service, app: createApp({ service, config }) };
}

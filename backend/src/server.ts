import { createApp } from './app.js';
import { loadConfig } from './config/env.js';
import { openReadOnly } from './db/connection.js';
import { createPlanner } from './planner/index.js';
import { createAnalystService } from './query/service.js';

const config = loadConfig();
const db = openReadOnly(config.DB_PATH);
const planner = createPlanner(config);
const app = createApp({ service: createAnalystService({ db, planner, config }), config });

const server = app.listen(config.PORT, () => {
  console.log(`API listening on http://localhost:${config.PORT} (planner: ${planner.name})`);
});

const shutdown = () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

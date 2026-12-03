import { createPlanner } from './ai/createPlanner';
import { createApp } from './app';
import { loadConfig } from './config/env';
import { openReadonlyDatabase } from './db/connection';

const config = loadConfig();
const db = openReadonlyDatabase(config.dbPath);
const planner = createPlanner(config);
const app = createApp({ db, planner, config });

const server = app.listen(config.port, () => {
  console.log(`API listening on http://localhost:${config.port} (planner: ${planner.name})`);
});
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${config.port} is already in use. Stop the other process or set PORT in .env.`);
  } else {
    console.error('Server failed to start:', err);
  }
  db.close();
  process.exit(1);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

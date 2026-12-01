import { createApp } from './app.js';
import { closeDb } from './config/db.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';

const server = createApp().listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'API started');
});

function stop(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close((error) => {
    if (error) logger.error({ err: error }, 'HTTP shutdown failed');
    closeDb()
      .catch((dbError: unknown) => {
        logger.error({ err: dbError }, 'Database pool shutdown failed');
        process.exitCode = 1;
      })
      .finally(() => {
        if (error) process.exitCode = 1;
      });
  });
}
process.once('SIGTERM', () => stop('SIGTERM'));
process.once('SIGINT', () => stop('SIGINT'));

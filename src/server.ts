import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './shared/logger.js';

const server = createApp().listen(env.PORT, () => {
  logger.info({ port: env.PORT }, 'API started');
});

function stop(signal: string) {
  logger.info({ signal }, 'Shutting down');
  server.close((error) => {
    if (error) logger.error({ err: error }, 'Shutdown failed');
    process.exitCode = error ? 1 : 0;
  });
}
process.once('SIGTERM', () => stop('SIGTERM'));
process.once('SIGINT', () => stop('SIGINT'));

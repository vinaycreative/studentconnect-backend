import { logger } from '../../../shared/logger.js';
import { communicationWorkerConfig } from './config.js';
import { CommunicationHandlerRegistry } from './handler-registry.js';
import { workerRepository } from './worker.repository.js';
import { CommunicationWorker } from './worker.js';
import { registerMemberNotificationHandlers } from '../notifications/member-invitation.handler.js';
import { registerAnnouncementHandlers } from '../announcements/announcement-published.handler.js';
import { registerManualCommunicationHandlers } from '../requests/request-submitted.handler.js';

const registry = new CommunicationHandlerRegistry();
registerMemberNotificationHandlers(registry);
registerAnnouncementHandlers(registry);
registerManualCommunicationHandlers(registry);
const worker = new CommunicationWorker(communicationWorkerConfig, workerRepository, registry);

let shutdownStarted = false;
function stop(signal: string): void {
  if (shutdownStarted) return;
  shutdownStarted = true;
  logger.info({ signal, workerId: worker.workerId }, 'Communication worker shutdown requested');
  void worker.stop().catch(() => {
    logger.error({ workerId: worker.workerId }, 'Communication worker shutdown failed');
    process.exitCode = 1;
  });
}

process.once('SIGINT', () => stop('SIGINT'));
process.once('SIGTERM', () => stop('SIGTERM'));

try {
  await worker.run();
} catch {
  logger.error({ workerId: worker.workerId }, 'Communication worker stopped after a fatal error');
  process.exitCode = 1;
}

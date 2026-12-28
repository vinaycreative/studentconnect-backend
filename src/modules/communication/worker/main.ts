import { logger } from '../../../shared/logger.js';
import { communicationWorkerConfig } from './config.js';
import { CommunicationHandlerRegistry } from './handler-registry.js';
import { workerRepository } from './worker.repository.js';
import { CommunicationWorker } from './worker.js';
import { registerMemberNotificationHandlers } from '../notifications/member-invitation.handler.js';
import { registerAnnouncementHandlers } from '../announcements/announcement-published.handler.js';
import { registerManualCommunicationHandlers } from '../requests/request-submitted.handler.js';
import { registerProviderEventHandlers } from '../webhooks/provider-event.handler.js';
import { communicationSchedulerConfig } from '../scheduler/config.js';
import { CommunicationScheduler } from '../scheduler/scheduler.js';
import { deliveryWorkerConfig } from '../deliveries/config.js';
import { DeliveryWorker } from '../deliveries/delivery-worker.js';
import { registerCreditPurchaseEventHandlers } from '../credits/credit-purchase-event.handler.js';
import { registerStudentLifecycleHandlers } from '../notifications/student-lifecycle.handler.js';
import { ReminderHandlerRegistry } from '../scheduler/reminder-registry.js';
import { registerFeeInstallmentReminderHandlers } from '../reminders/fee-installment-reminders.js';
import { registerFeeCommunicationHandlers } from '../notifications/fee-communication.handler.js';
import { registerAcademicCommunicationHandlers } from '../notifications/academic-communication.handler.js';
import { registerExamScheduleReminderHandler } from '../reminders/exam-schedule-reminders.js';
import { registerEnquiryFollowupReminderHandler } from '../reminders/enquiry-followup-reminders.js';
import { registerAssignmentDeadlineReminderHandler } from '../reminders/assignment-deadline-reminders.js';
import { registerOwnerOperationalNotificationHandlers } from '../notifications/owner-operational.handler.js';
import { registerSubscriptionExpiryReminderHandler } from '../reminders/subscription-expiry-reminders.js';
import { registerSubscriptionOperationalHandlers } from '../notifications/subscription-operational.handler.js';

const registry = new CommunicationHandlerRegistry();
registerMemberNotificationHandlers(registry);
registerAnnouncementHandlers(registry);
registerManualCommunicationHandlers(registry);
registerProviderEventHandlers(registry);
registerCreditPurchaseEventHandlers(registry);
registerStudentLifecycleHandlers(registry);
registerFeeCommunicationHandlers(registry);
registerAcademicCommunicationHandlers(registry);
registerOwnerOperationalNotificationHandlers(registry);
registerSubscriptionOperationalHandlers(registry);
const worker = new CommunicationWorker(communicationWorkerConfig, workerRepository, registry);
const reminderRegistry = new ReminderHandlerRegistry();
registerFeeInstallmentReminderHandlers(reminderRegistry);
registerExamScheduleReminderHandler(reminderRegistry);
registerEnquiryFollowupReminderHandler(reminderRegistry);
registerAssignmentDeadlineReminderHandler(reminderRegistry);
registerSubscriptionExpiryReminderHandler(reminderRegistry);
const scheduler = new CommunicationScheduler(communicationSchedulerConfig, reminderRegistry);
const deliveryWorker = new DeliveryWorker(deliveryWorkerConfig);

let shutdownStarted = false;
function stop(signal: string): void {
  if (shutdownStarted) return;
  shutdownStarted = true;
  logger.info({ signal, workerId: worker.workerId }, 'Communication worker shutdown requested');
  void Promise.allSettled([scheduler.stop(), deliveryWorker.stop(), worker.stop()]).then((results) => {
    if (results.some((r) => r.status === 'rejected')) {
      logger.error({ workerId: worker.workerId }, 'Communication worker shutdown failed');
      process.exitCode = 1;
    }
  });
}

process.once('SIGINT', () => stop('SIGINT'));
process.once('SIGTERM', () => stop('SIGTERM'));

scheduler.start();
deliveryWorker.start();
try {
  await worker.run();
} catch {
  logger.error({ workerId: worker.workerId }, 'Communication worker stopped after a fatal error');
  process.exitCode = 1;
}

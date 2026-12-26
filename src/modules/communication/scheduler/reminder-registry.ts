import type { Channel } from '../settings/policy.js';
import type { ReminderCategory, ReminderOccurrenceSpec } from './reminder-engine.js';

export type ReminderCandidateResource = {
  instituteId: string;
  resourceType: string;
  resourceId: string;
  deadline: Date;
  deadlineRevision: string;
};

export type ReminderRevalidationResult =
  | {
      relevant: true;
      channels: Channel[];
      title: string;
      message: string;
      variables?: Record<string, string | number>;
    }
  | {
      relevant: false;
      reasonCode: string;
    };

/**
 * Contract implemented by future domain reminder producers (COM-BE-19 through COM-BE-22).
 * Mandatory revalidate() ensures paid installments, completed follow-ups, cancelled lectures,
 * rescheduled exams, submitted assignments, and renewed subscriptions suppress obsolete reminders.
 */
export interface DomainReminderHandler {
  readonly category: ReminderCategory;
  listDueResources(input: { now: Date; limit: number }): Promise<ReminderCandidateResource[]>;
  revalidate(input: {
    occurrence: ReminderOccurrenceSpec;
    now: Date;
  }): Promise<ReminderRevalidationResult>;
  /** Domain-specific atomic occurrence + outbox persistence for reminders that dispatch via an event. */
  recordOccurrence?(input: { occurrence: ReminderOccurrenceSpec }): Promise<boolean>;
}

export class ReminderHandlerRegistry {
  private readonly handlers = new Map<ReminderCategory, DomainReminderHandler>();

  register(handler: DomainReminderHandler): void {
    if (this.handlers.has(handler.category)) {
      throw new Error(`Reminder handler already registered for category '${handler.category}'`);
    }
    this.handlers.set(handler.category, handler);
  }

  get(category: ReminderCategory): DomainReminderHandler | undefined {
    return this.handlers.get(category);
  }

  listCategories(): ReminderCategory[] {
    return [...this.handlers.keys()];
  }
}

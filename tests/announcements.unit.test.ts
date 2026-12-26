import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  announcementTargetSchema,
  audiencePreviewSchema,
  createAnnouncementSchema,
  deduplicateTargets,
  scheduleAnnouncementSchema,
  updateAnnouncementSchema,
} from '../src/modules/communication/announcements/contracts.js';
import { OUTBOX_EVENT_TYPES } from '../src/modules/communication/outbox/contracts.js';
import { configurableEvents, eventCategory } from '../src/modules/communication/settings/policy.js';

describe('COM-BE-05 announcement & audience contracts', () => {
  it('registers announcement.published in the outbox and configurable event catalogues', () => {
    expect(OUTBOX_EVENT_TYPES).toContain('announcement.published');
    expect(configurableEvents).toContain('announcement.published');
    expect(eventCategory('announcement.published')).toBe('announcement');
  });

  it('validates all 9 approved audience types with exact reference constraints', () => {
    const id = randomUUID();
    expect(announcementTargetSchema.safeParse({ audience_type: 'all_students' }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'all_staff' }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'all_members' }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'branch_students', branch_id: id }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'branch_staff', branch_id: id }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'course', course_id: id }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'batch', batch_id: id }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'student', student_id: id }).success).toBe(true);
    expect(announcementTargetSchema.safeParse({ audience_type: 'member', member_id: id }).success).toBe(true);

    // Reject missing, wrong, or extra references
    expect(announcementTargetSchema.safeParse({ audience_type: 'all_students', branch_id: id }).success).toBe(false);
    expect(announcementTargetSchema.safeParse({ audience_type: 'branch_students' }).success).toBe(false);
    expect(announcementTargetSchema.safeParse({ audience_type: 'branch_students', course_id: id }).success).toBe(false);
    expect(announcementTargetSchema.safeParse({ audience_type: 'batch', batch_id: id, course_id: id }).success).toBe(false);
    expect(announcementTargetSchema.safeParse({ audience_type: 'custom_group' }).success).toBe(false);
  });

  it('deduplicates identical targets canonically', () => {
    const branchId = randomUUID();
    const deduped = deduplicateTargets([
      { audience_type: 'all_students' },
      { audience_type: 'all_students', branch_id: null },
      { audience_type: 'branch_students', branch_id: branchId },
      { audience_type: 'branch_students', branch_id: branchId },
    ]);
    expect(deduped).toHaveLength(2);
  });

  it('validates create, update, preview and schedule payloads strictly', () => {
    const fileId = randomUUID();
    const valid = createAnnouncementSchema.parse({
      title: '  Holiday Notice  ',
      content: 'Institute closed tomorrow.',
      attachments: [{ file_id: fileId }],
    });
    expect(valid.title).toBe('Holiday Notice');
    expect(valid.priority).toBe('normal');
    expect(valid.channels).toEqual(['in_app']);
    expect(valid.recipient_categories).toEqual(['student', 'member']);

    // Duplicate channels / attachments / >10 attachments / extra keys rejected
    expect(createAnnouncementSchema.safeParse({ title: 'A', content: 'B', channels: ['in_app', 'in_app'] }).success).toBe(false);
    expect(createAnnouncementSchema.safeParse({ title: 'A', content: 'B', attachments: [{ file_id: fileId }, { file_id: fileId }] }).success).toBe(false);
    expect(createAnnouncementSchema.safeParse({
      title: 'A',
      content: 'B',
      attachments: Array.from({ length: 11 }, () => ({ file_id: randomUUID() })),
    }).success).toBe(false);
    expect(createAnnouncementSchema.safeParse({ title: 'A', content: 'B', status: 'published' }).success).toBe(false);

    // Update requires expected_revision and at least one field
    expect(updateAnnouncementSchema.safeParse({ expected_revision: 1 }).success).toBe(false);
    expect(updateAnnouncementSchema.safeParse({ title: 'New' }).success).toBe(false);
    expect(updateAnnouncementSchema.safeParse({ expected_revision: 1, title: 'New' }).success).toBe(true);

    // Preview requires at least one target
    expect(audiencePreviewSchema.safeParse({ targets: [] }).success).toBe(false);
    expect(audiencePreviewSchema.safeParse({ targets: [{ audience_type: 'all_students' }] }).success).toBe(true);

    // Schedule requires ISO datetime with offset
    expect(scheduleAnnouncementSchema.safeParse({ scheduled_at: '2027-01-01T10:00:00Z' }).success).toBe(true);
    expect(scheduleAnnouncementSchema.safeParse({ scheduled_at: '2027-01-01' }).success).toBe(false);
  });
});

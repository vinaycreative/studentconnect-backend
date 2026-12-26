import request from 'supertest';
import { describe, it } from 'vitest';
import { createApp } from '../src/app.js';

const app = createApp();
const instituteId = '01950000-0000-7000-8000-000000000010';
const announcementId = '01950000-0000-7000-8000-000000000011';
const fileId = '01950000-0000-7000-8000-000000000012';

describe('COM-BE-24 Student Portal communication authorization', () => {
  it('requires student authentication for existing notification APIs', async () => {
    await request(app).get('/v1/student/notifications').expect(401);
    await request(app).get('/v1/student/notifications/unread-count').expect(401);
    await request(app).post('/v1/student/notifications/read-all').expect(401);
  });

  it('requires student authentication for announcement, preference, eligibility, and consent APIs', async () => {
    await request(app).get(`/v1/student/institutes/${instituteId}/announcements`).expect(401);
    await request(app).get(`/v1/student/institutes/${instituteId}/announcements/${announcementId}`).expect(401);
    await request(app).get(`/v1/student/institutes/${instituteId}/announcements/${announcementId}/attachments/${fileId}`).expect(401);
    await request(app).get(`/v1/student/institutes/${instituteId}/communication-preferences`).expect(401);
    await request(app).patch(`/v1/student/institutes/${instituteId}/communication-preferences`).send({ channels: { in_app: false } }).expect(401);
    await request(app).get(`/v1/student/institutes/${instituteId}/communication-preferences/effective?category=academic`).expect(401);
    await request(app).get(`/v1/student/institutes/${instituteId}/communication-consent?channel=sms&category=announcement`).expect(401);
  });
});

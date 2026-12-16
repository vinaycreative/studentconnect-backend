import express from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createPublicEnquiriesRouter } from '../src/modules/students/enquiries/public-enquiries.routes.js';
import { submitPublicEnquirySchema } from '../src/modules/students/enquiries/public-enquiries.schema.js';
import type { EnquiriesService } from '../src/modules/students/enquiries/enquiries.service.js';

describe('Milestone 02 — BE-12 public website enquiries unit contracts', () => {
  it('validates minimal and complete public enquiry payloads and rejects invalid contacts or internal fields', () => {
    const minimal = submitPublicEnquirySchema.parse({
      student_name: 'Asha',
      phone: '+91 98765 43210',
    });
    expect(minimal.student_name).toBe('Asha');
    expect(minimal.course_ids).toEqual([]);

    const complete = submitPublicEnquirySchema.parse({
      student_name: 'Rohan Sharma',
      email: 'rohan@example.com',
      phone: '+919876543211',
      guardian_name: 'Vikram Sharma',
      guardian_phone: '+919876543212',
      branch_id: randomUUID(),
      course_ids: [randomUUID(), randomUUID()],
      message: 'Looking for JEE weekend batch details',
    });
    expect(complete.course_ids).toHaveLength(2);

    // No contact method
    expect(() =>
      submitPublicEnquirySchema.parse({ student_name: 'NoContact' }),
    ).toThrow('At least one valid contact method is required');

    // Invalid email
    expect(() =>
      submitPublicEnquirySchema.parse({ student_name: 'BadEmail', email: 'not-an-email' }),
    ).toThrow('Invalid email address');

    // Invalid phone
    expect(() =>
      submitPublicEnquirySchema.parse({ student_name: 'BadPhone', phone: '123' }),
    ).toThrow('Invalid phone number');

    // Honeypot spam
    expect(() =>
      submitPublicEnquirySchema.parse({
        student_name: 'Bot',
        phone: '+919876543210',
        honeypot: 'http://spam.example.com',
      }),
    ).toThrow('Spam submission rejected');

    // Unauthorized internal fields rejected by .strict()
    expect(() =>
      submitPublicEnquirySchema.parse({
        student_name: 'Hacker',
        phone: '+919876543210',
        source: 'referral',
        status: 'converted',
        assigned_member_id: randomUUID(),
      }),
    ).toThrow();
  });

  it('enforces rate limiting, payload size limit, and minimal public confirmation envelope', async () => {
    const service = {
      submitPublic: async (slug: string) => ({
        enquiry: {
          enquiry_code: 'ENQ-12345678',
          institute_name: 'Demo Institute',
          institute_slug: slug,
          status: 'new',
          submitted_at: '2026-12-16T12:00:00.000Z',
        },
        replayed: false,
      }),
    } as unknown as EnquiriesService;

    const router = createPublicEnquiriesRouter({
      service,
      rateLimitEnabled: true,
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
    });
    const app = express();
    app.use(express.json({ limit: '128kb' }));
    app.use('/v1/public/institutes', router);
    app.use(errorHandler);

    const ok1 = await request(app)
      .post('/v1/public/institutes/demo-inst/enquiries')
      .send({ student_name: 'Asha', phone: '+919876543210' });
    expect(ok1.status).toBe(201);
    expect(ok1.body.data.enquiry.enquiry_code).toBe('ENQ-12345678');
    expect(ok1.body.data.enquiry.id).toBeUndefined();
    expect(ok1.body.data.enquiry.institute_id).toBeUndefined();

    // Oversized payload > 32kb rejected with 413
    const oversized = await request(app)
      .post('/v1/public/institutes/demo-inst/enquiries')
      .send({
        student_name: 'Asha',
        phone: '+919876543210',
        message: 'x'.repeat(33 * 1024),
      });
    expect(oversized.status).toBe(413);

    // Rate limit triggered on 3rd request to demo-inst (oversized still hits rate limiter before size check)
    const rateLimited = await request(app)
      .post('/v1/public/institutes/demo-inst/enquiries')
      .send({ student_name: 'Asha', phone: '+919876543210' });
    expect(rateLimited.status).toBe(429);
    expect(rateLimited.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
    expect(rateLimited.headers['retry-after']).toBeDefined();
  });
});

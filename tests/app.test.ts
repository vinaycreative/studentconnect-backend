import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const app = createApp();

describe('starter API', () => {
  it('returns a healthy response', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ data: { status: 'ok' } });
    expect(res.headers['x-request-id']).toBeTruthy();
  });

  it('rejects access without a token', async () => {
    const res = await request(app).get('/v1/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');

    const onboardRes = await request(app).post('/v1/institutes/onboard').send({});
    expect(onboardRes.status).toBe(401);
    expect(onboardRes.body.error.code).toBe('UNAUTHENTICATED');

    const currentRes = await request(app).get('/v1/institutes/current');
    expect(currentRes.status).toBe(401);
    expect(currentRes.body.error.code).toBe('UNAUTHENTICATED');

    const classesRes = await request(app).get('/v1/classes');
    expect(classesRes.status).toBe(401);
    expect(classesRes.body.error.code).toBe('UNAUTHENTICATED');

    const studentsRes = await request(app).get('/v1/students');
    expect(studentsRes.status).toBe(401);
    expect(studentsRes.body.error.code).toBe('UNAUTHENTICATED');

    const feesRes = await request(app).get('/v1/fees/structures');
    expect(feesRes.status).toBe(401);
    expect(feesRes.body.error.code).toBe('UNAUTHENTICATED');

    const paymentsRes = await request(app).get('/v1/fees/payments');
    expect(paymentsRes.status).toBe(401);
    expect(paymentsRes.body.error.code).toBe('UNAUTHENTICATED');

    const attendanceSessionsRes = await request(app).get('/v1/attendance/sessions');
    expect(attendanceSessionsRes.status).toBe(401);
    expect(attendanceSessionsRes.body.error.code).toBe('UNAUTHENTICATED');

    const checkInRes = await request(app).post('/v1/attendance/check-in').send({});
    expect(checkInRes.status).toBe(401);
    expect(checkInRes.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('uses a safe error response for unknown routes', async () => {
    const res = await request(app).get('/missing');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
  });
});

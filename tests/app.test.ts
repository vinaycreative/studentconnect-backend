import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import express from 'express';
import { createApp } from '../src/app.js';
import { AppError, errorHandler } from '../src/middleware/error.middleware.js';

const app = createApp();

describe('clean foundation API', () => {
  describe('health endpoint', () => {
    it('returns a healthy status response', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: { status: 'ok' } });
      expect(res.headers['x-request-id']).toBeTruthy();
    });

    it('propagates an incoming valid request ID', async () => {
      const customId = 'req-custom-trace-12345';
      const res = await request(app).get('/health').set('x-request-id', customId);
      expect(res.status).toBe(200);
      expect(res.headers['x-request-id']).toBe(customId);
    });
  });

  describe('unknown route handling', () => {
    it('returns 404 NOT_FOUND for undefined routes', async () => {
      const res = await request(app).get('/missing-route');
      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        error: {
          code: 'NOT_FOUND',
          message: 'Route not found',
        },
      });
    });

    it('returns 404 NOT_FOUND for removed previous business routes', async () => {
      const endpoints = ['/v1/students', '/v1/fees', '/v1/auth/login', '/v1/me'];
      for (const endpoint of endpoints) {
        const res = await request(app).get(endpoint);
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }

      const removedPostRoutes = [
        '/v1/auth/institute/register',
        '/v1/institutes/onboarding/start',
        '/v1/institutes/onboarding/complete',
      ];
      for (const endpoint of removedPostRoutes) {
        const res = await request(app).post(endpoint).send({});
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
    });
  });

  describe('centralized error handling', () => {
    it('formats known AppError instances properly', async () => {
      const testApp = express();
      testApp.get('/test-app-error', (_req, _res, next) => {
        next(new AppError(400, 'BAD_REQUEST_TEST', 'Custom operational error message'));
      });
      testApp.use(errorHandler);

      const res = await request(testApp).get('/test-app-error');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: {
          code: 'BAD_REQUEST_TEST',
          message: 'Custom operational error message',
        },
      });
    });

    it('formats Zod validation errors as 400 VALIDATION_ERROR', async () => {
      const testApp = express();
      testApp.get('/test-zod-error', (_req, _res, next) => {
        const schema = z.object({ age: z.number() });
        try {
          schema.parse({ age: 'not-a-number' });
        } catch (err) {
          next(err);
        }
      });
      testApp.use(errorHandler);

      const res = await request(testApp).get('/test-zod-error');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request data',
        },
      });
    });

    it('safely obscures internal 500 errors', async () => {
      const testApp = express();
      testApp.get('/test-crash', () => {
        throw new Error('Database connection credentials leak or crash details');
      });
      testApp.use(errorHandler);

      const res = await request(testApp).get('/test-crash');
      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'Internal server error',
        },
      });
    });
  });
});

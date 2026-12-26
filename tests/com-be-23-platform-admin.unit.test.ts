import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

describe('COM-BE-23 platform communication administration routes', () => {
  const app = createApp();

  it.each([
    ['GET', '/v1/platform/communication/overview'],
    ['GET', '/v1/platform/communication/requests'],
    ['GET', '/v1/platform/communication/usage'],
    ['GET', '/v1/platform/communication/deliveries'],
    ['GET', '/v1/platform/communication/purchases'],
    ['GET', '/v1/platform/communication/operational-alerts'],
    ['POST', '/v1/platform/communication/institutes/2f7a422e-e695-4ee2-a378-4bd4699b23b2/credits/adjustments'],
  ] as const)('%s %s rejects requests without platform authentication', async (method, path) => {
    const response = method === 'GET' ? await request(app).get(path) : await request(app).post(path).send({});
    expect(response.status).toBe(401);
  });
});

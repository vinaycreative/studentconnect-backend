import { describe, expect, it } from 'vitest';
import type { Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createTenantMiddleware, requireRole } from '../src/shared/tenant.js';
import { AppError } from '../src/shared/errors.js';
import type { AuthContext } from '../src/shared/express.d.js';

describe('Tenant and RBAC Middleware', () => {
  const dummyDb = {} as unknown as SupabaseClient;

  function mockReq(options: {
    auth?: AuthContext;
    headerVal?: string;
  }): Request {
    return {
      auth: options.auth,
      header: (name: string) => (name.toLowerCase() === 'x-institute-id' ? options.headerVal : undefined),
    } as unknown as Request;
  }

  it('rejects unauthenticated requests', async () => {
    const middleware = createTenantMiddleware();
    const req = mockReq({});
    let error: unknown;
    await middleware(req, {} as Response, (err) => {
      error = err;
    });

    expect(error).toBeInstanceOf(AppError);
    if (error instanceof AppError) {
      expect(error.status).toBe(401);
      expect(error.code).toBe('UNAUTHENTICATED');
    }
  });

  it('rejects user with no active institute memberships', async () => {
    const middleware = createTenantMiddleware({
      fetchMemberships: async () => [],
    });
    const req = mockReq({ auth: { userId: 'u1', email: 'u1@test.com', db: dummyDb } });
    let error: unknown;
    await middleware(req, {} as Response, (err) => {
      error = err;
    });

    expect(error).toBeInstanceOf(AppError);
    if (error instanceof AppError) {
      expect(error.status).toBe(403);
      expect(error.code).toBe('NO_TENANT_MEMBERSHIP');
    }
  });

  it('auto-resolves single membership when header is omitted', async () => {
    const middleware = createTenantMiddleware({
      fetchMemberships: async () => [
        {
          id: 'm1',
          institute_id: 'inst-1',
          branch_id: 'br-1',
          role: 'institute_admin',
          status: 'active',
        },
      ],
    });
    const req = mockReq({ auth: { userId: 'u1', email: 'u1@test.com', db: dummyDb } });
    let calledNext = false;
    await middleware(req, {} as Response, (err) => {
      if (!err) calledNext = true;
    });

    expect(calledNext).toBe(true);
    expect(req.auth?.instituteId).toBe('inst-1');
    expect(req.auth?.branchId).toBe('br-1');
    expect(req.auth?.role).toBe('institute_admin');
    expect(req.auth?.membershipId).toBe('m1');
  });

  it('demands x-institute-id header when user belongs to multiple institutes', async () => {
    const middleware = createTenantMiddleware({
      fetchMemberships: async () => [
        { id: 'm1', institute_id: 'inst-1', branch_id: null, role: 'teacher', status: 'active' },
        { id: 'm2', institute_id: 'inst-2', branch_id: null, role: 'student', status: 'active' },
      ],
    });
    const req = mockReq({ auth: { userId: 'u1', email: 'u1@test.com', db: dummyDb } });
    let error: unknown;
    await middleware(req, {} as Response, (err) => {
      error = err;
    });

    expect(error).toBeInstanceOf(AppError);
    if (error instanceof AppError) {
      expect(error.status).toBe(400);
      expect(error.code).toBe('TENANT_HEADER_REQUIRED');
    }
  });

  it('successfully resolves requested institute from header', async () => {
    const middleware = createTenantMiddleware({
      fetchMemberships: async () => [
        { id: 'm1', institute_id: 'inst-1', branch_id: null, role: 'teacher', status: 'active' },
        { id: 'm2', institute_id: 'inst-2', branch_id: 'br-2', role: 'student', status: 'active' },
      ],
    });
    const req = mockReq({ auth: { userId: 'u1', email: 'u1@test.com', db: dummyDb }, headerVal: 'inst-2' });
    let calledNext = false;
    await middleware(req, {} as Response, (err) => {
      if (!err) calledNext = true;
    });

    expect(calledNext).toBe(true);
    expect(req.auth?.instituteId).toBe('inst-2');
    expect(req.auth?.role).toBe('student');
    expect(req.auth?.branchId).toBe('br-2');
  });

  it('blocks access when requesting an institute the user is not a member of', async () => {
    const middleware = createTenantMiddleware({
      fetchMemberships: async () => [
        { id: 'm1', institute_id: 'inst-1', branch_id: null, role: 'teacher', status: 'active' },
      ],
    });
    const req = mockReq({ auth: { userId: 'u1', email: 'u1@test.com', db: dummyDb }, headerVal: 'foreign-institute' });
    let error: unknown;
    await middleware(req, {} as Response, (err) => {
      error = err;
    });

    expect(error).toBeInstanceOf(AppError);
    if (error instanceof AppError) {
      expect(error.status).toBe(403);
      expect(error.code).toBe('FORBIDDEN');
    }
  });

  it('enforces RBAC permissions', () => {
    const checkAdmin = requireRole(['institute_admin']);

    // Admin allowed
    const adminReq = { auth: { userId: 'u1', email: null, db: dummyDb, instituteId: 'inst-1', role: 'institute_admin' } } as Request;
    let adminPassed = false;
    checkAdmin(adminReq, {} as Response, (err) => {
      if (!err) adminPassed = true;
    });
    expect(adminPassed).toBe(true);

    // Teacher forbidden
    const teacherReq = { auth: { userId: 'u1', email: null, db: dummyDb, instituteId: 'inst-1', role: 'teacher' } } as Request;
    let teacherError: unknown;
    checkAdmin(teacherReq, {} as Response, (err) => {
      teacherError = err;
    });
    expect(teacherError).toBeInstanceOf(AppError);
    if (teacherError instanceof AppError) {
      expect(teacherError.status).toBe(403);
      expect(teacherError.code).toBe('INSUFFICIENT_PERMISSIONS');
    }

    // Missing tenant context error
    const noTenantReq = { auth: { userId: 'u1', email: null, db: dummyDb } } as Request;
    let noTenantError: unknown;
    checkAdmin(noTenantReq, {} as Response, (err) => {
      noTenantError = err;
    });
    expect(noTenantError).toBeInstanceOf(AppError);
    if (noTenantError instanceof AppError) {
      expect(noTenantError.status).toBe(400);
      expect(noTenantError.code).toBe('TENANT_CONTEXT_MISSING');
    }
  });
});

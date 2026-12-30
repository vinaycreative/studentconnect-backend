import type { NextFunction, Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as dbModule from '../src/config/db.js';
import {
  requireStudentActiveSubscription,
  resolveStudentInstituteContext,
} from '../src/middleware/student-institute-context.middleware.js';
import { subscriptionsService } from '../src/modules/platform/subscriptions/index.js';
import type { InstituteEntitlementSnapshot } from '../src/modules/platform/subscriptions/subscriptions.types.js';

const AUTH_ID = '01950000-0000-7000-8000-000000000001';
const INST_A = '01950000-0000-7000-8000-000000000010';
const INST_B = '01950000-0000-7000-8000-000000000020';
const STUDENT_A = '01950000-0000-7000-8000-000000000100';

const makeSnapshot = (
  instituteId: string,
  overrides: Partial<InstituteEntitlementSnapshot>,
): InstituteEntitlementSnapshot => ({
  institute_id: instituteId,
  institute_status: 'active',
  subscription_status: 'active',
  access_mode: 'full',
  is_effective: true,
  business_operations_enabled: true,
  subscription: null,
  entitlements: [
    {
      feature_key: 'student_portal.enabled',
      is_enabled: true,
      limit_value: null,
      unlimited: false,
      value_type: 'boolean',
      source: 'plan_default',
    } as never,
    {
      feature_key: 'academic.enabled',
      is_enabled: true,
      limit_value: null,
      unlimited: false,
      value_type: 'boolean',
      source: 'plan_default',
    } as never,
  ],
  usage: [],
  ...overrides,
});

const mockAdminDb = (
  studentRow: { id: string; student_code: string; status: string } | null,
  instituteRow: { id: string; status: string } | null,
) => {
  const from = (table: string) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      maybeSingle: async () => ({
        data: table === 'students' ? studentRow : instituteRow,
        error: null,
      }),
    };
    return chain;
  };
  vi.spyOn(dbModule, 'adminDb').mockReturnValue({ from } as never);
};

describe('SUB-BE-13 Student Portal subscription access control (unit)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('grants full access for active subscription with entitled student portal', async () => {
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'active' },
      { id: INST_A, status: 'active' },
    );
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot(INST_A, { access_mode: 'full', business_operations_enabled: true }),
    );

    const ctx = await resolveStudentInstituteContext(AUTH_ID, INST_A, 'academic.enabled');
    expect(ctx).toEqual({
      instituteId: INST_A,
      studentId: STUDENT_A,
      studentCode: 'STU-001',
      accessMode: 'full',
      restrictionReason: null,
    });
  });

  it('grants read_only access for expired or ended-cancelled subscriptions without exposing billing details', async () => {
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'active' },
      { id: INST_A, status: 'active' },
    );
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot(INST_A, {
        subscription_status: 'expired',
        access_mode: 'read_only',
        is_effective: false,
        business_operations_enabled: false,
        entitlements: [],
      }),
    );

    const ctx = await resolveStudentInstituteContext(AUTH_ID, INST_A, 'academic.enabled');
    expect(ctx).toEqual({
      instituteId: INST_A,
      studentId: STUDENT_A,
      studentCode: 'STU-001',
      accessMode: 'read_only',
      restrictionReason: 'INSTITUTE_SUBSCRIPTION_EXPIRED',
    });
  });

  it('denies unsubscribed institutes, suspended students, deactivated institutes, and disabled portal entitlements', async () => {
    // Unsubscribed / denied
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'active' },
      { id: INST_A, status: 'active' },
    );
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot(INST_A, {
        subscription_status: 'unsubscribed',
        access_mode: 'denied',
        is_effective: false,
        business_operations_enabled: false,
      }),
    );
    await expect(resolveStudentInstituteContext(AUTH_ID, INST_A)).rejects.toMatchObject({
      status: 403,
      code: 'SUBSCRIPTION_REQUIRED',
    });

    // Suspended student
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'suspended' },
      { id: INST_A, status: 'active' },
    );
    await expect(resolveStudentInstituteContext(AUTH_ID, INST_A)).rejects.toMatchObject({
      status: 403,
      code: 'STUDENT_MEMBERSHIP_RESTRICTED',
    });

    // Deactivated institute
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'active' },
      { id: INST_A, status: 'deactivated' },
    );
    await expect(resolveStudentInstituteContext(AUTH_ID, INST_A)).rejects.toMatchObject({
      status: 403,
      code: 'INSTITUTE_UNAVAILABLE',
    });

    // Disabled student_portal.enabled in full mode
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'active' },
      { id: INST_A, status: 'active' },
    );
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot(INST_A, {
        access_mode: 'full',
        business_operations_enabled: true,
        entitlements: [],
      }),
    );
    await expect(resolveStudentInstituteContext(AUTH_ID, INST_A)).rejects.toMatchObject({
      status: 403,
      code: 'STUDENT_PORTAL_DISABLED',
    });

    // Disabled required feature in full mode
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'active' },
      { id: INST_A, status: 'active' },
    );
    vi.spyOn(subscriptionsService, 'resolveEffectiveForInstitute').mockResolvedValueOnce(
      makeSnapshot(INST_A, {
        access_mode: 'full',
        business_operations_enabled: true,
        entitlements: [
          {
            feature_key: 'student_portal.enabled',
            is_enabled: true,
            limit_value: null,
            unlimited: false,
            value_type: 'boolean',
            source: 'plan_default',
          } as never,
        ],
      }),
    );
    await expect(
      resolveStudentInstituteContext(AUTH_ID, INST_A, 'academic.enabled'),
    ).rejects.toMatchObject({
      status: 403,
      code: 'FEATURE_NOT_ENTITLED',
    });
  });

  it('keeps multi-institute subscription resolution independent', async () => {
    mockAdminDb(
      { id: STUDENT_A, student_code: 'STU-001', status: 'active' },
      { id: INST_A, status: 'active' },
    );
    const spy = vi
      .spyOn(subscriptionsService, 'resolveEffectiveForInstitute')
      .mockResolvedValueOnce(
        makeSnapshot(INST_A, { access_mode: 'full', business_operations_enabled: true }),
      )
      .mockResolvedValueOnce(
        makeSnapshot(INST_B, {
          subscription_status: 'expired',
          access_mode: 'read_only',
          is_effective: false,
          business_operations_enabled: false,
        }),
      );

    const ctxA = await resolveStudentInstituteContext(AUTH_ID, INST_A);
    const ctxB = await resolveStudentInstituteContext(AUTH_ID, INST_B);

    expect(spy).toHaveBeenNthCalledWith(1, INST_A);
    expect(spy).toHaveBeenNthCalledWith(2, INST_B);
    expect(ctxA.accessMode).toBe('full');
    expect(ctxB.accessMode).toBe('read_only');
  });

  it('rejects mutations in read_only mode with student-safe SUBSCRIPTION_READ_ONLY error', () => {
    const next = vi.fn() as unknown as NextFunction;

    // Full -> passes
    requireStudentActiveSubscription(
      {
        studentInstituteContext: {
          instituteId: INST_A,
          studentId: STUDENT_A,
          studentCode: 'STU-001',
          accessMode: 'full',
          restrictionReason: null,
        },
      } as Request,
      {} as Response,
      next,
    );
    expect(next).toHaveBeenCalledTimes(1);

    // Read-only -> 403 SUBSCRIPTION_READ_ONLY with safe message
    let caught: unknown;
    try {
      requireStudentActiveSubscription(
        {
          studentInstituteContext: {
            instituteId: INST_A,
            studentId: STUDENT_A,
            studentCode: 'STU-001',
            accessMode: 'read_only',
            restrictionReason: 'INSTITUTE_SUBSCRIPTION_EXPIRED',
          },
        } as Request,
        {} as Response,
        next,
      );
    } catch (err) {
      caught = err;
    }
    expect(caught).toMatchObject({
      status: 403,
      code: 'SUBSCRIPTION_READ_ONLY',
      message: "Your institute's subscription has expired. You currently have read-only access.",
    });
    const message = (caught as Error).message.toLowerCase();
    expect(message).not.toMatch(/price|billing|invoice|renew|purchase|upgrade|payment|₹|\$/);

    // Denied -> 403 SUBSCRIPTION_REQUIRED
    expect(() =>
      requireStudentActiveSubscription(
        {
          studentInstituteContext: {
            instituteId: INST_A,
            studentId: STUDENT_A,
            studentCode: 'STU-001',
            accessMode: 'denied',
            restrictionReason: null,
          },
        } as Request,
        {} as Response,
        next,
      ),
    ).toThrow(/unavailable/i);
  });
});

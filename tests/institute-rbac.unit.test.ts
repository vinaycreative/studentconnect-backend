import { randomUUID } from 'node:crypto';
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createRequireBranchAccess } from '../src/middleware/branch-access.middleware.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { requireInstituteAuthorization } from '../src/middleware/institute-authorization.middleware.js';
import {
  createRequireAnyInstitutePermission,
  createRequireInstitutePermission,
} from '../src/middleware/institute-rbac.middleware.js';
import {
  createInstituteRoleSchema,
  setMemberBranchAccessSchema,
  setMemberRolesSchema,
  updateInstituteRoleSchema,
} from '../src/modules/institutes/rbac/institute-rbac.schema.js';
import type { BranchAccessContext, InstituteRbacContext } from '../src/shared/express.d.js';

const instituteId = randomUUID();
const memberId = randomUUID();
const branch1 = randomUUID();
const branch2 = randomUUID();
const branchInactive = randomUUID();

const injectContext = (overrides: {
  isOwner?: boolean;
  branchAccessType?: 'all' | 'selected';
} = {}): RequestHandler => {
  return (req, _res, next) => {
    req.instituteAuth = {
      authId: randomUUID(),
      sessionId: randomUUID(),
      accessToken: 'unit-token',
    };
    req.instituteContext = {
      instituteId,
      memberId,
      branchAccessType: overrides.branchAccessType ?? 'selected',
      isOwner: overrides.isOwner ?? false,
      instituteStatus: 'active',
    };
    next();
  };
};

describe('Task 08 — institute RBAC & branch authorization unit tests', () => {
  describe('schemas', () => {
    it('validates role creation and rejects system_key injection', () => {
      const parsed = createInstituteRoleSchema.parse({
        name: '  Batch Coordinator  ',
        description: 'Manages batch scheduling',
        permission_ids: [randomUUID()],
      });
      expect(parsed.name).toBe('Batch Coordinator');

      expect(() =>
        createInstituteRoleSchema.parse({
          name: 'Spoofed',
          system_key: 'administrator',
        }),
      ).toThrow();

      expect(() =>
        createInstituteRoleSchema.parse({
          name: 'A',
        }),
      ).toThrow();
    });

    it('requires at least one field for role updates and validates branch access inputs', () => {
      expect(() => updateInstituteRoleSchema.parse({})).toThrow();
      expect(
        updateInstituteRoleSchema.parse({ status: 'inactive' }).status,
      ).toBe('inactive');

      expect(() =>
        setMemberBranchAccessSchema.parse({
          branch_access_type: 'all',
          branch_ids: [branch1],
        }),
      ).toThrow();

      const selected = setMemberBranchAccessSchema.parse({
        branch_access_type: 'selected',
        branch_ids: [branch1, branch2],
      });
      expect(selected.branch_ids).toHaveLength(2);

      expect(setMemberRolesSchema.parse({ role_ids: [] }).role_ids).toEqual([]);
    });
  });

  describe('permission middleware', () => {
    const buildPermApp = (
      isOwner: boolean,
      permissions: string[],
      mode: 'all' | 'any' = 'all',
    ) => {
      const app = express();
      const loadAuthorization = async (): Promise<InstituteRbacContext> => ({
        instituteId,
        memberId,
        isOwner,
        roles: [],
        permissions,
      });

      const guard =
        mode === 'all'
          ? createRequireInstitutePermission(['members.manage', 'roles.manage'], {
              loadAuthorization,
            })
          : createRequireAnyInstitutePermission(['members.manage', 'branches.manage'], {
              loadAuthorization,
            });

      app.get('/op', injectContext({ isOwner }), guard, (req, res) => {
        res.status(200).json({ data: { rbac: req.instituteRbac } });
      });
      app.use(errorHandler);
      return app;
    };

    it('grants institute owners access even with zero assigned roles', async () => {
      const app = buildPermApp(true, []);
      const res = await request(app).get('/op').expect(200);
      expect(res.body.data.rbac.isOwner).toBe(true);
    });

    it('enforces additive multi-role permissions and denies missing permissions', async () => {
      const allowedApp = buildPermApp(false, ['members.manage', 'roles.manage'], 'all');
      await request(allowedApp).get('/op').expect(200);

      const deniedApp = buildPermApp(false, ['members.manage'], 'all');
      const denied = await request(deniedApp).get('/op').expect(403);
      expect(denied.body.error.code).toBe('PERMISSION_DENIED');

      const anyApp = buildPermApp(false, ['branches.manage'], 'any');
      await request(anyApp).get('/op').expect(200);
    });
  });

  describe('branch access middleware', () => {
    const allBranches: BranchAccessContext = {
      instituteId,
      memberId,
      branchAccessType: 'all',
      isAllBranches: true,
      branches: [
        { id: branch1, code: 'MAIN', name: 'Main Branch', is_default: true, status: 'active' },
        { id: branch2, code: 'NORTH', name: 'North Branch', is_default: false, status: 'active' },
        {
          id: branchInactive,
          code: 'OLD',
          name: 'Old Branch',
          is_default: false,
          status: 'inactive',
        },
      ],
      allowedBranchIds: [branch1, branch2, branchInactive],
      activeBranchIds: [branch1, branch2],
    };

    const selectedBranches: BranchAccessContext = {
      instituteId,
      memberId,
      branchAccessType: 'selected',
      isAllBranches: false,
      branches: [
        { id: branch1, code: 'MAIN', name: 'Main Branch', is_default: true, status: 'active' },
      ],
      allowedBranchIds: [branch1],
      activeBranchIds: [branch1],
    };

    const buildBranchApp = (ctx: BranchAccessContext, requireActiveBranch = true) => {
      const app = express();
      app.use(express.json());
      const guard = createRequireBranchAccess({
        requireActiveBranch,
        bodyField: 'branch_id',
        resolveBranchAccess: async () => ctx,
      });

      app.post(
        '/ops/:branchId',
        injectContext({ branchAccessType: ctx.branchAccessType }),
        guard,
        (req, res) => {
          res.status(200).json({ data: { branchContext: req.branchContext } });
        },
      );
      app.post(
        '/ops',
        injectContext({ branchAccessType: ctx.branchAccessType }),
        guard,
        (req, res) => {
          res.status(200).json({ data: { branchContext: req.branchContext } });
        },
      );
      app.use(errorHandler);
      return app;
    };

    it('enforces selected-branch access, rejects unauthorized/conflicting/inactive branches', async () => {
      const selectedApp = buildBranchApp(selectedBranches);

      // Authorized branch via param
      const ok = await request(selectedApp).post(`/ops/${branch1}`).expect(200);
      expect(ok.body.data.branchContext.branchId).toBe(branch1);

      // Unauthorized branch for selected member
      const denied = await request(selectedApp).post(`/ops/${branch2}`).expect(403);
      expect(denied.body.error.code).toBe('BRANCH_ACCESS_DENIED');

      // Conflicting param vs header
      const conflict = await request(selectedApp)
        .post(`/ops/${branch1}`)
        .set('x-branch-id', branch2)
        .expect(400);
      expect(conflict.body.error.code).toBe('CONFLICTING_BRANCH_CONTEXT');

      // Missing branch context
      const missing = await request(selectedApp).post('/ops').send({}).expect(400);
      expect(missing.body.error.code).toBe('BRANCH_CONTEXT_REQUIRED');

      // Body field branch context
      await request(selectedApp).post('/ops').send({ branch_id: branch1 }).expect(200);
    });

    it('enforces active branch check for writes and returns 404 for nonexistent branch when all-branch', async () => {
      const allApp = buildBranchApp(allBranches, true);
      const inactive = await request(allApp).post(`/ops/${branchInactive}`).expect(403);
      expect(inactive.body.error.code).toBe('BRANCH_INACTIVE');

      const missing = await request(allApp).post(`/ops/${randomUUID()}`).expect(404);
      expect(missing.body.error.code).toBe('BRANCH_NOT_FOUND');

      const allowInactiveApp = buildBranchApp(allBranches, false);
      await request(allowInactiveApp).post(`/ops/${branchInactive}`).expect(200);
    });
  });

  describe('composed authorization middleware', () => {
    it('builds canonical middleware chain in order', () => {
      const chain = requireInstituteAuthorization({
        feature: 'academic.enabled',
        permissions: ['roles.manage'],
        branch: true,
      });
      expect(chain).toHaveLength(6);

      const noSubChain = requireInstituteAuthorization({
        requireSubscription: false,
        anyPermission: ['members.manage', 'roles.manage'],
      });
      expect(noSubChain).toHaveLength(3);
    });
  });
});

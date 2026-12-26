import { Router } from 'express';
import { z } from 'zod';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import { requireAnyPlatformPermission, requirePlatformPermission } from '../../../middleware/platform-rbac.middleware.js';
import {
  assignManagedSenderSchema,
  createSenderIdentitySchema,
  listSendersQuerySchema,
  senderActionSchema,
  simulatedVerificationSchema,
  updateSenderIdentitySchema,
} from './contracts.js';
import {
  activateSenderIdentity,
  applySenderVerificationOutcome,
  assignManagedSenderToInstitute,
  createSenderIdentity,
  disableSenderIdentity,
  getSenderIdentity,
  listSenderIdentities,
  unassignManagedSenderFromInstitute,
  updateSenderIdentity,
} from './senders.service.js';

export const platformSendersRouter = Router();
const guard = [requirePlatformAuth, requirePlatformPermission('communication.providers.manage')];
const readGuard = [requirePlatformAuth, requireAnyPlatformPermission('communication.platform.read', 'communication.providers.manage')];
const idParam = (raw: unknown) => z.uuid().parse(raw);

platformSendersRouter.get('/', ...readGuard, async (req, res) => {
  const query = listSendersQuerySchema.parse(req.query);
  const data = await listSenderIdentities({ ownershipModel: 'managed' }, query);
  res.json({ data });
});

platformSendersRouter.post('/', ...guard, async (req, res) => {
  const body = createSenderIdentitySchema.parse(req.body);
  const data = await createSenderIdentity(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    body,
  );
  res.status(201).json({ data });
});

platformSendersRouter.get('/:id', ...readGuard, async (req, res) => {
  const data = await getSenderIdentity(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
  );
  res.json({ data });
});

platformSendersRouter.patch('/:id', ...guard, async (req, res) => {
  const body = updateSenderIdentitySchema.parse(req.body);
  const data = await updateSenderIdentity(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

platformSendersRouter.post('/:id/assignments', ...guard, async (req, res) => {
  const body = assignManagedSenderSchema.parse(req.body);
  const data = await assignManagedSenderToInstitute(req.platformAuth!.authId, idParam(req.params.id), body.institute_id);
  res.status(201).json({ data });
});

platformSendersRouter.delete('/:id/assignments/:instituteId', ...guard, async (req, res) => {
  const data = await unassignManagedSenderFromInstitute(idParam(req.params.id), idParam(req.params.instituteId));
  res.json({ data });
});

platformSendersRouter.post('/:id/simulate-verification', ...guard, async (req, res) => {
  const body = simulatedVerificationSchema.parse(req.body);
  const data = await applySenderVerificationOutcome(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body,
    'simulated',
  );
  res.json({ data });
});

platformSendersRouter.post('/:id/activate', ...guard, async (req, res) => {
  const body = senderActionSchema.parse(req.body ?? {});
  const data = await activateSenderIdentity(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

platformSendersRouter.post('/:id/disable', ...guard, async (req, res) => {
  const body = senderActionSchema.parse(req.body ?? {});
  const data = await disableSenderIdentity(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

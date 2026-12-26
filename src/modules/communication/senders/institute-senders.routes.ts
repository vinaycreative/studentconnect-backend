import { Router } from 'express';
import { z } from 'zod';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import {
  createSenderIdentitySchema,
  listSendersQuerySchema,
  selectDefaultSenderSchema,
  senderActionSchema,
  simulatedVerificationSchema,
  updateSenderIdentitySchema,
} from './contracts.js';
import {
  activateSenderIdentity,
  applySenderVerificationOutcome,
  createSenderIdentity,
  disableSenderIdentity,
  getSenderIdentity,
  listDefaultSenderIdentities,
  listSenderIdentities,
  setDefaultSenderIdentity,
  updateSenderIdentity,
} from './senders.service.js';

export const instituteSendersRouter = Router({ mergeParams: true });
const readAuth = requireInstituteAuthorization({ permissions: ['communication.providers.read'] });
const manageAuth = requireInstituteAuthorization({ permissions: ['communication.providers.manage'] });
const idParam = (raw: unknown) => z.uuid().parse(raw);

instituteSendersRouter.get('/communication/sender-identities/defaults', ...readAuth, async (req, res) => {
  const data = await listDefaultSenderIdentities(req.instituteContext!.instituteId);
  res.json({ data: { defaults: data } });
});

instituteSendersRouter.put('/communication/sender-identities/defaults', ...manageAuth, async (req, res) => {
  const body = selectDefaultSenderSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await setDefaultSenderIdentity(ctx.instituteId, ctx.memberId, body);
  res.json({ data });
});

instituteSendersRouter.get('/communication/sender-identities/available', ...readAuth, async (req, res) => {
  const query = listSendersQuerySchema.parse(req.query);
  const data = await listSenderIdentities(
    { ownershipModel: 'available_for_institute', instituteId: req.instituteContext!.instituteId },
    query,
  );
  res.json({ data });
});

instituteSendersRouter.get('/communication/sender-identities', ...readAuth, async (req, res) => {
  const query = listSendersQuerySchema.parse(req.query);
  const data = await listSenderIdentities(
    { ownershipModel: 'institute', instituteId: req.instituteContext!.instituteId },
    query,
  );
  res.json({ data });
});

instituteSendersRouter.post('/communication/sender-identities', ...manageAuth, async (req, res) => {
  const body = createSenderIdentitySchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await createSenderIdentity(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    body,
  );
  res.status(201).json({ data });
});

instituteSendersRouter.get('/communication/sender-identities/:id', ...readAuth, async (req, res) => {
  const ctx = req.instituteContext!;
  const data = await getSenderIdentity(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
  );
  res.json({ data });
});

instituteSendersRouter.patch('/communication/sender-identities/:id', ...manageAuth, async (req, res) => {
  const body = updateSenderIdentitySchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await updateSenderIdentity(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

instituteSendersRouter.post('/communication/sender-identities/:id/simulate-verification', ...manageAuth, async (req, res) => {
  const body = simulatedVerificationSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await applySenderVerificationOutcome(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body,
    'simulated',
  );
  res.json({ data });
});

instituteSendersRouter.post('/communication/sender-identities/:id/activate', ...manageAuth, async (req, res) => {
  const body = senderActionSchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await activateSenderIdentity(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

instituteSendersRouter.post('/communication/sender-identities/:id/disable', ...manageAuth, async (req, res) => {
  const body = senderActionSchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await disableSenderIdentity(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

import { Router } from 'express';
import { z } from 'zod';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import {
  activateProviderConfig,
  createProviderConfig,
  createProviderConfigSchema,
  disableProviderConfig,
  getProviderConfigSafe,
  listProviderConfigs,
  listProvidersQuerySchema,
  replaceCredentialsSchema,
  replaceProviderCredentials,
  selectChannelProviderSchema,
  selectInstituteChannelProvider,
  statusTransitionSchema,
  updateProviderConfig,
  updateProviderConfigSchema,
  validateProviderActionSchema,
  validateProviderConfigState,
} from './providers.service.js';
import { describeSupportedProviders } from './registry.js';

export const instituteProvidersRouter = Router({ mergeParams: true });
const readAuth = requireInstituteAuthorization({ permissions: ['communication.providers.read'] });
const manageAuth = requireInstituteAuthorization({ permissions: ['communication.providers.manage'] });
const idParam = (raw: unknown) => z.uuid().parse(raw);

instituteProvidersRouter.get('/communication/providers/supported', ...readAuth, (_req, res) => {
  res.json({ data: { providers: describeSupportedProviders() } });
});

instituteProvidersRouter.get('/communication/providers/managed', ...readAuth, async (req, res) => {
  const query = listProvidersQuerySchema.parse(req.query);
  const data = await listProviderConfigs({ ownershipModel: 'managed_active_for_institute' }, query);
  res.json({ data });
});

instituteProvidersRouter.post('/communication/providers/select', ...manageAuth, async (req, res) => {
  const body = selectChannelProviderSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await selectInstituteChannelProvider(ctx.instituteId, ctx.memberId, body);
  res.json({ data });
});

instituteProvidersRouter.get('/communication/providers', ...readAuth, async (req, res) => {
  const query = listProvidersQuerySchema.parse(req.query);
  const data = await listProviderConfigs(
    { ownershipModel: 'institute', instituteId: req.instituteContext!.instituteId },
    query,
  );
  res.json({ data });
});

instituteProvidersRouter.post('/communication/providers', ...manageAuth, async (req, res) => {
  const body = createProviderConfigSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await createProviderConfig(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    body,
  );
  res.status(201).json({ data });
});

instituteProvidersRouter.get('/communication/providers/:id', ...readAuth, async (req, res) => {
  const ctx = req.instituteContext!;
  const data = await getProviderConfigSafe(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
  );
  res.json({ data });
});

instituteProvidersRouter.patch('/communication/providers/:id', ...manageAuth, async (req, res) => {
  const body = updateProviderConfigSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await updateProviderConfig(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

instituteProvidersRouter.put('/communication/providers/:id/credentials', ...manageAuth, async (req, res) => {
  const body = replaceCredentialsSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await replaceProviderCredentials(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

instituteProvidersRouter.post('/communication/providers/:id/validate', ...manageAuth, async (req, res) => {
  const body = validateProviderActionSchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await validateProviderConfigState(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

instituteProvidersRouter.post('/communication/providers/:id/activate', ...manageAuth, async (req, res) => {
  const body = statusTransitionSchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await activateProviderConfig(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

instituteProvidersRouter.post('/communication/providers/:id/disable', ...manageAuth, async (req, res) => {
  const body = statusTransitionSchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await disableProviderConfig(
    { ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

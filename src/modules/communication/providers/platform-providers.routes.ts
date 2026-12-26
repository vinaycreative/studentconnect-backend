import { Router } from 'express';
import { z } from 'zod';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import { requireAnyPlatformPermission, requirePlatformPermission } from '../../../middleware/platform-rbac.middleware.js';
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
  statusTransitionSchema,
  updateProviderConfig,
  updateProviderConfigSchema,
  validateProviderActionSchema,
  validateProviderConfigState,
} from './providers.service.js';
import { describeSupportedProviders } from './registry.js';

export const platformProvidersRouter = Router();
const guard = [requirePlatformAuth, requirePlatformPermission('communication.providers.manage')];
const readGuard = [requirePlatformAuth, requireAnyPlatformPermission('communication.platform.read', 'communication.providers.manage')];
const idParam = (raw: unknown) => z.uuid().parse(raw);

platformProvidersRouter.get('/supported', ...readGuard, (_req, res) => {
  res.json({ data: { providers: describeSupportedProviders() } });
});

platformProvidersRouter.get('/', ...readGuard, async (req, res) => {
  const query = listProvidersQuerySchema.parse(req.query);
  const data = await listProviderConfigs({ ownershipModel: 'managed' }, query);
  res.json({ data });
});

platformProvidersRouter.post('/', ...guard, async (req, res) => {
  const body = createProviderConfigSchema.parse(req.body);
  const data = await createProviderConfig(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    body,
  );
  res.status(201).json({ data });
});

platformProvidersRouter.get('/:id', ...readGuard, async (req, res) => {
  const data = await getProviderConfigSafe(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
  );
  res.json({ data });
});

platformProvidersRouter.patch('/:id', ...guard, async (req, res) => {
  const body = updateProviderConfigSchema.parse(req.body);
  const data = await updateProviderConfig(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

platformProvidersRouter.put('/:id/credentials', ...guard, async (req, res) => {
  const body = replaceCredentialsSchema.parse(req.body);
  const data = await replaceProviderCredentials(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

platformProvidersRouter.post('/:id/validate', ...guard, async (req, res) => {
  const body = validateProviderActionSchema.parse(req.body ?? {});
  const data = await validateProviderConfigState(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body,
  );
  res.json({ data });
});

platformProvidersRouter.post('/:id/activate', ...guard, async (req, res) => {
  const body = statusTransitionSchema.parse(req.body ?? {});
  const data = await activateProviderConfig(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

platformProvidersRouter.post('/:id/disable', ...guard, async (req, res) => {
  const body = statusTransitionSchema.parse(req.body ?? {});
  const data = await disableProviderConfig(
    { ownershipModel: 'managed', platformAuthId: req.platformAuth!.authId },
    idParam(req.params.id),
    body.expected_version,
  );
  res.json({ data });
});

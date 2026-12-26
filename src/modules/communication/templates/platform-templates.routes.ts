import { Router } from 'express';
import { z } from 'zod';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import { requireAnyPlatformPermission, requirePlatformPermission } from '../../../middleware/platform-rbac.middleware.js';
import {
  activateTemplateSchema,
  createApprovalSchema,
  createSystemTemplateSchema,
  createTemplateVersionSchema,
  listTemplatesQuerySchema,
  previewTemplateSchema,
  simulatedApprovalOutcomeSchema,
  updateDraftTemplateSchema,
} from './contracts.js';
import {
  activateTemplateVersion,
  applySimulatedTemplateApproval,
  archiveTemplateVersion,
  createNewTemplateVersion,
  createSystemTemplate,
  createTemplateApproval,
  getTemplateById,
  listTemplateApprovals,
  listTemplates,
  previewTemplate,
  updateDraftTemplate,
} from './templates.service.js';
import { TEMPLATE_VARIABLES } from './variables.js';

export const platformTemplatesRouter = Router();
const guard = [requirePlatformAuth, requirePlatformPermission('communication.templates.manage')];
const readGuard = [requirePlatformAuth, requireAnyPlatformPermission('communication.platform.read', 'communication.templates.manage')];
const idParam = (raw: unknown) => z.uuid().parse(raw);

platformTemplatesRouter.get('/variables', ...readGuard, (_req, res) => {
  res.json({ data: { variables: Object.values(TEMPLATE_VARIABLES) } });
});

platformTemplatesRouter.get('/approvals', ...readGuard, async (req, res) => {
  const templateId = typeof req.query.template_id === 'string' ? idParam(req.query.template_id) : undefined;
  const data = await listTemplateApprovals({ ownershipModel: 'managed' }, templateId);
  res.json({ data: { approvals: data } });
});

platformTemplatesRouter.post('/approvals', ...guard, async (req, res) => {
  const body = createApprovalSchema.parse(req.body);
  const data = await createTemplateApproval({ ownershipModel: 'managed' }, body);
  res.status(201).json({ data });
});

platformTemplatesRouter.post('/approvals/:approvalId/simulate-outcome', ...guard, async (req, res) => {
  const body = simulatedApprovalOutcomeSchema.parse(req.body);
  const data = await applySimulatedTemplateApproval({ ownershipModel: 'managed' }, idParam(req.params.approvalId), body);
  res.json({ data });
});

platformTemplatesRouter.get('/', ...readGuard, async (req, res) => {
  const query = listTemplatesQuerySchema.parse(req.query);
  const data = await listTemplates({ ownershipModel: 'system' }, query);
  res.json({ data });
});

platformTemplatesRouter.post('/', ...guard, async (req, res) => {
  const body = createSystemTemplateSchema.parse(req.body);
  const data = await createSystemTemplate(req.platformAuth!.authId, body);
  res.status(201).json({ data });
});

platformTemplatesRouter.get('/:id', ...readGuard, async (req, res) => {
  const data = await getTemplateById({ ownershipModel: 'system', platformAuthId: req.platformAuth!.authId }, idParam(req.params.id));
  res.json({ data });
});

platformTemplatesRouter.patch('/:id', ...guard, async (req, res) => {
  const body = updateDraftTemplateSchema.parse(req.body);
  const data = await updateDraftTemplate({ ownershipModel: 'system', platformAuthId: req.platformAuth!.authId }, idParam(req.params.id), body);
  res.json({ data });
});

platformTemplatesRouter.post('/:id/versions', ...guard, async (req, res) => {
  const body = createTemplateVersionSchema.parse(req.body);
  const data = await createNewTemplateVersion({ ownershipModel: 'system', platformAuthId: req.platformAuth!.authId }, idParam(req.params.id), body);
  res.status(201).json({ data });
});

platformTemplatesRouter.post('/:id/preview', ...readGuard, async (req, res) => {
  const body = previewTemplateSchema.parse(req.body ?? {});
  const data = await previewTemplate({ ownershipModel: 'system', platformAuthId: req.platformAuth!.authId }, idParam(req.params.id), body.variables, body.timezone);
  res.json({ data });
});

platformTemplatesRouter.post('/:id/activate', ...guard, async (req, res) => {
  const body = activateTemplateSchema.parse(req.body);
  const data = await activateTemplateVersion({ ownershipModel: 'system', platformAuthId: req.platformAuth!.authId }, idParam(req.params.id), body.expected_revision);
  res.json({ data });
});

platformTemplatesRouter.post('/:id/archive', ...guard, async (req, res) => {
  const data = await archiveTemplateVersion({ ownershipModel: 'system', platformAuthId: req.platformAuth!.authId }, idParam(req.params.id));
  res.json({ data });
});

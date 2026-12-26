import { Router } from 'express';
import { z } from 'zod';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import {
  activateTemplateSchema,
  createApprovalSchema,
  createTemplateVersionSchema,
  customizeTemplateSchema,
  listTemplatesQuerySchema,
  previewTemplateSchema,
  restoreDefaultSchema,
  simulatedApprovalOutcomeSchema,
  updateDraftTemplateSchema,
} from './contracts.js';
import {
  activateTemplateVersion,
  applySimulatedTemplateApproval,
  archiveTemplateVersion,
  createNewTemplateVersion,
  createTemplateApproval,
  customizeSystemTemplate,
  getTemplateById,
  listTemplateApprovals,
  listTemplates,
  previewTemplate,
  restoreSystemDefaultTemplate,
  updateDraftTemplate,
} from './templates.service.js';
import { TEMPLATE_VARIABLES } from './variables.js';

export const instituteTemplatesRouter = Router({ mergeParams: true });
const readAuth = requireInstituteAuthorization({ permissions: ['communication.templates.read'] });
const manageAuth = requireInstituteAuthorization({ permissions: ['communication.templates.manage'] });
const idParam = (raw: unknown) => z.uuid().parse(raw);

instituteTemplatesRouter.get('/communication/templates/variables', ...readAuth, (_req, res) => {
  res.json({ data: { variables: Object.values(TEMPLATE_VARIABLES) } });
});

instituteTemplatesRouter.post('/communication/templates/restore-default', ...manageAuth, async (req, res) => {
  const body = restoreDefaultSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await restoreSystemDefaultTemplate(ctx.instituteId, ctx.memberId, body);
  res.json({ data });
});

instituteTemplatesRouter.get('/communication/templates/approvals', ...readAuth, async (req, res) => {
  const templateId = typeof req.query.template_id === 'string' ? idParam(req.query.template_id) : undefined;
  const data = await listTemplateApprovals({ ownershipModel: 'institute', instituteId: req.instituteContext!.instituteId }, templateId);
  res.json({ data: { approvals: data } });
});

instituteTemplatesRouter.post('/communication/templates/approvals', ...manageAuth, async (req, res) => {
  const body = createApprovalSchema.parse(req.body);
  const data = await createTemplateApproval({ ownershipModel: 'institute', instituteId: req.instituteContext!.instituteId }, body);
  res.status(201).json({ data });
});

instituteTemplatesRouter.post('/communication/templates/approvals/:approvalId/simulate-outcome', ...manageAuth, async (req, res) => {
  const body = simulatedApprovalOutcomeSchema.parse(req.body);
  const data = await applySimulatedTemplateApproval(
    { ownershipModel: 'institute', instituteId: req.instituteContext!.instituteId },
    idParam(req.params.approvalId),
    body,
  );
  res.json({ data });
});

instituteTemplatesRouter.get('/communication/templates', ...readAuth, async (req, res) => {
  const query = listTemplatesQuerySchema.parse(req.query);
  const data = await listTemplates({ ownershipModel: 'available_for_institute', instituteId: req.instituteContext!.instituteId }, query);
  res.json({ data });
});

instituteTemplatesRouter.post('/communication/templates/customize', ...manageAuth, async (req, res) => {
  const body = customizeTemplateSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await customizeSystemTemplate(ctx.instituteId, ctx.memberId, body);
  res.status(201).json({ data });
});

instituteTemplatesRouter.get('/communication/templates/:id', ...readAuth, async (req, res) => {
  const ctx = req.instituteContext!;
  const data = await getTemplateById({ ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId }, idParam(req.params.id));
  res.json({ data });
});

instituteTemplatesRouter.patch('/communication/templates/:id', ...manageAuth, async (req, res) => {
  const body = updateDraftTemplateSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await updateDraftTemplate({ ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId }, idParam(req.params.id), body);
  res.json({ data });
});

instituteTemplatesRouter.post('/communication/templates/:id/versions', ...manageAuth, async (req, res) => {
  const body = createTemplateVersionSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await createNewTemplateVersion({ ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId }, idParam(req.params.id), body);
  res.status(201).json({ data });
});

instituteTemplatesRouter.post('/communication/templates/:id/preview', ...readAuth, async (req, res) => {
  const body = previewTemplateSchema.parse(req.body ?? {});
  const ctx = req.instituteContext!;
  const data = await previewTemplate({ ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId }, idParam(req.params.id), body.variables, body.timezone);
  res.json({ data });
});

instituteTemplatesRouter.post('/communication/templates/:id/activate', ...manageAuth, async (req, res) => {
  const body = activateTemplateSchema.parse(req.body);
  const ctx = req.instituteContext!;
  const data = await activateTemplateVersion({ ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId }, idParam(req.params.id), body.expected_revision);
  res.json({ data });
});

instituteTemplatesRouter.post('/communication/templates/:id/archive', ...manageAuth, async (req, res) => {
  const ctx = req.instituteContext!;
  const data = await archiveTemplateVersion({ ownershipModel: 'institute', instituteId: ctx.instituteId, memberId: ctx.memberId }, idParam(req.params.id));
  res.json({ data });
});

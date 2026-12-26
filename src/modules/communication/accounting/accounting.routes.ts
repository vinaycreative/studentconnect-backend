import { Router } from 'express';
import { z } from 'zod';
import { requireInstituteAuthorization } from '../../../middleware/institute-authorization.middleware.js';
import { requirePlatformAuth } from '../../../middleware/platform-auth.middleware.js';
import { requireAnyPlatformPermission } from '../../../middleware/platform-rbac.middleware.js';
import { getCommunicationCreditBalance, getCommunicationCreditLedger, getCommunicationUsage, inspectCommunicationAccounting } from './accounting.service.js';

const page = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), offset: z.coerce.number().int().min(0).max(1_000_000).default(0) });
const filters = page.extend({ channel: z.enum(['email', 'sms', 'whatsapp']).optional(), from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() }).strict();
const instituteRead = requireInstituteAuthorization({ permissions: ['communication.accounting.read'] });

export const instituteCommunicationAccountingRouter = Router({ mergeParams: true });
instituteCommunicationAccountingRouter.get('/communication/usage', ...instituteRead, async (req, res) => {
  const input = filters.parse(req.query);
  res.json({ data: await getCommunicationUsage(req.instituteContext!.instituteId, input) });
});
instituteCommunicationAccountingRouter.get('/communication/credits/balance', ...instituteRead, async (req, res) => {
  res.json({ data: await getCommunicationCreditBalance(req.instituteContext!.instituteId) });
});
instituteCommunicationAccountingRouter.get('/communication/credits/ledger', ...instituteRead, async (req, res) => {
  const input = page.extend({ type: z.enum(['verified_funding', 'verified_test_purchase', 'reservation', 'settlement', 'release', 'adjustment', 'compensating_adjustment']).optional(), from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() }).strict().parse(req.query);
  res.json({ data: await getCommunicationCreditLedger(req.instituteContext!.instituteId, input) });
});

export const platformCommunicationAccountingRouter = Router();
platformCommunicationAccountingRouter.get('/:instituteId', requirePlatformAuth, requireAnyPlatformPermission('communication.platform.read', 'subscriptions.read'), async (req, res) => {
  const input = z.object({ is_test: z.coerce.boolean().default(false) }).strict().parse(req.query);
  res.json({ data: await inspectCommunicationAccounting(z.uuid().parse(req.params.instituteId), input.is_test) });
});

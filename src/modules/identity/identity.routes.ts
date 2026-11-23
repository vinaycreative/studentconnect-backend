import { Router } from 'express';
import { requireAuth } from '../../shared/auth.js';

export const identityRouter = Router();

identityRouter.get('/me', requireAuth, (req, res) => {
  // Example of an authenticated endpoint; authorization to specific records is separate.
  res.json({ data: { id: req.auth!.userId, email: req.auth!.email } });
});

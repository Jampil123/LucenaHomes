// GENERATED from services/api/src/modules/records/records.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import recordsService from './records.service.js';
const router = express.Router();

// GET /me/records — a full personal record across every group the member
// belongs to (contributions, loans, repayments, penalties, ledger summary,
// year-end distribution), aggregated server-side for Profile's
// "Download my records". Read-only; nothing is written or cached.
router.get('/me/records', requireAuth, async (req, res, next) => {
  try {
    const record = await recordsService.buildMemberRecord(req.member);
    res.json(record);
  } catch (err) { next(err); }
});

export default router;
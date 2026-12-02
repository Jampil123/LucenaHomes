// GENERATED from services/api/src/modules/penalties/penalties.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './penalties.service.js';
import { logAudit } from '../../lib/auditLog.js';
const router = express.Router();

// Manually run the late-contribution check for this group (officers) —
// always runs fresh (unthrottled), unlike the automatic trigger on viewing
// the contributions list (see contributions.routes.js's checkLatePenaltiesIfDue).
router.post('/groups/:groupId/penalties/check',
  requireAuth,
  requireGroupRole(['treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const created = await service.checkLatePenalties(req.params.groupId);
      res.json({ message: `${created.length} new penalty(ies) charged`, penalties: created });
    } catch (err) { next(err); }
  }
);

// Member-safe: my own penalties only (e.g. for the reports screen's
// "unsettled penalty" deduction) — no group-wide visibility.
router.get('/groups/:groupId/penalties/mine',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const penalties = await service.listPenalties({
        groupId: req.params.groupId,
        membershipId: req.membership.id,
        status: req.query.status,
      });
      res.json({ penalties });
    } catch (err) { next(err); }
  }
);

// List penalties (officers)
router.get('/groups/:groupId/penalties',
  requireAuth,
  requireGroupRole(['treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const penalties = await service.listPenalties({ groupId: req.params.groupId, status: req.query.status });
      res.json({ penalties });
    } catch (err) { next(err); }
  }
);

// Waive a pending penalty, with a reason — TC-017 / UC-CT-05. The Organizer
// waives members' penalties; the Auditor waives the Organizer's (see waiveRole).
router.post('/groups/:groupId/penalties/:id/waive',
  requireAuth,
  requireGroupRole(['owner', 'auditor']),
  async (req, res, next) => {
    try {
      const { reason } = req.body;
      if (!reason || !reason.trim()) {
        return res.status(400).json({ error: 'reason is required to waive a penalty' });
      }
      const penalty = await service.waivePenalty({ groupId: req.params.groupId, penaltyId: req.params.id, waivedBy: req.member.id, waiverRole: req.membership.role, reason: reason.trim() });
      if (!penalty) return res.status(409).json({ error: 'Penalty is not pending' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'waived', entityType: 'penalty', entityId: req.params.id,
        before: { status: 'pending' }, after: { status: 'waived', reason: reason.trim(), amount: penalty.amount },
      });
      res.json({ message: 'Penalty waived', penalty });
    } catch (err) { next(err); }
  }
);

export default router;
// GENERATED from services/api/src/modules/cycles/cycles.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './cycles.service.js';
import { logAudit } from '../../lib/auditLog.js';
const router = express.Router();

// Create a cycle (owner or treasurer)
router.post('/groups/:groupId/cycles', requireAuth,
  requireGroupRole(['owner', 'treasurer']),
  async (req, res, next) => {
    try {
      const { name, contribution_amount, start_date } = req.body;
      if (!name || contribution_amount == null || !start_date) {
        return res.status(400).json({ error: 'name, contribution_amount and start_date are required' });
      }
      const cycle = await service.createCycle({
        groupId: req.params.groupId,
        name,
        contributionAmount: contribution_amount,
        frequency: req.body.frequency,
        penaltyAmount: req.body.penalty_amount,
        penaltyType: req.body.penalty_type,
        startDate: start_date,
        endDate: req.body.end_date,
        contributionDueDay: req.body.contribution_due_day,
        defaultInterestRate: req.body.default_interest_rate,
        minimumLoanAmount: req.body.minimum_loan_amount,
        earlyTerminationPenalty: req.body.early_termination_penalty,
        loanLatePenaltyPct: req.body.loan_late_penalty_pct,
      });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'created', entityType: 'cycle', entityId: cycle.id,
        before: null, after: { name: cycle.name, status: cycle.status, contribution_amount: cycle.contribution_amount, frequency: cycle.frequency },
      });
      res.status(201).json({ cycle });
    } catch (err) { next(err); }
  }
);

// List cycles (any member)
router.get('/groups/:groupId/cycles', requireAuth,
  requireGroupRole(['member', 'treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const cycles = await service.listCycles(req.params.groupId);
      res.json({ cycles });
    } catch (err) { next(err); }
  }
);

// Activate a cycle (owner or treasurer)
router.post('/groups/:groupId/cycles/:id/activate', requireAuth,
  requireGroupRole(['owner', 'treasurer']),
  async (req, res, next) => {
    try {
      const cycle = await service.activateCycle(req.params.id);
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'activated', entityType: 'cycle', entityId: req.params.id,
        before: { status: 'draft' }, after: { status: 'active', name: cycle.name },
      });
      res.json({ message: 'Cycle activated', cycle });
    } catch (err) {
      if (err.code === '23505') {
        return res.status(409).json({ error: 'This group already has an active cycle' });
      }
      next(err);
    }
  }
);

// What still stops a cycle from closing (officers)
router.get('/groups/:groupId/cycles/:id/close-check', requireAuth,
  requireGroupRole(['owner', 'treasurer', 'auditor']),
  async (req, res, next) => {
    try {
      res.json({ blockers: await service.closeBlockers(req.params.groupId, req.params.id) });
    } catch (err) { next(err); }
  }
);

// Close a cycle (UC-FC-02 — Organizer only)
router.post('/groups/:groupId/cycles/:id/close', requireAuth,
  requireGroupRole(['owner']),
  async (req, res, next) => {
    try {
      const cycle = await service.closeCycle(req.params.groupId, req.params.id, req.member.id);
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'closed', entityType: 'cycle', entityId: req.params.id,
        before: { status: 'active' }, after: { status: 'closed', name: cycle.name },
      });
      await service.notifyCycleClosed(req.params.groupId, cycle);
      res.json({ message: 'Cycle closed', cycle });
    } catch (err) { next(err); }
  }
);

// Expected vs collected contributions for a cycle (any member)
router.get('/groups/:groupId/cycles/:id/progress', requireAuth,
  requireGroupRole(['member', 'treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const progress = await service.cycleProgress(req.params.id);
      res.json({ progress });
    } catch (err) { next(err); }
  }
);

export default router;
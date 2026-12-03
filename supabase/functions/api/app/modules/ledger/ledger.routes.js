// GENERATED from services/api/src/modules/ledger/ledger.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './ledger.service.js';
import { logAudit } from '../../lib/auditLog.js';
// services/api/src/modules/ledger/ledger.routes.js
// KapitPondo — Ledger corrections routes (M7, FINAL)
// Mount in app.js:  app.use('/api', require('./modules/ledger/ledger.routes'));

const router = express.Router();

// One posting with the record behind it, what reversed it, and its audit
// trail — the officers' entry page. Officers only: it names who recorded
// each record.
router.get(
  '/groups/:groupId/ledger/entries/:entryId',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const detail = await service.entryDetail({ groupId: req.params.groupId, entryId: req.params.entryId });
      if (!detail) return res.status(404).json({ error: 'Ledger entry not found' });
      res.json(detail);
    } catch (err) { next(err); }
  }
);

// Step 1 (UC-LG-01): an officer requests a correction, with a reason. Does
// NOT touch the ledger yet — the other officer approves it (/finalize).
router.post(
  '/groups/:groupId/ledger/:entryId/reverse',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const { reason } = req.body;
      if (!reason || !reason.trim()) {
        return res.status(400).json({ error: 'reason is required to reverse an entry' });
      }
      const entry = await service.getEntry(req.params.entryId);
      if (entry.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Ledger entry does not belong to this group' });
      }
      const { request, approverRole } = await service.initiateReversal({
        entryId: req.params.entryId,
        groupId: req.params.groupId,
        reason: reason.trim(),
        initiatedBy: req.member.id,
        initiatorRole: req.membership.role,
      });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'initiated', entityType: 'reversal_request', entityId: request.id,
        before: { entry_stands: true }, after: { entry_id: req.params.entryId, reason: reason.trim(), amount: entry.amount },
      });
      res.status(201).json({ message: `Correction requested — waiting for the ${approverRole === 'owner' ? 'Organizer' : 'Treasurer'} to approve`, request });
    } catch (err) {
      if (err.status === 409 || err.status === 403 || (err.message && err.message.includes('Cannot reverse'))) {
        return res.status(err.status === 403 ? 403 : 409).json({ error: err.message });
      }
      next(err);
    }
  }
);

// List reversal requests (officers)
router.get(
  '/groups/:groupId/reversal-requests',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const requests = await service.listReversalRequests({ groupId: req.params.groupId, status: req.query.status });
      res.json({ requests });
    } catch (err) { next(err); }
  }
);

// Reject a correction, with a reason — the approving officer. Nothing is
// posted; the officer who requested it is told why.
router.post(
  '/groups/:groupId/reversal-requests/:id/reject',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const reason = (req.body?.reason ?? req.body?.notes ?? '').trim();
      if (!reason) return res.status(400).json({ error: 'reason is required to reject a reversal' });
      const current = await service.getReversalRequest(req.params.id);
      if (current.group_id !== req.params.groupId) return res.status(400).json({ error: 'Reversal request does not belong to this group' });
      const blocked = await service.reversalDecisionBlock({
        request: current, memberId: req.member.id, membershipId: req.membership.id, role: req.membership.role,
      });
      if (blocked) return res.status(403).json({ error: blocked });

      const request = await service.rejectReversal({ requestId: req.params.id, rejectedBy: req.member.id, reason });
      if (!request) return res.status(409).json({ error: 'This reversal is no longer waiting for a decision' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'rejected', entityType: 'reversal_request', entityId: req.params.id,
        before: { status: current.status }, after: { status: 'rejected', reason },
      });
      res.json({ message: 'Reversal rejected — the entry stands', request });
    } catch (err) { next(err); }
  }
);

// Step 2 (UC-LG-03): the other officer approves the correction — the only
// step that posts the reversing entry (approve_reversal, migration 0082).
router.post(
  '/groups/:groupId/reversal-requests/:id/finalize',
  requireAuth,
  requireGroupRole(['owner', 'treasurer']),
  async (req, res, next) => {
    try {
      const current = await service.getReversalRequest(req.params.id);
      if (current.group_id !== req.params.groupId) return res.status(400).json({ error: 'Reversal request does not belong to this group' });
      const blocked = await service.reversalDecisionBlock({
        request: current, memberId: req.member.id, membershipId: req.membership.id, role: req.membership.role,
      });
      if (blocked) return res.status(403).json({ error: blocked });
      const { request, reversalEntry } = await service.finalizeReversal({
        requestId: req.params.id,
        finalizedBy: req.member.id,
      });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'finalized', entityType: 'reversal_request', entityId: req.params.id,
        before: { status: 'verified' }, after: { status: 'finalized', reversal_entry_id: reversalEntry?.id ?? null },
      });
      res.json({ message: 'Reversal finalized', request, reversalEntry });
    } catch (err) {
      if (err.status === 409) return res.status(409).json({ error: err.message });
      next(err);
    }
  }
);

// Post a manual adjustment (owner or treasurer). Requires a reason.
router.post(
  '/groups/:groupId/ledger/adjustment',
  requireAuth,
  requireGroupRole(['owner', 'treasurer']),
  async (req, res, next) => {
    try {
      const { membership_id, direction, amount, reason } = req.body;
      if (!['credit', 'debit'].includes(direction)) {
        return res.status(400).json({ error: 'direction must be "credit" or "debit"' });
      }
      if (amount == null || Number(amount) <= 0) {
        return res.status(400).json({ error: 'amount must be positive' });
      }
      if (!reason || !reason.trim()) {
        return res.status(400).json({ error: 'reason is required for an adjustment' });
      }
      const entry = await service.postAdjustment({
        groupId: req.params.groupId,
        membershipId: membership_id,
        direction,
        amount,
        reason: reason.trim(),
        postedBy: req.member.id,
      });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'posted', entityType: 'ledger_adjustment', entityId: entry.id,
        before: null, after: { direction, amount, reason: reason.trim(), membership_id },
      });
      res.json({ message: 'Adjustment posted', entry });
    } catch (err) { next(err); }
  }
);

export default router;
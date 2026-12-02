// GENERATED from services/api/src/modules/auditlog/auditlog.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './auditlog.service.js';
import flags from '../flags/flags.service.js';
// services/api/src/modules/auditlog/auditlog.routes.js
// KapitPondo — Audit log read side. Officers only: this is oversight data (who
// approved/rejected/changed what), not something every member needs to
// browse. Officers can read the trail; flagging and the exported audit report
// are the Auditor's.
// Mount in app.js:  app.use('/api', require('./modules/auditlog/auditlog.routes'));

const router = express.Router();

router.get(
  '/groups/:groupId/audit-log',
  requireAuth,
  requireGroupRole(['auditor', 'owner', 'treasurer']),
  async (req, res, next) => {
    try {
      const entries = await service.listAuditLog({
        groupId: req.params.groupId,
        category: req.query.category,
        kind: req.query.kind,
        search: req.query.search,
        before: req.query.before,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json({ entries });
    } catch (err) { next(err); }
  }
);

// Full audit trail for a date range (ISO from/to, both optional), for the
// exported audit report — the Auditor's report.
router.get(
  '/groups/:groupId/audit-log/export',
  requireAuth,
  requireGroupRole(['auditor']),
  async (req, res, next) => {
    try {
      const entries = await service.listAuditLogForExport({
        groupId: req.params.groupId,
        from: req.query.from,
        to: req.query.to,
      });
      res.json({ entries, truncated: entries.length >= service.EXPORT_LIMIT });
    } catch (err) { next(err); }
  }
);

// Flag a posting as a concern for the Owner — Auditor only. Does NOT touch
// the ledger; correcting figures still goes through the real reversal
// workflow. entity_type/entity_id identify the posting being flagged
// (contribution/expense/loan_payment/loan_disbursement); reason is the short
// headline ("Amount doesn't match proof"), note the optional detail; label is
// a short human-readable description the client already has on screen, so the
// Owner's notification reads sensibly without the API re-deriving it. Stored
// as a numbered audit_flags row (0070) — see modules/flags.
router.post(
  '/groups/:groupId/audit-log/flag',
  requireAuth,
  requireGroupRole(['auditor']),
  async (req, res, next) => {
    try {
      const { entity_type, entity_id, reason, note, label } = req.body;
      if (!entity_type || !entity_id) {
        return res.status(400).json({ error: 'entity_type and entity_id are required' });
      }
      // Older clients sent only a note — it becomes the reason.
      const headline = reason?.trim() || note?.trim() || 'Flagged for review';
      const flag = await flags.raiseFlag({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        entityType: entity_type, entityId: entity_id,
        reason: headline, note: reason?.trim() ? (note?.trim() || null) : null, label,
      });
      res.status(201).json({ message: 'Flagged for the Organizer', flag });
    } catch (err) { next(err); }
  }
);

// Ask whoever recorded a proof-less posting to supply one — Auditor only.
router.post(
  '/groups/:groupId/audit-log/ask-proof',
  requireAuth,
  requireGroupRole(['auditor']),
  async (req, res, next) => {
    try {
      const { entity_type, entity_id, recorded_by, label } = req.body;
      if (!entity_type || !entity_id || !recorded_by) {
        return res.status(400).json({ error: 'entity_type, entity_id and recorded_by are required' });
      }
      await service.askForProof({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        entityType: entity_type, entityId: entity_id, recordedBy: recorded_by, label,
      });
      res.status(201).json({ message: 'Asked for proof' });
    } catch (err) { next(err); }
  }
);

export default router;
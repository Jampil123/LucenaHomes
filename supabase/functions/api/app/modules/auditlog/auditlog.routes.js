// GENERATED from services/api/src/modules/auditlog/auditlog.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './auditlog.service.js';
// services/api/src/modules/auditlog/auditlog.routes.js
// KapitPondo — Audit log read side. Officers only: this is oversight data (who
// approved/rejected/changed what), not something every member needs to
// browse. Both officers read the trail and export the audit report.
// Mount in app.js:  app.use('/api', require('./modules/auditlog/auditlog.routes'));

const router = express.Router();

router.get(
  '/groups/:groupId/audit-log',
  requireAuth,
  requireGroupRole(['owner', 'treasurer']),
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
// exported audit report.
router.get(
  '/groups/:groupId/audit-log/export',
  requireAuth,
  requireGroupRole(['owner', 'treasurer']),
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

export default router;
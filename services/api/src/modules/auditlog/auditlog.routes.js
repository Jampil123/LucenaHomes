// services/api/src/modules/auditlog/auditlog.routes.js
// KapitPondo — Audit log read side. Officers only: this is oversight data (who
// approved/rejected/changed what), not something every member needs to
// browse. Both officers read the trail and export the audit report.
// Mount in app.js:  app.use('/api', require('./modules/auditlog/auditlog.routes'));

const express = require('express');
const router = express.Router();
const requireAuth = require('../../middleware/auth');
const requireGroupRole = require('../../middleware/requireGroupRole');
const service = require('./auditlog.service');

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

module.exports = router;

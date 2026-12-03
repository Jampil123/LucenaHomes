// GENERATED from services/api/src/modules/expenses/expenses.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import notSystemAdmin from '../../middleware/notSystemAdmin.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './expenses.service.js';
import { logAudit } from '../../lib/auditLog.js';
import { notify } from '../../lib/notifications.js';
import officers from '../../lib/officers.js';
import { readProofInBackground } from '../../lib/proofReading.js';
// services/api/src/modules/expenses/expenses.routes.js
// KapitPondo — Group expenses (migration 0084, plan §4). Everyone in the group
// reads posted expenses; the Treasurer records, edits and cancels; the
// Organizer approves or returns. Nobody approves an expense paid to themselves.
// Mount in app.js:  app.use('/api', require('./modules/expenses/expenses.routes'));

const router = express.Router();

// Expenses at or above this notify every member (decision D9), as does any officer reimbursement.
const NOTICE_THRESHOLD = 1000;

const peso = (n) => `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CATEGORY_LABEL = {
  meeting_supplies: 'Meeting supplies', transfer_fees: 'Transfer fees', printing_supplies: 'Printing & supplies',
  venue: 'Venue', transport: 'Transport', celebration: 'Celebration', admin_fees: 'Permits & notary', other: 'Other',
};
const label = (x) => `${CATEGORY_LABEL[x.category] ?? x.category}${x.description ? ` · ${x.description}` : ''}`;
const ref = (x) => `EX-${String(x.expense_no).padStart(4, '0')}`;
const todayIso = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10); // Philippine date

/** Validates and normalizes the Treasurer's form. Returns { fields } or { error }. */
async function readForm(groupId, body) {
  const amount = Number(body.amount);
  if (!(amount > 0)) return { error: 'Enter the amount spent.' };
  if (!service.CATEGORIES.includes(body.category)) return { error: 'Pick a category.' };
  const description = typeof body.description === 'string' ? body.description.trim() : '';
  if (body.category === 'other' && !description) return { error: 'Say what "Other" was for.' };
  const method = body.payment_method ?? 'cash';
  if (!service.METHODS.includes(method)) return { error: 'Pick how it was paid.' };
  const spentOn = typeof body.spent_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.spent_on) ? body.spent_on : todayIso();
  if (spentOn > todayIso()) return { error: "The date can't be in the future." };
  const proofUrl = typeof body.proof_url === 'string' && body.proof_url ? body.proof_url : null;
  const noReceipt = typeof body.no_receipt_reason === 'string' ? body.no_receipt_reason.trim() : '';
  if (!proofUrl && !noReceipt) return { error: 'Attach the receipt, or say why there is none.' };
  let payeeMembershipId = null;
  if (body.payee_membership_id) {
    const payee = await service.activeMembership(groupId, body.payee_membership_id);
    if (!payee) return { error: 'The person paid must be an active member of this group.' };
    payeeMembershipId = payee.id;
  }
  return {
    fields: {
      amount: Math.round(amount * 100) / 100,
      category: body.category,
      description: description || null,
      payee_name: typeof body.payee_name === 'string' && body.payee_name.trim() ? body.payee_name.trim() : null,
      payee_membership_id: payeeMembershipId,
      spent_on: spentOn,
      payment_method: method,
      proof_url: proofUrl,
      no_receipt_reason: proofUrl ? null : noReceipt,
      external_reference: typeof body.external_reference === 'string' && body.external_reference.trim() ? body.external_reference.trim() : null,
    },
  };
}

async function notifyAll({ groupId, skip = [], type, title, message }) {
  const ids = (await service.activeMemberIds(groupId)).filter((id) => !skip.includes(id));
  await Promise.all(ids.map((memberId) => notify({ memberId, groupId, type, title, message })));
}

/** After an expense posts: the Treasurer hears it went through, and everyone hears about big ones and officer reimbursements. */
async function announcePosted(req, x, { selfPosted }) {
  if (!selfPosted) {
    await notify({ memberId: x.recorded_by, groupId: req.params.groupId, type: 'expense.approved', title: 'Expense approved', message: `${ref(x)} · ${label(x)} · ${peso(x.amount)} is posted.` });
  }
  const officerPayee = !!x.payee_membership_id && (await officers.roleOf(req.params.groupId, (await service.activeMembership(req.params.groupId, x.payee_membership_id))?.member_id ?? '')) !== 'member';
  if (Number(x.amount) >= NOTICE_THRESHOLD || officerPayee) {
    await notifyAll({
      groupId: req.params.groupId, skip: [req.member.id],
      type: 'expense.posted', title: 'Group expense posted',
      message: `${peso(x.amount)} · ${label(x)}${officerPayee ? ' (paid back to an officer)' : ''}. See the receipt in Expenses.`,
    });
  }
}

router.get('/groups/:groupId/expenses', requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const expenses = await service.listExpenses({
        groupId: req.params.groupId, role: req.membership.role,
        cycleId: req.query.cycle_id, category: req.query.category, status: req.query.status,
      });
      res.json({ expenses });
    } catch (err) { next(err); }
  });

router.get('/groups/:groupId/expenses/summary', requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const cycleId = req.query.cycle_id || (await service.activeCycleId(req.params.groupId));
      res.json({ summary: await service.summary({ groupId: req.params.groupId, role: req.membership.role, cycleId }) });
    } catch (err) { next(err); }
  });

router.get('/groups/:groupId/expenses/:id', requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const x = await service.getExpense(req.params.id);
      if (!x || x.group_id !== req.params.groupId || (req.membership.role === 'member' && x.status !== 'posted')) {
        return res.status(404).json({ error: 'Expense not found' });
      }
      res.json({ expense: x });
    } catch (err) { next(err); }
  });

// The Treasurer records an expense. It waits for the Organizer — except paying
// the Organizer back, which posts on the Treasurer's record (D5).
router.post('/groups/:groupId/expenses', requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer']),
  async (req, res, next) => {
    try {
      const { fields, error } = await readForm(req.params.groupId, req.body ?? {});
      if (error) return res.status(400).json({ error });
      const spendable = await service.spendableCash(req.params.groupId);
      if (fields.amount > spendable) {
        return res.status(409).json({ error: `Only ${peso(Math.max(spendable, 0))} is available in the fund.` });
      }
      let x = await service.createExpense({
        ...fields,
        group_id: req.params.groupId,
        cycle_id: await service.activeCycleId(req.params.groupId),
        recorded_by: req.member.id,
      });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'recorded', entityType: 'expense', entityId: x.id,
        before: null, after: { status: 'pending_approval', amount: x.amount, category: x.category },
      });
      if (x.proof_url) readProofInBackground('expenses', x.id);

      if ((await service.approverRole(x.id)) === 'treasurer') {
        x = await service.approveExpense({ expenseId: x.id, actorId: req.member.id });
        await logAudit({
          groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
          action: 'approved', entityType: 'expense', entityId: x.id,
          before: { status: 'pending_approval' }, after: { status: 'posted', amount: x.amount, reimbursement: true },
        });
        await announcePosted(req, x, { selfPosted: true });
        return res.status(201).json({ message: 'Posted — paid back to the Organizer, and every member was told', expense: await service.getExpense(x.id) });
      }

      await officers.notifyRole({
        groupId: req.params.groupId, role: 'owner', skip: [req.member.id],
        type: 'expense.to_approve', title: 'Expense to approve',
        message: `${ref(x)} · ${label(x)} · ${peso(x.amount)}. Check the receipt and approve it.`,
      });
      res.status(201).json({ message: 'Sent to the Organizer to approve', expense: await service.getExpense(x.id) });
    } catch (err) {
      if (err.status === 409) return res.status(409).json({ error: err.message });
      next(err);
    }
  });

// The Treasurer fixes a returned expense and sends it back.
router.patch('/groups/:groupId/expenses/:id', requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer']),
  async (req, res, next) => {
    try {
      const before = await service.getExpense(req.params.id);
      if (!before || before.group_id !== req.params.groupId) return res.status(404).json({ error: 'Expense not found' });
      if (before.status !== 'returned') return res.status(409).json({ error: 'Only a returned expense can be edited' });
      const { fields, error } = await readForm(req.params.groupId, { ...before, ...(req.body ?? {}), payment_method: req.body?.payment_method ?? before.payment_method });
      if (error) return res.status(400).json({ error });
      const x = await service.resubmitExpense(req.params.id, fields);
      if (!x) return res.status(409).json({ error: 'Only a returned expense can be edited' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'resubmitted', entityType: 'expense', entityId: x.id,
        before: { status: 'returned', amount: before.amount }, after: { status: 'pending_approval', amount: x.amount },
      });
      if (x.proof_url && x.proof_url !== before.proof_url) readProofInBackground('expenses', x.id);
      await officers.notifyRole({
        groupId: req.params.groupId, role: 'owner', skip: [req.member.id],
        type: 'expense.to_approve', title: 'Expense resubmitted',
        message: `${ref(x)} · ${label(x)} · ${peso(x.amount)} was fixed and sent back for approval.`,
      });
      res.json({ message: 'Resubmitted', expense: await service.getExpense(x.id) });
    } catch (err) { next(err); }
  });

// The Organizer approves — this posts the ledger debit (approve_expense).
router.post('/groups/:groupId/expenses/:id/approve', requireAuth, notSystemAdmin,
  requireGroupRole(['owner']),
  async (req, res, next) => {
    try {
      const before = await service.getExpense(req.params.id);
      if (!before || before.group_id !== req.params.groupId) return res.status(404).json({ error: 'Expense not found' });
      const x = await service.approveExpense({ expenseId: before.id, actorId: req.member.id });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'approved', entityType: 'expense', entityId: x.id,
        before: { status: before.status }, after: { status: 'posted', amount: x.amount, category: x.category },
      });
      await announcePosted(req, x, { selfPosted: false });
      res.json({ message: 'Expense approved and posted', expense: await service.getExpense(x.id) });
    } catch (err) {
      if (err.status === 409) {
        return res.status(/must be approved by|cannot approve/.test(err.message) ? 403 : 409).json({ error: err.message });
      }
      next(err);
    }
  });

// The Organizer sends it back to the Treasurer with a reason.
router.post('/groups/:groupId/expenses/:id/return', requireAuth, notSystemAdmin,
  requireGroupRole(['owner']),
  async (req, res, next) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason) return res.status(400).json({ error: 'Say what needs fixing' });
      const before = await service.getExpense(req.params.id);
      if (!before || before.group_id !== req.params.groupId) return res.status(404).json({ error: 'Expense not found' });
      const x = await service.returnExpense({ expenseId: before.id, actorId: req.member.id, reason });
      if (!x) return res.status(409).json({ error: 'This expense is not waiting for approval' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'returned', entityType: 'expense', entityId: x.id,
        before: { status: 'pending_approval' }, after: { status: 'returned', reason, amount: x.amount },
      });
      await notify({ memberId: x.recorded_by, groupId: req.params.groupId, type: 'expense.returned', title: 'Expense returned', message: `${ref(x)} · ${label(x)}: ${reason}` });
      res.json({ message: 'Returned to the Treasurer', expense: await service.getExpense(x.id) });
    } catch (err) { next(err); }
  });

// The Treasurer withdraws an expense before it posts.
router.post('/groups/:groupId/expenses/:id/cancel', requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer']),
  async (req, res, next) => {
    try {
      const before = await service.getExpense(req.params.id);
      if (!before || before.group_id !== req.params.groupId) return res.status(404).json({ error: 'Expense not found' });
      const x = await service.cancelExpense({ expenseId: before.id, actorId: req.member.id });
      if (!x) return res.status(409).json({ error: 'Only an expense that hasn’t posted can be cancelled' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'cancelled', entityType: 'expense', entityId: x.id,
        before: { status: before.status }, after: { status: 'cancelled', amount: x.amount },
      });
      res.json({ message: 'Expense cancelled', expense: await service.getExpense(x.id) });
    } catch (err) { next(err); }
  });

export default router;
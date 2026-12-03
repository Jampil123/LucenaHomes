// GENERATED from services/api/src/modules/lending/lending.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import notSystemAdmin from '../../middleware/notSystemAdmin.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './lending.service.js';
import { logAudit } from '../../lib/auditLog.js';
import { notify } from '../../lib/notifications.js';
import officers from '../../lib/officers.js';
import { readProofInBackground, readAndSaveProof } from '../../lib/proofReading.js';
import supabase from '../../config/supabase.js';
// services/api/src/modules/lending/lending.routes.js
// KapitPondo — Lending routes (FINAL)
// Mount in app.js:  app.use('/api', require('./modules/lending/lending.routes'));

const router = express.Router();

// SQL role checks raise these when the wrong person tries a step.
const STEP_ERRORS = ['must be decided by', 'must be released by', 'You cannot', 'cannot also'];
const stepError = (err) => err.message && STEP_ERRORS.some((m) => err.message.includes(m));

const peso = (n) => `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

async function borrowerOf(membershipId) {
  const { data, error } = await supabase.from('memberships').select('member_id, role').eq('id', membershipId).single();
  if (error) throw error;
  return data;
}

// Apply for a loan — member supplies amount, term, purpose (NOT the rate).
// Verified members only (TC-035) — the mobile UI already gated this
// client-side, but nothing stopped a direct API call before.

// Year-end payouts approved but not released are the members' money, not the fund's to lend.
async function heldForPayouts(groupId, amount) {
  const free = await service.availableCash(groupId);
  if (free + 0.005 >= Number(amount)) return null;
  return `Only ${peso(Math.max(free, 0))} can be lent right now — the rest is held for year-end payouts the Treasurer hasn't released yet.`;
}

router.post(
  '/groups/:groupId/loans',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      if (req.member.verification_status !== 'verified') {
        return res.status(403).json({ error: 'Only verified members can request a loan' });
      }
      const { principal, term_months, purpose, head_no } = req.body;
      if (principal == null || term_months == null) {
        return res.status(400).json({ error: 'principal and term_months are required' });
      }
      const loan = await service.applyForLoan({
        membershipId: req.membership.id,
        groupId: req.params.groupId,
        principal,
        termMonths: term_months,
        purpose,
        headNo: head_no,
      });
      res.status(201).json({ loan });
    } catch (err) {
      next(err);
    }
  }
);

// List loans (members see own; officers see all)
router.get(
  '/groups/:groupId/loans',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const loans = await service.listLoans({
        groupId: req.params.groupId,
        membershipId: req.membership.id,
        role: req.membership.role,
        status: req.query.status,
      });
      res.json({ loans });
    } catch (err) {
      next(err);
    }
  }
);

// Member-safe pre-application check: "am I eligible to request a loan right
// now" + how much cash the fund has — same 3 checks as the officer's
// per-loan eligibility below, just run against the caller's own membership
// before any loan exists to check against. Registered BEFORE /loans/:id so
// "eligibility" isn't swallowed as a loan id (same reasoning as /repayments
// being kept off /loans/:id further down).
router.get(
  '/groups/:groupId/loans/eligibility',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const { eligible, reasons } = await service.checkEligibilityForMembership(req.membership.id);
      const availableCash = await service.availableCash(req.params.groupId);
      const { heads, slots } = await service.headSlots(req.membership.id);
      res.json({ eligible, reasons, available_cash: availableCash, heads, slots });
    } catch (err) { next(err); }
  }
);

// Member-safe "who's borrowing" list — name, head, amount, status only.
// Registered before /loans/:id for the same reason as /eligibility above.
router.get(
  '/groups/:groupId/loans/borrowers',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const borrowers = await service.listBorrowers(req.params.groupId);
      res.json({ borrowers });
    } catch (err) { next(err); }
  }
);

// Get one loan + its payments
router.get(
  '/groups/:groupId/loans/:id',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const loan = await service.getLoan(req.params.id);
      if (loan.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Loan does not belong to this group' });
      }
      if (req.membership.role === 'member' && loan.membership_id !== req.membership.id) {
        return res.status(403).json({ error: 'You can only view your own loans' });
      }
      const payments = await service.getLoanPayments(loan.id);
      res.json({ loan, payments });
    } catch (err) {
      next(err);
    }
  }
);

// What the Owner reviews before approving/rejecting (TC-013, TC-014, TC-034)
router.get(
  '/groups/:groupId/loans/:id/eligibility',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const { eligible, reasons, loan } = await service.checkEligibility(req.params.id);
      if (loan.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Loan does not belong to this group' });
      }
      const availableCash = await service.availableCash(req.params.groupId);
      res.json({ eligible, reasons, available_cash: availableCash, requested_principal: loan.principal });
    } catch (err) { next(err); }
  }
);

// Check available fund cash (officers)
router.get(
  '/groups/:groupId/liquidity',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const available = await service.availableCash(req.params.groupId);
      res.json({ available_cash: available });
    } catch (err) {
      next(err);
    }
  }
);

// The lending decision — Owner only, EXCEPT when the Owner themselves is the
// borrower: an Owner can't approve their own loan (see the self-check
// below), and until now nothing else was allowed through this route at all,
// so an Owner's own request could never be decided by anyone. When the
// loan's borrower is the Owner, the Treasurer is authorized to decide it
// instead — for every other borrower, this stays Owner-only exactly as
// before. Sets the interest rate and, per TC-040, may approve LESS than the
// requested principal (approved_principal) when liquidity can't cover the
// full amount instead of only being able to block/reject. Does not
// disburse — see /disburse below.
router.post(
  '/groups/:groupId/loans/:id/approve',
  requireAuth, notSystemAdmin,
  requireGroupRole(['owner', 'treasurer']),
  async (req, res, next) => {
    try {
      const { interest_rate, approved_principal } = req.body;
      if (interest_rate == null) {
        return res.status(400).json({ error: 'interest_rate (monthly) is required to approve' });
      }
      const loan = await service.getLoan(req.params.id);
      if (loan.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Loan does not belong to this group' });
      }
      // No self-approval: the Organizer decides loans; the Treasurer decides the Organizer's own.
      const decider = await officers.loanApproverRole(req.params.groupId, loan.membership?.role);
      if (loan.membership_id === req.membership.id) {
        return res.status(403).json({ error: `You cannot approve your own loan — the ${officers.ROLE_LABEL[decider]} decides it` });
      }
      if (req.membership.role !== decider) {
        return res.status(403).json({ error: `Only the ${officers.ROLE_LABEL[decider]} can decide on this loan` });
      }
      const held = await heldForPayouts(req.params.groupId, approved_principal ?? loan.principal);
      if (held) return res.status(409).json({ error: held });
      const approvedLoan = await service.approveLoan({
        loanId: req.params.id,
        approverId: req.member.id,
        interestRate: interest_rate,
        approvedPrincipal: approved_principal,
      });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'approved', entityType: 'loan_decision', entityId: req.params.id,
        before: { status: loan.status, principal: loan.principal },
        after: { status: 'approved', approved_principal: approvedLoan.approved_principal, interest_rate },
      });
      // The Treasurer releases every loan, their own too, so they're told even as the borrower.
      const borrowerRole = loan.membership?.role;
      const releaseSkip = borrowerRole === 'treasurer' ? [req.member.id] : [loan.membership?.member_id, req.member.id].filter(Boolean);
      await officers.notifyRole({ groupId: req.params.groupId, role: 'treasurer', skip: releaseSkip, type: 'loan.to_release', title: 'Loan ready to release', message: `A loan of ${peso(approvedLoan.approved_principal)} was approved and is ready to release.` });
      res.json({ message: 'Loan approved — ready to release', loan: approvedLoan });
    } catch (err) {
      if (err.message && (err.message.includes('liquidity') || err.status === 409)) {
        return res.status(409).json({ error: err.message });
      }
      if (stepError(err)) return res.status(403).json({ error: err.message });
      next(err);
    }
  }
);

// Release an approved loan — the cash goes out and the disbursement posts to
// the ledger now (migration 0082). Only the Treasurer releases, their own
// loan included (disburse_loan() checks).
router.post(
  '/groups/:groupId/loans/:id/disburse',
  requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer']),
  async (req, res, next) => {
    try {
      const loan = await service.getLoan(req.params.id);
      if (loan.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Loan does not belong to this group' });
      }
      const held = await heldForPayouts(req.params.groupId, loan.approved_principal ?? loan.principal);
      if (held) return res.status(409).json({ error: held });
      const ledgerEntry = await service.disburseLoan({ loanId: req.params.id, disburserId: req.member.id });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'disbursed', entityType: 'loan_disbursement', entityId: req.params.id,
        before: { status: loan.status }, after: { status: 'active', principal: loan.approved_principal ?? loan.principal, posted: true },
      });
      res.json({ message: 'Loan released and posted', ledgerEntry });
    } catch (err) {
      if (err.message && err.message.includes('liquidity')) {
        return res.status(409).json({ error: err.message });
      }
      if (stepError(err)) return res.status(403).json({ error: err.message });
      next(err);
    }
  }
);

// Reject a pending loan, with a reason — mirrors the approve gate: the
// Organizer, except the Treasurer decides when the Organizer is the borrower.
router.post(
  '/groups/:groupId/loans/:id/reject',
  requireAuth, notSystemAdmin,
  requireGroupRole(['owner', 'treasurer']),
  async (req, res, next) => {
    try {
      const target = await service.getLoan(req.params.id);
      if (target.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Loan does not belong to this group' });
      }
      const decider = await officers.loanApproverRole(req.params.groupId, target.membership?.role);
      if (target.membership_id === req.membership.id) {
        return res.status(403).json({ error: `You cannot reject your own loan — the ${officers.ROLE_LABEL[decider]} decides it` });
      }
      if (req.membership.role !== decider) {
        return res.status(403).json({ error: `Only the ${officers.ROLE_LABEL[decider]} can decide on this loan` });
      }
      const loan = await service.rejectLoan(req.params.id, req.body?.reason);
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'rejected', entityType: 'loan_decision', entityId: req.params.id,
        before: { status: 'pending' }, after: { status: 'rejected', reason: req.body?.reason ?? null },
      });
      res.json({ message: 'Loan rejected', loan });
    } catch (err) {
      next(err);
    }
  }
);

// Borrower withdraws their own request — only while still 'pending'.
router.post(
  '/groups/:groupId/loans/:id/cancel',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const loan = await service.getLoan(req.params.id);
      if (loan.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Loan does not belong to this group' });
      }
      if (loan.membership_id !== req.membership.id) {
        return res.status(403).json({ error: 'You can only cancel your own loan request' });
      }
      const cancelled = await service.cancelLoan(req.params.id, req.membership.id);
      if (!cancelled) return res.status(409).json({ error: 'Only a pending request can be cancelled' });
      res.json({ message: 'Loan request cancelled', loan: cancelled });
    } catch (err) { next(err); }
  }
);

// Submit a repayment. It waits as Pending until the Treasurer approves it (the
// Organizer approves the Treasurer's own), and only then posts (migration 0083).
// Cash the Treasurer records in person is approved on recording.
// Either the borrower paying their own, or an officer recording one on the
// borrower's behalf (cash received in person) — the latter is tagged
// is_walk_in and the borrower is told about it.
router.post(
  '/groups/:groupId/loans/:id/repayments/submit',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const { amount, payment_method, proof_url, external_reference } = req.body;
      if (amount == null) return res.status(400).json({ error: 'amount is required' });
      const loan = await service.getLoan(req.params.id);
      if (loan.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Loan does not belong to this group' });
      }
      const isOwnLoan = loan.membership_id === req.membership.id;
      const isOfficer = officers.OFFICER_ROLES.includes(req.membership.role);
      if (!isOwnLoan && !isOfficer) {
        return res.status(403).json({ error: 'You can only submit a repayment for your own loan' });
      }
      // Someone has to receive the money: the group needs a Treasurer.
      if (!(await officers.holdersOf(req.params.groupId, 'treasurer')).length) {
        return res.status(409).json({ error: 'This group has no Treasurer yet. Repayments open once the Organizer appoints one.' });
      }
      const payment = await service.submitRepayment({
        loanId: req.params.id,
        amount,
        recordedBy: req.member.id,
        paymentMethod: payment_method,
        proofUrl: proof_url,
        externalReference: external_reference,
        isWalkIn: !isOwnLoan,
      });
      const borrower = await borrowerOf(loan.membership_id);
      const receivedByTreasurer = !isOwnLoan && req.membership.role === 'treasurer';
      if (receivedByTreasurer) {
        // The Treasurer took the cash: recording it is the approval.
        try {
          await service.approveRepayment({ paymentId: payment.id, approverId: req.member.id });
        } catch (err) {
          await service.discardRepayment(payment.id);
          throw Object.assign(new Error(err.message), { status: 409 });
        }
      }
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'recorded', entityType: 'loan_payment', entityId: payment.id,
        before: null, after: { status: receivedByTreasurer ? 'paid' : 'submitted', amount: payment.amount, walk_in: !isOwnLoan },
      });
      if (payment.proof_url) readProofInBackground('loan_payments', payment.id);
      if (!isOwnLoan) {
        await notify({
          memberId: borrower.member_id, groupId: req.params.groupId,
          type: 'loan.walk_in_recorded', title: 'Repayment recorded',
          message: `${req.member.full_name ?? 'An officer'} recorded a ${peso(payment.amount)} repayment from you on ${new Date().toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}. Tap if this isn't right.`,
        });
      }
      if (!receivedByTreasurer) {
        await officers.notifyRole({
          groupId: req.params.groupId, role: officers.paymentApproverRole(borrower.role), skip: [borrower.member_id, req.member.id],
          type: 'loan.repayment_to_approve', title: 'Repayment to approve',
          message: `${peso(payment.amount)} loan repayment is waiting for you to check it arrived and approve it.`,
        });
      }
      res.status(201).json({
        message: receivedByTreasurer ? 'Repayment posted' : 'Repayment submitted — waiting for approval',
        payment: await service.getRepayment(payment.id),
      });
    } catch (err) { next(err); }
  }
);

// Approve a pending repayment: the Treasurer, or the Organizer for the
// Treasurer's own loan. This is what posts it (approve_repayment, 0083).
router.post('/groups/:groupId/repayments/:paymentId/approve',
  requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const payment = await service.getRepayment(req.params.paymentId);
      if (payment.loans.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Repayment does not belong to this group' });
      }
      const ledgerEntry = await service.approveRepayment({ paymentId: payment.id, approverId: req.member.id });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'approved', entityType: 'loan_payment', entityId: payment.id,
        before: { status: payment.status }, after: { status: 'paid', amount: payment.amount, recorded_by: payment.recorded_by },
      });
      await service.notifyRepaymentOutcome(payment.loan_id, {
        type: 'loan.repayment_confirmed', title: 'Repayment approved',
        message: `Your ${peso(payment.amount)} repayment was approved and posted.`,
      });
      res.json({ message: 'Repayment approved and posted', ledgerEntry });
    } catch (err) {
      if (err.message && /must be approved by|cannot approve|not waiting for approval/.test(err.message)) {
        return res.status(err.message.includes('not waiting') ? 409 : 403).json({ error: err.message });
      }
      next(err);
    }
  }
);

// Reject a pending repayment with a reason the borrower sees — only whoever would approve it.
router.post('/groups/:groupId/repayments/:paymentId/reject',
  requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason) return res.status(400).json({ error: 'Give a reason so the borrower knows what to fix' });
      const payment = await service.getRepayment(req.params.paymentId);
      if (payment.loans.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Repayment does not belong to this group' });
      }
      const borrower = await borrowerOf(payment.loans.membership_id);
      const approver = officers.paymentApproverRole(borrower.role);
      if (req.membership.role !== approver || borrower.member_id === req.member.id) {
        return res.status(403).json({ error: `Only the ${officers.roleLabel(approver)} can reject this repayment` });
      }
      const updated = await service.rejectRepayment({ paymentId: payment.id, reason });
      if (!updated) return res.status(409).json({ error: 'This repayment is not waiting for approval' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'rejected', entityType: 'loan_payment', entityId: payment.id,
        before: { status: payment.status }, after: { status: 'rejected', reason },
      });
      res.json({ message: 'Repayment rejected', payment: updated });
    } catch (err) { next(err); }
  }
);

// List repayments across the group's loans (officers see all / can filter by
// status; members see only their own) — the officer's "pending" queue and a
// member's own repayment history/status. NOT nested under /loans/:id — a
// path like /loans/repayments would collide with the /loans/:id route above
// (same segment shape, registered first, so "repayments" would be parsed as
// an :id) — kept at the group level instead, alongside /liquidity.
router.get(
  '/groups/:groupId/repayments',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const repayments = await service.listRepayments({
        groupId: req.params.groupId,
        membershipId: req.membership.id,
        role: req.membership.role,
        status: req.query.status,
      });
      res.json({ repayments });
    } catch (err) { next(err); }
  }
);

// Member-safe pre-submit check: is this reference number already attached to
// another repayment in this group? Mirrors contributions' identical
// /contributions/check-reference route — used by the loan-repayment GCash
// sheet's OCR validation the same way contributions' does.
router.get(
  '/groups/:groupId/repayments/check-reference',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const ref = req.query.ref;
      if (!ref || typeof ref !== 'string') {
        return res.status(400).json({ error: 'ref is required' });
      }
      const duplicate = await service.hasDuplicateExternalReference(req.params.groupId, ref);
      res.json({ duplicate });
    } catch (err) { next(err); }
  }
);

// The server's reading of a repayment's proof (0076) — on demand, for older records.
router.post(
  '/groups/:groupId/repayments/:paymentId/read-proof',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const payment = await service.getRepayment(req.params.paymentId);
      if (payment.loans.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Repayment does not belong to this group' });
      }
      const reading = await readAndSaveProof('loan_payments', payment.id);
      res.json({ reading });
    } catch (err) { next(err); }
  }
);

// The borrower's "This isn't right" on a repayment recorded for them — the
// officers are told; a correction still goes through the reversal workflow.
router.post(
  '/groups/:groupId/repayments/:paymentId/dispute',
  requireAuth, notSystemAdmin,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const payment = await service.getRepayment(req.params.paymentId);
      if (payment.loans.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Repayment does not belong to this group' });
      }
      if (payment.loans.membership_id !== req.membership.id) {
        return res.status(403).json({ error: 'You can only dispute a repayment recorded for you' });
      }
      const note = req.body?.note?.trim() || null;
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'disputed', entityType: 'loan_payment', entityId: payment.id,
        before: null, after: { amount: payment.amount, note },
      });
      for (const role of officers.OFFICER_ROLES) {
        await officers.notifyRole({
          groupId: req.params.groupId, role, skip: [req.member.id],
          type: 'loan.repayment_disputed', title: 'A member disputed a repayment',
          message: `${req.member.full_name ?? 'A member'} says the ${peso(payment.amount)} repayment recorded for them isn't right.${note ? ` "${note}"` : ''}`,
        });
      }
      res.status(201).json({ message: 'Thanks — the officers have been told' });
    } catch (err) { next(err); }
  }
);

export default router;
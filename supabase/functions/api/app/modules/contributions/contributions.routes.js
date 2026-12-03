// GENERATED from services/api/src/modules/contributions/contributions.routes.js by services/api/scripts/build-edge.mjs — do not edit.
import express from 'express';
import requireAuth from '../../middleware/auth.js';
import notSystemAdmin from '../../middleware/notSystemAdmin.js';
import { isPlatformAdminUser } from '../../lib/groupSuspension.js';
import requireGroupRole from '../../middleware/requireGroupRole.js';
import service from './contributions.service.js';
import { checkLatePenaltiesIfDue, splitPenaltyShare, coverPenalties, settlePenaltiesFor } from '../penalties/penalties.service.js';
import { logAudit } from '../../lib/auditLog.js';
import { notify } from '../../lib/notifications.js';
import officers from '../../lib/officers.js';
import { readProofInBackground, readAndSaveProof } from '../../lib/proofReading.js';
const router = express.Router();

function pesoText(n) {
  return `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Submit a contribution. It waits as Pending until the Treasurer approves it
// (the Organizer approves the Treasurer's own), and only then counts in the
// group fund (migration 0083). Cash the Treasurer records in person is
// approved on recording — they're the one who received it. Members record only
// their own (no membership_id in the body — that's how this tells the two flows
// apart). Officers using the "Record new" flow pass membership_id — for a member
// paying cash in person (TC-018) or for their own membership — and it's tagged
// is_walk_in so the member sees it under "Recorded for me".
router.post('/groups/:groupId/contributions',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const { cycle_id, amount, payment_method, proof_url, external_reference, membership_id } = req.body;
      if (!cycle_id || amount == null) {
        return res.status(400).json({ error: 'cycle_id and amount are required' });
      }
      // Someone has to receive the money: the group needs a Treasurer.
      if (!(await officers.holdersOf(req.params.groupId, 'treasurer')).length) {
        return res.status(409).json({ error: 'This group has no Treasurer yet. Contributions open once the Organizer appoints one.' });
      }

      let targetMembershipId = req.membership.id;
      const isOfficer = officers.OFFICER_ROLES.includes(req.membership.role);
      // membership_id is only ever sent by the officer's "Record new" UI
      // (the member's own contribute screen never sends it) — so its mere
      // presence means an officer explicitly recorded this, regardless of
      // whether the target happens to be their own membership.
      let isWalkIn = false;
      if (membership_id) {
        if (!isOfficer) {
          return res.status(403).json({ error: 'Only officers can record a contribution for another member' });
        }
        // Recording on someone else's behalf is fund management — never the
        // System Administrator's, even when they hold an officer role here.
        if (membership_id !== req.membership.id && (await isPlatformAdminUser(req.authUser.id))) {
          return res.status(403).json({ error: "System administrators can't record transactions on a group's behalf." });
        }
        const target = await service.getActiveMembership(membership_id);
        if (!target || target.group_id !== req.params.groupId) {
          return res.status(400).json({ error: 'membership_id is not an active member of this group' });
        }
        targetMembershipId = membership_id;
        isWalkIn = true;
      }

      // A balance left on a period paid before heads went up is paid first;
      // otherwise advance credit covers part or all of the next period (0068).
      const plan = await service.planPayment({ membershipId: targetMembershipId, cycleId: cycle_id });
      const paid = Number(amount);
      if (!(paid >= 0)) return res.status(400).json({ error: 'Enter a valid amount.' });
      if (plan.topUpOf) {
        if (plan.topUpInReview) {
          return res.status(409).json({ error: 'The payment for the remaining balance is still under review.' });
        }
        // A member pays the balance exactly; an officer recording cash may take part of it.
        const wrongAmount = isWalkIn
          ? paid <= 0 || paid > plan.balance + 0.005
          : Math.abs(paid - plan.balance) > 0.005;
        if (wrongAmount) {
          return res.status(400).json({ error: `This payment is for the ${pesoText(plan.balance)} balance still owed on an earlier contribution. Enter ${isWalkIn ? 'up to ' : ''}${pesoText(plan.balance)}.` });
        }
      } else if (plan.creditApplied + 0.005 >= plan.expected) {
        if (paid > 0) {
          return res.status(400).json({ error: 'Your advance credit already covers this contribution, so there is nothing to pay.' });
        }
        const covered = await service.applyCredit({
          membershipId: targetMembershipId, cycleId: cycle_id, amount: plan.expected, actorId: req.member.id,
        });
        await logAudit({
          groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
          action: 'recorded', entityType: 'contribution', entityId: covered.id,
          before: null, after: { status: 'approved', amount: 0, credit_applied: covered.credit_applied },
        });
        return res.status(201).json({ contribution: covered });
      } else if (paid === 0) {
        return res.status(400).json({ error: 'Enter the amount you paid.' });
      }

      // A member paying late covers their pending late penalty in the same
      // transfer; only the contribution share is kept as `amount`.
      const split = isWalkIn || plan.topUpOf
        ? { contributionAmount: amount, penaltyShare: 0, penaltyIds: [] }
        : await splitPenaltyShare({
          groupId: req.params.groupId, membershipId: targetMembershipId,
          heads: req.membership.heads, cycleId: cycle_id, amount,
          due: plan.expected - plan.creditApplied,
        });

      // A member's own payment must be exactly what's due: contribution × heads,
      // less any advance credit (plus the late penalty, split off above).
      // Officer-recorded cash isn't held to this — the app warns them instead.
      const due = Math.round((plan.expected - plan.creditApplied) * 100) / 100;
      if (!isWalkIn && !plan.topUpOf && Math.abs(Number(split.contributionAmount) - due) > 0.005) {
        const heads = req.membership.heads || 1;
        const credit = plan.creditApplied > 0 ? `, less ${pesoText(plan.creditApplied)} advance credit` : '';
        return res.status(400).json({
          error: `The amount must be ${pesoText(due)} (${heads} head${heads === 1 ? '' : 's'} × ${pesoText(plan.expected / heads)}${credit}), plus any late penalty.`,
        });
      }

      const contribution = await service.createContribution({
        topUpOf: plan.topUpOf,
        creditApplied: plan.topUpOf ? 0 : plan.creditApplied,
        membershipId: targetMembershipId,
        cycleId: cycle_id,
        groupId: req.params.groupId,
        amount: split.contributionAmount,
        penaltyApplied: split.penaltyShare,
        paymentMethod: payment_method,
        proofUrl: proof_url,
        // A walk-in with no slip photo gets a generated cash receipt number the member can check against.
        externalReference: external_reference || (isWalkIn && !proof_url ? `CASH-${Date.now().toString(36).toUpperCase()}` : undefined),
        recordedBy: req.member.id,
        isWalkIn,
      });
      await coverPenalties({ penaltyIds: split.penaltyIds, contributionId: contribution.id });
      const payer = await service.getActiveMembership(targetMembershipId);
      const receivedByTreasurer = isWalkIn && req.membership.role === 'treasurer' && targetMembershipId !== req.membership.id;

      if (receivedByTreasurer) {
        // The Treasurer took the cash: recording it is the approval. If posting
        // fails, the claim is discarded so nothing is left half-recorded.
        try {
          await service.approveContribution({ contributionId: contribution.id, approverId: req.member.id });
        } catch (err) {
          await service.discardContribution(contribution.id);
          throw Object.assign(new Error(err.message), { status: 409 });
        }
        await settleAndLog(req, contribution);
      }
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'recorded', entityType: 'contribution', entityId: contribution.id,
        before: null, after: { status: receivedByTreasurer ? 'approved' : 'submitted', amount: contribution.amount, walk_in: isWalkIn },
      });
      if (contribution.proof_url) readProofInBackground('contributions', contribution.id);

      if (isWalkIn && targetMembershipId !== req.membership.id && payer) {
        // The member is the check on cash recorded for them: they hear about it and can say it's wrong.
        await notify({
          memberId: payer.member_id,
          groupId: req.params.groupId,
          type: 'contribution.walk_in_recorded',
          title: 'Cash contribution recorded',
          message: `${req.member.full_name ?? 'An officer'} recorded ${pesoText(contribution.amount)} cash from you on ${new Date().toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}. Tap if this isn't right.`,
        });
      }
      if (!receivedByTreasurer && payer) {
        const approver = officers.paymentApproverRole(await officers.roleOf(req.params.groupId, payer.member_id));
        await officers.notifyRole({
          groupId: req.params.groupId, role: approver, skip: [payer.member_id, req.member.id],
          type: 'contribution.to_approve', title: 'Payment to approve',
          message: `${pesoText(contribution.amount)} contribution is waiting for you to check it arrived and approve it.`,
        });
      }
      res.status(201).json({ contribution: await service.getContribution(contribution.id) });
    } catch (err) { next(err); }
  }
);

// Post the late penalties a just-approved contribution covered, with an audit row each.
async function settleAndLog(req, contribution) {
  if (!(Number(contribution.penalty_applied) > 0)) return;
  const settled = await settlePenaltiesFor({ contributionId: contribution.id, approverId: req.member.id });
  for (const p of settled) {
    await logAudit({
      groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
      action: 'paid', entityType: 'penalty', entityId: p.id,
      before: { status: 'pending' }, after: { status: 'paid', amount: p.amount, contribution_id: contribution.id },
    });
  }
}

// Approve a pending contribution: the Treasurer, or the Organizer for the
// Treasurer's own. This is what posts it to the ledger (approve_contribution, 0083).
router.post('/groups/:groupId/contributions/:id/approve',
  requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const contribution = await service.getContribution(req.params.id);
      if (contribution.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Contribution does not belong to this group' });
      }
      const ledgerEntry = await service.approveContribution({ contributionId: contribution.id, approverId: req.member.id });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'approved', entityType: 'contribution', entityId: contribution.id,
        before: { status: contribution.status }, after: { status: 'approved', amount: contribution.amount, recorded_by: contribution.recorded_by },
      });
      await settleAndLog(req, contribution);
      const payer = await service.getActiveMembership(contribution.membership_id);
      if (payer) {
        await notify({
          memberId: payer.member_id, groupId: req.params.groupId,
          type: 'contribution.verified', title: 'Contribution approved',
          message: `Your ${pesoText(contribution.amount)} contribution was approved and added to the group fund.`,
        });
      }
      res.json({ message: 'Contribution approved and posted', ledgerEntry });
    } catch (err) {
      if (err.message && /must be approved by|cannot approve|not waiting for approval/.test(err.message)) {
        return res.status(err.message.includes('not waiting') ? 409 : 403).json({ error: err.message });
      }
      next(err);
    }
  }
);

// Reject a pending contribution, with a reason the member sees — only whoever
// would approve it. Nothing was posted, so the member just pays again.
router.post('/groups/:groupId/contributions/:id/reject',
  requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason) return res.status(400).json({ error: 'Give a reason so the member knows what to fix' });
      const contribution = await service.getContribution(req.params.id);
      if (contribution.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Contribution does not belong to this group' });
      }
      const payer = await service.getActiveMembership(contribution.membership_id);
      const approver = officers.paymentApproverRole(payer ? await officers.roleOf(req.params.groupId, payer.member_id) : null);
      if (req.membership.role !== approver || payer?.member_id === req.member.id) {
        return res.status(403).json({ error: `Only the ${officers.roleLabel(approver)} can reject this contribution` });
      }
      const updated = await service.rejectContribution({ contributionId: contribution.id, reason });
      if (!updated) return res.status(409).json({ error: 'This contribution is not waiting for approval' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'rejected', entityType: 'contribution', entityId: contribution.id,
        before: { status: contribution.status }, after: { status: 'rejected', reason },
      });
      res.json({ message: 'Contribution rejected', contribution: updated });
    } catch (err) { next(err); }
  }
);

// List contributions (members see own; officers see all)
router.get('/groups/:groupId/contributions',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      // Officers viewing the list is the trigger for lazy late-penalty
      // detection (no cron in this stack) — from their point of view this
      // just happens; nothing needs to be clicked (TC-039). Throttled
      // (checkLatePenaltiesIfDue, not the raw check) — this list is
      // realtime-watched by the same screen that calls it, so running it
      // on every single request would self-trigger a refetch of the page
      // an officer just opened whenever it writes a new 'late' row.
      if (req.membership.role !== 'member') {
        await checkLatePenaltiesIfDue(req.params.groupId).catch((e) => console.error('[penalties] check failed:', e.message));
      }
      const contributions = await service.listContributions({
        groupId: req.params.groupId,
        membershipId: req.membership.id,
        role: req.membership.role,
        status: req.query.status,
        cycleId: req.query.cycle_id,
        // Officers filtering to one member's contributions (e.g. building that
        // member's payment timeline before recording a walk-in) — a member
        // caller is already scoped to their own rows above regardless of this.
        filterMembershipId: req.query.membership_id,
      });
      res.json({ contributions });
    } catch (err) { next(err); }
  }
);

// Advisory check the client runs before submitting: has this GCash reference
// already been used in this group? Any active role (members need this
// pre-submit, not just officers reviewing afterward) — non-blocking, just a
// flag shown in the submit form.
router.get('/groups/:groupId/contributions/check-reference',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const ref = req.query.ref;
      if (!ref || typeof ref !== 'string') {
        return res.status(400).json({ error: 'ref is required' });
      }
      const duplicate = await service.hasDuplicateReference(req.params.groupId, ref);
      res.json({ duplicate });
    } catch (err) { next(err); }
  }
);

// The server's reading of the proof (0076) — for records submitted before
// proofs were read automatically, or to retry an unreadable one.
router.post('/groups/:groupId/contributions/:id/read-proof',
  requireAuth,
  requireGroupRole(['treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const contribution = await service.getContribution(req.params.id);
      if (contribution.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Contribution does not belong to this group' });
      }
      const reading = await readAndSaveProof('contributions', contribution.id);
      res.json({ reading });
    } catch (err) { next(err); }
  }
);

// The member's "This isn't right" on a contribution recorded for them — the
// officers are told; a correction still goes through the reversal workflow.
router.post('/groups/:groupId/contributions/:id/dispute',
  requireAuth, notSystemAdmin,
  requireGroupRole(['member', 'treasurer', 'owner']),
  async (req, res, next) => {
    try {
      const contribution = await service.getContribution(req.params.id);
      if (contribution.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Contribution does not belong to this group' });
      }
      if (contribution.membership_id !== req.membership.id) {
        return res.status(403).json({ error: 'You can only dispute a contribution recorded for you' });
      }
      const note = req.body?.note?.trim() || null;
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'disputed', entityType: 'contribution', entityId: contribution.id,
        before: null, after: { amount: contribution.amount, note },
      });
      for (const role of officers.OFFICER_ROLES) {
        await officers.notifyRole({
          groupId: req.params.groupId, role, skip: [req.member.id],
          type: 'contribution.disputed', title: 'A member disputed a contribution',
          message: `${req.member.full_name ?? 'A member'} says the ${pesoText(contribution.amount)} recorded for them isn't right.${note ? ` "${note}"` : ''}`,
        });
      }
      res.status(201).json({ message: 'Thanks — the officers have been told' });
    } catch (err) { next(err); }
  }
);

export default router;
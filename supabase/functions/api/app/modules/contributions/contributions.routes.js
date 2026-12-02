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
import flags from '../flags/flags.service.js';
import { readProofInBackground, readAndSaveProof } from '../../lib/proofReading.js';
const router = express.Router();

function pesoText(n) {
  return `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Submit a contribution. Nothing posts here — every contribution goes
// confirm (fund holder) → verify (independent check) before the ledger
// (migration 0075). A walk-in recorded by the person who'd confirm it is
// confirmed on recording and waits only for verification. Members record only their
// own (no membership_id in the body — that's how this tells the two flows
// apart). Officers using the "Record new" flow explicitly pass
// membership_id — for a walk-in member (TC-018) OR for their own membership —
// and either way it's tagged is_walk_in so the app can show it in "Awaiting
// Auditor" instead of mixing it into members' own submitted proofs.
router.post('/groups/:groupId/contributions',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const { cycle_id, amount, payment_method, proof_url, external_reference, membership_id } = req.body;
      if (!cycle_id || amount == null) {
        return res.status(400).json({ error: 'cycle_id and amount are required' });
      }
      // Both are needed: the Treasurer confirms receipt, the Auditor verifies and posts.
      const [treasurers, auditors] = await Promise.all([
        officers.holdersOf(req.params.groupId, 'treasurer'),
        officers.holdersOf(req.params.groupId, 'auditor'),
      ]);
      const missing = [!treasurers.length && 'Treasurer', !auditors.length && 'Auditor'].filter(Boolean);
      if (missing.length) {
        return res.status(409).json({ error: `This group has no ${missing.join(' or ')} yet. Contributions open once the Organizer appoints one.` });
      }

      let targetMembershipId = req.membership.id;
      const isOfficer = ['treasurer', 'auditor', 'owner'].includes(req.membership.role);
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
        // A walk-in with no slip photo gets a generated cash receipt number the Auditor can check against.
        externalReference: external_reference || (isWalkIn && !proof_url ? `CASH-${Date.now().toString(36).toUpperCase()}` : undefined),
        recordedBy: req.member.id,
        isWalkIn,
      });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'recorded', entityType: 'contribution', entityId: contribution.id,
        before: null, after: { status: 'submitted', amount: contribution.amount, walk_in: isWalkIn },
      });
      if (contribution.proof_url) readProofInBackground('contributions', contribution.id);

      let saved = contribution;
      if (isWalkIn && targetMembershipId !== req.membership.id) {
        saved = await service.recordWalkIn({ contributionId: contribution.id, recorderId: req.member.id });
        if (saved.status === 'confirmed') {
          await logAudit({
            groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
            action: 'confirmed', entityType: 'contribution', entityId: contribution.id,
            before: { status: 'submitted' }, after: { status: 'confirmed', amount: contribution.amount, walk_in: true },
          });
        }
        // The member is the third check on a walk-in: they hear about it and can say it's wrong.
        const target = await service.getActiveMembership(targetMembershipId);
        if (target) {
          await notify({
            memberId: target.member_id,
            groupId: req.params.groupId,
            type: 'contribution.walk_in_recorded',
            title: 'Cash contribution recorded',
            message: `${req.member.full_name ?? 'An officer'} recorded ₱${Number(contribution.amount).toLocaleString('en-PH', { minimumFractionDigits: 2 })} cash from you on ${new Date().toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}. Tap if this isn't right.`,
          });
        }
      }
      await nudgeNextStep({ groupId: req.params.groupId, contribution: saved });
      if (isWalkIn && targetMembershipId !== req.membership.id) return res.status(201).json({ contribution: saved });
      await coverPenalties({ penaltyIds: split.penaltyIds, contributionId: contribution.id });
      res.status(201).json({ contribution: saved });
    } catch (err) { next(err); }
  }
);

// List contributions (members see own; officers see all)
router.get('/groups/:groupId/contributions',
  requireAuth,
  requireGroupRole(['member', 'treasurer', 'auditor', 'owner']),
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
  requireGroupRole(['member', 'treasurer', 'auditor', 'owner']),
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
  requireGroupRole(['treasurer', 'auditor', 'owner']),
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

// Whoever's step it is now hears about it.
async function nudgeNextStep({ groupId, contribution }) {
  const payer = await service.getActiveMembership(contribution.membership_id);
  if (!payer) return;
  const payerRole = await officers.roleOf(groupId, payer.member_id);
  const skip = [payer.member_id, contribution.recorded_by, contribution.confirmed_by].filter(Boolean);
  if (contribution.status === 'submitted') {
    await officers.notifyRole({ groupId, role: officers.confirmRole(payerRole), skip, type: 'contribution.to_confirm', title: 'Contribution to confirm', message: 'A contribution is waiting for you to confirm the money arrived.' });
  } else if (contribution.status === 'confirmed') {
    const recorderRole = contribution.recorded_by ? await officers.roleOf(groupId, contribution.recorded_by) : null;
    await officers.notifyRole({ groupId, role: await officers.verifyRole(groupId, payerRole, recorderRole), skip, type: 'contribution.to_verify', title: 'Contribution to verify', message: 'A confirmed contribution is waiting for your verification.' });
  }
}

// The payer hears about each step on their own money.
async function notifyPayer({ groupId, contribution, type, title, message }) {
  const payer = await service.getActiveMembership(contribution.membership_id);
  if (payer) await notify({ memberId: payer.member_id, groupId, type, title, message });
}

const peso = (n) => `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;

const STEP_ERRORS =['must be confirmed by', 'must be verified by', 'cannot confirm', 'cannot verify', 'cannot also verify', 'You cannot'];

async function confirmStep(req, res, contribution) {
  const saved = await service.confirmContribution({ contributionId: contribution.id, confirmerId: req.member.id });
  await logAudit({
    groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
    action: 'confirmed', entityType: 'contribution', entityId: contribution.id,
    before: { status: contribution.status }, after: { status: 'confirmed', amount: contribution.amount, recorded_by: contribution.recorded_by },
  });
  await nudgeNextStep({ groupId: req.params.groupId, contribution: saved });
  await notifyPayer({
    groupId: req.params.groupId, contribution: saved, type: 'contribution.confirmed',
    title: 'Payment received',
    message: `Your ${peso(saved.amount)} contribution was received and is waiting for verification.`,
  });
  res.json({ message: 'Contribution confirmed — waiting for verification', contribution: saved });
}

async function verifyStep(req, res, contribution) {
  const ledgerEntry = await service.verifyContribution({ contributionId: contribution.id, verifierId: req.member.id });
  await logAudit({
    groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
    action: 'verified', entityType: 'contribution', entityId: contribution.id,
    before: { status: contribution.status }, after: { status: 'approved', amount: contribution.amount, recorded_by: contribution.recorded_by, confirmed_by: contribution.confirmed_by },
  });
  if (Number(contribution.penalty_applied) > 0) {
    const settled = await settlePenaltiesFor({ contributionId: contribution.id, approverId: req.member.id });
    for (const p of settled) {
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'paid', entityType: 'penalty', entityId: p.id,
        before: { status: 'pending' }, after: { status: 'paid', amount: p.amount, contribution_id: contribution.id },
      });
    }
  }
  await notifyPayer({
    groupId: req.params.groupId, contribution, type: 'contribution.verified',
    title: 'Contribution verified',
    message: `Your ${peso(contribution.amount)} contribution was verified and added to your balance.`,
  });
  res.json({ message: 'Contribution verified and posted', ledgerEntry });
}

function stepRoute(pick) {
  return async (req, res, next) => {
    try {
      const contribution = await service.getContribution(req.params.id);
      if (contribution.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Contribution does not belong to this group' });
      }
      const step = pick(contribution);
      if (!step) return res.status(409).json({ error: 'Contribution is not waiting for this step' });
      await step(req, res, contribution);
    } catch (err) {
      if (err.message && STEP_ERRORS.some((m) => err.message.includes(m))) {
        return res.status(403).json({ error: err.message });
      }
      next(err);
    }
  };
}

const officerOnly = requireGroupRole(['treasurer', 'auditor', 'owner']);

// Step 1 — confirm the money arrived (Treasurer; Organizer for the Treasurer's own).
router.post('/groups/:groupId/contributions/:id/confirm', requireAuth, notSystemAdmin, officerOnly,
  stepRoute((c) => (c.status === 'submitted' ? confirmStep : null)));

// Step 2 — verify and post (Auditor; Organizer for the Auditor's own).
router.post('/groups/:groupId/contributions/:id/verify', requireAuth, notSystemAdmin, officerOnly,
  stepRoute((c) => (c.status === 'confirmed' ? verifyStep : null)));

// Older clients: "approve" does whichever step is next.
router.post('/groups/:groupId/contributions/:id/approve', requireAuth, notSystemAdmin, officerOnly,
  stepRoute((c) => (c.status === 'submitted' ? confirmStep : c.status === 'confirmed' ? verifyStep : null)));

// The member's "This isn't right" on a contribution recorded for them — raises
// a flag the Auditor sees; blocks nothing.
router.post('/groups/:groupId/contributions/:id/dispute',
  requireAuth, notSystemAdmin,
  requireGroupRole(['member', 'treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const contribution = await service.getContribution(req.params.id);
      if (contribution.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Contribution does not belong to this group' });
      }
      if (contribution.membership_id !== req.membership.id) {
        return res.status(403).json({ error: 'You can only dispute a contribution recorded for you' });
      }
      if (await flags.hasOpenFlag({ entityId: contribution.id, raisedBy: req.member.id })) {
        return res.status(409).json({ error: "You've already reported this one — the Auditor is looking into it" });
      }
      const flag = await flags.raiseFlag({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        entityType: 'contribution', entityId: contribution.id,
        reason: "Member says this isn't right", note: req.body?.note?.trim() || null,
        label: `${req.member.full_name ?? 'A member'}'s contribution`,
      });
      await officers.notifyRole({
        groupId: req.params.groupId, role: 'auditor', skip: [req.member.id],
        type: 'audit.flagged', title: 'A member disputed a contribution',
        message: `${req.member.full_name ?? 'A member'} says a contribution recorded for them isn't right.`,
      });
      res.status(201).json({ message: 'Thanks — the Auditor will look into it', flag });
    } catch (err) { next(err); }
  }
);

// Reject a contribution, with a reason the member can see (TC-025). Only
// whoever's step it is may send it back — the confirmer while 'submitted',
// the verifier once 'confirmed' — under the same bars as taking the step.
router.post('/groups/:groupId/contributions/:id/reject',
  requireAuth, notSystemAdmin,
  requireGroupRole(['treasurer', 'auditor', 'owner']),
  async (req, res, next) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (!reason) return res.status(400).json({ error: 'Give a reason so the member knows what to fix' });
      const contribution = await service.getContribution(req.params.id);
      if (contribution.group_id !== req.params.groupId) {
        return res.status(400).json({ error: 'Contribution does not belong to this group' });
      }
      if (contribution.status !== 'submitted' && contribution.status !== 'confirmed') {
        return res.status(409).json({ error: 'Contribution is not waiting for confirmation or verification' });
      }
      const payer = await service.getActiveMembership(contribution.membership_id);
      const payerRole = payer ? await officers.roleOf(req.params.groupId, payer.member_id) : null;
      const confirming = contribution.status === 'submitted';
      const neededRole = confirming
        ? officers.confirmRole(payerRole)
        : await officers.verifyRole(req.params.groupId, payerRole, contribution.recorded_by ? await officers.roleOf(req.params.groupId, contribution.recorded_by) : null);
      const barred = [payer?.member_id, contribution.recorded_by, confirming ? null : contribution.confirmed_by];
      if (req.membership.role !== neededRole || barred.includes(req.member.id)) {
        return res.status(403).json({ error: `Only the ${officers.ROLE_LABEL[neededRole]} handling this step can return it` });
      }
      const updated = await service.rejectContribution({ contributionId: req.params.id, reason });
      if (!updated) return res.status(409).json({ error: 'Contribution is not waiting for confirmation or verification' });
      await logAudit({
        groupId: req.params.groupId, actorId: req.member.id, actorRole: req.membership.role,
        action: 'rejected', entityType: 'contribution', entityId: req.params.id,
        before: { status: contribution.status }, after: { status: 'rejected', reason },
      });
      res.json({ message: 'Contribution rejected', contribution: updated });
    } catch (err) { next(err); }
  }
);

export default router;
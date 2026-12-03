// GENERATED from services/api/src/modules/ledger/ledger.service.js by services/api/scripts/build-edge.mjs — do not edit.
import supabase from '../../config/supabase.js';
import { notify } from '../../lib/notifications.js';
import officers from '../../lib/officers.js';
import { signProofUrl } from '../../lib/proofUrl.js';
import { recordSummaries } from '../../lib/recordSummaries.js';
import { withSubjects } from '../../lib/auditSubjects.js';
// services/api/src/modules/ledger/ledger.service.js
// KapitPondo — Ledger corrections service (M7, FINAL)
//
// Reversal workflow (UC-LG-01..03, migration 0082): one officer requests a
// correction (nothing posted yet), the other approves or rejects it. Nobody
// approves a correction to their own transaction, so the Treasurer approves
// corrections to the Organizer's entries and requests every other one, which
// the Organizer approves. Approving (approve_reversal) is the only point the
// reversing entry is posted, and it undoes the record behind it.


const conflict = (message) => Object.assign(new Error(message), { status: 409 });

async function rpc409(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === 'P0001') throw conflict(error.message);
    throw error;
  }
  return data;
}

// "LE-1043 · Contribution, Maria Santos · ₱10,000.00" — for notifications.
async function entryLabel(entry) {
  let who = null;
  if (entry.membership_id) {
    const { data } = await supabase.from('memberships').select('members!member_id(full_name)').eq('id', entry.membership_id).maybeSingle();
    who = data?.members?.full_name ?? null;
  }
  const type = entry.entry_type.replace(/_/g, ' ');
  const amount = `₱${Number(entry.amount).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`;
  return `LE-${1000 + (entry.entry_no ?? 0)} · ${type}${who ? `, ${who}` : ''} · ${amount}`;
}

async function getEntry(id) {
  const { data, error } = await supabase
    .from('ledger_entries').select('*').eq('id', id).single();
  if (error) throw error;
  return data;
}

// Who approves a correction to this entry: the Treasurer for the Organizer's
// own entries, the Organizer for everything else (reversal_approver_role).
async function approverRoleFor(entry) {
  if (!entry.membership_id) return 'owner';
  const { data, error } = await supabase.from('memberships').select('role').eq('id', entry.membership_id).maybeSingle();
  if (error) throw error;
  return officers.otherOfficer(data?.role);
}

async function initiateReversal({ entryId, groupId, reason, initiatedBy, initiatorRole }) {
  const entry = await getEntry(entryId);
  const block = await rpc409('reversal_block', { p_entry_id: entryId });
  if (block) throw conflict(block);

  const approverRole = await approverRoleFor(entry);
  const requesterRole = officers.otherOfficer(approverRole);
  if (initiatorRole !== requesterRole) {
    throw Object.assign(new Error(`The ${officers.roleLabel(requesterRole)} requests this correction, and the ${officers.roleLabel(approverRole)} approves it.`), { status: 403 });
  }

  const { data: existing, error: eErr } = await supabase
    .from('ledger_reversal_requests')
    .select('id')
    .eq('entry_id', entryId)
    .in('status', ['pending_verification', 'verified', 'finalized'])
    .limit(1);
  if (eErr) throw eErr;
  if (existing.length) throw conflict('This entry already has a reversal in progress');

  // Straight to "waiting for approval": there's no verify step any more.
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('ledger_reversal_requests')
    .insert({
      group_id: groupId, entry_id: entryId, reason, initiated_by: initiatedBy,
      status: 'verified', verified_by: initiatedBy, verified_at: now,
    })
    .select()
    .single();
  if (error) throw error;

  await officers.notifyRole({
    groupId, role: approverRole, skip: [initiatedBy],
    type: 'reversal.to_approve', title: 'Correction to approve',
    message: `${await entryLabel(entry)}. Reason: ${reason}`,
  });
  return { request: data, approverRole };
}

const REQUEST_NAMES = 'initiator:members!initiated_by(full_name), verifier:members!verified_by(full_name), rejecter:members!rejected_by(full_name), finalizer:members!finalized_by(full_name)';

async function listReversalRequests({ groupId, status }) {
  let q = supabase
    .from('ledger_reversal_requests')
    .select(`*, entry:ledger_entries!entry_id(*, membership:memberships!membership_id(member_id, members!member_id(full_name))), ${REQUEST_NAMES}`)
    .eq('group_id', groupId);
  if (status) q = q.eq('status', status);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

async function getReversalRequest(id) {
  const { data, error } = await supabase
    .from('ledger_reversal_requests').select('*').eq('id', id).single();
  if (error) throw error;
  return data;
}

// Why the caller may not decide (approve/reject) this reversal, or null if they may.
async function reversalDecisionBlock({ request, memberId, membershipId, role }) {
  const entry = await getEntry(request.entry_id);
  if (entry.membership_id && entry.membership_id === membershipId) {
    return 'You cannot decide a correction to your own transaction';
  }
  if (request.initiated_by === memberId) return 'You cannot decide a correction you requested';
  const approverRole = await approverRoleFor(entry);
  if (role !== approverRole) return `Only the ${officers.roleLabel(approverRole)} can decide this correction`;
  return null;
}

// Rejected by the approving officer — nothing is posted, and the officer who
// requested it hears why.
async function rejectReversal({ requestId, rejectedBy, reason }) {
  const { data, error } = await supabase
    .from('ledger_reversal_requests')
    .update({
      status: 'rejected',
      rejected_by: rejectedBy,
      rejected_at: new Date().toISOString(),
      reject_reason: reason,
      updated_at: new Date().toISOString(),
    })
    .eq('id', requestId)
    .in('status', ['pending_verification', 'verified'])
    .select()
    .maybeSingle();
  if (error) throw error;
  if (data) {
    await notify({
      memberId: data.initiated_by, groupId: data.group_id,
      type: 'reversal.rejected', title: 'Reversal rejected',
      message: `${await entryLabel(await getEntry(data.entry_id))}. The entry stands. Reason: ${reason}`,
    });
  }
  return data;
}

async function finalizeReversal({ requestId, finalizedBy }) {
  const request = await rpc409('approve_reversal', { p_request_id: requestId, p_actor_id: finalizedBy });
  const [originalEntry, reversalEntry] = await Promise.all([getEntry(request.entry_id), getEntry(request.reversal_entry_id)]);
  const label = await entryLabel(originalEntry);

  if (originalEntry.membership_id) {
    const { data: membership } = await supabase
      .from('memberships').select('member_id').eq('id', originalEntry.membership_id).maybeSingle();
    if (membership) {
      await notify({
        memberId: membership.member_id,
        groupId: request.group_id,
        type: 'ledger.reversed',
        title: 'A ledger entry was corrected',
        message: `${label} was reversed: ${request.reason}`,
      });
    }
  }
  await notify({
    memberId: request.initiated_by, groupId: request.group_id,
    type: 'ledger.reversed', title: 'Reversal approved',
    message: `${label} was reversed. Record the correct amount through the normal flow if needed.`,
  });

  return { request, reversalEntry };
}

async function postAdjustment({ groupId, membershipId, direction, amount, reason, postedBy }) {
  const { data, error } = await supabase.rpc('post_adjustment', {
    p_group_id: groupId,
    p_membership_id: membershipId || null,
    p_direction: direction,
    p_amount: amount,
    p_reason: reason,
    p_posted_by: postedBy,
  });
  if (error) throw error;
  return data;
}

// Ledger source_type -> the entity type the audit trail uses for that record.
const SOURCE_ENTITY = { contribution: 'contribution', loan_payment: 'loan_payment', loan: 'loan_disbursement', expense: 'expense' };

/**
 * One posting for the officers' entry page: the entry, a summary of the
 * record behind it (who recorded/verified, channel, reference...), the entry
 * that reversed it if any, and the audit trail on both (oldest first).
 */
async function entryDetail({ groupId, entryId }) {
  const { data: entry, error } = await supabase
    .from('ledger_entries')
    .select('*, poster:members!posted_by(full_name), membership:memberships!membership_id(member_id, members!member_id(full_name, avatar_url))')
    .eq('id', entryId).eq('group_id', groupId).maybeSingle();
  if (error) throw error;
  if (!entry) return null;

  // Repayment entries posted before 0075 point at the loan, not the payment —
  // the payment's own ledger_entry_id finds it either way.
  let entityType = SOURCE_ENTITY[entry.source_type] ?? null;
  let sourceId = entry.source_id;
  if (entry.entry_type === 'loan_repayment') {
    const { data: payment, error: pErr } = await supabase.from('loan_payments').select('id').eq('ledger_entry_id', entry.id).maybeSingle();
    if (pErr) throw pErr;
    entityType = payment ? 'loan_payment' : null;
    sourceId = payment?.id ?? null;
  }
  const records = entityType && sourceId ? await recordSummaries([{ entity_type: entityType, entity_id: sourceId }]) : new Map();

  // The proof behind a payment, so a reversal can be checked against it.
  let proofUrl = null;
  const proofTable = { contribution: 'contributions', loan_payment: 'loan_payments', expense: 'expenses' }[entityType];
  if (proofTable && sourceId) {
    const { data: src } = await supabase.from(proofTable).select('proof_url').eq('id', sourceId).maybeSingle();
    proofUrl = await signProofUrl(src?.proof_url ?? null);
  }

  const [{ data: reversedBy, error: rErr }, { data: requests, error: qErr }] = await Promise.all([
    supabase.from('ledger_entries').select('id, entry_no, posted_at').eq('reverses_entry_id', entryId).maybeSingle(),
    supabase.from('ledger_reversal_requests')
      .select(`*, ${REQUEST_NAMES}`)
      .eq('entry_id', entryId).order('created_at', { ascending: false }),
  ]);
  if (rErr) throw rErr;
  if (qErr) throw qErr;

  const trailIds = [entry.id, sourceId, ...(requests ?? []).map((r) => r.id)].filter(Boolean);
  const { data: history, error: hErr } = await supabase
    .from('audit_log')
    .select('*, actor:members!actor_id(full_name)')
    .eq('group_id', groupId)
    .in('entity_id', trailIds)
    .order('created_at', { ascending: true })
    .limit(100);
  if (hErr) throw hErr;

  return {
    entry,
    entity_type: entityType,
    source_id: sourceId,
    record: sourceId ? records.get(sourceId) ?? null : null,
    reversed_by: reversedBy ?? null,
    reversal_request: requests?.[0] ?? null,
    proof_url: proofUrl,
    can_reverse: !(await rpc409('reversal_block', { p_entry_id: entryId }).catch(() => 'unavailable')),
    history: await withSubjects(history),
  };
}

const __exports = {
  entryDetail,
  getEntry,
  initiateReversal,
  listReversalRequests,
  getReversalRequest,
  reversalDecisionBlock,
  rejectReversal,
  finalizeReversal,
  postAdjustment,
};
export default __exports;
export { entryDetail, getEntry, initiateReversal, listReversalRequests, getReversalRequest, reversalDecisionBlock, rejectReversal, finalizeReversal, postAdjustment };

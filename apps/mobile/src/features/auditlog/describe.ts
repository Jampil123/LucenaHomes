/**
 * features/auditlog/describe.ts
 * ----------------------------------------------------------------------------
 * Turns a raw audit_log row into readable copy — shared by the audit trail
 * and the Owner dashboard's Activity card.
 */
import { formatPeso } from '../../lib/money';
import type { AuditLogEntry } from '../../api/auditLog';

export const ROLE_LABEL: Record<string, string> = { owner: 'Organizer', treasurer: 'Treasurer', member: 'Member' };
/** Any stored role, including ones that no longer exist (shown as "Officer"). */
export const roleLabel = (role: string | null | undefined) => (role ? ROLE_LABEL[role] ?? 'Officer' : '');
function fmtValue(v: unknown): string {
  if (v == null) return '—';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'string') {
    // money-shaped decimal strings ("1500.00") read better as pesos
    if (/^\d+(\.\d{1,2})?$/.test(v)) return formatPeso(v);
    return v;
  }
  return String(v);
}

/** Turns one raw audit_log row into what the card actually shows — the one
 * place that knows what before_data/after_data mean for each entity_type. */
export function describe(e: AuditLogEntry): { title: string; from?: string; to?: string; toGood?: boolean; toBad?: boolean; reason?: string; ref?: string } {
  const before = e.before_data ?? {};
  const after = e.after_data ?? {};
  const b = before as Record<string, any>;
  const a = after as Record<string, any>;
  const s = e.subject;
  const name = s?.name ?? null;
  const entry = s?.entry_ref ?? null;

  // Recording a contribution/repayment: posted right away when the Treasurer
  // recorded cash, otherwise it waits for approval.
  if (e.action === 'recorded' && e.entity_type !== 'expense') {
    const what = e.entity_type === 'loan_payment' ? `a loan repayment${name ? ` from ${name}` : ''}` : `a contribution${name ? ` for ${name}` : ''}`;
    const posted = a.status === 'approved' || a.status === 'paid';
    return { title: `Recorded ${what}`, from: '—', to: posted ? `Posted${a.amount ? ` · ${fmtValue(a.amount)}` : ''}` : 'Waiting for approval', toGood: posted };
  }

  // A member says a payment recorded for them isn't right.
  if (e.action === 'disputed') return { title: `Disputed ${e.entity_type === 'loan_payment' ? 'a repayment' : 'a contribution'} recorded for them`, toBad: true, reason: a.note };

  // Older rows from the retired flag/proof-request tools.
  if (e.action === 'flagged') return { title: a.flag ? `Raised flag ${a.flag}${entry ? ` on ${entry}` : name ? ` on ${name}'s record` : ''}` : 'Flagged a posting', to: a.flag ? 'Open' : undefined, toBad: true, reason: a.reason ? [a.reason, a.note].filter(Boolean).join(' — ') : a.note };
  if (e.action === 'proof_requested') return { title: 'Asked for a proof' };

  switch (e.entity_type) {
    case 'contribution': {
      const whose = `${name ? `${name}'s` : 'a'} contribution`;
      if (e.action === 'confirmed') return { title: `Confirmed ${whose}`, from: 'Submitted', to: 'Pending verification' };
      if (isPostingSignoff(e)) return { title: entry ? `Approved contribution ${entry}` : `Approved ${whose}`, from: 'Waiting for approval', to: 'Posted', toGood: true };
      return { title: `Rejected ${whose}`, from: 'Waiting for approval', to: 'Rejected', toBad: true, reason: a.reason };
    }
    case 'expense': {
      const amount = fmtValue(a.amount);
      if (e.action === 'recorded') return { title: 'Recorded an expense', from: '—', to: `Waiting for approval · ${amount}` };
      if (e.action === 'approved') return { title: a.reimbursement ? 'Paid the Organizer back (expense)' : 'Approved an expense', from: 'Recorded', to: `Posted · ${amount}`, toGood: true };
      if (e.action === 'resubmitted') return { title: 'Fixed and resubmitted an expense', from: 'Returned', to: `Waiting for approval · ${amount}` };
      if (e.action === 'cancelled') return { title: 'Cancelled an expense', from: b.status === 'returned' ? 'Returned' : 'Waiting for approval', to: 'Cancelled', toBad: true };
      return { title: 'Returned an expense', from: 'Recorded', to: 'Returned', toBad: true, reason: a.reason };
    }
    case 'loan_decision': {
      const loan = `loan ${s?.loan_ref ?? ''}`.trim();
      if (e.action === 'reviewed') return { title: `Cleared ${loan} for release`, from: 'Approved', to: 'Cleared', toGood: true, reason: a.note };
      if (e.action === 'sent_back') return { title: `Sent ${loan} back to the approver`, from: 'Approved', to: 'Sent back', toBad: true, reason: a.note };
      return e.action === 'approved'
        ? { title: `Approved loan ${s?.loan_ref ?? 'request'}${name ? ` for ${name}` : ''}`, from: 'Requested', to: `Approved · ${fmtValue(a.approved_principal)}`, toGood: true }
        : { title: `Rejected ${name ? `${name}'s` : 'a'} loan request`, from: 'Requested', to: 'Rejected', toBad: true, reason: a.reason };
    }
    case 'loan_disbursement': {
      const loan = s?.loan_ref ? `loan ${s.loan_ref}` : 'a loan';
      if (e.action === 'verified') return { title: `Verified the release of ${loan}`, from: 'Released', to: 'Posted', toGood: true };
      // Since 0075 a release waits for verification before it posts (after_data.posted === false).
      return a.posted === false
        ? { title: `Released ${loan}${name ? ` to ${name}` : ''}`, from: 'Approved', to: 'Pending verification' }
        : { title: `Released ${loan}${name ? ` to ${name}` : ''}`, from: 'Approved', to: `Active · ${fmtValue(a.principal)}`, toGood: true };
    }
    case 'loan_payment': {
      const whose = `${name ? `${name}'s` : 'a'} repayment`;
      if (isPostingSignoff(e)) return { title: entry ? `Approved loan repayment ${entry}` : `Approved ${whose}`, from: 'Waiting for approval', to: 'Posted', toGood: true };
      if (e.action === 'confirmed') return { title: `Confirmed ${whose}`, from: 'Submitted', to: 'Pending verification' };
      return { title: `Rejected ${whose}`, from: 'Waiting for approval', to: 'Rejected', toBad: true, reason: a.reason };
    }
    case 'membership_role':
      if (e.action === 'role_revoked') return { title: 'Revoked an officer role', from: (b.role ? roleLabel(b.role) : 'Officer'), to: 'Member', toBad: true };
      if (a.role === 'owner') return { title: 'Handed over the Organizer role', from: (b.role ? roleLabel(b.role) : 'Member'), to: 'Organizer' };
      return { title: 'Changed a member’s role', from: (b.role ? roleLabel(b.role) : 'Member'), to: roleLabel(a.role) };
    case 'organizer_handover': {
      // UC-GM-10: the request's life — sent, then accepted / declined / cancelled.
      const title = {
        handover_requested: a.by_sysadmin ? 'Asked a member to take over as Organizer (System Administrator)' : 'Asked a member to take over as Organizer',
        handover_accepted: 'Accepted the Organizer role',
        handover_declined: 'Declined the Organizer role',
        handover_cancelled: 'Cancelled the Organizer hand-over',
      }[e.action] ?? 'Organizer hand-over';
      const to = { handover_requested: 'Pending', handover_accepted: 'Organizer', handover_declined: 'Declined', handover_cancelled: 'Cancelled' }[e.action] ?? a.status;
      return { title, from: e.action === 'handover_requested' ? 'Organizer' : 'Pending', to, toGood: e.action === 'handover_accepted', toBad: e.action === 'handover_declined', reason: a.reason };
    }
    case 'membership_heads':
      return { title: 'Changed heads', from: `${b.heads ?? '—'} head${b.heads === 1 ? '' : 's'}`, to: `${a.heads ?? '—'} head${a.heads === 1 ? '' : 's'}` };
    case 'membership_approval':
      return e.action === 'approved'
        ? { title: 'Approved a membership request', from: 'Pending', to: 'Active', toGood: true }
        : { title: 'Rejected a membership request', from: 'Pending', to: 'Rejected', toBad: true, reason: a.reason };
    case 'withdrawal':
      if (e.action === 'released') return { title: `Paid out a withdrawal${name ? ` to ${name}` : ''}`, from: 'To release', to: `Posted · ${fmtValue(a.payout)}`, toGood: true };
      return { title: e.action === 'verified' ? 'Verified a withdrawal' : 'Updated a withdrawal', to: a.status ?? undefined };
    case 'distribution':
      if (e.action === 'unverified') return { title: 'Undid the verification of the year-end distribution', from: 'Verified', to: 'Preview' };
      if (e.action === 'returned') return { title: 'Returned the year-end distribution to the Treasurer', from: b.status === 'verified' ? 'Verified' : 'Preview', to: 'Returned', reason: a.reason };
      return e.action === 'verified'
        ? { title: 'Verified the year-end distribution', from: 'Preview', to: `Verified · ${fmtValue(a.total_amount)}`, toGood: true }
        : { title: 'Approved the year-end distribution', from: b.status === 'previewed' ? 'Preview' : 'Verified', to: `Approved · ${fmtValue(a.total_amount)}`, toGood: true };
    case 'distribution_payout':
      return { title: `Released a year-end payout${a.member ? ` to ${a.member}` : ''}`, from: 'To release', to: `Released · ${fmtValue(a.amount)}`, toGood: true };
    case 'penalty':
      return e.action === 'paid'
        ? { title: 'Collected a late penalty', from: 'Pending', to: `Paid · ${fmtValue(a.amount)}`, toGood: true }
        : { title: 'Waived a penalty', from: 'Pending', to: `Waived · ${fmtValue(a.amount)}`, toGood: true, reason: a.reason };
    case 'reversal_request': {
      const of = entry ? ` of ${entry}` : '';
      const titles: Record<string, string> = {
        initiated: `Requested a correction${of}`,
        verified: `Verified the reversal${of}`,
        unverified: `Undid the verification of the reversal${of}`,
        rejected: `Rejected the correction${of}`,
        finalized: s?.reversing_entry_ref ? `Approved correction ${s.reversing_entry_ref}${of}` : `Approved the correction${of}`,
      };
      return {
        title: titles[e.action] ?? 'Updated a reversal request',
        from: b.entry_stands ? 'Entry stands' : (b.status ?? 'Pending'),
        to: a.status ? (a.status === 'finalized' ? 'Reversed' : a.status) : 'Updated',
        toGood: e.action === 'verified' || e.action === 'finalized',
        toBad: e.action === 'rejected',
        reason: a.reason ?? a.notes,
      };
    }
    case 'cycle': {
      const titles: Record<string, string> = { created: 'Created a cycle', activated: 'Activated a cycle', closed: 'Closed a cycle' };
      return { title: titles[e.action] ?? 'Updated a cycle', from: b?.status ?? undefined, to: a.status ?? undefined, toGood: e.action !== 'closed' };
    }
    case 'ledger_adjustment':
      return { title: 'Posted a manual adjustment', to: `${a.direction === 'credit' ? '+' : '-'}${fmtValue(a.amount)}`, reason: a.reason };
    case 'group_gcash': {
      const titles: Record<string, string> = { proposed: 'Proposed a GCash number', approved: 'Approved the GCash number', rejected: 'Rejected the GCash number', cancelled: 'Withdrew a GCash number' };
      return { title: titles[e.action] ?? 'Updated the GCash number', to: a.number ?? undefined, toGood: e.action === 'approved', toBad: e.action === 'rejected', reason: a.reason ?? a.note };
    }
    case 'audit_flag':
      return { title: e.action === 'resolved' ? 'Resolved a flag' : e.action === 'dismissed' ? 'Dismissed a flag' : 'Updated a flag', from: 'Open', to: a.status === 'resolved' ? 'Resolved' : a.status === 'dismissed' ? 'Dismissed' : a.status, toGood: e.action === 'resolved', reason: a.note };
    case 'audit_finding': {
      const titles: Record<string, string> = { submitted: 'Submitted an audit finding', resolved: 'Resolved an audit finding', dismissed: 'Dismissed an audit finding' };
      return {
        title: titles[e.action] ?? 'Updated an audit finding',
        from: b.status ?? undefined,
        to: e.action === 'submitted' ? `${a.severity ?? ''} · ${a.title ?? ''}`.trim() : a.status ?? undefined,
        toGood: e.action === 'resolved',
        toBad: e.action === 'submitted',
        reason: a.note,
      };
    }
    case 'announcement':
      return { title: 'Posted an announcement' };
    case 'payment_reminder':
      return { title: 'Sent a payment reminder' };
    default:
      return { title: e.action.replace(/_/g, ' ') };
  }
}

/**
 * Did this entry post a record into the ledger (or approve it)? Since
 * migration 0082 payments post when recorded and releases post when released;
 * older rows posted on `verified`, or on an `approved` contribution /
 * `confirmed` repayment before that.
 */
export function isPostingSignoff(e: AuditLogEntry): boolean {
  const a = (e.after_data ?? {}) as Record<string, any>;
  switch (e.entity_type) {
    // Since migration 0082 a payment posts when it's recorded; older rows were posted on verify.
    case 'contribution': return e.action === 'verified' || (e.action === 'recorded' && a.status === 'approved') || (e.action === 'approved' && a.status === 'approved');
    case 'loan_payment': return e.action === 'verified' || ((e.action === 'recorded' || e.action === 'approved' || e.action === 'confirmed') && a.status === 'paid');
    case 'loan_disbursement': return e.action === 'verified' || (e.action === 'disbursed' && a.posted === true);
    case 'withdrawal': return e.action === 'verified' || (e.action === 'released' && a.posted === true);
    case 'reversal_request': return e.action === 'verified' || e.action === 'finalized';
    case 'distribution': return e.action === 'verified' || e.action === 'finalized';
    case 'expense': return e.action === 'approved';
    default: return false;
  }
}

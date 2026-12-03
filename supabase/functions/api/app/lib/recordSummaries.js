// GENERATED from services/api/src/lib/recordSummaries.js by services/api/scripts/build-edge.mjs — do not edit.
import supabase from '../config/supabase.js';
// services/api/src/lib/recordSummaries.js
// KapitPondo — A short summary of the record behind a ledger entry or an
// audit-trail row (who recorded it, channel, reference...), for the officers'
// entry page. Moved here from the retired flags module (migration 0082).


const CONTRIBUTION_SELECT = 'id, amount, status, ledger_entry:ledger_entries!ledger_entry_id(entry_no), payment_method, external_reference, created_at, recorder:members!recorded_by(full_name), approver:members!approved_by(full_name), memberships!membership_id(members!member_id(full_name))';
const PAYMENT_SELECT = 'id, amount, principal_portion, interest_portion, status, ledger_entry:ledger_entries!ledger_entry_id(entry_no), payment_method, external_reference, created_at, recorder:members!recorded_by(full_name), verifier:members!approved_by(full_name), loans(loan_no, membership:memberships!membership_id(members!member_id(full_name)))';
const EXPENSE_SELECT = 'id, amount, status, payment_method, external_reference, payee_name, created_at, approved_at, ledger_entry:ledger_entries!ledger_entry_id(entry_no), recorder:members!recorded_by(full_name), approver:members!approved_by(full_name), payee:memberships!payee_membership_id(members!member_id(full_name))';
const LOAN_SELECT = 'id, loan_no, principal, approved_principal, status, applied_at, disbursed_at, approver:members!approved_by(full_name), disburser:members!disbursed_by(full_name), membership:memberships!membership_id(members!member_id(full_name))';

// One lookup per entity type for the whole list, not per item. Takes any
// { entity_type, entity_id } list (ledger entries' sources, audit-trail rows) and returns
// a map of entity_id -> record summary.
async function recordSummaries(items) {
  const ids = (type) => [...new Set(items.filter((f) => f.entity_type === type).map((f) => f.entity_id))];
  const byId = new Map();

  const contributionIds = ids('contribution');
  if (contributionIds.length) {
    const { data, error } = await supabase.from('contributions').select(CONTRIBUTION_SELECT).in('id', contributionIds);
    if (error) throw error;
    data.forEach((c) => byId.set(c.id, {
      kind: 'Contribution', name: c.memberships?.members?.full_name ?? null, amount: c.amount, status: c.status,
      posted_at: c.created_at, channel: c.payment_method, reference: c.external_reference,
      recorded_by: c.recorder?.full_name ?? null, verified_by: c.approver?.full_name ?? null,
      entry_no: c.ledger_entry?.entry_no ?? null,
    }));
  }

  const paymentIds = ids('loan_payment');
  if (paymentIds.length) {
    const { data, error } = await supabase.from('loan_payments').select(PAYMENT_SELECT).in('id', paymentIds);
    if (error) throw error;
    data.forEach((p) => byId.set(p.id, {
      kind: 'Loan repayment', name: p.loans?.membership?.members?.full_name ?? null, amount: p.amount, status: p.status,
      loan_no: p.loans?.loan_no ?? null,
      posted_at: p.created_at, channel: p.payment_method, reference: p.external_reference,
      recorded_by: p.recorder?.full_name ?? null, verified_by: p.verifier?.full_name ?? null,
      principal: p.principal_portion, interest: p.interest_portion,
      entry_no: p.ledger_entry?.entry_no ?? null,
    }));
  }

  const loanIds = [...ids('loan'), ...ids('loan_disbursement')];
  if (loanIds.length) {
    const { data, error } = await supabase.from('loans').select(LOAN_SELECT).in('id', loanIds);
    if (error) throw error;
    data.forEach((l) => byId.set(l.id, {
      kind: l.disbursed_at ? 'Loan release' : 'Loan', name: l.membership?.members?.full_name ?? null,
      loan_no: l.loan_no ?? null,
      amount: l.approved_principal ?? l.principal, status: l.status,
      posted_at: l.disbursed_at ?? l.applied_at, channel: null, reference: null,
      recorded_by: l.approver?.full_name ?? null, verified_by: l.disburser?.full_name ?? null,
    }));
  }

  const expenseIds = ids('expense');
  if (expenseIds.length) {
    const { data, error } = await supabase.from('expenses').select(EXPENSE_SELECT).in('id', expenseIds);
    if (error) throw error;
    data.forEach((x) => byId.set(x.id, {
      kind: 'Expense', name: x.payee_name ?? x.payee?.members?.full_name ?? null, amount: x.amount, status: x.status,
      posted_at: x.approved_at ?? x.created_at, channel: x.payment_method, reference: x.external_reference,
      recorded_by: x.recorder?.full_name ?? null, verified_by: x.approver?.full_name ?? null,
      entry_no: x.ledger_entry?.entry_no ?? null,
    }));
  }

  return byId;
}

const __exports = { recordSummaries };
export default __exports;
export { recordSummaries };

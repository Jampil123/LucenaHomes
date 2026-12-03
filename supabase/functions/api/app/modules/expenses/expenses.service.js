// GENERATED from services/api/src/modules/expenses/expenses.service.js by services/api/scripts/build-edge.mjs — do not edit.
import supabase from '../../config/supabase.js';
import { withSignedProof } from '../../lib/proofUrl.js';
// services/api/src/modules/expenses/expenses.service.js
// KapitPondo — Group expenses (migration 0084). The Treasurer records money
// the group spent; the Organizer approves it (approve_expense posts the
// ledger debit) or returns it with a reason. Members read posted ones only.


const CATEGORIES = ['meeting_supplies', 'transfer_fees', 'printing_supplies', 'venue', 'transport', 'celebration', 'admin_fees', 'other'];
const METHODS = ['gcash', 'cash', 'bank_transfer', 'other'];
const OPEN = ['pending_approval', 'returned'];

const SELECT = '*, recorder:members!recorded_by(full_name), approver:members!approved_by(full_name), returner:members!returned_by(full_name), payee:memberships!payee_membership_id(member_id, role, members!member_id(full_name, avatar_url)), ledger_entry:ledger_entries!ledger_entry_id(entry_no)';

const conflict = (message) => Object.assign(new Error(message), { status: 409 });

async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === 'P0001') throw conflict(error.message);
    throw error;
  }
  return data;
}

/** Cash the group can spend: the ledger balance less year-end payouts approved but not released. */
async function spendableCash(groupId) {
  const [cash, held] = await Promise.all([
    rpc('group_available_cash', { p_group_id: groupId }),
    rpc('group_unreleased_payouts', { p_group_id: groupId }),
  ]);
  return Math.round((Number(cash ?? 0) - Number(held ?? 0)) * 100) / 100;
}

async function activeCycleId(groupId) {
  const { data, error } = await supabase
    .from('cycles').select('id').eq('group_id', groupId).eq('status', 'active')
    .order('start_date', { ascending: false }).limit(1).maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

async function listExpenses({ groupId, role, cycleId, category, status }) {
  let q = supabase.from('expenses').select(SELECT).eq('group_id', groupId);
  // Members see posted expenses only (decision D4); RLS says the same.
  if (role === 'member') q = q.eq('status', 'posted');
  else if (status) q = q.eq('status', status);
  if (cycleId) q = q.eq('cycle_id', cycleId);
  if (category) q = q.eq('category', category);
  const { data, error } = await q.order('spent_on', { ascending: false }).order('created_at', { ascending: false });
  if (error) throw error;
  return withSignedProof(data ?? []);
}

async function getExpense(id) {
  const { data, error } = await supabase.from('expenses').select(SELECT).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? withSignedProof(data) : null;
}

/** Posted totals by category (this cycle and all time), plus what's waiting — the list header. */
async function summary({ groupId, role, cycleId }) {
  const { data, error } = await supabase
    .from('expenses').select('amount, category, status, cycle_id').eq('group_id', groupId)
    .in('status', ['posted', ...OPEN]);
  if (error) throw error;
  const rows = data ?? [];
  const posted = rows.filter((r) => r.status === 'posted');
  const inCycle = cycleId ? posted.filter((r) => r.cycle_id === cycleId) : posted;
  const round = (n) => Math.round(n * 100) / 100;
  const byCategory = {};
  for (const r of inCycle) byCategory[r.category] = round((byCategory[r.category] ?? 0) + Number(r.amount));
  const waiting = rows.filter((r) => r.status === 'pending_approval');
  return {
    cycle_total: round(inCycle.reduce((s, r) => s + Number(r.amount), 0)),
    all_time_total: round(posted.reduce((s, r) => s + Number(r.amount), 0)),
    by_category: byCategory,
    // Officers only: members don't see unapproved expenses.
    pending_count: role === 'member' ? 0 : waiting.length,
    pending_amount: role === 'member' ? 0 : round(waiting.reduce((s, r) => s + Number(r.amount), 0)),
    spendable_cash: role === 'member' ? null : await spendableCash(groupId),
  };
}

async function createExpense(input) {
  const { data, error } = await supabase.from('expenses').insert(input).select().single();
  if (error) throw error;
  return data;
}

/** The Treasurer fixes a returned expense and sends it back for approval. */
async function resubmitExpense(id, fields) {
  const { data, error } = await supabase
    .from('expenses')
    .update({ ...fields, status: 'pending_approval', returned_by: null, returned_at: null, return_reason: null })
    .eq('id', id).eq('status', 'returned')
    .select().maybeSingle();
  if (error) throw error;
  return data;
}

async function approveExpense({ expenseId, actorId }) {
  return rpc('approve_expense', { p_expense_id: expenseId, p_actor_id: actorId });
}

/** Who approves this expense: the Organizer, or the Treasurer's own record when the Organizer is the payee (D5). */
async function approverRole(expenseId) {
  return rpc('expense_approver_role', { p_expense_id: expenseId });
}

async function returnExpense({ expenseId, actorId, reason }) {
  const { data, error } = await supabase
    .from('expenses')
    .update({ status: 'returned', returned_by: actorId, returned_at: new Date().toISOString(), return_reason: reason })
    .eq('id', expenseId).eq('status', 'pending_approval')
    .select().maybeSingle();
  if (error) throw error;
  return data;
}

async function cancelExpense({ expenseId, actorId }) {
  const { data, error } = await supabase
    .from('expenses')
    .update({ status: 'cancelled', cancelled_by: actorId, cancelled_at: new Date().toISOString() })
    .eq('id', expenseId).in('status', OPEN)
    .select().maybeSingle();
  if (error) throw error;
  return data;
}

async function activeMembership(groupId, membershipId) {
  const { data, error } = await supabase
    .from('memberships').select('id, member_id, role, status, group_id')
    .eq('id', membershipId).maybeSingle();
  if (error) throw error;
  return data && data.group_id === groupId && data.status === 'active' ? data : null;
}

/** Everyone active in the group, for the all-members notice on big expenses and officer reimbursements. */
async function activeMemberIds(groupId) {
  const { data, error } = await supabase.from('memberships').select('member_id').eq('group_id', groupId).eq('status', 'active');
  if (error) throw error;
  return (data ?? []).map((m) => m.member_id);
}

const __exports = {
  CATEGORIES, METHODS,
  spendableCash, activeCycleId, listExpenses, getExpense, summary,
  createExpense, resubmitExpense, approveExpense, approverRole, returnExpense, cancelExpense,
  activeMembership, activeMemberIds,
};
export default __exports;
export { CATEGORIES, METHODS, spendableCash, activeCycleId, listExpenses, getExpense, summary, createExpense, resubmitExpense, approveExpense, approverRole, returnExpense, cancelExpense, activeMembership, activeMemberIds };

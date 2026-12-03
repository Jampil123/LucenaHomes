/**
 * Group expenses (migration 0084): money the group spends as a whole. The
 * Treasurer records it with a receipt, the Organizer approves it (that posts
 * one debit to the ledger) or returns it. Members see posted ones only.
 */
import { api } from './client';
import type { Money } from '../lib/money';
import type { PaymentMethod } from './contributions';

export type ExpenseStatus = 'pending_approval' | 'returned' | 'posted' | 'cancelled' | 'reversed';
export type ExpenseCategory =
  | 'meeting_supplies' | 'transfer_fees' | 'printing_supplies' | 'venue'
  | 'transport' | 'celebration' | 'admin_fees' | 'other';

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  meeting_supplies: 'Meeting supplies',
  transfer_fees: 'Transfer fees',
  printing_supplies: 'Printing & supplies',
  venue: 'Venue',
  transport: 'Transport',
  celebration: 'Celebration',
  admin_fees: 'Permits & notary',
  other: 'Other',
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL) as ExpenseCategory[];

export const STATUS_LABEL: Record<ExpenseStatus, string> = {
  pending_approval: 'Waiting for approval',
  returned: 'Returned',
  posted: 'Posted',
  cancelled: 'Cancelled',
  reversed: 'Reversed',
};

export interface Expense {
  id: string;
  expense_no: number;
  group_id: string;
  cycle_id: string | null;
  category: ExpenseCategory;
  description: string | null;
  payee_name: string | null;
  payee_membership_id: string | null;
  amount: Money;
  spent_on: string;
  payment_method: PaymentMethod;
  proof_url: string | null;
  /** Short-lived viewable URL for the receipt photo. */
  proof_signed_url: string | null;
  no_receipt_reason: string | null;
  external_reference: string | null;
  status: ExpenseStatus;
  recorded_by: string;
  approved_at: string | null;
  returned_at: string | null;
  return_reason: string | null;
  cancelled_at: string | null;
  ledger_entry_id: string | null;
  created_at: string;
  updated_at: string;
  recorder: { full_name: string } | null;
  approver: { full_name: string } | null;
  returner: { full_name: string } | null;
  payee: { member_id: string; role: string; members: { full_name: string; avatar_url: string | null } | null } | null;
  ledger_entry: { entry_no: number } | null;
}

export interface ExpenseSummary {
  cycle_total: Money;
  all_time_total: Money;
  by_category: Partial<Record<ExpenseCategory, Money>>;
  pending_count: number;
  pending_amount: Money;
  /** Officers only: cash the group can spend right now. */
  spendable_cash: Money | null;
}

export interface ExpenseInput {
  amount: string;
  category: ExpenseCategory;
  description?: string;
  payee_name?: string;
  payee_membership_id?: string | null;
  spent_on: string;
  payment_method: PaymentMethod;
  proof_url?: string | null;
  no_receipt_reason?: string;
  external_reference?: string;
}

/** "EX-0007" */
export const expenseRef = (x: { expense_no: number }) => `EX-${String(x.expense_no).padStart(4, '0')}`;

/** Who the money went to, in words. */
export const payeeOf = (x: Expense) => x.payee_name ?? x.payee?.members?.full_name ?? null;

export async function listExpenses(groupId: string, filters: { cycle_id?: string; category?: ExpenseCategory; status?: ExpenseStatus } = {}) {
  const res = await api.get<{ expenses: Expense[] }>(`/api/groups/${groupId}/expenses`, filters);
  return res.expenses;
}

export async function getExpenseSummary(groupId: string, cycleId?: string) {
  const res = await api.get<{ summary: ExpenseSummary }>(`/api/groups/${groupId}/expenses/summary`, cycleId ? { cycle_id: cycleId } : undefined);
  return res.summary;
}

export async function getExpense(groupId: string, id: string) {
  const res = await api.get<{ expense: Expense }>(`/api/groups/${groupId}/expenses/${id}`);
  return res.expense;
}

/** POST — Treasurer records an expense; it goes to the Organizer (or posts, when paying the Organizer back). */
export function recordExpense(groupId: string, input: ExpenseInput) {
  return api.post<{ message: string; expense: Expense }>(`/api/groups/${groupId}/expenses`, input);
}

/** PATCH — Treasurer fixes a returned expense and sends it back. */
export function resubmitExpense(groupId: string, id: string, input: ExpenseInput) {
  return api.patch<{ message: string; expense: Expense }>(`/api/groups/${groupId}/expenses/${id}`, input);
}

/** POST — Organizer approves; posts the ledger debit. */
export function approveExpense(groupId: string, id: string) {
  return api.post<{ message: string; expense: Expense }>(`/api/groups/${groupId}/expenses/${id}/approve`);
}

/** POST — Organizer sends it back to the Treasurer with a reason. */
export function returnExpense(groupId: string, id: string, reason: string) {
  return api.post<{ message: string; expense: Expense }>(`/api/groups/${groupId}/expenses/${id}/return`, { reason });
}

/** POST — Treasurer withdraws it before it posts. */
export function cancelExpense(groupId: string, id: string) {
  return api.post<{ message: string; expense: Expense }>(`/api/groups/${groupId}/expenses/${id}/cancel`);
}

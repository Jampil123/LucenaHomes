import { api } from './client';
import type { Money } from '../lib/money';

/** The server's OCR reading of an uploaded proof (migration 0076). `read: false` = the photo couldn't be read. */
export interface ProofReading {
  amount: number | null;
  reference: string | null;
  /** "2026-09-24" */
  date: string | null;
  sender: string | null;
  read: boolean;
}

/** 'submitted' = waiting for approval (0083); 'approved' = posted to the ledger. 'confirmed' only appears on older rows. */
export type ContributionStatus = 'pending' | 'submitted' | 'confirmed' | 'approved' | 'rejected' | 'late';
export type PaymentMethod = 'gcash' | 'cash' | 'bank_transfer' | 'other';

export interface Contribution {
  id: string;
  membership_id: string;
  cycle_id: string;
  group_id: string;
  amount: Money;
  due_date: string | null;
  paid_date: string | null;
  is_late: boolean;
  /** Late-penalty share of what the member paid, kept apart from `amount` (the contribution alone) — see migration 0068. */
  penalty_applied: Money;
  status: ContributionStatus;
  payment_method: PaymentMethod | null;
  proof_url: string | null;
  /** Short-lived viewable URL for proof_url (private storage path) — regenerated on every fetch. */
  proof_signed_url: string | null;
  external_reference: string | null;
  created_at: string;
  /** Bumped by rejectContribution() — the only timestamp we have for "when was this returned". */
  updated_at: string;
  /** Set by rejectContribution(); the API already selects '*', this type just didn't list it. */
  rejection_reason: string | null;
  /** Who recorded this — the submitting member for a self-submission, or the officer for a walk-in. Null-safe: real column, wasn't listed before. */
  recorded_by: string | null;
  /** True when an officer recorded this on a member's behalf (TC-018) rather than the member submitting it themselves. Posts the same way; the member sees it under "Recorded for me". */
  is_walk_in: boolean;
  /** Who recorded this, by name — the payer for a self-submission, an officer for a walk-in. */
  recorder: { full_name: string } | null;
  /** Who approved it — the Treasurer, or the Organizer for the Treasurer's own. */
  approver: { full_name: string } | null;
  /** Old two-step flow only: who confirmed the money arrived, and when. */
  confirmed_by?: string | null;
  confirmed_at?: string | null;
  /** Set on a payment for the balance of an earlier period (its row id) — not a period of its own (0068). */
  top_up_of?: string | null;
  /** What the period requires when heads changed after it was paid; null = amount + credit_applied. */
  amount_due?: Money | null;
  /** Advance credit used toward this period. */
  credit_applied?: Money;
  /** Part of this payment moved to advance credit because heads went down after it was paid. */
  credit_granted?: Money;
  /** What the server read off the proof (0076); null until read. */
  proof_reading?: ProofReading | null;
  /** The ledger entry this posted as — open it to request a correction. */
  ledger_entry_id?: string | null;
  /** The payer's membership + name, joined server-side (listContributions only). */
  memberships: { member_id: string; heads: number; members: { full_name: string | null; avatar_url?: string | null } | null } | null;
}

export interface SubmitContributionInput {
  cycle_id: string;
  amount: string; // send a clean decimal string from toAmountString()
  payment_method?: PaymentMethod;
  proof_url?: string;
  external_reference?: string;
  /** Officers only — record a walk-in payment on this member's behalf (TC-018). Posts right away when the Treasurer records it; otherwise it waits for the Treasurer's approval. */
  membership_id?: string;
}

export interface ContributionFilters extends Record<string, string | undefined> {
  status?: ContributionStatus;
  cycle_id?: string;
  membership_id?: string; // officers only
}

/** POST — submit a contribution. It waits for approval (status: submitted), except cash the Treasurer records, which posts right away. */
export function submitContribution(groupId: string, input: SubmitContributionInput) {
  return api.post<{ contribution: Contribution }>(`/api/groups/${groupId}/contributions`, input);
}

/** GET — list contributions. Members see only their own; officers see all. */
export async function listContributions(groupId: string, filters: ContributionFilters = {}) {
  const res = await api.get<{ contributions: Contribution[] }>(
    `/api/groups/${groupId}/contributions`,
    filters,
  );
  return res.contributions;
}

/** POST — approve a pending contribution (the Treasurer; the Organizer for the Treasurer's own). Posts it to the ledger. */
export function approveContribution(groupId: string, contributionId: string) {
  return api.post<{ message: string; ledgerEntry: unknown }>(`/api/groups/${groupId}/contributions/${contributionId}/approve`);
}

/** POST — reject a pending contribution with a reason the member sees. Nothing was posted. */
export function rejectContribution(groupId: string, contributionId: string, reason: string) {
  return api.post<{ message: string; contribution: Contribution }>(`/api/groups/${groupId}/contributions/${contributionId}/reject`, { reason });
}

/** POST — read (or re-read) the proof now, for records submitted before proofs were read automatically. */
export function readContributionProof(groupId: string, contributionId: string) {
  return api.post<{ reading: ProofReading | null }>(`/api/groups/${groupId}/contributions/${contributionId}/read-proof`);
}

/** POST — the member's "This isn't right" on a contribution recorded for them. Tells both officers. */
export function disputeContribution(groupId: string, contributionId: string, note?: string) {
  return api.post<{ message: string }>(`/api/groups/${groupId}/contributions/${contributionId}/dispute`, note ? { note } : undefined);
}

/** GET — advisory check: has this GCash reference already been used in this group? Non-blocking — shown as a flag, never stops submission. */
export async function checkDuplicateReference(groupId: string, ref: string) {
  const res = await api.get<{ duplicate: boolean }>(`/api/groups/${groupId}/contributions/check-reference`, { ref });
  return res.duplicate;
}
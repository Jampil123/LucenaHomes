/**
 * api/ledger.ts
 * ----------------------------------------------------------------------------
 * The ledger types + the manual ledger operations (M7).
 *
 * The ledger is append-only (UPDATE/DELETE blocked by DB triggers), so nothing
 * is ever edited or deleted — corrections are made by posting an OPPOSING entry.
 *
 *  - reversal requests: one officer requests a correction (reason required,
 *    nothing posted yet) -> the other officer approves or rejects it.
 *    Approving is the only step that posts the reversing entry. The
 *    Treasurer approves corrections to the Organizer's own entries and
 *    requests every other one, which the Organizer approves (migration 0082).
 *  - adjustment: posts a manual credit/debit with a reason (owner/treasurer),
 *    immediately — this bypasses the proof+approval cycle every other
 *    financial event goes through, so treat it as a break-glass tool and
 *    surface the `reason` prominently in the UI.
 */
import { api } from './client';
import type { Money } from '../lib/money';
import type { AuditLogEntry, RecordEntityType } from './auditLog';

export type LedgerDirection = 'credit' | 'debit';

export type LedgerEntryType =
  | 'contribution'
  | 'loan_disbursement'
  | 'loan_repayment'
  | 'distribution'
  | 'expense'
  | 'penalty'
  | 'fee'
  | 'adjustment'
  | 'reversal'
  | 'withdrawal';

export interface LedgerEntry {
  id: string;
  group_id: string;
  membership_id: string | null;
  cycle_id: string | null;
  entry_type: LedgerEntryType;
  direction: LedgerDirection;
  amount: Money;
  source_type: string | null;
  source_id: string | null;
  description: string | null;
  posted_at: string;
  posted_by: string;
  /** Per-group posting number (migration 0072) — shown as LE-1043 via entryRef(). */
  entry_no?: number;
  /** Set on a reversing entry: the entry it cancels. */
  reverses_entry_id?: string | null;
  /** The officer who posted this entry (always the approver — see the SQL RPCs). */
  poster: { full_name: string } | null;
  /** The first sign-off: who confirmed the money arrived (or released the loan). Null for entries with a single sign-off. */
  confirmer?: { id: string; full_name: string } | null;
  /** Who the entry actually belongs to (the contributor/borrower) — null for group-level entries (e.g. expenses). */
  membership: { member_id: string; members: { full_name: string; avatar_url?: string | null } | null } | null;
}

export type ReversalRequestStatus = 'pending_verification' | 'verified' | 'rejected' | 'finalized';

export interface ReversalRequest {
  id: string;
  group_id: string;
  entry_id: string;
  entry?: Omit<LedgerEntry, 'membership' | 'poster'> & { membership?: { member_id: string; members: { full_name: string } | null } | null };
  reason: string;
  status: ReversalRequestStatus;
  initiated_by: string;
  initiated_at: string;
  verified_by: string | null;
  verified_at: string | null;
  verify_notes: string | null;
  finalized_by: string | null;
  finalized_at: string | null;
  rejected_by?: string | null;
  rejected_at?: string | null;
  reject_reason?: string | null;
  reversal_entry_id: string | null;
  initiator?: { full_name: string } | null;
  verifier?: { full_name: string } | null;
  rejecter?: { full_name: string } | null;
  finalizer?: { full_name: string } | null;
}

/**
 * POST — an officer requests a correction. `reason` is required. Does NOT
 * post anything to the ledger yet — the other officer approves it
 * (finalizeReversal). Throws ApiError 409 if the entry already has an
 * active/completed reversal request, 403 if it's the other officer's to request.
 */
export function initiateReversal(groupId: string, entryId: string, reason: string) {
  return api.post<{ message: string; request: ReversalRequest }>(
    `/api/groups/${groupId}/ledger/${entryId}/reverse`,
    { reason },
  );
}

/** GET — list reversal requests (officers). */
export async function listReversalRequests(groupId: string, status?: ReversalRequestStatus) {
  const res = await api.get<{ requests: ReversalRequest[] }>(`/api/groups/${groupId}/reversal-requests`, { status });
  return res.requests;
}

/** POST — the approving officer rejects with a required reason. Nothing is posted. */
export function rejectReversal(groupId: string, requestId: string, reason?: string) {
  return api.post<{ message: string; request: ReversalRequest }>(
    `/api/groups/${groupId}/reversal-requests/${requestId}/reject`,
    { reason },
  );
}

/** POST — the approving officer approves the request. This is the step that posts the reversing entry and undoes the record behind it. */
export function finalizeReversal(groupId: string, requestId: string) {
  return api.post<{ message: string; request: ReversalRequest; reversalEntry: LedgerEntry }>(
    `/api/groups/${groupId}/reversal-requests/${requestId}/finalize`,
  );
}

export interface AdjustmentInput {
  direction: LedgerDirection;
  amount: string; // clean decimal string
  reason: string;
  membership_id?: string; // omit for a fund-level adjustment
}

/** POST — post a manual adjustment (owner/treasurer). */
export function postAdjustment(groupId: string, input: AdjustmentInput) {
  return api.post<{ entry: LedgerEntry }>(`/api/groups/${groupId}/ledger/adjustment`, input);
}

/** "LE-1043" — entry numbers start at 1 per group and display from 1001. */
export function entryRef(e: { entry_no?: number | null }) {
  return e.entry_no ? `LE-${1000 + e.entry_no}` : 'Entry';
}

/** A short summary of the record behind a ledger entry (server: lib/recordSummaries.js). */
export interface RecordSummary {
  /** "Contribution", "Loan repayment", "Loan release", "Loan"... */
  kind: string;
  /** Whose record it is (payer / borrower). */
  name: string | null;
  amount: Money | null;
  status: string | null;
  posted_at: string | null;
  channel: string | null;
  reference: string | null;
  /** Contribution/repayment: who recorded it. Loan: who approved it. */
  recorded_by: string | null;
  /** Loan: who released it. Older contributions/repayments: who verified them. */
  verified_by: string | null;
  /** Repayments and loans: the loan's number (LN via loanRef). */
  loan_no?: number | null;
  /** The ledger posting this record produced (LE number via entryRef), once posted. */
  entry_no?: number | null;
  /** Repayments only: how the amount splits. */
  principal?: Money | null;
  interest?: Money | null;
}

export interface LedgerEntryDetail {
  entry: LedgerEntry;
  /** The kind of record behind the entry; null for entries with no source record. */
  entity_type: RecordEntityType | null;
  /** The record behind the entry (for older repayment entries, the payment rather than the loan). */
  source_id: string | null;
  record: RecordSummary | null;
  reversed_by: { id: string; entry_no: number; posted_at: string } | null;
  /** Signed URL of the payment proof behind the entry, if any. */
  proof_url: string | null;
  /** The entry's latest reversal request, if any. */
  reversal_request: ReversalRequest | null;
  /** False for entries that can't be reversed (reversals, year-end shares, withdrawals, already reversed...). */
  can_reverse: boolean;
  history: AuditLogEntry[];
}

/** GET — one posting with its record, reversal and audit trail (officers only). */
export function getLedgerEntryDetail(groupId: string, entryId: string) {
  return api.get<LedgerEntryDetail>(`/api/groups/${groupId}/ledger/entries/${entryId}`);
}

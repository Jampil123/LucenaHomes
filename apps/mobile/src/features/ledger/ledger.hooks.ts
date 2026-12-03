/**
 * features/ledger/ledger.hooks.ts
 * ----------------------------------------------------------------------------
 * The ledger correction actions (M7). All sensitive — gate them tightly.
 *
 *   // One officer requests a correction (reason required)
 *   const { run: initiate, error } = useInitiateReversal(groupId);
 *   await initiate(entryId, 'Duplicate of #1234');   // error.status 409 if already reversed/pending
 *
 *   // The other officer approves or rejects it — approving posts the entry
 *   const { run: finalize } = useFinalizeReversal(groupId);
 *   const { run: reject } = useRejectReversal(groupId);
 *
 *   // Owner/treasurer: manual adjustment (break-glass; show the reason)
 *   const { run: adjust } = usePostAdjustment(groupId);
 *   await adjust({ direction: 'credit', amount: toAmountString(input)!, reason });
 */
import { useCallback } from 'react';
import { useQuery, useAction } from '../../hooks/useApi';
import {
  getLedgerEntryDetail,
  initiateReversal,
  listReversalRequests,
  rejectReversal,
  finalizeReversal,
  postAdjustment,
  type AdjustmentInput,
  type ReversalRequestStatus,
} from '../../api/ledger';

export function useReversalRequests(groupId: string, status?: ReversalRequestStatus) {
  const fn = useCallback(() => listReversalRequests(groupId, status), [groupId, status]);
  // Live, so a correction one officer requests shows up in the other's queue without a reload.
  return useQuery(fn, [groupId, status], { table: 'ledger_reversal_requests', filter: `group_id=eq.${groupId}` });
}

export function useInitiateReversal(groupId: string) {
  return useAction((entryId: string, reason: string) => initiateReversal(groupId, entryId, reason));
}

export function useRejectReversal(groupId: string) {
  return useAction((requestId: string, notes?: string) => rejectReversal(groupId, requestId, notes));
}

export function useFinalizeReversal(groupId: string) {
  return useAction((requestId: string) => finalizeReversal(groupId, requestId));
}

export function usePostAdjustment(groupId: string) {
  return useAction((input: AdjustmentInput) => postAdjustment(groupId, input));
}

/** One posting's page — the entry, its record, reversal and audit trail. */
export function useLedgerEntryDetail(groupId: string, entryId: string) {
  const fn = useCallback(() => getLedgerEntryDetail(groupId, entryId), [groupId, entryId]);
  return useQuery(fn, [groupId, entryId], { table: 'audit_log', filter: `group_id=eq.${groupId}` });
}

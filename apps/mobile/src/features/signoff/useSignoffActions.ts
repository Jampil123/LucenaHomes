/**
 * The step each sign-off item is waiting for (release, approve a correction),
 * and rejecting a correction — with the right endpoint, a toast on success
 * and an alert on failure.
 */
import { useState } from 'react';
import { Alert } from '@/lib/alert';
import { toast } from '@/components/ui/Toast';
import { useDisburseLoan } from '@/features/lending/lending.hooks';
import { rejectReversal, finalizeReversal } from '@/api/ledger';
import { releaseWithdrawal } from '@/api/groups';
import type { SignoffItem } from './signoff';

/** Button label for the step, as the detail page shows it. */
export const PRIMARY_LABEL: Record<SignoffItem['action'], string> = {
  release: 'Release',
  approve: 'Approve correction',
};

export function primaryLabel(i: SignoffItem): string {
  return PRIMARY_LABEL[i.action];
}

// Only a correction can be rejected; releases are the Treasurer handing over cash.
export const canSendBack = (i: SignoffItem) => i.kind === 'reversal';
export const sendBackLabel = (_i: SignoffItem) => 'Reject';

export function useSignoffActions(groupId: string, onDone: () => void) {
  const releaseLoan = useDisburseLoan(groupId);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, failTitle: string, err: () => { message: string } | null, done: string) {
    setBusy(true);
    const ok = await action();
    setBusy(false);
    if (ok === undefined) {
      Alert.alert(failTitle, err()?.message ?? 'Try again.');
      return false;
    }
    toast(done);
    onDone();
    return true;
  }

  // Plain API call: the error comes straight from the throw, not from hook state.
  async function runDirect(action: () => Promise<unknown>, failTitle: string, done: string) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      Alert.alert(failTitle, (e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
    toast(done);
    onDone();
    return true;
  }

  /** Take the step the item is waiting for. Resolves true on success. */
  function approve(i: SignoffItem): Promise<boolean> {
    const fail = `Could not ${primaryLabel(i).toLowerCase()}`;
    if (i.kind === 'reversal') {
      return runDirect(() => finalizeReversal(groupId, i.id), fail, 'Correction approved — the correcting entry is posted');
    }
    if (i.kind === 'withdrawal') {
      return runDirect(() => releaseWithdrawal(groupId, i.id), fail, 'Payout released and posted');
    }
    return run(() => releaseLoan.run(i.id), fail, () => releaseLoan.error, 'Loan released and posted to the ledger');
  }

  /** Reject a correction, with the reason shown to the officer who asked. */
  function sendBack(i: SignoffItem, reason: string): Promise<boolean> {
    return runDirect(() => rejectReversal(groupId, i.id, reason), 'Could not reject', 'Correction rejected — the entry stands');
  }

  return { approve, sendBack, busy };
}

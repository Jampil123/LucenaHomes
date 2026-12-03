/**
 * What's waiting on an officer's sign-off, and whether that step is theirs
 * (migration 0082). Money in posts on submit, so only money out and
 * corrections wait here:
 *
 *   Loans:        Organizer approves ─▶ Treasurer releases (posts)
 *   Withdrawals:  Organizer starts ─▶ Treasurer releases (posts)
 *   Corrections:  one officer requests ─▶ the other approves (posts)
 *
 * The server enforces the rules; this only decides what to show whom.
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '../../hooks/useApi';
import { useActiveGroup } from '../../context/GroupContext';
import { useAuth } from '../../context/AuthContext';
import { listMembers, listWithdrawals } from '../../api/groups';
import { useLoans } from '../lending/lending.hooks';
import { useReversalRequests } from '../ledger/ledger.hooks';
import type { Money } from '../../lib/money';
import type { ProofReading } from '../../api/contributions';
import type { Loan } from '../../api/lending';

export type Role = 'owner' | 'treasurer' | 'member';
export type SignoffAction = 'release' | 'approve';
export type SignoffKind = 'reversal' | 'loan' | 'withdrawal';

/** Any stored role; ones that no longer exist read as "Officer". */
export const ROLE_NAME: Record<string, string> = { owner: 'Organizer', treasurer: 'Treasurer', member: 'Member' };
export const roleName = (role: string | null | undefined) => (role ? ROLE_NAME[role] ?? 'Officer' : 'Member');

export const ACTION_LABEL: Record<SignoffAction, string> = {
  release: 'Release',
  approve: 'Approve',
};

/** Nobody approves their own: the Treasurer decides what's the Organizer's, the Organizer everything else. */
export const otherOfficer = (ownerRole: string | null | undefined): Role => (ownerRole === 'owner' ? 'treasurer' : 'owner');
/** The Treasurer holds the cash, so they release every loan, their own too. */
export const loanRole = { release: (_b: Role): Role => 'treasurer' as Role };

export interface SignoffItem {
  key: string;
  kind: SignoffKind;
  id: string;
  /** The step the record is waiting for. */
  action: SignoffAction;
  /** The role that step belongs to. */
  role: Role;
  /** True when the signed-in officer can take this step now. */
  mine: boolean;
  /** Set when it's this role's step but this person is barred (their own money, or they did the other step). */
  blockedReason: string | null;
  name: string;
  /** "Contribution", "Loan repayment", "Loan release"... */
  label: string;
  amount: Money | null;
  /** When the record reached this step — oldest first in queues. */
  since: string;
  proofUrl?: string | null;
  note?: string | null;
  walkIn?: boolean;
  /** The signed-in officer is the payer / borrower — shown locked, routed to someone else. */
  own: boolean;
  /** Name of the person whose step it is (for "Routed to Ben Aquino (Organizer)"). */
  holder: string | null;
  recordedBy?: string | null;
  recordedAt?: string;
  method?: string | null;
  reference?: string | null;
  reading?: ProofReading | null;
  membershipId?: string | null;
  /** Reversals: the ledger entry being reversed. */
  entryId?: string;
  /** Loans: the full record, for the terms and checks on the detail page. */
  loan?: Loan;
}

/** Everything waiting on a sign-off in the group, each marked with whose step it is. */
export function useSignoffQueue(groupId: string) {
  const { member } = useAuth();
  const { membership } = useActiveGroup();
  const reversals = useReversalRequests(groupId);
  const loans = useLoans(groupId);
  const membersFn = useCallback(() => listMembers(groupId), [groupId]);
  const members = useQuery(membersFn, [groupId], { table: 'memberships', filter: `group_id=eq.${groupId}` });
  const withdrawalsFn = useCallback(() => (membership?.role && membership.role !== 'member' ? listWithdrawals(groupId) : Promise.resolve([])), [groupId, membership?.role]);
  const withdrawals = useQuery(withdrawalsFn, [groupId, membership?.role], { table: 'withdrawals', filter: `group_id=eq.${groupId}` });

  const items = useMemo((): SignoffItem[] => {
    const me = member?.id ?? null;
    const myRole = (membership?.role ?? 'member') as Role;
    const roleById = new Map((members.data ?? []).filter((m) => m.status === 'active').map((m) => [m.member_id, m.role as Role]));
    const roleOf = (memberId?: string | null): Role => (memberId ? roleById.get(memberId) ?? 'member' : 'member');
    const holderOf = (role: Role) => (members.data ?? []).find((m) => m.status === 'active' && m.role === role)?.members?.full_name ?? null;
    const withHolder = <T extends { role: Role }>(who: T) => ({ ...who, holder: holderOf(who.role) });

    // Whose step, and whether I can take it. `barred` = people who may not act on this record.
    const decide = (role: Role, barred: (string | null | undefined)[], barredWhy: string) => {
      const isMyRole = myRole === role;
      const blocked = isMyRole && !!me && barred.includes(me);
      return { role, mine: isMyRole && !blocked, blockedReason: blocked ? barredWhy : null };
    };

    const out: SignoffItem[] = [];

    // Corrections: one officer requests, the other approves — the Treasurer when the entry is the Organizer's own.
    (reversals.data ?? []).forEach((r) => {
      if (r.status !== 'pending_verification' && r.status !== 'verified') return;
      const entryMembership = r.entry?.membership_id ? (members.data ?? []).find((m) => m.id === r.entry!.membership_id) : null;
      const owner = entryMembership?.member_id ?? null;
      const who = decide(otherOfficer(entryMembership?.role), [owner, r.initiated_by], 'You requested it, or the entry is yours');
      const entryName = r.entry?.membership?.members?.full_name;
      const type = r.entry?.entry_type.replace(/_/g, ' ') ?? 'ledger entry';
      out.push({
        key: `r-${r.id}`, kind: 'reversal', id: r.id, action: 'approve', ...withHolder(who), own: owner === me,
        name: entryName ? `${entryName} · ${type}` : r.entry?.description ?? type, label: 'Correction',
        amount: r.entry ? r.entry.amount : null, since: r.initiated_at,
        note: `${r.reason}${r.initiator?.full_name ? ` (${r.initiator.full_name})` : ''}`,
        entryId: r.entry_id,
      });
    });

    (loans.data ?? []).forEach((l) => {
      const borrower = l.membership?.member_id ?? null;
      const b = roleOf(borrower);
      const amount = l.approved_principal ?? l.principal;
      const name = l.membership?.members?.full_name ?? 'Member';
      if (l.status === 'approved') {
        out.push({ key: `ll-${l.id}`, kind: 'loan', id: l.id, action: 'release', ...withHolder(decide(loanRole.release(b), [], 'This is your loan')), own: false, name, label: 'Loan release', amount, since: l.approved_at ?? l.applied_at, note: l.purpose, loan: l });
      }
    });

    // Withdrawals: the Organizer starts it, the Treasurer's release posts it.
    (withdrawals.data ?? []).forEach((w) => {
      if (w.status !== 'pending_release') return;
      const leaver = w.membership?.member_id ?? null;
      const who = decide('treasurer', [leaver, w.initiated_by], 'You started this withdrawal');
      const deductions = Number(w.loan_owed) + Number(w.penalties);
      out.push({
        key: `w-${w.id}`, kind: 'withdrawal', id: w.id, action: 'release', ...withHolder(who), own: leaver === me,
        name: w.membership?.members?.full_name ?? 'Member', label: 'Withdrawal payout', amount: w.payout,
        since: w.initiated_at,
        note: `Contributions ₱${Number(w.capital).toFixed(2)}${deductions > 0 ? ` − loan and penalties ₱${deductions.toFixed(2)}` : ''} = payout ₱${Number(w.payout).toFixed(2)}`,
      });
    });

    return out.sort((a, b) => (a.since < b.since ? -1 : 1));
  }, [reversals.data, loans.data, withdrawals.data, members.data, member?.id, membership?.role]);

  const refetch = useCallback(() => {
    reversals.refetch(); loans.refetch(); withdrawals.refetch();
  }, [reversals, loans, withdrawals]);

  const loading = reversals.loading || loans.loading || members.loading || withdrawals.loading;
  const members_ = members.data ?? [];
  return { items, mine: items.filter((i) => i.mine), own: items.filter((i) => i.own), members: members_, loading, refetch };
}

/** Who decides a loan (no self-approval): the Organizer, or the Treasurer for the Organizer's own. Mirrors loan_approver_role. */
export function loanDecider(borrowerRole: string | null | undefined): Role {
  return otherOfficer(borrowerRole);
}

/**
 * A borrower's loan journey, in the words of their own "My loan" screen: who
 * decides and who releases. The release posts it (0082).
 */
export function loanChain(borrowerRole: string | null | undefined) {
  const b = (borrowerRole ?? 'member') as Role;
  return {
    approver: ROLE_NAME[loanDecider(b)],
    releaser: ROLE_NAME[loanRole.release(b)],
    /** The Treasurer releases their own loan. */
    selfRelease: b === 'treasurer',
  };
}

/** Who approves a payment by someone with this role: the Treasurer, or the Organizer for the Treasurer's own (0083). */
export const paymentApprover = (payerRole: string | null | undefined): Role => (payerRole === 'treasurer' ? 'owner' : 'treasurer');

/** The member's Progress steps for a payment: sent → approved by the {approver} → posted (0083). */
export function progressSteps(
  record: { status: string; created_at: string; updated_at?: string | null },
  approver: string,
  postedSub: string,
  fmt: (iso: string | null | undefined) => string,
) {
  const posted = record.status === 'approved' || record.status === 'paid';
  return [
    { done: true, now: false, title: 'You sent your payment', sub: fmt(record.created_at) },
    posted
      ? { done: true, now: false, title: `Approved by the ${approver}`, sub: fmt(record.updated_at ?? null) }
      : { done: false, now: true, title: `The ${approver} is checking it arrived`, sub: 'Checked against the amount and reference number' },
    { done: posted, now: false, title: 'Added to the group fund', sub: postedSub },
  ];
}

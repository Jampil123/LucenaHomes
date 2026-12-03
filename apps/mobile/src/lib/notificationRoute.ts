// Where tapping a notification (list row, in-app toast or phone push) takes
// the member: the screen where they can act on it or see the result.

type NotificationTarget = {
  type: string;
  group_id: string | null;
  data?: Record<string, unknown> | null;
};

type Route = { pathname: string; params?: Record<string, string> };

// Screens under /(app)/[groupId]/…, by notification type.
const GROUP_SCREEN: Record<string, string> = {
  // officer to-dos: releases and corrections wait in the sign-off queue
  'loan.to_release': 'signoffs',
  'withdrawal.to_release': 'signoffs',
  'reversal.to_approve': 'signoffs',
  'reversal.rejected': 'reports/group-ledger',
  'penalty.to_review': 'penalties',
  // expenses
  'expense.to_approve': 'expenses',
  'expense.approved': 'expenses',
  'expense.returned': 'expenses',
  'expense.posted': 'expenses',
  // payments waiting for the officer's approval
  'contribution.to_approve': 'contributions/confirm',
  'loan.repayment_to_approve': 'loans/record-repayment',
  // the Treasurer's check on money that already posted
  'contribution.received': 'contributions/confirm',
  'contribution.disputed': 'contributions/confirm',
  'loan.repayment_to_check': 'loans/record-repayment',
  'loan.repayment_disputed': 'loans/record-repayment',

  // cash an officer recorded for the member
  'contribution.walk_in_recorded': 'recorded-for-me',
  'loan.walk_in_recorded': 'recorded-for-me',

  // the member's own money
  'contribution.confirmed': 'contributions',
  'contribution.verified': 'contributions',
  'contribution.rejected': 'contributions',
  'payment.reminder': 'contributions',
  'balance.nudge': 'contributions',
  'penalty.charged': 'contributions',
  'penalty.waived': 'contributions',
  'loan.approved': 'loans/my-loan',
  'loan.disbursed': 'loans/my-loan',
  'loan.rejected': 'loans/my-loan',
  'loan.repayment_received': 'loans/repayments',
  'loan.repayment_confirmed': 'loans/repayments',
  'loan.repayment_rejected': 'loans/repayments',
  'ledger.reversed': 'reports/my-transactions',
  'distribution.finalized': 'distribution/year-end',
  'distribution.returned': 'distribution/year-end',
  'distribution.submitted': 'distribution/year-end',
  'distribution.verified': 'distribution/year-end',

  // group
  'gcash.proposed': 'group/settings',
  'gcash.approved': 'group/settings',
  'gcash.rejected': 'group/settings',
  'handover.requested': 'handover',
  'handover.cancelled': 'handover',
  'handover.declined': 'handover',
  'handover.expired': 'handover',
  'handover.accepted': '',
  'membership.new_organizer': '',
  'membership.role_changed': '',
  'membership.suspended': '',
  'membership.reactivated': '',
  'withdrawal.started': '',
  'withdrawal.cancelled': '',
  'withdrawal.verified': 'reports',
  'direct_message': 'messages',

};

export function routeForNotification(n: NotificationTarget): Route | null {
  if (n.type.startsWith('identity.')) return { pathname: '/(app)/my-submission' };
  if (n.type.startsWith('profile_update.')) return { pathname: '/(app)/my-update-requests' };
  // Not a member of that group, so its screens aren't reachable.
  if (n.type === 'membership.rejected') return { pathname: '/(app)/groups' };

  if (!n.group_id) return null;
  const groupId = n.group_id;

  const senderId = n.data?.sender_id;
  if (n.type === 'direct_message' && typeof senderId === 'string') {
    return { pathname: '/(app)/[groupId]/dm/[memberId]', params: { groupId, memberId: senderId } };
  }

  const screen = GROUP_SCREEN[n.type];
  if (screen === undefined) return null;
  return {
    pathname: screen ? `/(app)/[groupId]/${screen}` : '/(app)/[groupId]',
    params: { groupId },
  };
}

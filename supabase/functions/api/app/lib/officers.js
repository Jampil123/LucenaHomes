// GENERATED from services/api/src/lib/officers.js by services/api/scripts/build-edge.mjs — do not edit.
import supabase from '../config/supabase.js';
import { notify } from './notifications.js';
// services/api/src/lib/officers.js
// KapitPondo — Who holds a role in a group, and nudging them when something
// lands on their desk. A group has two officers: the Organizer (owner) and the
// Treasurer (migration 0082). The SQL functions decide who MAY act; this only
// tells the right people something is waiting. Mirrors loan_approver_role and
// reversal_approver_role so the notification goes where the check will pass.


const ROLE_LABEL = { owner: 'Organizer', treasurer: 'Treasurer', member: 'Member' };
const OFFICER_ROLES = ['owner', 'treasurer'];
const ALL_ROLES = ['owner', 'treasurer', 'member'];

/** Display name for any stored role. Roles that no longer exist show as "Officer". */
const roleLabel = (role) => ROLE_LABEL[role] ?? 'Officer';

async function roleOf(groupId, memberId) {
  const { data, error } = await supabase
    .from('memberships').select('role')
    .eq('group_id', groupId).eq('member_id', memberId).eq('status', 'active')
    .maybeSingle();
  if (error) throw error;
  return data?.role ?? null;
}

async function holdersOf(groupId, role) {
  const { data, error } = await supabase
    .from('memberships').select('member_id')
    .eq('group_id', groupId).eq('role', role).eq('status', 'active');
  if (error) throw error;
  return data.map((m) => m.member_id);
}

/** Nobody approves their own: the Treasurer decides the Organizer's own loan, penalty or correction; the Organizer everyone else's. */
const otherOfficer = (ownerRole) => (ownerRole === 'owner' ? 'treasurer' : 'owner');

/** Who approves a payment (contribution or repayment) by someone with this role. Mirrors payment_approver_role (0083). */
const paymentApproverRole = (payerRole) => (payerRole === 'treasurer' ? 'owner' : 'treasurer');

/** Who decides this borrower's loan. Mirrors loan_approver_role (0082). */
async function loanApproverRole(_groupId, borrowerRole) {
  return otherOfficer(borrowerRole);
}

/** Notify everyone holding `role` except the people listed in `skip` (payer, recorder...). */
async function notifyRole({ groupId, role, skip = [], type, title, message }) {
  const ids = (await holdersOf(groupId, role)).filter((id) => !skip.includes(id));
  await Promise.all(ids.map((memberId) => notify({ memberId, groupId, type, title, message })));
}

const __exports = {
  ROLE_LABEL, OFFICER_ROLES, ALL_ROLES, roleLabel,
  roleOf, holdersOf, otherOfficer, loanApproverRole, paymentApproverRole, notifyRole,
};
export default __exports;
export { ROLE_LABEL, OFFICER_ROLES, ALL_ROLES, roleLabel, roleOf, holdersOf, otherOfficer, loanApproverRole, paymentApproverRole, notifyRole };

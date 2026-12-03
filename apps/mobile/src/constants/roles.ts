export type GroupRole = 'owner' | 'treasurer' | 'member';

export const ALL_ROLES: GroupRole[] = ['owner', 'treasurer', 'member'];
/** A group has two officers: the Organizer (owner) and the Treasurer (migration 0082). */
export const OFFICER_ROLES: GroupRole[] = ['owner', 'treasurer'];

export type Capability =
  // membership
  | 'viewMembers'
  | 'approveMembership'        // SPEC-DIVERGENCE: §1.1 = Organizer only; API allows treasurer
  | 'setMemberRole'
  | 'removeMember'
  | 'setHeads'                  // self-service only — anyone may set their OWN heads (see distributions.routes.js); this table can't express that ownership scoping, only the role gate
  // cycles
  | 'manageCycle'
  // contributions
  | 'submitContribution'
  // lending
  | 'applyLoan'
  | 'approveLoan'              // Organizer decides (the Treasurer decides the Organizer's own); the Treasurer releases
  | 'recordRepayment'
  | 'viewLiquidity'
  // ledger
  | 'reverseLedger'
  | 'postAdjustment'
  // distribution
  | 'previewDistribution'
  | 'finalizeDistribution'
  | 'cancelDistribution'
  // expenses
  | 'viewExpenses'
  | 'recordExpense'
  | 'approveExpense'
  // reporting
  | 'viewReports'
  | 'viewFundSummary'
  // groups
  | 'viewOfficers'
  // chat
  | 'viewOfficersChat'
  | 'viewGeneralChat';

/** capability → roles permitted by the live API guards. */
export const CAPABILITY_ROLES: Record<Capability, GroupRole[]> = {
  viewMembers: ['owner', 'treasurer'],
  approveMembership: ['owner', 'treasurer'],
  setMemberRole: ['owner'],
  removeMember: ['owner'],
  setHeads: ALL_ROLES,

  manageCycle: ['owner', 'treasurer'],

  submitContribution: ALL_ROLES,

  applyLoan: ALL_ROLES,
  approveLoan: ['owner', 'treasurer'],
  recordRepayment: ['owner', 'treasurer'],
  viewLiquidity: ['owner', 'treasurer'],

  reverseLedger: ['owner'],
  postAdjustment: ['owner', 'treasurer'],

  previewDistribution: ['treasurer'],
  finalizeDistribution: ['owner'],
  cancelDistribution: ['owner', 'treasurer'],

  viewExpenses: ALL_ROLES,
  recordExpense: ['treasurer'],
  approveExpense: ['owner'],

  viewReports: ['owner', 'treasurer'],
  viewFundSummary: ALL_ROLES,
  viewOfficers: ALL_ROLES,

  viewOfficersChat: OFFICER_ROLES,
  viewGeneralChat: ALL_ROLES,
};

/** Does this role have this capability? Use this to gate buttons/screens. */
export function can(role: GroupRole | null | undefined, capability: Capability): boolean {
  if (!role) return false;
  return CAPABILITY_ROLES[capability].includes(role);
}

export function isOfficer(role: GroupRole | null | undefined): boolean {
  return !!role && OFFICER_ROLES.includes(role);
}
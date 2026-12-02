// GENERATED from services/api/src/modules/distribution/distributions.service.js by services/api/scripts/build-edge.mjs — do not edit.
import supabase from '../../config/supabase.js';
import { notify } from '../../lib/notifications.js';

// A function's own `raise exception` (P0001) is a rule the caller broke — a 409 with its message.
function rpcError(error) {
  if (error.code === 'P0001') return Object.assign(new Error(error.message), { status: 409 });
  return error;
}

// UC-YD-01 E1/E2/A3 — what stops the Treasurer from preparing: [{ kind, label, item_count }].
async function previewReadiness(groupId) {
  const { data, error } = await supabase.rpc('distribution_readiness', { p_group_id: groupId });
  if (error) throw rpcError(error);
  return data ?? [];
}

// Builds a 'draft' for the active cycle (only the Treasurer sees it), replacing any
// open draft or unverified preview. Refused while anything in previewReadiness() blocks it.
async function previewDistribution({ groupId, declaredBy }) {
  const { data, error } = await supabase.rpc('preview_distribution', {
    p_group_id: groupId,
    p_declared_by: declaredBy,
  });
  if (error) throw rpcError(error);
  return data;
}

// UC-YD-02 steps 2-3, E1: the preview's figures next to the ledger now.
// Returns { totals: [...4 rows], members: [...rows that moved], matches }.
async function ledgerCheck(distributionId) {
  const { data, error } = await supabase.rpc('distribution_ledger_check', { p_distribution_id: distributionId });
  if (error) throw rpcError(error);
  const rows = data ?? [];
  const differs = (r) => Math.abs(Number(r.preview_amount ?? 0) - Number(r.ledger_amount ?? 0)) > 0.01;
  const totals = rows.filter((r) => r.kind === 'total').map((r) => ({ ...r, differs: differs(r) }));
  const members = rows.filter((r) => r.kind === 'member');
  return { totals, members, matches: !totals.some((t) => t.differs) && members.length === 0 };
}

// A1: the Auditor sends it back with notes. It stays as a 'returned' record so the
// Treasurer sees why; preparing again builds a new draft beside it.
async function returnDistribution({ distributionId, memberId, reason }) {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from('distributions')
    .update({
      status: 'returned', returned_by: memberId, returned_at: now, return_reason: reason,
      verified_by: null, verified_at: null, updated_at: now,
    })
    .eq('id', distributionId)
    .in('status', ['previewed', 'verified'])
    .select()
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Live estimate (nothing saved): the split as it would be right now, for the
// Year-End screen before the Treasurer prepares a preview.
async function estimate(groupId) {
  const [tot, rows] = await Promise.all([
    supabase.rpc('distribution_estimate', { p_group_id: groupId }),
    supabase.rpc('distribution_breakdown', { p_group_id: groupId }),
  ]);
  if (tot.error) throw rpcError(tot.error);
  if (rows.error) throw rpcError(rows.error);
  const ids = (rows.data ?? []).map((r) => r.membership_id);
  const { data: people, error } = ids.length
    ? await supabase.from('memberships')
      .select('id, members!memberships_member_id_fkey(full_name, avatar_url)').in('id', ids)
    : { data: [], error: null };
  if (error) throw error;
  const byId = new Map((people ?? []).map((p) => [p.id, p.members]));
  const totals = Array.isArray(tot.data) ? tot.data[0] : tot.data;
  const members = (rows.data ?? [])
    .map((r) => ({ ...r, member: byId.get(r.membership_id) ?? null }))
    .sort((a, b) => Number(b.payout) - Number(a.payout));
  return { totals, members };
}

// Draft -> 'previewed'; the Auditor is notified by the route.
async function submitDistribution({ distributionId, actorId }) {
  const { data, error } = await supabase.rpc('submit_distribution', {
    p_distribution_id: distributionId,
    p_actor_id: actorId,
  });
  if (error) throw rpcError(error);
  return data;
}

// Auditor verifies a previewed distribution — proceeds to the Owner for
// final approval (TC-027). finalize_distribution (migration 0028) requires
// this status, not just 'previewed'.
async function verifyDistribution({ distributionId, verifiedBy, notes }) {
  const { data, error } = await supabase
    .from('distributions')
    .update({
      status: 'verified',
      verified_by: verifiedBy,
      verified_at: new Date().toISOString(),
      verify_notes: notes ?? null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', distributionId)
    .eq('status', 'previewed')
    .select()
    .single();
  if (error) throw error;
  return data;
}

// The Auditor takes their verification back before the Organizer finalizes — the preview returns to 'previewed'.
async function unverifyDistribution({ distributionId, memberId }) {
  const { data, error } = await supabase
    .from('distributions')
    .update({ status: 'previewed', verified_by: null, verified_at: null, verify_notes: null, updated_at: new Date().toISOString() })
    .eq('id', distributionId)
    .eq('status', 'verified')
    .eq('verified_by', memberId)
    .select()
    .maybeSingle();
  if (error) throw error;
  return data;
}

// A draft is the Treasurer's work in progress — nobody else sees it.
async function listDistributions(groupId, { includeDrafts = false } = {}) {
  let q = supabase
    .from('distributions')
    .select('*')
    .eq('group_id', groupId)
    .order('created_at', { ascending: false });
  if (!includeDrafts) q = q.neq('status', 'draft');
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

async function getDistribution(id) {
  const { data, error } = await supabase
    .from('distributions')
    .select('*')
    .eq('id', id)
    .single();
  if (error) throw error;
  return data;
}

// `caller` scopes the result for a plain member to their OWN allocation only —
// without it, a member could see every other member's name + share, which
// breaks the "members may not see other members' individual figures" rule.
async function getAllocations(distributionId, caller = {}) {
  let q = supabase
    .from('distribution_allocations')
    .select('*, memberships!membership_id(member_id, heads, members!member_id(full_name, avatar_url))')
    .eq('distribution_id', distributionId)
    .order('created_at', { ascending: true });
  if (caller.role === 'member') q = q.eq('membership_id', caller.membershipId);
  const { data, error } = await q;
  if (error) throw error;
  return data;
}

// Organizer approval. Settles deducted loans/penalties; the payouts stay in the
// fund until the Treasurer releases each one (migration 0078).
async function finalizeDistribution({ distributionId, finalizedBy }) {
  const { data, error } = await supabase.rpc('finalize_distribution', {
    p_distribution_id: distributionId,
    p_finalized_by: finalizedBy,
  });
  if (error) throw error;

  // TC-015: "all members are notified"
  const allocations = await getAllocations(distributionId);
  for (const alloc of allocations) {
    const memberId = alloc.memberships?.member_id;
    if (!memberId) continue;
    await notify({
      memberId,
      groupId: data.group_id,
      type: 'distribution.finalized',
      title: 'Year-end distribution approved',
      message: Number(alloc.amount) > 0
        ? `Your ${data.period} year-end payout of ${peso(alloc.amount)} was approved. The Treasurer will release it to you.`
        : `The ${data.period} year-end distribution was approved. Your payout went to your unpaid loans and penalties.`,
    });
  }

  return data;
}

function peso(n) {
  return `₱${Number(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function getAllocation(allocationId) {
  const { data, error } = await supabase
    .from('distribution_allocations')
    .select('*, memberships!membership_id(member_id, members!member_id(full_name))')
    .eq('id', allocationId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

// Treasurer hands one member their approved payout; it leaves the fund now.
async function releasePayout({ allocationId, releasedBy }) {
  const { data, error } = await supabase.rpc('release_distribution_payout', {
    p_allocation_id: allocationId,
    p_released_by: releasedBy,
  });
  if (error) throw rpcError(error);
  return data;
}

// Approved payouts still waiting to be released — held back from loans.
async function unreleasedPayouts(groupId) {
  const { data, error } = await supabase.rpc('group_unreleased_payouts', { p_group_id: groupId });
  if (error) throw error;
  return Number(data ?? 0);
}

async function countUnreleased(distributionId) {
  const { count, error } = await supabase
    .from('distribution_allocations')
    .select('id', { count: 'exact', head: true })
    .eq('distribution_id', distributionId)
    .is('released_at', null);
  if (error) throw error;
  return count ?? 0;
}

// Cancel a previewed distribution (deletes it and its allocations) so it can be re-run
async function cancelPreview(distributionId) {
  // allocations are removed by ON DELETE CASCADE on distribution_id
  const { data, error } = await supabase
    .from('distributions')
    .delete()
    .eq('id', distributionId)
    .in('status', ['draft', 'previewed'])
    .select()
    .single();
  if (error) throw error;
  return data;
}

// "YYYY-MM-DD" as a local civil date — new Date("YYYY-MM-DD") parses as UTC
// midnight, which lands on the previous day in timezones behind UTC.
function parseCivilDate(s) {
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

// The cycle's first due date — the due day within its start month (clamped
// to the month's length), same as apps/mobile's periods.ts periodDueDate().
function firstDueDate(cycle) {
  const start = parseCivilDate(cycle.start_date);
  if (cycle.frequency !== 'monthly' || !cycle.contribution_due_day) return start;
  const daysInMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  return new Date(start.getFullYear(), start.getMonth(), Math.min(cycle.contribution_due_day, daysInMonth));
}

// Self-service: a member adjusts their own head count. Open until the active
// cycle's first due date (inclusive), then locked for the rest of the cycle.
// No active cycle yet, or one that hasn't started, is freely editable.
async function setHeads({ groupId, membershipId, heads }) {
  const { data: cycle, error: cErr } = await supabase
    .from('cycles')
    .select('start_date, contribution_due_day, frequency')
    .eq('group_id', groupId)
    .eq('status', 'active')
    .maybeSingle();
  if (cErr) throw cErr;

  if (cycle) {
    const now = new Date();
    // Date-only comparison — these are civil dates with no time-of-day
    // meaning, so the whole due day still counts as open.
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const started = today >= parseCivilDate(cycle.start_date);
    if (started && today > firstDueDate(cycle)) {
      throw Object.assign(
        new Error('Heads are locked after the first due date of the cycle.'),
        { status: 409 },
      );
    }
  }

  // Each head is a loan slot (migration 0065) — a head can't be removed while
  // it still has a loan in progress.
  const { data: openLoans, error: lErr } = await supabase
    .from('loans')
    .select('head_no')
    .eq('membership_id', membershipId)
    .in('status', ['pending', 'approved', 'active']);
  if (lErr) throw lErr;
  const highestOpenHead = Math.max(0, ...(openLoans ?? []).map((l) => l.head_no));
  if (Number(heads) < highestOpenHead) {
    throw Object.assign(
      new Error(`Head ${highestOpenHead} still has a loan in progress. Settle it before lowering your heads.`),
      { status: 409 },
    );
  }

  const { data: before } = await supabase
    .from('memberships').select('heads').eq('id', membershipId).maybeSingle();

  // Also re-prices any period already paid at the old head count: a shortfall
  // stays owed on that period, an overpayment becomes advance credit (0068).
  const { data, error } = await supabase.rpc('set_membership_heads', {
    p_membership_id: membershipId,
    p_heads: Number(heads),
  });
  if (error) throw Object.assign(new Error(error.message), { status: 409 });

  // Names for heads that no longer exist would resurface if heads went back up.
  await supabase.from('membership_head_names').delete().eq('membership_id', membershipId).gt('head_no', Number(heads));

  return { membership: data, previousHeads: before?.heads ?? null };
}

async function getHeadNames({ groupId, membershipId }) {
  const { data: membership, error: mErr } = await supabase
    .from('memberships').select('id').eq('id', membershipId).eq('group_id', groupId).maybeSingle();
  if (mErr) throw mErr;
  if (!membership) throw Object.assign(new Error('Membership not found in this group'), { status: 404 });
  const { data, error } = await supabase
    .from('membership_head_names').select('head_no, name').eq('membership_id', membershipId).order('head_no');
  if (error) throw error;
  return data;
}

// Names for heads 2..heads (head 1 is the member themselves). Blank clears.
async function setHeadNames({ membershipId, names }) {
  const { data: membership, error: mErr } = await supabase
    .from('memberships').select('heads').eq('id', membershipId).single();
  if (mErr) throw mErr;

  const upserts = [];
  const clears = [];
  for (const [key, raw] of Object.entries(names)) {
    const headNo = Number(key);
    if (!Number.isInteger(headNo) || headNo < 2 || headNo > membership.heads) {
      throw Object.assign(new Error(`Head ${key} doesn't exist — you have ${membership.heads} head${membership.heads === 1 ? '' : 's'}`), { status: 400 });
    }
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (name.length > 80) throw Object.assign(new Error('Names can be at most 80 characters'), { status: 400 });
    if (name) upserts.push({ membership_id: membershipId, head_no: headNo, name, updated_at: new Date().toISOString() });
    else clears.push(headNo);
  }

  if (upserts.length) {
    const { error } = await supabase.from('membership_head_names').upsert(upserts, { onConflict: 'membership_id,head_no' });
    if (error) throw error;
  }
  if (clears.length) {
    const { error } = await supabase.from('membership_head_names').delete().eq('membership_id', membershipId).in('head_no', clears);
    if (error) throw error;
  }

  const { data, error } = await supabase
    .from('membership_head_names').select('head_no, name').eq('membership_id', membershipId).order('head_no');
  if (error) throw error;
  return data;
}

const __exports = {
  getHeadNames,
  setHeadNames,
  previewReadiness,
  previewDistribution,
  submitDistribution,
  ledgerCheck,
  returnDistribution,
  estimate,
  verifyDistribution,
  unverifyDistribution,
  listDistributions,
  getDistribution,
  getAllocations,
  finalizeDistribution,
  getAllocation,
  releasePayout,
  unreleasedPayouts,
  countUnreleased,
  cancelPreview,
  setHeads,
};
export default __exports;
export { getHeadNames, setHeadNames, previewReadiness, previewDistribution, submitDistribution, ledgerCheck, returnDistribution, estimate, verifyDistribution, unverifyDistribution, listDistributions, getDistribution, getAllocations, finalizeDistribution, getAllocation, releasePayout, unreleasedPayouts, countUnreleased, cancelPreview, setHeads };

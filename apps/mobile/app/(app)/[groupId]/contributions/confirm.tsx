import { useCallback, useMemo, useState } from 'react';
import { View, ScrollView, Pressable, ActivityIndicator, Image, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { FadeInLeft, FadeInRight } from 'react-native-reanimated';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronRight } from 'lucide-react-native';
import { Alert } from '@/lib/alert';
import { toast } from '@/components/ui/Toast';
import { ReasonPrompt } from '@/components/ui/ReasonPrompt';
import { useAuth } from '@/context/AuthContext';
import { useActiveGroup } from '@/context/GroupContext';
import { Text } from '@/components/ui/Text';
import { Avatar } from '@/components/ui/Avatar';
import { PillFilters } from '@/components/shared/PillFilters';
import { BandHeader } from '@/components/shared/DashboardBand';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { useQuery } from '@/hooks/useApi';
import { listMembers, type GroupMember } from '@/api/groups';
import { type Contribution, approveContribution, rejectContribution } from '@/api/contributions';
import { useContributions } from '@/features/contributions/contributions.hooks';
import { useActiveCycle } from '@/features/cycles/cycles.hooks';
import { currentPeriodIndex, cyclePeriods, periodLabel } from '@/features/contributions/periods';
import { computePeriodSummary } from '@/features/contributions/periodSummary';
import { CollectionSummaryCard } from '@/features/contributions/CollectionSummaryCard';
import { PeriodSwitcher } from '@/features/contributions/PeriodSwitcher';
import { compareToProof, matchLabel } from '@/features/signoff/proofMatch';
import { paymentApprover } from '@/features/signoff/signoff';

type Tab = 'pending' | 'received' | 'record' | 'returned';

const METHOD_LABEL: Record<string, string> = { gcash: 'GCash', cash: 'Cash', bank_transfer: 'Bank transfer', other: 'Other' };

function nameOf(c: Contribution): string {
  return c.memberships?.members?.full_name ?? 'Member';
}

function timeAgo(iso: string): string {
  const then = new Date(iso).getTime();
  if (isNaN(then)) return '';
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
}
function shortDate(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Fact({ label, value, tone }: { label?: string; value: string; tone?: 'late' | 'warn' }) {
  const bg = tone === 'late' ? intent.danger.soft : tone === 'warn' ? intent.warning.soft : semantic.surfaceAlt;
  const fg = tone === 'late' ? intent.danger.text : tone === 'warn' ? intent.warning.text : semantic.textSecondary;
  return (
    <View style={{ backgroundColor: bg, borderRadius: 20, paddingHorizontal: 8, paddingVertical: 1.5 }}>
      <Text style={{ fontSize: 9.5, fontFamily: 'Poppins_400Regular', color: fg }}>
        {label ? `${label} ` : ''}{value}
      </Text>
    </View>
  );
}

function Tag({ label, tone }: { label: string; tone: 'late' | 'due' | 'review' | 'posted' }) {
  const map = { late: intent.danger, due: intent.info, review: intent.warning, posted: intent.success } as const;
  const t = map[tone];
  return (
    <View style={{ backgroundColor: t.soft, paddingHorizontal: 7, paddingVertical: 1.5, borderRadius: 20 }}>
      <Text style={{ fontSize: 9.5, fontFamily: 'Poppins_600SemiBold', color: t.text }}>{label}</Text>
    </View>
  );
}


// A payment waits as Pending until the Treasurer checks it arrived and approves
// it (the Organizer approves the Treasurer's own) — only then does it count in
// the group fund (migration 0083). Received lists what's posted; a payment that
// turns out wrong later is fixed with a correction from its ledger entry.
export default function ReceivedContributions() {
  const { groupId, tab: initialTab } = useLocalSearchParams<{ groupId: string; tab?: string }>();
  const router = useRouter();
  const { member } = useAuth();
  const { role } = useActiveGroup();
  const [tab, setTab] = useState<Tab>(initialTab === 'record' ? 'record' : initialTab === 'received' ? 'received' : 'pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Contribution | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);

  const { cycle } = useActiveCycle(groupId!);
  const all = useContributions(groupId!, cycle?.id ? { cycle_id: cycle.id } : {});
  const membersQ = useQuery(() => listMembers(groupId!), [groupId]);
  const roster: GroupMember[] = membersQ.data ?? [];
  // "Never loaded yet", so a background refetch doesn't flash the spinner again.
  const firstLoad = (membersQ.data == null && !membersQ.error) || (all.data == null && !all.error);
  const periodWord = cycle?.frequency === 'weekly' ? 'week' : cycle?.frequency === 'quarterly' ? 'quarter' : 'month';
  const headsById = useMemo(() => new Map(roster.map((m) => [m.id, m.heads])), [roster]);

  const rows = all.data ?? [];
  // How many live (non-rejected) rows in this cycle share a reference number —
  // reused already-loaded data instead of a per-row API call, same idea as
  // the member-side checkDuplicateReference but computed once here.
  const refCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      if (r.status === 'rejected' || !r.external_reference) continue;
      counts.set(r.external_reference, (counts.get(r.external_reference) ?? 0) + 1);
    }
    return counts;
  }, [rows]);
  // Received: everything posted this cycle that actually moved money, newest first.
  // Returned: payments reversed after posting (e.g. the money never arrived).
  const receivedRows = rows.filter((c) => c.status === 'approved' && Number(c.amount) > 0);
  const returnedRows = rows.filter((c) => c.status === 'rejected');
  // Pending: waiting for approval, and mine to approve — never my own payment.
  const roleByMembership = useMemo(() => new Map(roster.map((m) => [m.id, m.role])), [roster]);
  const pendingRows = rows.filter((c) => (c.status === 'submitted' || c.status === 'confirmed')
    && c.memberships?.member_id !== member?.id
    && paymentApprover(roleByMembership.get(c.membership_id)) === role);

  async function onApprove(c: Contribution) {
    setBusyId(c.id);
    try {
      await approveContribution(groupId!, c.id);
      toast(`${formatPeso(c.amount)} approved — added to the group fund`);
      all.refetch();
    } catch (e) {
      Alert.alert('Could not approve', (e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function onReject(reason: string) {
    const c = rejecting;
    setRejecting(null);
    if (!c) return;
    setBusyId(c.id);
    try {
      await rejectContribution(groupId!, c.id, reason);
      toast('Rejected — the member has been told why');
      all.refetch();
    } catch (e) {
      Alert.alert('Could not reject', (e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  // ---- Month switcher: changes the month in place (slides), across the whole cycle ----
  // Earlier months to catch up on, later ones for walk-in advance payments —
  // the summary card and "Record new" both follow the month shown.
  const currentIdx = cycle ? currentPeriodIndex(cycle) : null;
  const periods = useMemo(() => (cycle ? cyclePeriods(cycle) : []), [cycle]);
  const lastIdx = periods.length - 1;
  const [pickedIdx, setPickedIdx] = useState<number | null>(null);
  const [slide, setSlide] = useState<'left' | 'right' | null>(null);
  const shownIdx = pickedIdx ?? currentIdx;
  const isPastMonth = shownIdx !== null && currentIdx !== null && shownIdx < currentIdx;
  const isFutureMonth = shownIdx !== null && currentIdx !== null && shownIdx > currentIdx;
  const switcherLabel = cycle && shownIdx !== null && periods[shownIdx] ? periodLabel(periods[shownIdx], cycle.frequency) : '';
  function showPeriod(next: number) {
    if (shownIdx === null || next === shownIdx) return;
    setSlide(next > shownIdx ? 'right' : 'left');
    setPickedIdx(next === currentIdx ? null : next);
  }
  const slideIn = slide === 'right' ? FadeInRight.duration(240) : slide === 'left' ? FadeInLeft.duration(240) : undefined;

  // ---- Collection summary for the month shown ----
  const summary = useMemo(
    () => (cycle && roster.length ? computePeriodSummary(cycle, roster, rows, shownIdx) : null),
    [cycle, roster, rows, shownIdx],
  );

  // ---- Record new: who still needs recording vs. already handled this period ----
  const needsRecording = useMemo(() => {
    if (!summary) return [];
    return roster
      .map((m) => ({ m, entry: summary.perMember.get(m.id) ?? null }))
      .filter(({ entry }) => entry && (entry.kind === 'due' || entry.kind === 'late' || entry.kind === 'upcoming'));
  }, [roster, summary]);
  const alreadyHandled = useMemo(() => {
    if (!summary) return [];
    return roster
      .map((m) => ({ m, entry: summary.perMember.get(m.id) ?? null }))
      .filter(({ entry }) => entry && (entry.kind === 'review' || entry.kind === 'paid'));
  }, [roster, summary]);

  // The posted entry, with its proof and the "Request correction" action.
  function openEntry(c: Contribution) {
    if (!c.ledger_entry_id) return;
    router.push({ pathname: '/(app)/[groupId]/ledger/[entryId]' as any, params: { groupId, entryId: c.ledger_entry_id } });
  }
  // Pick up a correction made on that screen.
  const { refetch: refetchAll } = all;
  useFocusEffect(useCallback(() => { refetchAll(); }, [refetchAll]));

  function goToRecordScreen(m: GroupMember) {
    router.push({ pathname: '/(app)/[groupId]/contributions/record' as any, params: { groupId, membershipId: m.id } });
  }

  // One payment card. Pending ones show the proof and Approve / Reject; posted ones open their ledger entry.
  function paymentCard(c: Contribution, pending: boolean) {
                const heads = headsById.get(c.membership_id) ?? 1;
                // A top-up pays a balance (any amount up to it); credit lowers what's sent (0068).
                const creditApplied = Number(c.credit_applied ?? 0);
                const expectedAmt = cycle && !c.top_up_of ? Number(cycle.contribution_amount) * heads - creditApplied : null;
                const mismatch = expectedAmt != null && Math.abs(Number(c.amount) - expectedAmt) > 0.01;
                // Same reference used by another live (non-rejected) row in this cycle —
                // computed from already-loaded rows, not a fresh check per card.
                const isDuplicateRef = !!c.external_reference && (refCounts.get(c.external_reference) ?? 0) > 1;
                const noProof = !c.proof_signed_url;
                const proof = noProof ? null : matchLabel(compareToProof({ amount: c.amount, reference: c.external_reference, recordedAt: c.created_at, payer: nameOf(c) }, c.proof_reading, true));
                return (
                  <Pressable key={c.id} onPress={() => (pending ? c.proof_signed_url && setViewing(c.proof_signed_url) : openEntry(c))} style={[{ backgroundColor: semantic.card, borderRadius: 18, overflow: 'hidden' }, shadowToken.soft]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, paddingBottom: 0 }}>
                      <Avatar name={nameOf(c)} uri={c.memberships?.members?.avatar_url} size={48} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: 14, fontFamily: 'Poppins_500Medium', color: semantic.textPrimary }} numberOfLines={2}>{nameOf(c)}</Text>
                        <Text style={{ fontSize: 16, fontFamily: 'Poppins_700Bold', color: semantic.dashCard, marginTop: 2 }}>{formatPeso(c.amount)}</Text>
                        <Text variant="caption" color="secondary" style={{ marginTop: 1 }}>
                          {METHOD_LABEL[c.payment_method ?? ''] ?? 'Payment'} · {heads} head{heads === 1 ? '' : 's'} · {pending ? 'sent' : 'posted'} {timeAgo(c.created_at)}
                        </Text>
                      </View>
                      {pending && c.proof_signed_url ? (
                        <Image source={{ uri: c.proof_signed_url }} style={{ width: 46, height: 46, borderRadius: 10, backgroundColor: semantic.surfaceAlt }} />
                      ) : pending ? null : <ChevronRight size={18} color={semantic.textMuted} />}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 14, paddingBottom: 0 }}>
                      {c.external_reference ? <Fact label="Ref" value={c.external_reference} /> : <Fact value="No reference number" tone="warn" />}
                      <Fact label="Sent" value={shortDate(c.created_at)} />
                      {c.top_up_of ? <Fact value="Balance top-up (heads went up)" /> : null}
                      {creditApplied > 0 ? <Fact label="Credit applied" value={formatPeso(creditApplied)} /> : null}
                      {mismatch ? <Fact label="Amount differs · expected" value={formatPeso(expectedAmt)} tone="warn" /> : null}
                      {isDuplicateRef ? <Fact value="Duplicate reference" tone="late" /> : null}
                      {noProof ? <Fact value={c.is_walk_in ? 'Cash, no slip photo' : 'No proof attached'} tone={c.is_walk_in ? undefined : 'late'} /> : null}
                      {proof && proof.tone === 'bad' ? <Fact value={`Proof: ${proof.text}`} tone="late" /> : null}
                      {c.is_walk_in ? <Fact label="Recorded by" value={c.recorder?.full_name ?? 'an officer'} /> : null}
                    </View>
                    {pending ? (
                      <View style={{ flexDirection: 'row', gap: 8, padding: 14 }}>
                        <Pressable onPress={() => setRejecting(c)} disabled={busyId === c.id} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 11, borderRadius: 11, borderWidth: 1.5, borderColor: semantic.borderStrong }}>
                          <Text variant="label" style={{ fontSize: 13, color: semantic.textSecondary }}>Reject</Text>
                        </Pressable>
                        <Pressable onPress={() => onApprove(c)} disabled={busyId === c.id} style={{ flex: 1.4, alignItems: 'center', justifyContent: 'center', paddingVertical: 11, borderRadius: 11, backgroundColor: semantic.brandDark, opacity: busyId === c.id ? 0.6 : 1 }}>
                          {busyId === c.id ? <ActivityIndicator color="#fff" /> : <Text variant="label" style={{ fontSize: 13, color: '#fff' }}>Approve</Text>}
                        </Pressable>
                      </View>
                    ) : <View style={{ height: 14 }} />}
                  </Pressable>
                );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={[]}>
      <BandHeader title="Contributions" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 4 }} keyboardShouldPersistTaps="handled">

        {/* ---------------- Collection summary ---------------- */}
        {firstLoad ? (
          <View style={{ backgroundColor: semantic.surfaceAlt, borderRadius: 18, padding: 16, marginBottom: 16, alignItems: 'center', justifyContent: 'center', minHeight: 110 }}>
            <ActivityIndicator color={semantic.brand} />
          </View>
        ) : cycle && summary ? (
          <Animated.View key={`summary-${shownIdx}`} entering={slideIn}>
            <CollectionSummaryCard summary={summary} periodWord={periodWord} isPast={isPastMonth} isFuture={isFutureMonth} />
          </Animated.View>
        ) : null}
        {!firstLoad && cycle && shownIdx !== null && currentIdx !== null ? (
          <PeriodSwitcher
            label={switcherLabel}
            isPast={shownIdx !== currentIdx}
            onPrev={() => showPeriod(shownIdx - 1)}
            onNext={() => showPeriod(shownIdx + 1)}
            onReset={() => currentIdx !== null && showPeriod(currentIdx)}
            prevBlocked={shownIdx <= 0 ? `This is the first ${periodWord} of the cycle.` : null}
            nextBlocked={shownIdx >= lastIdx ? `This is the last ${periodWord} of the cycle.` : null}
          />
        ) : null}

        <PillFilters<Tab>
          options={[
            { key: 'pending', label: 'Pending', count: pendingRows.length, hot: pendingRows.length > 0 },
            { key: 'received', label: 'Received', count: receivedRows.length },
            { key: 'record', label: 'Record new' },
            { key: 'returned', label: 'Returned', count: returnedRows.length, hot: returnedRows.length > 0 },
          ]}
          value={tab}
          onChange={setTab}
        />

        {/* ================= PENDING ================= */}
        {tab === 'pending' && (
          all.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 20 }} /> :
          pendingRows.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 40, gap: 6 }}>
              <Text variant="h3" style={{ fontSize: 16 }}>Nothing to approve</Text>
              <Text variant="body" color="secondary">Payments waiting for your approval show up here.</Text>
            </View>
          ) : (
            <View style={{ gap: 12, marginTop: 16 }}>
              <Text variant="caption" color="secondary" style={{ paddingHorizontal: 2 }}>
                Check each one arrived, then approve it. It counts in the group fund only once approved.
              </Text>
              {pendingRows.map((c) => paymentCard(c, true))}
            </View>
          )
        )}

        {/* ================= RECEIVED ================= */}
        {tab === 'received' && (
          all.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 20 }} /> :
          receivedRows.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 40, gap: 6 }}>
              <Text variant="h3" style={{ fontSize: 16 }}>Nothing received yet</Text>
              <Text variant="body" color="secondary">Payments show here as soon as members send them.</Text>
            </View>
          ) : (
            <View style={{ gap: 12, marginTop: 16 }}>
              <Text variant="caption" color="secondary" style={{ paddingHorizontal: 2 }}>
                Approved and in the group fund. If one turns out wrong, open it and request a correction.
              </Text>
              {receivedRows.map((c) => paymentCard(c, false))}
            </View>
          )
        )}

        {/* ================= RECORD NEW ================= */}
        {tab === 'record' && (
          <Animated.View key={`record-${shownIdx}`} entering={slideIn} style={{ marginTop: 16, gap: 16 }}>
            {firstLoad ? (
              <ActivityIndicator color={semantic.brand} style={{ marginTop: 20 }} />
            ) : !cycle ? (
              <Text variant="body" color="muted" style={{ textAlign: 'center', paddingVertical: 20 }}>No active cycle to record against.</Text>
            ) : (
              <>
                {needsRecording.length > 0 ? (
                  <View>
                    <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginBottom: 9 }}>
                      {isPastMonth || isFutureMonth ? `Who hasn't paid ${switcherLabel}` : `Who hasn't paid this ${periodWord}`}
                    </Text>
                    <View style={[{ backgroundColor: semantic.surface, borderRadius: 16, overflow: 'hidden' }, shadowToken.card]}>
                      {needsRecording.map(({ m, entry }) => (
                        <Pressable key={m.id} onPress={() => goToRecordScreen(m)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, borderBottomWidth: 1, borderColor: semantic.border }}>
                          <Avatar name={m.members?.full_name ?? 'Member'} uri={m.members?.avatar_url} size={38} />
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={{ fontSize: 13, fontFamily: 'Poppins_500Medium', color: semantic.textPrimary }} numberOfLines={1}>{m.members?.full_name ?? 'Member'}</Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
                              <Text variant="caption" color="secondary">{m.heads} head{m.heads === 1 ? '' : 's'}</Text>
                              {isFutureMonth ? <Tag label="Advance" tone="due" />
                                : <Tag label={entry!.kind === 'late' || isPastMonth ? 'Late' : 'Due'} tone={entry!.kind === 'late' || isPastMonth ? 'late' : 'due'} />}
                            </View>
                          </View>
                          <Text style={{ fontSize: 13, fontFamily: 'Poppins_700Bold', color: semantic.dashCard }}>{formatPeso(entry!.amount)}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}

                {alreadyHandled.length > 0 ? (
                  <View>
                    <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginBottom: 9 }}>Already handled</Text>
                    <View>
                      {alreadyHandled.map(({ m, entry }) => (
                        <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 2, borderBottomWidth: 1, borderColor: semantic.border }}>
                          <Avatar name={m.members?.full_name ?? 'Member'} uri={m.members?.avatar_url} size={38} />
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={{ fontSize: 13, fontFamily: 'Poppins_500Medium', color: semantic.textPrimary }} numberOfLines={1}>{m.members?.full_name ?? 'Member'}</Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
                              <Text variant="caption" color="secondary">{m.heads} head{m.heads === 1 ? '' : 's'}</Text>
                              <Tag label={entry!.kind === 'review' ? 'Waiting for approval' : isFutureMonth ? 'Paid in advance' : 'Posted'} tone={entry!.kind === 'review' ? 'review' : 'posted'} />
                            </View>
                          </View>
                          <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textMuted }}>{formatPeso(entry!.amount)}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ) : null}

                {needsRecording.length === 0 && alreadyHandled.length === 0 ? (
                  <Text variant="body" color="muted" style={{ textAlign: 'center', paddingVertical: 20 }}>No members to show for this {periodWord} yet.</Text>
                ) : null}
              </>
            )}
          </Animated.View>
        )}

        {/* ================= RETURNED ================= */}
        {tab === 'returned' && (
          <View style={{ marginTop: 16 }}>
            {all.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 20 }} /> :
            returnedRows.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: 40, gap: 6 }}>
                <Text variant="h3" style={{ fontSize: 16 }}>Nothing returned</Text>
                <Text variant="body" color="secondary">Payments rejected or reversed show up here.</Text>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                {returnedRows.map((c) => (
                  <View key={c.id} style={[{ backgroundColor: semantic.card, borderRadius: 16, overflow: 'hidden', borderLeftWidth: 4, borderLeftColor: intent.danger.base }, shadowToken.soft]}>
                    {c.rejection_reason ? (
                      <View style={{ backgroundColor: intent.danger.soft, padding: 12, paddingBottom: 10 }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Poppins_600SemiBold', color: intent.danger.text, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 3 }}>Returned {shortDate(c.updated_at)}</Text>
                        <Text style={{ fontSize: 12, lineHeight: 17, color: '#8E3227', fontFamily: 'Poppins_500Medium' }}>{c.rejection_reason}</Text>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 12, padding: 13 }}>
                      <Avatar name={nameOf(c)} uri={c.memberships?.members?.avatar_url} size={40} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: 13, fontFamily: 'Poppins_500Medium', color: semantic.textPrimary }} numberOfLines={1}>{nameOf(c)}</Text>
                        <Text variant="caption" color="secondary" style={{ marginTop: 2 }}>
                          {c.is_walk_in ? 'Record it again from Record new once it’s right' : 'Waiting on the member to pay again'}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textMuted }}>{formatPeso(c.amount)}</Text>
                    </View>
                  </View>
                ))}
                <Text variant="caption" color="muted" style={{ lineHeight: 16, paddingHorizontal: 2 }}>
                  A rejected payment was never posted. A reversed one keeps both entries in the ledger.
                </Text>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      <ReasonPrompt
        visible={!!rejecting}
        title={rejecting ? `Reject ${nameOf(rejecting)}'s payment?` : 'Reject payment'}
        placeholder="What needs to be fixed? (shown to the member)"
        confirmLabel="Reject"
        destructive
        required
        onCancel={() => setRejecting(null)}
        onConfirm={onReject}
      />
      <Modal visible={!!viewing} transparent animationType="fade" onRequestClose={() => setViewing(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(20,24,26,0.85)', alignItems: 'center', justifyContent: 'center', padding: 20 }} onPress={() => setViewing(null)}>
          {viewing ? <Image source={{ uri: viewing }} style={{ width: '100%', height: '80%' }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

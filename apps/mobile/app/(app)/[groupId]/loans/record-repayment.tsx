import { useMemo, useState } from 'react';
import { View, ScrollView, Pressable, ActivityIndicator, Image, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { FadeInLeft, FadeInRight } from 'react-native-reanimated';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { X, Receipt, FileText, ChevronRight } from 'lucide-react-native';
import { Alert } from '@/lib/alert';
import { toast } from '@/components/ui/Toast';
import { ReasonPrompt } from '@/components/ui/ReasonPrompt';
import { useAuth } from '@/context/AuthContext';
import { useActiveGroup } from '@/context/GroupContext';
import { useQuery } from '@/hooks/useApi';
import { listMembers } from '@/api/groups';
import { Text } from '@/components/ui/Text';
import { Avatar } from '@/components/ui/Avatar';
import { PillFilters } from '@/components/shared/PillFilters';
import { BandHeader } from '@/components/shared/DashboardBand';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { headLabel, approveRepayment, rejectRepayment, type Loan, type LoanPayment } from '@/api/lending';
import { useLoans, useRepayments } from '@/features/lending/lending.hooks';
import { loanSchedule, paymentLabel, monthKeyOf, dateOfMonthKey, type Installment } from '@/features/lending/loanSchedule';
import { compareToProof, matchLabel } from '@/features/signoff/proofMatch';
import { paymentApprover } from '@/features/signoff/signoff';
import { PeriodSwitcher } from '@/features/contributions/PeriodSwitcher';

type Tab = 'pending' | 'received' | 'record' | 'returned';

function loanName(l: Loan): string {
  const name = l.membership?.members?.full_name ?? 'Member';
  // One loan per head — say which head when it isn't the member's own.
  return l.head_no > 1 ? `${name} · ${headLabel(l.head_no, l.head_name)}` : name;
}
function repaymentName(p: LoanPayment): string {
  return p.loans?.membership?.members?.full_name ?? 'Member';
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

function Tag({ label, tone }: { label: string; tone: 'review' | 'posted' | 'settle' | 'late' }) {
  const map = { review: intent.warning, posted: intent.success, settle: intent.info, late: intent.danger } as const;
  const t = map[tone];
  return (
    <View style={{ backgroundColor: t.soft, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 20 }}>
      <Text style={{ fontSize: 9.5, fontFamily: 'Poppins_700Bold', color: t.text }}>{label}</Text>
    </View>
  );
}

/** One loan in the month view: who, which installment, its amount, and how far the loan is paid off. */
function LoanMonthRow({ loan: l, inst, tag, onPress }: { loan: Loan; inst: Installment; tag: React.ReactNode; onPress: () => void }) {
  const outstanding = Number(l.outstanding_balance ?? 0);
  // TC-040: progress is against approved_principal (what was disbursed), not the requested amount.
  const principal = Number(l.approved_principal ?? l.principal ?? 0);
  const pct = principal ? Math.max(0, Math.min(100, Math.round((1 - outstanding / principal) * 100))) : 0;
  const unpaid = inst.kind === 'late' || inst.kind === 'due' || inst.kind === 'upcoming';
  return (
    <Pressable onPress={onPress} style={{ flexDirection: 'row', gap: 12, padding: 13, borderBottomWidth: 1, borderColor: semantic.border }}>
      <Avatar name={loanName(l)} uri={l.membership?.members?.avatar_url} size={38} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text variant="label" style={{ fontSize: 13.5, flex: 1 }} numberOfLines={1}>{loanName(l)}</Text>
          <Text style={{ fontSize: 13, fontFamily: 'Poppins_700Bold', color: semantic.dashCard }}>{formatPeso(inst.amount + (unpaid ? inst.penalty : 0))}</Text>
        </View>
        {unpaid && inst.penalty > 0 ? (
          <Text style={{ fontSize: 11, lineHeight: 15, fontFamily: 'Poppins_500Medium', color: intent.danger.text, marginTop: 2 }}>
            {formatPeso(inst.amount)} + {formatPeso(inst.penalty)} penalty · {inst.monthsLate} month{inst.monthsLate === 1 ? '' : 's'} late
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3, flexWrap: 'wrap' }}>
          <Text variant="caption" color="secondary">{paymentLabel(inst.no)} of {l.term_months} · {formatPeso(outstanding)} left</Text>
          {tag}
        </View>
        <View style={{ height: 5, borderRadius: 3, backgroundColor: semantic.surfaceAlt, overflow: 'hidden', marginTop: 8 }}>
          <View style={{ width: `${pct}%`, height: '100%', backgroundColor: intent.success.base, borderRadius: 3 }} />
        </View>
      </View>
    </Pressable>
  );
}

// A repayment waits as Pending until the Treasurer checks it arrived and
// approves it (the Organizer approves the Treasurer's own) — only then does it
// post (migration 0083). Also where cash repayments are recorded.
export default function RecordRepayment() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const router = useRouter();
  const { member } = useAuth();
  const { role } = useActiveGroup();
  const [tab, setTab] = useState<Tab>('pending');
  const roster = useQuery(() => listMembers(groupId!), [groupId]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<LoanPayment | null>(null);

  const loans = useLoans(groupId!, {});
  const repayments = useRepayments(groupId!);
  const allLoans = loans.data ?? [];
  const activeLoans = allLoans.filter((l) => l.status === 'active' || l.status === 'approved');
  const settledLoans = allLoans.filter((l) => l.status === 'paid');

  const rows = repayments.data ?? [];
  // Received: posted repayments, newest first. Returned: reversed after posting.
  const receivedRows = rows.filter((p) => p.status === 'paid' && p.external_reference !== 'Withdrawal settlement');
  const returnedRows = rows.filter((p) => p.status === 'rejected');
  // Pending: waiting for approval and mine to approve — never a repayment on my own loan.
  const roleByMember = new Map((roster.data ?? []).map((m) => [m.member_id, m.role]));
  const pendingRows = rows.filter((p) => (p.status === 'submitted' || p.status === 'confirmed')
    && p.loans?.membership?.member_id !== member?.id
    && paymentApprover(roleByMember.get(p.loans?.membership?.member_id ?? '')) === role);

  async function onApprove(p: LoanPayment) {
    setBusyId(p.id);
    try {
      await approveRepayment(groupId!, p.id);
      toast(`${formatPeso(p.amount)} approved and posted`);
      repayments.refetch(); loans.refetch();
    } catch (e) {
      Alert.alert('Could not approve', (e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  async function onReject(reason: string) {
    const p = rejecting;
    setRejecting(null);
    if (!p) return;
    setBusyId(p.id);
    try {
      await rejectRepayment(groupId!, p.id, reason);
      toast('Rejected — the borrower has been told why');
      repayments.refetch();
    } catch (e) {
      Alert.alert('Could not reject', (e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  const totalOutstanding = activeLoans.reduce((s, l) => s + Number(l.outstanding_balance), 0);
  const totalInterestEarned = rows.filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.interest_portion || 0), 0);
  const postedCount = rows.filter((p) => p.status === 'paid').length;

  // ---- Month switcher over the loans' payment terms (like Contributions) ----
  // Each released loan's installments by calendar month. An unpaid month never
  // drops off: it stays "Late" in its own month, and once a loan's term is over
  // with months still unpaid, it's carried into the current month as "Overdue".
  const schedules = useMemo(
    () => activeLoans.map((l) => ({ loan: l, items: loanSchedule(l, rows) })).filter((x) => x.items.length > 0),
    [activeLoans, rows],
  );
  const nowKey = monthKeyOf(new Date());
  const monthRange = useMemo(() => {
    if (!schedules.length) return null;
    const keys = schedules.flatMap((x) => x.items.map((i) => i.monthKey));
    return { first: Math.min(...keys, nowKey), last: Math.max(...keys, nowKey) };
  }, [schedules, nowKey]);
  const [pickedKey, setPickedKey] = useState<number | null>(null);
  const [slide, setSlide] = useState<'left' | 'right' | null>(null);
  const shownKey = pickedKey ?? nowKey;
  const isPastMonth = shownKey < nowKey;
  const isFutureMonth = shownKey > nowKey;
  const monthName = dateOfMonthKey(shownKey).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' });
  function showMonth(next: number) {
    if (next === shownKey) return;
    setSlide(next > shownKey ? 'right' : 'left');
    setPickedKey(next === nowKey ? null : next);
  }
  const slideIn = slide === 'right' ? FadeInRight.duration(240) : slide === 'left' ? FadeInLeft.duration(240) : undefined;

  type MonthRow = { loan: Loan; inst: Installment; overdue: boolean };
  const monthRows = useMemo<MonthRow[]>(() => {
    const out: MonthRow[] = [];
    for (const { loan, items } of schedules) {
      const inst = items.find((i) => i.monthKey === shownKey);
      if (inst) { out.push({ loan, inst, overdue: false }); continue; }
      // Term already over but something's still unpaid: keep it in front of the Treasurer.
      const firstLate = items.find((i) => i.kind === 'late');
      if (shownKey === nowKey && firstLate && items[items.length - 1].monthKey < nowKey) out.push({ loan, inst: firstLate, overdue: true });
    }
    return out;
  }, [schedules, shownKey, nowKey]);
  const unpaidRows = monthRows.filter((r) => r.inst.kind === 'late' || r.inst.kind === 'due' || r.inst.kind === 'upcoming');
  const handledRows = monthRows.filter((r) => r.inst.kind === 'paid' || r.inst.kind === 'review');
  const monthExpected = monthRows.filter((r) => !r.overdue).reduce((s, r) => s + r.inst.amount, 0);
  // Late penalty still owed on the loans shown this month — shown on the summary card.
  const monthPenalty = monthRows.reduce((s, r) => s + (r.inst.kind === 'late' ? r.inst.penalty : 0), 0);
  const monthPaid = monthRows.filter((r) => !r.overdue && r.inst.kind === 'paid').reduce((s, r) => s + r.inst.amount, 0);

  function goToRecordScreen(l: Loan) {
    router.push({ pathname: '/(app)/[groupId]/loans/record' as any, params: { groupId, loanId: l.id } });
  }

  // The posted entry, with its proof and the "Request correction" action.
  function openEntry(p: LoanPayment) {
    if (!p.ledger_entry_id) return;
    router.push({ pathname: '/(app)/[groupId]/ledger/[entryId]' as any, params: { groupId, entryId: p.ledger_entry_id } });
  }

  const [viewProof, setViewProof] = useState<LoanPayment | null>(null);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={[]}>
      <BandHeader title="Loan repayments" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 4 }} keyboardShouldPersistTaps="handled">

        {/* ---------------- Summary ---------------- */}
        <View style={{ paddingHorizontal: 2, marginBottom: 16 }}>
          <Text variant="overline" color="muted" style={{ paddingTop: 4 }}>Owed back by members</Text>
          {loans.loading ? (
            <ActivityIndicator color={semantic.brand} style={{ alignSelf: 'flex-start', marginVertical: 8 }} />
          ) : (
            <Text style={{ fontSize: 28, fontFamily: 'Poppins_700Bold', color: semantic.dashCard, letterSpacing: -1, marginTop: 4 }}>{formatPeso(totalOutstanding)}</Text>
          )}
          <Text variant="body" color="secondary" style={{ marginTop: 6, fontSize: 12.5 }}>
            {activeLoans.length} active loan{activeLoans.length === 1 ? '' : 's'} · {postedCount} repayment{postedCount === 1 ? '' : 's'} posted
          </Text>
          <View style={{ marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderColor: semantic.border }}>
            <Text variant="caption" color="muted" style={{ fontSize: 10.5 }}>Interest earned</Text>
            <Text style={{ fontSize: 15, fontFamily: 'Poppins_700Bold', color: intent.success.text, marginTop: 3 }}>{formatPeso(totalInterestEarned)}</Text>
          </View>
        </View>

        {monthRange ? (
          <PeriodSwitcher
            label={monthName}
            isPast={shownKey !== nowKey}
            onPrev={() => showMonth(shownKey - 1)}
            onNext={() => showMonth(shownKey + 1)}
            onReset={() => showMonth(nowKey)}
            prevBlocked={shownKey <= monthRange.first ? 'No loan payments fall before this month.' : null}
            nextBlocked={shownKey >= monthRange.last ? 'This is the last month of the loan terms.' : null}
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
          repayments.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 20 }} /> :
          pendingRows.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 40, gap: 6 }}>
              <Text variant="h3" style={{ fontSize: 16 }}>Nothing to approve</Text>
              <Text variant="body" color="secondary">Repayments waiting for your approval show up here.</Text>
            </View>
          ) : (
            <View style={{ gap: 12, marginTop: 16 }}>
              <Text variant="caption" color="secondary" style={{ paddingHorizontal: 2 }}>
                Check each one arrived, then approve it. It comes off the loan only once approved.
              </Text>
              {pendingRows.map((p) => {
                const proof = p.proof_signed_url
                  ? matchLabel(compareToProof({ amount: p.amount, reference: p.external_reference, recordedAt: p.created_at, payer: repaymentName(p) }, p.proof_reading, true))
                  : null;
                return (
                  <View key={p.id} style={[{ backgroundColor: semantic.card, borderRadius: 18, overflow: 'hidden' }, shadowToken.soft]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, paddingBottom: 0 }}>
                      <Avatar name={repaymentName(p)} uri={p.loans?.membership?.members?.avatar_url} size={44} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: 14, fontFamily: 'Poppins_500Medium', color: semantic.textPrimary }} numberOfLines={2}>{repaymentName(p)}</Text>
                        <Text style={{ fontSize: 16, fontFamily: 'Poppins_700Bold', color: semantic.dashCard, marginTop: 2 }}>{formatPeso(p.amount)}</Text>
                        <Text variant="caption" color="secondary" style={{ marginTop: 1 }}>
                          Sent {timeAgo(p.created_at)}{p.external_reference ? ` · ref ${p.external_reference}` : ''}{p.is_walk_in ? ` · recorded by ${p.recorder?.full_name ?? 'an officer'}` : ''}
                        </Text>
                      </View>
                      {p.proof_signed_url ? (
                        <Pressable onPress={() => setViewProof(p)} hitSlop={6} style={{ backgroundColor: semantic.surfaceAlt, borderRadius: 9, padding: 8 }}>
                          <FileText size={16} color={semantic.brandDark} />
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 14, paddingTop: 10 }}>
                      {!p.proof_signed_url && !p.is_walk_in ? <Tag label="No proof attached" tone="late" /> : null}
                      {proof && proof.tone === 'bad' ? <Tag label={`Proof: ${proof.text}`} tone="late" /> : null}
                      {proof && proof.tone === 'good' ? <Tag label={proof.text} tone="posted" /> : null}
                    </View>
                    <View style={{ flexDirection: 'row', gap: 8, padding: 14 }}>
                      <Pressable onPress={() => setRejecting(p)} disabled={busyId === p.id} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 11, borderRadius: 11, borderWidth: 1.5, borderColor: semantic.borderStrong }}>
                        <Text variant="label" style={{ fontSize: 13, color: semantic.textSecondary }}>Reject</Text>
                      </Pressable>
                      <Pressable onPress={() => onApprove(p)} disabled={busyId === p.id} style={{ flex: 1.4, alignItems: 'center', justifyContent: 'center', paddingVertical: 11, borderRadius: 11, backgroundColor: semantic.brandDark, opacity: busyId === p.id ? 0.6 : 1 }}>
                        {busyId === p.id ? <ActivityIndicator color="#fff" /> : <Text variant="label" style={{ fontSize: 13, color: '#fff' }}>Approve</Text>}
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          )
        )}

        {/* ================= RECEIVED ================= */}
        {tab === 'received' && (
          repayments.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 20 }} /> :
          receivedRows.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 40, gap: 6 }}>
              <Text variant="h3" style={{ fontSize: 16 }}>Nothing received yet</Text>
              <Text variant="body" color="secondary">Repayments show here as soon as borrowers send them.</Text>
            </View>
          ) : (
            <View style={{ gap: 12, marginTop: 16 }}>
              <Text variant="caption" color="secondary" style={{ paddingHorizontal: 2 }}>
                Approved and posted. If one turns out wrong, open it and request a correction.
              </Text>
              {receivedRows.map((p) => {
                const proof = p.proof_signed_url
                  ? matchLabel(compareToProof({ amount: p.amount, reference: p.external_reference, recordedAt: p.created_at, payer: repaymentName(p) }, p.proof_reading, true))
                  : null;
                const penalty = Number(p.penalty_portion ?? 0);
                return (
                  <Pressable key={p.id} onPress={() => openEntry(p)} style={[{ backgroundColor: semantic.card, borderRadius: 18, overflow: 'hidden' }, shadowToken.soft]}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, paddingBottom: 0 }}>
                      <Avatar name={repaymentName(p)} uri={p.loans?.membership?.members?.avatar_url} size={44} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: 14, fontFamily: 'Poppins_500Medium', color: semantic.textPrimary }} numberOfLines={2}>{repaymentName(p)}</Text>
                        <Text style={{ fontSize: 16, fontFamily: 'Poppins_700Bold', color: semantic.dashCard, marginTop: 2 }}>{formatPeso(p.amount)}</Text>
                        <Text variant="caption" color="secondary" style={{ marginTop: 1 }}>
                          Posted {timeAgo(p.created_at)}{p.is_walk_in ? ` · recorded by ${p.recorder?.full_name ?? 'an officer'}` : ''}
                        </Text>
                      </View>
                      <ChevronRight size={18} color={semantic.textMuted} />
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, padding: 14, alignItems: 'center' }}>
                      {penalty > 0 ? <Tag label={`Penalty ${formatPeso(penalty)}`} tone="late" /> : null}
                      <Tag label={`Interest ${formatPeso(p.interest_portion)}`} tone="settle" />
                      <Tag label={`Principal ${formatPeso(p.principal_portion)}`} tone="posted" />
                      {!p.proof_signed_url && !p.is_walk_in ? <Tag label="No proof attached" tone="late" /> : null}
                      {proof && proof.tone === 'bad' ? <Tag label={`Proof: ${proof.text}`} tone="late" /> : null}
                      {p.proof_signed_url ? (
                        <Pressable onPress={() => setViewProof(p)} hitSlop={6} style={{ marginLeft: 'auto', backgroundColor: semantic.surfaceAlt, borderRadius: 9, padding: 7 }}>
                          <FileText size={15} color={semantic.brandDark} />
                        </Pressable>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )
        )}

        {/* ================= RECORD NEW ================= */}
        {tab === 'record' && (
          <View style={{ marginTop: 16, gap: 16 }}>
            {loans.loading ? <ActivityIndicator color={semantic.brand} /> : activeLoans.length === 0 ? (
              <Text variant="body" color="muted" style={{ textAlign: 'center', paddingVertical: 20 }}>No active loans right now.</Text>
            ) : (
              <Animated.View key={`month-${shownKey}`} entering={slideIn} style={{ gap: 16 }}>
                {monthRows.some((r) => !r.overdue) ? (
                  <View style={{ backgroundColor: semantic.surfaceAlt, borderRadius: 16, padding: 14 }}>
                    <Text variant="overline" color="muted">{isFutureMonth ? 'Paid in advance' : isPastMonth ? 'Collected' : 'Collected this month'}</Text>
                    <Text style={{ fontSize: 20, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.4, marginTop: 4 }}>
                      {formatPeso(monthPaid)} <Text style={{ fontSize: 13, color: semantic.textMuted, fontFamily: 'Poppins_500Medium' }}>of {formatPeso(monthExpected)}</Text>
                    </Text>
                    {monthPenalty > 0 ? (
                      <Text style={{ fontSize: 12, fontFamily: 'Poppins_600SemiBold', color: intent.danger.text, marginTop: 4 }}>+ {formatPeso(monthPenalty)} late penalties</Text>
                    ) : null}
                  </View>
                ) : null}

                {unpaidRows.length > 0 ? (
                  <View>
                    <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginBottom: 9 }}>
                      {isPastMonth || isFutureMonth ? `Not paid for ${monthName}` : 'Not paid this month'}
                    </Text>
                    <View style={[{ backgroundColor: semantic.card, borderRadius: 16, overflow: 'hidden' }, shadowToken.soft]}>
                      {unpaidRows.map(({ loan: l, inst, overdue }) => (
                        <LoanMonthRow
                          key={l.id} loan={l} inst={inst} onPress={() => goToRecordScreen(l)}
                          tag={
                            overdue ? <Tag label="Overdue" tone="late" />
                            : inst.kind === 'late' ? <Tag label="Late" tone="late" />
                            : inst.kind === 'upcoming' ? <Tag label="Advance" tone="settle" />
                            : <Tag label="Due" tone="settle" />
                          }
                        />
                      ))}
                    </View>
                  </View>
                ) : null}

                {handledRows.length > 0 ? (
                  <View>
                    <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginBottom: 9 }}>Already handled</Text>
                    <View style={[{ backgroundColor: semantic.card, borderRadius: 16, overflow: 'hidden' }, shadowToken.soft]}>
                      {handledRows.map(({ loan: l, inst }) => (
                        <LoanMonthRow
                          key={l.id} loan={l} inst={inst} onPress={() => goToRecordScreen(l)}
                          tag={inst.kind === 'review' ? <Tag label="Waiting for approval" tone="review" /> : <Tag label={isFutureMonth ? 'Paid in advance' : 'Posted'} tone="posted" />}
                        />
                      ))}
                    </View>
                  </View>
                ) : null}

                {monthRows.length === 0 ? (
                  <Text variant="body" color="muted" style={{ textAlign: 'center', paddingVertical: 20 }}>No loan payments fall in {monthName}.</Text>
                ) : null}
              </Animated.View>
            )}

            {settledLoans.length > 0 ? (
              <View>
                <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginBottom: 9 }}>Settled</Text>
                <View style={[{ backgroundColor: semantic.card, borderRadius: 16, overflow: 'hidden' }, shadowToken.soft]}>
                  {settledLoans.map((l, i) => (
                    <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, borderBottomWidth: i < settledLoans.length - 1 ? 1 : 0, borderColor: semantic.border }}>
                      <Avatar name={loanName(l)} uri={l.membership?.members?.avatar_url} size={38} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text variant="label" style={{ fontSize: 13.5 }} numberOfLines={1}>{loanName(l)}</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 3 }}>
                          <Text variant="caption" color="secondary">{formatPeso(l.principal)} original</Text>
                          <Tag label="Settled" tone="posted" />
                        </View>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}

            <Text variant="caption" color="muted" style={{ lineHeight: 16, paddingHorizontal: 2 }}>
              A member with an unpaid loan can&apos;t take another one. Settling a loan makes them eligible again straight away.
            </Text>
          </View>
        )}

        {/* ================= RETURNED ================= */}
        {tab === 'returned' && (
          <View style={{ marginTop: 16 }}>
            {repayments.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 20 }} /> :
            returnedRows.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: 40, gap: 6 }}>
                <Text variant="h3" style={{ fontSize: 16 }}>Nothing returned</Text>
                <Text variant="body" color="secondary">Repayments rejected or reversed show up here.</Text>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                {returnedRows.map((p) => (
                  <View key={p.id} style={[{ backgroundColor: semantic.card, borderRadius: 16, overflow: 'hidden', borderLeftWidth: 4, borderLeftColor: intent.danger.base }, shadowToken.soft]}>
                    {p.rejection_reason ? (
                      <View style={{ backgroundColor: intent.danger.soft, padding: 12, paddingBottom: 10 }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Poppins_700Bold', color: intent.danger.text, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 3 }}>Returned {shortDate(p.updated_at)}</Text>
                        <Text style={{ fontSize: 12, lineHeight: 17, color: '#8E3227', fontFamily: 'Poppins_500Medium' }}>{p.rejection_reason}</Text>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 12, padding: 13 }}>
                      <Avatar name={repaymentName(p)} uri={p.loans?.membership?.members?.avatar_url} size={40} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ fontSize: 13.5, fontFamily: 'Poppins_500Medium', color: semantic.textPrimary }} numberOfLines={2}>{repaymentName(p)}</Text>
                        <Text style={{ fontSize: 13, fontFamily: 'Poppins_700Bold', color: semantic.textMuted, marginTop: 1 }}>{formatPeso(p.amount)}</Text>
                        <Text variant="caption" color="secondary" style={{ marginTop: 1 }}>
                          {p.is_walk_in ? 'Record it again from Record new once it’s right' : 'Waiting on the borrower to pay again'}
                        </Text>
                      </View>
                    </View>
                  </View>
                ))}
                <Text variant="caption" color="muted" style={{ lineHeight: 16, paddingHorizontal: 2 }}>
                  A rejected repayment was never posted. A reversed one keeps both entries in the ledger.
                </Text>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      {/* Proof viewer */}
      <Modal visible={!!viewProof} transparent animationType="fade" onRequestClose={() => setViewProof(null)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(20,24,26,0.8)', alignItems: 'center', justifyContent: 'center', padding: 20 }} onPress={() => setViewProof(null)}>
          <View style={{ width: '100%', backgroundColor: semantic.surface, borderRadius: 18, overflow: 'hidden' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', padding: 14 }}>
              <View style={{ flex: 1 }}>
                <Text variant="label">{viewProof ? repaymentName(viewProof) : ''}</Text>
                <Text variant="caption" color="secondary">{formatPeso(viewProof?.amount)}</Text>
              </View>
              <Pressable onPress={() => setViewProof(null)} hitSlop={8}><X size={22} color={semantic.textSecondary} /></Pressable>
            </View>
            {viewProof?.proof_signed_url ? (
              <Image source={{ uri: viewProof.proof_signed_url }} style={{ width: '100%', height: 360 }} resizeMode="contain" />
            ) : (
              <View style={{ height: 200, backgroundColor: semantic.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                <Receipt size={36} color={semantic.brand} />
              </View>
            )}
          </View>
        </Pressable>
      </Modal>

      <ReasonPrompt
        visible={!!rejecting}
        title={rejecting ? `Reject ${repaymentName(rejecting)}'s repayment?` : 'Reject repayment'}
        placeholder="What needs to be fixed? (shown to the borrower)"
        confirmLabel="Reject"
        destructive
        required
        onCancel={() => setRejecting(null)}
        onConfirm={onReject}
      />
    </SafeAreaView>
  );
}

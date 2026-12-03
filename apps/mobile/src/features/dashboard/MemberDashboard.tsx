import { type ReactNode } from 'react';
import { View, Pressable, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import Svg, { Circle } from 'react-native-svg';
import {
  ArrowUpCircle, Coins, BarChart3, ArrowRight,
  CheckCircle2, Clock3, AlertTriangle, HelpCircle,
  Wallet, Layers, Receipt,
} from 'lucide-react-native';
import { Text } from '@/components/ui/Text';
import { DashboardBand, FoldTarget, glassPanel, onBandText } from '@/components/shared/DashboardBand';
import { BandTab, BandCollapsible, useBandFold } from '@/components/shared/BandFold';
import { NAV_BG } from '@/components/shared/GroupSheetNav';
import { semantic, intent, shadowToken, type IntentName } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { parseApiDate } from '@/lib/cycle';
import { useActiveGroup } from '@/context/GroupContext';
import { useMyBalance, useLedger, useFundSummary } from '@/features/reporting/reporting.hooks';
import { useActiveCycle } from '@/features/cycles/cycles.hooks';
import { useContributions } from '@/features/contributions/contributions.hooks';
import { cyclePeriods, buildTimeline } from '@/features/contributions/periods';
import { usePenaltyDue } from '@/features/contributions/penalty';
import type { Contribution } from '@/api/contributions';
import { LedgerTimeline } from '@/features/activity/LedgerTimeline';
import { signoffLine } from '@/features/activity/entryCopy';
import { PendingNote } from './PendingNote';


function SectionHead({ title, aside, onAsidePress }: { title: string; aside?: string; onAsidePress?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 14 }}>
      <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>{title}</Text>
      {aside && onAsidePress ? (
        <Pressable onPress={onAsidePress} hitSlop={8}>
          <Text variant="caption" style={{ fontFamily: 'Poppins_600SemiBold', color: semantic.brandDark }}>{aside}</Text>
        </Pressable>
      ) : aside ? (
        <Text variant="caption" color="secondary" style={{ fontFamily: 'Poppins_600SemiBold' }}>{aside}</Text>
      ) : null}
    </View>
  );
}

function shortDate(iso: string | null) {
  if (!iso) return '';
  const d = parseApiDate(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

function daysBetween(a: Date, b: Date) {
  return Math.round((a.getTime() - b.getTime()) / 86400000);
}

const FREQUENCY_LABEL: Record<string, string> = {
  weekly: 'Week', biweekly: 'Period', quarterly: 'Quarter', monthly: 'Month',
};

/** "Month 4 of 12" for the section header — undefined when the cycle has no end_date to count against. */
function cycleProgressLabel(cycle: { start_date: string; end_date: string | null; frequency: string } | null): string | undefined {
  if (!cycle) return undefined;
  const periods = cyclePeriods(cycle);
  if (!periods.length) return undefined;
  const now = new Date();
  const elapsed = periods.filter((p) => p <= now).length;
  const current = Math.min(Math.max(elapsed, 1), periods.length);
  const word = FREQUENCY_LABEL[cycle.frequency] ?? 'Period';
  return `${word} ${current} of ${periods.length}`;
}

const STANDING_ICON: Record<IntentName, any> = {
  success: CheckCircle2, info: Clock3, danger: AlertTriangle, warning: Clock3,
  primary: HelpCircle, accent: HelpCircle, neutral: HelpCircle,
};

/** Standing card: status banner, amount, meta line, and the one action available for that status. */
function StandingCard({ groupId }: { groupId: string }) {
  const router = useRouter();
  const { membership } = useActiveGroup();
  const { cycle, loading: cycleLoading } = useActiveCycle(groupId);
  const contribs = useContributions(groupId, cycle?.id ? { cycle_id: cycle.id } : {});
  const rows = (contribs.data ?? []).filter((c) => c.membership_id === membership?.id);
  const heads = membership?.heads ?? 1;
  const timeline = cycle ? buildTimeline(cycle, rows, heads) : [];
  const entry = timeline.find((p) => p.kind !== 'paid') ?? timeline[timeline.length - 1] ?? null;
  const current = entry?.row ?? null;
  const kind = entry?.kind ?? null;

  const loading = cycleLoading || contribs.loading;
  const meta: { intent: IntentName; label: string } = !cycle
    ? { intent: 'neutral', label: 'No active cycle' }
    : !entry
    ? { intent: 'neutral', label: 'No period yet' }
    : kind === 'rejected'
    ? { intent: 'danger', label: 'Rejected' }
    : kind === 'late'
    ? { intent: 'danger', label: 'Overdue' }
    : kind === 'review'
    ? { intent: 'info', label: 'Under review' }
    : { intent: 'success', label: 'Up to date' };
  const tone = intent[meta.intent];
  const Icon = STANDING_ICON[meta.intent];

  const baseAmount = entry?.amount ?? (cycle ? Number(cycle.contribution_amount) * heads : null);
  const penaltyDue = usePenaltyDue(groupId, cycle, Number(baseAmount ?? 0), kind === 'late', rows);
  const amount = baseAmount !== null ? Number(baseAmount) + penaltyDue : null;
  const now = new Date();
  const due = entry?.dueDate ?? null;
  function go() {
    if (!entry || kind === 'paid') {
      router.push({ pathname: '/(app)/[groupId]/contributions' as any, params: { groupId } });
    } else if (entry.row) {
      router.push({ pathname: '/(app)/[groupId]/contributions/contribute' as any, params: { groupId, id: entry.row.id, from: 'dashboard' } });
    } else {
      router.push({ pathname: '/(app)/[groupId]/contributions/contribute' as any, params: { groupId, due: entry.dueDate.toISOString(), from: 'dashboard' } });
    }
  }

  let label = 'Next payment';
  let btnLabel = 'Submit contribution';
  let ghost = false;
  let meta1: ReactNode = null;

  if (!cycle) {
    meta1 = <Text variant="body" style={{ fontSize: 12, lineHeight: 16, color: onBandText }}>This group has no active contribution cycle right now.</Text>;
  } else if (!entry) {
    meta1 = <Text variant="body" style={{ fontSize: 12, lineHeight: 16, color: onBandText }}>No contribution period has been recorded yet.</Text>;
  } else if (kind === 'paid') {
    btnLabel = 'View my contributions';
    ghost = true;
    meta1 = (
      <Text variant="body" style={{ fontSize: 12, lineHeight: 16, color: onBandText }}>
        Posted{current?.paid_date ? <> <Text style={{ fontSize: 12, lineHeight: 16, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{shortDate(current.paid_date)}</Text></> : null}
      </Text>
    );
  } else if (kind === 'review') {
    label = 'Submitted';
    btnLabel = 'View my proof';
    ghost = true;
    meta1 = <Text variant="body" style={{ fontSize: 12, lineHeight: 16, color: onBandText }}>Awaiting officer approval{due ? <> · originally due <Text style={{ fontSize: 12, lineHeight: 16, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{shortDate(due.toISOString())}</Text></> : null}</Text>;
  } else if (kind === 'rejected') {
    label = 'Amount due';
    btnLabel = 'Upload new proof';
    meta1 = <Text variant="body" style={{ fontSize: 12, lineHeight: 16, color: onBandText }}>Was due <Text style={{ fontSize: 12, lineHeight: 16, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{shortDate(due?.toISOString() ?? null)}</Text> · proof rejected</Text>;
  } else if (due) {
    const diff = daysBetween(due, now);
    if (kind === 'late') {
      const lateDays = Math.abs(diff);
      label = 'Amount due';
      btnLabel = 'Submit contribution now';
      meta1 = (
        <Text variant="body" style={{ fontSize: 12, lineHeight: 16, color: onBandText }}>
          Was due <Text style={{ fontSize: 12, lineHeight: 16, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{shortDate(due.toISOString())}</Text>
          {'  '}<Text style={{ fontSize: 12, lineHeight: 16, color: intent.danger.text }}>· {lateDays} day{lateDays === 1 ? '' : 's'} late{penaltyDue ? ` · incl. ${formatPeso(penaltyDue)} penalty` : ''}</Text>
        </Text>
      );
    } else {
      meta1 = (
        <Text variant="body" style={{ fontSize: 12, lineHeight: 16, color: onBandText }}>
          Due <Text style={{ fontSize: 12, lineHeight: 16, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{shortDate(due.toISOString())}</Text>
          {diff > 0 ? ` · ${diff} day${diff === 1 ? '' : 's'} from now` : diff === 0 ? ' · today' : ''}
        </Text>
      );
    }
  }

  return (
    <View style={{ paddingTop: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 9, gap: 10 }}>
        <Text variant="overline" style={{ paddingTop: 4, color: onBandText }}>{label}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: tone.soft, paddingVertical: 3.5, paddingHorizontal: 8, borderRadius: 20 }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: tone.strong, alignItems: 'center', justifyContent: 'center' }}>
            <Icon size={8} color="#fff" strokeWidth={2.5} />
          </View>
          <Text style={{ fontSize: 10, fontFamily: 'Poppins_700Bold', color: tone.text }}>{meta.label}</Text>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator color={semantic.brand} style={{ alignSelf: 'flex-start', marginVertical: 4 }} />
      ) : (
        <Text style={{ fontSize: 28, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.8 }}>
          {amount !== null ? formatPeso(amount) : '—'}
        </Text>
      )}

      <View style={{ marginTop: 8 }}>{meta1}</View>

      {current?.status === 'rejected' ? (
        <View style={{ marginTop: 12, backgroundColor: intent.danger.soft, borderRadius: 12, padding: 13 }}>
          <Text style={{ fontSize: 12, fontFamily: 'Poppins_700Bold', color: intent.danger.text, marginBottom: 3 }}>
            Proof rejected{current.paid_date ? ` · ${shortDate(current.paid_date)}` : ''}
          </Text>
          <Text style={{ fontSize: 12.5, lineHeight: 18, color: semantic.textSecondary }}>
            {current.rejection_reason ?? 'Ask an officer for the reason, then upload a clearer proof.'}
          </Text>
        </View>
      ) : null}

      {cycle ? (
        <Pressable
          onPress={go}
          style={[
            {
              marginTop: 15, paddingVertical: 11, borderRadius: 12, alignItems: 'center',
              backgroundColor: ghost ? 'rgba(255,255,255,0.7)' : semantic.brandDark,
            },
          ]}
        >
          <Text style={{ fontSize: 13, fontFamily: 'Poppins_700Bold', color: ghost ? semantic.brandDark : '#fff' }}>{btnLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const UPCOMING_DOT = 'rgba(255,255,255,0.7)';

const DOT_TONE: Record<string, string> = {
  paid: intent.success.base,
  review: intent.info.base,
  late: intent.danger.base,
  due: semantic.brand,
  upcoming: UPCOMING_DOT,
};

/** Per-period dots for the active cycle — no bar with an invisible denominator. */
function CycleDots({ groupId }: { groupId: string }) {
  const { membership } = useActiveGroup();
  const { cycle } = useActiveCycle(groupId);
  const contribs = useContributions(groupId, cycle?.id ? { cycle_id: cycle.id } : {});
  const rows = (contribs.data ?? []).filter((c) => c.membership_id === membership?.id);

  if (!cycle) return null;

  const timeline = buildTimeline(cycle, rows, membership?.heads ?? 1);
  const slots = timeline.length;
  const kinds = timeline.map((p) => (p.kind === 'rejected' ? 'late' : p.kind));

  const progress = cycleProgressLabel(cycle);

  return (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <Text variant="overline" color="secondary">This cycle</Text>
        {progress ? <Text variant="caption" color="secondary" style={{ fontFamily: 'Poppins_600SemiBold' }}>{progress}</Text> : null}
      </View>

      {slots ? (
        <View style={{ flexDirection: 'row', flexWrap: 'nowrap', gap: 4, marginBottom: 9 }}>
          {kinds.map((k, i) => (
            <View key={i} style={{ flex: 1, height: 9, minWidth: 0, borderRadius: 5, backgroundColor: DOT_TONE[k] }} />
          ))}
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <LegendDot color={intent.success.base} label="Posted" />
        <LegendDot color={intent.info.base} label="Under review" />
        <LegendDot color={semantic.brand} label="Due" />
        <LegendDot color={UPCOMING_DOT} label="Upcoming" />
      </View>
    </View>
  );
}

function LegendDot({ color, label }: { color: string; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
      <View style={{ width: 8, height: 8, borderRadius: 3, backgroundColor: color }} />
      <Text style={{ fontSize: 10 }} variant="caption" color="secondary">
        {label}
      </Text>
    </View>
  );
}

/** Capital + heads details revealed by PositionToggle; both are already-fetched real values. */
function PositionPanel({ groupId }: { groupId: string }) {
  const router = useRouter();
  const { membership } = useActiveGroup();
  const bal = useMyBalance(groupId);
  const { cycle } = useActiveCycle(groupId);
  const heads = membership?.heads ?? null;
  const pending = Number(bal.data?.contributions_pending ?? 0);
  // Only approved contributions count; one waiting for approval is noted below.
  const capital = bal.loading ? '…' : formatPeso(Number(bal.data?.contributions ?? 0));

  function goToHeads() {
    router.push({ pathname: '/(app)/[groupId]/heads' as any, params: { groupId } });
  }

  return (
    <View style={glassPanel}>
      {cycle ? (
        <>
          <View style={{ padding: 12 }}>
            <CycleDots groupId={groupId} />
          </View>
          <View style={{ height: 1, backgroundColor: semantic.border }} />
        </>
      ) : null}
      <View style={{ flexDirection: 'row' }}>
      <View style={{ flex: 1, padding: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Wallet size={13} color={semantic.brandDark} />
          <Text variant="overline" color="secondary">My capital</Text>
        </View>
        <Text style={{ fontSize: 18, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, marginTop: 4, letterSpacing: -0.4 }}>{capital}</Text>
        <Text variant="caption" color="secondary" style={{ fontSize: 10.5, marginTop: 1 }} numberOfLines={1}>
          {pending > 0 ? `+ ${formatPeso(pending)} waiting for approval` : 'contributions'}
        </Text>
      </View>
      <View style={{ width: 1, backgroundColor: semantic.border }} />
      <Pressable onPress={goToHeads} style={{ flex: 1, padding: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Layers size={13} color={semantic.brandDark} />
          <Text variant="overline" color="secondary">My heads</Text>
          <View style={{ marginLeft: 'auto', width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: semantic.brandDark }}>
            <ArrowRight size={11} color="#fff" strokeWidth={2.6} />
          </View>
        </View>
        <Text style={{ fontSize: 18, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, marginTop: 4, letterSpacing: -0.4 }}>{heads ?? '—'}</Text>
        <Text variant="caption" color="secondary" style={{ fontSize: 10.5, marginTop: 1 }} numberOfLines={1}>
          {cycle ? `${formatPeso(cycle.contribution_amount)} per head · ${cycle.frequency}` : 'No active cycle'}
        </Text>
      </Pressable>
      </View>
    </View>
  );
}

const CASH_COLOR = semantic.brandDark;
const LOAN_COLOR = intent.danger.base;

function FundLegend({ color, label, amount, pct }: { color: string; label: string; amount: number; pct: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: 7, height: 7, borderRadius: 3, backgroundColor: color }} />
      <Text variant="caption" color="secondary" style={{ width: 80, fontSize: 11, lineHeight: 14 }} numberOfLines={1}>{label}</Text>
      <Text style={{ minWidth: 88, textAlign: 'right', fontSize: 12.5, lineHeight: 16, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }} numberOfLines={1}>{formatPeso(amount)}</Text>
      <Text style={{ fontSize: 10, lineHeight: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textMuted }}>{pct}%</Text>
    </View>
  );
}

const RING_SIZE = 58;
const RING_STROKE = 8;

/** Donut of the fund's cash / on-loan split — cash share in the middle, its label under the ring; segments start at 12 o'clock, cash first. */
function FundRing({ cash, onLoan, cashPct }: { cash: number; onLoan: number; cashPct: number }) {
  const total = cash + onLoan;
  const radius = (RING_SIZE - RING_STROKE) / 2;
  const circumference = 2 * Math.PI * radius;
  const cashLen = total > 0 ? (circumference * cash) / total : 0;
  const loanLen = total > 0 ? (circumference * onLoan) / total : 0;
  const gap = cashLen > 0 && loanLen > 0 ? 3 : 0;
  const arc = { cx: RING_SIZE / 2, cy: RING_SIZE / 2, r: radius, fill: 'none', strokeWidth: RING_STROKE } as const;

  return (
    <View style={{ alignItems: 'center', gap: 3 }}>
      <View style={{ width: RING_SIZE, height: RING_SIZE }}>
        <Svg width={RING_SIZE} height={RING_SIZE} style={{ transform: [{ rotate: '-90deg' }] }}>
          <Circle {...arc} stroke={semantic.surfaceAlt} />
          {cashLen > 0 ? <Circle {...arc} stroke={CASH_COLOR} strokeDasharray={`${Math.max(cashLen - gap, 0)} ${circumference}`} /> : null}
          {loanLen > 0 ? <Circle {...arc} stroke={LOAN_COLOR} strokeDasharray={`${Math.max(loanLen - gap, 0)} ${circumference}`} strokeDashoffset={-cashLen} /> : null}
        </Svg>
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 13, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.3 }}>{total > 0 ? `${cashPct}%` : '—'}</Text>
        </View>
      </View>
      <Text variant="caption" color="secondary" style={{ fontSize: 10, lineHeight: 12 }}>in cash</Text>
    </View>
  );
}

/** Group fund shown as composition (cash + on loan) so it never looks like money went missing. */
function FundComposition({ groupId }: { groupId: string }) {
  const fund = useFundSummary(groupId);

  if (fund.loading) {
    return (
      <View style={[{ backgroundColor: semantic.card, borderRadius: 20, padding: 17, alignItems: 'center' }, shadowToken.soft]}>
        <ActivityIndicator color={semantic.brand} />
      </View>
    );
  }

  const pendingRepaid = Number(fund.data?.pending_loan_repayments ?? 0);
  const pending = Number(fund.data?.pending_contributions ?? 0) + pendingRepaid;
  // Only approved money counts; anything waiting for approval is noted, not added.
  const cash = Number(fund.data?.available_cash ?? 0);
  const onLoan = Number(fund.data?.out_on_loan ?? 0);
  const total = cash + onLoan;
  const cashPct = total > 0 ? Math.round((cash / total) * 100) : 0;
  const lentPct = total > 0 ? 100 - cashPct : 0;

  return (
    <View style={[{ backgroundColor: semantic.card, borderRadius: 18, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 14 }, shadowToken.soft]}>
      <FundRing cash={cash} onLoan={onLoan} cashPct={cashPct} />

      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="overline" color="muted">Total group fund</Text>
        <Text style={{ fontSize: 20, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.4 }} numberOfLines={1}>{formatPeso(total)}</Text>
        {pending > 0 ? <PendingNote amount={pending} /> : null}

        <View style={{ gap: 2, marginTop: 6 }}>
          <FundLegend color={CASH_COLOR} label="Cash on hand" amount={cash} pct={cashPct} />
          <FundLegend color={LOAN_COLOR} label="Out on loan" amount={onLoan} pct={lentPct} />
        </View>
      </View>
    </View>
  );
}


const ACTIONS: { label: string; icon: any; route: string }[] = [
  { label: 'Contributions', icon: ArrowUpCircle, route: 'contributions' },
  { label: 'Loans', icon: Coins, route: 'loans' },
  { label: 'My Ledger', icon: BarChart3, route: 'reports' },
  // Four tiles fit the row; Group & Officers is under "See more".
  { label: 'Expenses', icon: Receipt, route: 'expenses' },
];

function RecentActivity({ groupId, onOpen }: { groupId: string; onOpen: (entryId: string) => void }) {
  const { membership } = useActiveGroup();
  const ledger = useLedger(groupId, { limit: 3, membership_id: membership?.id });
  const entries = ledger.data ?? [];

  return (
    <View style={[{ backgroundColor: semantic.card, borderRadius: 20, paddingVertical: 16, paddingHorizontal: 16, marginTop: 8 }, shadowToken.soft]}>
      {ledger.loading && entries.length === 0 ? (
        <ActivityIndicator color={semantic.brand} style={{ margin: 8 }} />
      ) : entries.length === 0 ? (
        <Text variant="body" color="muted">No recent activity yet.</Text>
      ) : (
        <LedgerTimeline entries={entries} subtitle={signoffLine} onOpen={(e) => onOpen(e.id)} />
      )}
    </View>
  );
}

export function MemberHero({ groupId }: { groupId: string }) {
  const fold = useBandFold();

  return (
    <DashboardBand tab={<BandTab open={fold.open} progress={fold.progress} onPress={fold.toggle} label="capital and heads" />}>
      <FoldTarget>
        <StandingCard groupId={groupId} />
        <BandCollapsible open={fold.open} progress={fold.progress}>
          <PositionPanel groupId={groupId} />
        </BandCollapsible>
      </FoldTarget>
    </DashboardBand>
  );
}

export function MemberDashboard({ groupId }: { groupId: string }) {
  const router = useRouter();
  const { membership } = useActiveGroup();
  const go = (route: string) => router.push({ pathname: `/(app)/[groupId]/${route}` as any, params: { groupId } });
  const withdrawing = membership?.status === 'suspended' && membership.status_reason === 'Withdrawal in progress';

  return (
    <>
      {membership?.status === 'suspended' ? (
        <View style={{ flexDirection: 'row', gap: 10, backgroundColor: intent.warning.soft, borderRadius: 16, padding: 14, marginTop: 14 }}>
          <AlertTriangle size={16} color={intent.warning.text} style={{ marginTop: 1 }} />
          <View style={{ flex: 1 }}>
            <Text variant="label" style={{ fontSize: 13, color: intent.warning.text }}>{withdrawing ? 'You are withdrawing' : 'Your membership is suspended'}</Text>
            <Text variant="caption" style={{ color: intent.warning.text, marginTop: 2, lineHeight: 16 }}>
              {withdrawing
                ? 'Your settlement is being paid out. You can view your records until it is complete.'
                : `You can view your records, but can't contribute or borrow for now.${membership.status_reason ? ` Reason: ${membership.status_reason}` : ''}`}
            </Text>
          </View>
        </View>
      ) : null}
      {/* <SectionHead title="Group fund" /> */}
      <FundComposition groupId={groupId} />

      <SectionHead title="Shortcuts" aside="See more" onAsidePress={() => go('shortcuts')} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {ACTIONS.map((a) => (
          <Pressable
            key={a.label}
            onPress={() => go(a.route)}
            style={[{ width: '23%', borderRadius: 18, backgroundColor: semantic.card, alignItems: 'center', paddingVertical: 16, paddingHorizontal: 4, gap: 10 }, shadowToken.soft]}
          >
            <a.icon size={26} color={NAV_BG} strokeWidth={1.8} />
            <Text variant="caption" style={{ textAlign: 'center', fontSize: 10, lineHeight: 14 }} numberOfLines={2}>{a.label}</Text>
          </Pressable>
        ))}
      </View>

      <SectionHead title="My activity" aside="See all" onAsidePress={() => go('activity')} />
      <RecentActivity
        groupId={groupId}
        onOpen={(entryId) => router.push({ pathname: '/(app)/[groupId]/activity/[entryId]' as any, params: { groupId, entryId } })}
      />
    </>
  );
}

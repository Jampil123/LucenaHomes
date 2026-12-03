import { useMemo, useState } from 'react';
import { View, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Receipt, Plus, Clock3 } from 'lucide-react-native';
import { Text } from '@/components/ui/Text';
import { BandHeader } from '@/components/shared/DashboardBand';
import { PillFilters } from '@/components/shared/PillFilters';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { useActiveGroup } from '@/context/GroupContext';
import { useActiveCycle } from '@/features/cycles/cycles.hooks';
import { useExpenses, useExpenseSummary } from '@/features/expenses/expenses.hooks';
import { CATEGORY_ICON } from '@/features/expenses/categoryIcons';
import { CATEGORY_LABEL, STATUS_LABEL, expenseRef, payeeOf, type Expense, type ExpenseCategory, type ExpenseStatus } from '@/api/expenses';

type Filter = 'all' | ExpenseStatus;

function statusTone(s: ExpenseStatus) {
  if (s === 'posted') return intent.success;
  if (s === 'pending_approval') return intent.info;
  if (s === 'returned') return intent.warning;
  return { soft: semantic.surfaceAlt, text: semantic.textSecondary };
}

function shortDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

function ExpenseRow({ x, showStatus, last, onPress }: { x: Expense; showStatus: boolean; last: boolean; onPress: () => void }) {
  const Icon = CATEGORY_ICON[x.category] ?? Receipt;
  const tone = statusTone(x.status);
  const payee = payeeOf(x);
  return (
    <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 14, borderBottomWidth: last ? 0 : 1, borderColor: semantic.border }}>
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: intent.warning.soft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={18} color={intent.warning.text} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 13.5, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }} numberOfLines={1}>
          {x.description || CATEGORY_LABEL[x.category]}
        </Text>
        <Text variant="caption" color="secondary" numberOfLines={1}>
          {CATEGORY_LABEL[x.category]} · {shortDate(x.spent_on)}{payee ? ` · ${payee}` : ''}
        </Text>
        <View style={{ flexDirection: 'row', gap: 5, marginTop: 4, flexWrap: 'wrap' }}>
          {showStatus ? (
            <View style={{ backgroundColor: tone.soft, borderRadius: 20, paddingHorizontal: 7, paddingVertical: 1.5 }}>
              <Text style={{ fontSize: 9.5, fontFamily: 'Poppins_600SemiBold', color: tone.text }}>{STATUS_LABEL[x.status]}</Text>
            </View>
          ) : null}
          {!x.proof_url ? (
            <View style={{ backgroundColor: intent.warning.soft, borderRadius: 20, paddingHorizontal: 7, paddingVertical: 1.5 }}>
              <Text style={{ fontSize: 9.5, fontFamily: 'Poppins_600SemiBold', color: intent.warning.text }}>No receipt</Text>
            </View>
          ) : null}
        </View>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: x.status === 'posted' ? intent.danger.text : semantic.textSecondary }}>−{formatPeso(x.amount)}</Text>
        <Text variant="caption" color="muted">{expenseRef(x)}</Text>
      </View>
    </Pressable>
  );
}

/** The group's expenses: what was spent this cycle, by category, with each receipt one tap away. */
export default function Expenses() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { role } = useActiveGroup();
  const isOfficer = role === 'owner' || role === 'treasurer';
  const canRecord = role === 'treasurer';
  const { cycle } = useActiveCycle(groupId!);
  const [filter, setFilter] = useState<Filter>('all');
  const [category, setCategory] = useState<ExpenseCategory | 'all'>('all');

  const summary = useExpenseSummary(groupId!, cycle?.id);
  const list = useExpenses(groupId!);
  const rows = list.data ?? [];

  const counts = useMemo(() => {
    const c: Partial<Record<ExpenseStatus, number>> = {};
    rows.forEach((x) => { c[x.status] = (c[x.status] ?? 0) + 1; });
    return c;
  }, [rows]);
  const shown = rows.filter((x) => (filter === 'all' || x.status === filter) && (category === 'all' || x.category === category));
  const s = summary.data;
  const usedCategories = Object.entries(s?.by_category ?? {}).sort((a, b) => Number(b[1]) - Number(a[1])) as [ExpenseCategory, string][];

  const open = (x: Expense) => router.push({ pathname: '/(app)/[groupId]/expenses/[id]' as any, params: { groupId, id: x.id } });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={[]}>
      <BandHeader title="Expenses" />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: canRecord ? 110 : 40, gap: 4 }}>
        {/* ---------------- Summary ---------------- */}
        <View style={[{ backgroundColor: semantic.card, borderRadius: 20, padding: 16 }, shadowToken.soft]}>
          <Text variant="overline" color="muted">{cycle ? `Spent in ${cycle.name}` : 'Spent so far'}</Text>
          {summary.loading && !s ? <ActivityIndicator color={semantic.brand} style={{ alignSelf: 'flex-start', marginVertical: 6 }} /> : (
            <Text style={{ fontSize: 26, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.6, marginTop: 2 }}>
              {formatPeso(s?.cycle_total ?? 0)}
            </Text>
          )}
          <Text variant="caption" color="secondary">
            Comes out of the group fund before year-end shares. {formatPeso(s?.all_time_total ?? 0)} in total so far.
          </Text>
          {isOfficer && s && s.pending_count > 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 8 }}>
              <Clock3 size={12} color={intent.info.text} />
              <Text variant="caption" style={{ color: intent.info.text, fontFamily: 'Poppins_600SemiBold' }}>
                {s.pending_count} waiting for approval · {formatPeso(s.pending_amount)}
              </Text>
            </View>
          ) : null}
          {usedCategories.length ? (
            <View style={{ marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderColor: semantic.border, gap: 6 }}>
              {usedCategories.map(([cat, amt]) => {
                const pct = Number(s?.cycle_total) > 0 ? Math.round((Number(amt) / Number(s!.cycle_total)) * 100) : 0;
                return (
                  <View key={cat} style={{ gap: 3 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                      <Text variant="caption" color="secondary">{CATEGORY_LABEL[cat]}</Text>
                      <Text variant="caption" style={{ fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>{formatPeso(amt)}</Text>
                    </View>
                    <View style={{ height: 5, borderRadius: 3, backgroundColor: semantic.surfaceAlt }}>
                      <View style={{ width: `${pct}%`, height: 5, borderRadius: 3, backgroundColor: intent.warning.base }} />
                    </View>
                  </View>
                );
              })}
            </View>
          ) : null}
        </View>

        {/* ---------------- Filters ---------------- */}
        <View style={{ marginTop: 14, gap: 6 }}>
          {isOfficer ? (
            <PillFilters<Filter>
              options={[
                { key: 'all', label: 'All', count: rows.length },
                { key: 'pending_approval', label: 'Waiting', count: counts.pending_approval ?? 0, hot: (counts.pending_approval ?? 0) > 0 },
                { key: 'returned', label: 'Returned', count: counts.returned ?? 0 },
                { key: 'posted', label: 'Posted', count: counts.posted ?? 0 },
              ]}
              value={filter}
              onChange={setFilter}
            />
          ) : null}
          <PillFilters<ExpenseCategory | 'all'>
            options={[{ key: 'all', label: 'All categories' }, ...(Object.keys(CATEGORY_LABEL) as ExpenseCategory[])
              .filter((c) => rows.some((x) => x.category === c))
              .map((c) => ({ key: c, label: CATEGORY_LABEL[c] }))]}
            value={category}
            onChange={setCategory}
          />
        </View>

        {/* ---------------- List ---------------- */}
        <View style={[{ backgroundColor: semantic.card, borderRadius: 20, marginTop: 10, overflow: 'hidden' }, shadowToken.soft]}>
          {list.loading && !list.data ? <ActivityIndicator color={semantic.brand} style={{ margin: 24 }} /> : shown.length === 0 ? (
            <View style={{ padding: 22, alignItems: 'center', gap: 4 }}>
              <Receipt size={26} color={semantic.textMuted} />
              <Text variant="body" color="muted" style={{ textAlign: 'center' }}>
                {rows.length === 0 ? (canRecord ? 'No expenses yet. Record one when the group spends money.' : 'No group expenses yet.') : 'Nothing matches this filter.'}
              </Text>
            </View>
          ) : shown.map((x, i) => (
            <ExpenseRow key={x.id} x={x} showStatus={isOfficer} last={i === shown.length - 1} onPress={() => open(x)} />
          ))}
        </View>
        {!isOfficer ? (
          <Text variant="caption" color="muted" style={{ marginTop: 10, paddingHorizontal: 4, lineHeight: 16 }}>
            Recorded by the Treasurer and approved by the Organizer. Tap one to see the receipt.
          </Text>
        ) : null}
      </ScrollView>

      {canRecord ? (
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: Math.max(insets.bottom, 12) + 4 }}>
          <Pressable
            onPress={() => router.push({ pathname: '/(app)/[groupId]/expenses/new' as any, params: { groupId } })}
            style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 15, borderRadius: 16, backgroundColor: semantic.brandDark }, shadowToken.soft]}
          >
            <Plus size={18} color="#fff" />
            <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: '#fff' }}>Record expense</Text>
          </Pressable>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

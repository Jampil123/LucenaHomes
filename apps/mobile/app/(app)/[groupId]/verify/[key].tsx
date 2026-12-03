import { useState } from 'react';
import { View, ScrollView, Pressable, ActivityIndicator, Image, Modal } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { goBack } from '@/lib/navigation';
import { Check, Info } from 'lucide-react-native';
import { Alert } from '@/lib/alert';
import { Text } from '@/components/ui/Text';
import { CloseHeader } from '@/features/payments/PaymentPage';
import { ReasonPrompt } from '@/components/ui/ReasonPrompt';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { headLabel } from '@/api/lending';
import { useLoan } from '@/features/lending/lending.hooks';
import { totalInterest } from '@/features/lending/remainingInterest';
import { useSummary } from '@/features/reporting/reporting.hooks';
import { useSignoffQueue, roleName, type SignoffItem } from '@/features/signoff/signoff';
import { useSignoffActions, primaryLabel, canSendBack, sendBackLabel } from '@/features/signoff/useSignoffActions';
import { useLedgerEntryDetail } from '@/features/ledger/ledger.hooks';
import { ENTRY_TYPE_LABEL } from '@/features/audit/GroupLedgerView';
import { entryRef } from '@/api/ledger';

// UC-LG-02 step 2: the entry being reversed, with its proof, right on the review page.
function ReversalEntryCard({ groupId, entryId, onOpen }: { groupId: string; entryId: string; onOpen: () => void }) {
  const q = useLedgerEntryDetail(groupId, entryId);
  const [viewing, setViewing] = useState(false);
  const d = q.data;
  if (!d) return q.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 14 }} /> : null;
  const e = d.entry;
  const kind = ENTRY_TYPE_LABEL[e.entry_type] ?? e.entry_type.replace(/_/g, ' ');
  const who = e.membership?.members?.full_name ?? d.record?.name ?? null;
  const posted = new Date(e.posted_at);
  const rows: [string, string | null][] = [
    ['Entry', `${entryRef(e)} · ${kind}`],
    ['Amount', `${e.direction === 'credit' ? '+' : '−'}${formatPeso(e.amount)}`],
    ['Member', who],
    ['Posted', isNaN(posted.getTime()) ? null : posted.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })],
  ];
  return (
    <Card style={{ marginTop: 14 }}>
      <Text variant="caption" color="secondary" style={{ marginBottom: 6 }}>Original entry</Text>
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, paddingVertical: 4 }}>
          <Text variant="caption" color="secondary">{k}</Text>
          <Text style={{ fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, flexShrink: 1, textAlign: 'right' }}>{v}</Text>
        </View>
      ))}
      {d.proof_url ? (
        <Pressable onPress={() => setViewing(true)} style={{ marginTop: 10 }}>
          <Image source={{ uri: d.proof_url }} style={{ width: '100%', height: 170, borderRadius: 14, backgroundColor: semantic.surfaceAlt }} resizeMode="cover" />
        </Pressable>
      ) : (
        <Text variant="caption" color="muted" style={{ marginTop: 8 }}>No proof attached to this entry.</Text>
      )}
      <Pressable onPress={onOpen} style={{ marginTop: 12, paddingVertical: 10, borderRadius: 12, alignItems: 'center', backgroundColor: semantic.surfaceAlt }}>
        <Text style={{ fontSize: 12.5, fontFamily: 'Poppins_700Bold', color: semantic.brandDark }}>Open full entry</Text>
      </Pressable>
      <Modal visible={viewing} transparent animationType="fade" onRequestClose={() => setViewing(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(20,24,26,0.85)', alignItems: 'center', justifyContent: 'center', padding: 20 }} onPress={() => setViewing(false)}>
          {d.proof_url ? <Image source={{ uri: d.proof_url }} style={{ width: '100%', height: '80%' }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </Card>
  );
}

function Card({ children, style }: { children: React.ReactNode; style?: object }) {
  return <View style={[{ backgroundColor: semantic.card, borderRadius: 20, padding: 16 }, shadowToken.soft, style]}>{children}</View>;
}

function Title({ children }: { children: string }) {
  return <Text style={{ fontSize: 15, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginTop: 22, marginBottom: 9 }}>{children}</Text>;
}

function shortDate(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** What this step is and what tapping the button does — one line under the amount. */
function stepNote(i: SignoffItem): string | null {
  const l = i.loan;
  if (!l) return null;
  const amount = formatPeso(l.approved_principal ?? l.principal);
  return `Hand ${amount} to ${i.name}, then tap Release. Releasing posts it to the group ledger.`;
}

/** Label on the left, value on the right; `strong` for the bottom line. */
function TermRow({ label, value, strong, last }: { label: string; value: string; strong?: boolean; last?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderBottomWidth: last ? 0 : 1, borderColor: semantic.border }}>
      <Text style={{ fontSize: 12.5, color: semantic.textSecondary }}>{label}</Text>
      <Text style={{ marginLeft: 'auto', fontSize: strong ? 14 : 13, fontFamily: strong ? 'Poppins_700Bold' : 'Poppins_600SemiBold', color: semantic.textPrimary }}>{value}</Text>
    </View>
  );
}

type Step = { title: string; sub?: string; state: 'done' | 'now' | 'next' };

/** Vertical sign-off trail: what's done, the step on this page, and what follows. */
function Steps({ steps }: { steps: Step[] }) {
  return (
    <View>
      {steps.map((st, idx) => {
        const last = idx === steps.length - 1;
        const dot = st.state === 'done' ? intent.success.base : st.state === 'now' ? semantic.brandDark : semantic.surfaceAlt;
        return (
          <View key={st.title} style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ alignItems: 'center', width: 22 }}>
              <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: dot, alignItems: 'center', justifyContent: 'center', borderWidth: st.state === 'next' ? 1 : 0, borderColor: semantic.border }}>
                {st.state === 'done' ? <Check size={12} color="#fff" strokeWidth={3} /> : st.state === 'now' ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' }} /> : null}
              </View>
              {!last ? <View style={{ flex: 1, width: 2, minHeight: 14, backgroundColor: st.state === 'done' ? intent.success.soft : semantic.border }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : 14 }}>
              <Text style={{ fontSize: 13.5, lineHeight: 22, fontFamily: st.state === 'now' ? 'Poppins_700Bold' : 'Poppins_500Medium', color: st.state === 'next' ? semantic.textMuted : semantic.textPrimary }}>{st.title}</Text>
              {st.sub ? <Text variant="caption" color="secondary">{st.sub}</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** Loan release: the cash going out, the sign-off trail, and the terms in short. */
function ReleaseDetails({ groupId, i }: { groupId: string; i: SignoffItem }) {
  const l = i.loan!;
  const summary = useSummary(groupId);

  const amount = Number(l.approved_principal ?? l.principal);
  const interest = totalInterest(l);
  const rate = l.interest_rate != null ? `${+(Number(l.interest_rate) * 100).toFixed(2)}% a month` : null;
  const cash = Number(summary.data?.available_cash ?? 0);
  const short = amount - cash;

  const steps: Step[] = [
    { title: `Approved by ${l.approver?.full_name ?? 'an officer'}`, sub: shortDate(l.approved_at), state: 'done' },
    { title: 'Release — you', sub: 'Hand over the cash or send it. This posts it to the ledger.', state: 'now' },
  ];

  return (
    <>
      <Card style={{ marginTop: 14, paddingVertical: 6 }}>
        {summary.loading ? <ActivityIndicator color={semantic.brand} style={{ marginVertical: 12 }} /> : (
          <>
            <TermRow label="Cash on hand" value={formatPeso(cash)} />
            <TermRow label="This release" value={`−${formatPeso(amount)}`} />
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 9 }}>
              <Text style={{ fontSize: 12.5, color: short > 0 ? intent.danger.text : semantic.textSecondary }}>{short > 0 ? 'Short by' : 'Left after release'}</Text>
              <Text style={{ marginLeft: 'auto', fontSize: 14, fontFamily: 'Poppins_700Bold', color: short > 0 ? intent.danger.text : semantic.textPrimary }}>{formatPeso(Math.abs(short))}</Text>
            </View>
          </>
        )}
      </Card>

      <Title>Sign-offs</Title>
      <Card><Steps steps={steps} /></Card>

      <Title>Terms</Title>
      <Card style={{ paddingVertical: 6 }}>
        {rate ? <TermRow label="Interest" value={rate} /> : null}
        <TermRow label="Term" value={`${l.term_months} month${l.term_months === 1 ? '' : 's'}`} />
        {l.term_months ? <TermRow label="Monthly payment" value={formatPeso(Math.round(((amount + interest) / l.term_months) * 100) / 100)} /> : null}
        <TermRow label="Total interest" value={formatPeso(interest)} />
        <TermRow label="Total to repay" value={formatPeso(amount + interest)} strong last={!i.note} />
        {i.note ? (
          <View style={{ paddingVertical: 9 }}>
            <Text style={{ fontSize: 12.5, color: semantic.textSecondary }}>Purpose</Text>
            <Text style={{ fontSize: 13, lineHeight: 18, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginTop: 2 }}>{i.note}</Text>
          </View>
        ) : null}
      </Card>
    </>
  );
}

export default function VerifyRecord() {
  const { groupId, key } = useLocalSearchParams<{ groupId: string; key: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queue = useSignoffQueue(groupId!);
  const actions = useSignoffActions(groupId!, () => { queue.refetch(); goBack(router); });
  const [rejecting, setRejecting] = useState(false);

  const found = queue.items.find((x) => x.key === key && x.mine);
  // Loan steps carry their loan; if one ever doesn't, load it so the page never shows only a name and amount.
  const loanQ = useLoan(groupId!, found?.kind === 'loan' && !found.loan ? found.id : undefined);
  const fetchedLoan = loanQ.data?.loan;
  const i = found && found.kind === 'loan' && !found.loan && fetchedLoan ? { ...found, loan: fetchedLoan } : found;

  if (!i) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top']}>
        {/* No title while loading — it would flash before the real one. */}
        <CloseHeader title={queue.loading ? undefined : 'Record'} onClose={() => goBack(router)} />
        {queue.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 40 }} /> : (
          <Text variant="body" color="secondary" style={{ textAlign: 'center', marginTop: 40, paddingHorizontal: 24 }}>This one’s already been handled, or it isn’t yours to sign off.</Text>
        )}
      </SafeAreaView>
    );
  }

  function onPrimary() {
    if (!i) return;
    if (i.action === 'release') {
      // Money leaves for real here, with no undo — confirm first.
      Alert.alert('Release these funds?', `${formatPeso(i.amount)} to ${i.name}. It posts to the ledger right away.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Release', onPress: () => actions.approve(i) },
      ]);
      return;
    }
    actions.approve(i);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top']}>
      <CloseHeader title={i.label} onClose={() => goBack(router)} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 120 }}>
        <Text style={{ fontSize: 13, fontFamily: 'Poppins_500Medium', color: semantic.textSecondary }}>{i.name}</Text>
        {i.amount !== null ? <Text style={{ fontSize: 32, lineHeight: 40, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.8 }}>{formatPeso(i.amount)}</Text> : null}
        {i.loan ? (
          <Text variant="caption" color="secondary">
            {roleName(i.loan.membership?.role)}{i.loan.head_no > 1 ? ` · ${headLabel(i.loan.head_no, i.loan.head_name)}` : ''} · applied {shortDate(i.loan.applied_at)}
          </Text>
        ) : null}

        {stepNote(i) ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: intent.info.soft, borderRadius: 12, padding: 11, marginTop: 12 }}>
            <Info size={14} color={intent.info.text} style={{ marginTop: 2 }} />
            <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 18, color: intent.info.text }}>{stepNote(i)}</Text>
          </View>
        ) : null}

        {i.loan ? (
          <ReleaseDetails groupId={groupId!} i={i} />
        ) : i.note ? (
          <Card style={{ marginTop: 14 }}>
            <Text variant="caption" color="secondary" style={{ marginBottom: 4 }}>{i.kind === 'reversal' ? 'Reason for the correction' : 'Settlement'}</Text>
            <Text style={{ fontSize: 13.5, lineHeight: 19, color: semantic.textPrimary }}>{i.note}</Text>
          </Card>
        ) : null}

        {i.kind === 'reversal' && i.entryId ? (
          <ReversalEntryCard
            groupId={groupId!}
            entryId={i.entryId}
            onOpen={() => router.push({ pathname: '/(app)/[groupId]/ledger/[entryId]' as any, params: { groupId, entryId: i.entryId! } })}
          />
        ) : null}
      </ScrollView>

      <View style={{ position: 'absolute', left: 16, right: 16, bottom: Math.max(insets.bottom, 12) + 4, flexDirection: 'row', gap: 10 }}>
        {canSendBack(i) ? (
          <Pressable onPress={() => setRejecting(true)} disabled={actions.busy} style={{ flex: 1, paddingVertical: 15, borderRadius: 16, alignItems: 'center', backgroundColor: semantic.surface, borderWidth: 1, borderColor: intent.danger.soft }}>
            <Text style={{ fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: intent.danger.text }}>{sendBackLabel(i)}</Text>
          </Pressable>
        ) : null}
        <Pressable onPress={onPrimary} disabled={actions.busy} style={{ flex: 1.6, paddingVertical: 15, borderRadius: 16, alignItems: 'center', backgroundColor: semantic.brandDark, opacity: actions.busy ? 0.6 : 1 }}>
          {actions.busy ? <ActivityIndicator color="#fff" /> : <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: '#fff' }}>{i.action === 'release' && i.amount != null ? `Release ${formatPeso(i.amount)}` : primaryLabel(i)}</Text>}
        </Pressable>
      </View>

      <ReasonPrompt
        visible={rejecting}
        title={`Reject this ${i.label.toLowerCase()}?`}
        placeholder="Reason (shown to the officer who asked)"
        confirmLabel={sendBackLabel(i)}
        destructive
        required
        onCancel={() => setRejecting(false)}
        onConfirm={(reason) => { setRejecting(false); actions.sendBack(i, reason); }}
      />
    </SafeAreaView>
  );
}

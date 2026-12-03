import { useState } from 'react';
import { View, ScrollView, Pressable, Image, Modal, ActivityIndicator } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Check, Clock3, Receipt, Undo2 } from 'lucide-react-native';
import { Alert } from '@/lib/alert';
import { toast } from '@/components/ui/Toast';
import { goBack } from '@/lib/navigation';
import { Text } from '@/components/ui/Text';
import { ReasonPrompt } from '@/components/ui/ReasonPrompt';
import { CloseHeader } from '@/features/payments/PaymentPage';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { useAuth } from '@/context/AuthContext';
import { useActiveGroup } from '@/context/GroupContext';
import { useExpense } from '@/features/expenses/expenses.hooks';
import { CATEGORY_ICON } from '@/features/expenses/categoryIcons';
import {
  CATEGORY_LABEL, STATUS_LABEL, expenseRef, payeeOf, approveExpense, returnExpense, cancelExpense, type ExpenseStatus,
} from '@/api/expenses';

const METHOD: Record<string, string> = { gcash: 'GCash', cash: 'Cash', bank_transfer: 'Bank transfer', other: 'Other' };

function statusTone(s: ExpenseStatus) {
  if (s === 'posted') return intent.success;
  if (s === 'pending_approval') return intent.info;
  if (s === 'returned') return intent.warning;
  return { soft: semantic.surfaceAlt, text: semantic.textSecondary, base: semantic.textMuted };
}

function day(iso: string | null | undefined) {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Row({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 11, borderBottomWidth: last ? 0 : 1, borderColor: semantic.border }}>
      <Text style={{ fontSize: 13, color: semantic.textSecondary }}>{label}</Text>
      <Text style={{ flexShrink: 1, textAlign: 'right', fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>{value}</Text>
    </View>
  );
}

function Step({ done, title, sub }: { done: boolean; title: string; sub?: string | null }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, paddingVertical: 5 }}>
      <View style={{ width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? intent.success.soft : semantic.surfaceAlt, marginTop: 1 }}>
        {done ? <Check size={11} color={intent.success.text} strokeWidth={3} /> : <Clock3 size={11} color={semantic.textMuted} />}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 13, fontFamily: 'Poppins_500Medium', color: done ? semantic.textPrimary : semantic.textSecondary }}>{title}</Text>
        {sub ? <Text variant="caption" color="muted">{sub}</Text> : null}
      </View>
    </View>
  );
}

/** One expense: the receipt, who recorded and approved it, and the step that's yours. */
export default function ExpenseDetail() {
  const { groupId, id } = useLocalSearchParams<{ groupId: string; id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { member } = useAuth();
  const { role } = useActiveGroup();
  const q = useExpense(groupId!, id);
  const [busy, setBusy] = useState(false);
  const [returning, setReturning] = useState(false);
  const [viewing, setViewing] = useState(false);
  const x = q.data;

  if (!x) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top']}>
        <CloseHeader onClose={() => goBack(router)} />
        {q.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 40 }} /> : (
          <Text variant="body" color="secondary" style={{ textAlign: 'center', marginTop: 40 }}>This expense couldn’t be found.</Text>
        )}
      </SafeAreaView>
    );
  }

  const tone = statusTone(x.status);
  const Icon = CATEGORY_ICON[x.category] ?? Receipt;
  const payee = payeeOf(x);
  const paidToMe = !!x.payee?.member_id && x.payee.member_id === member?.id;
  const canDecide = role === 'owner' && x.status === 'pending_approval' && !paidToMe;
  const canEdit = role === 'treasurer' && x.status === 'returned';
  const canCancel = role === 'treasurer' && (x.status === 'returned' || x.status === 'pending_approval');
  const canCorrect = role === 'treasurer' && x.status === 'posted' && !!x.ledger_entry_id;
  const hasAction = canDecide || canEdit || canCancel || canCorrect;

  async function run(action: () => Promise<{ message: string }>, fail: string) {
    setBusy(true);
    try {
      const res = await action();
      toast(res.message);
      q.refetch();
    } catch (e) {
      Alert.alert(fail, (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function onApprove() {
    Alert.alert(`Approve ${formatPeso(x!.amount)}?`, 'It posts to the group ledger and comes out of the fund.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Approve', onPress: () => run(() => approveExpense(groupId!, x!.id), 'Could not approve') },
    ]);
  }

  function onCancel() {
    Alert.alert('Cancel this expense?', 'Nothing was posted, so nothing changes in the fund.', [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Cancel expense', style: 'destructive', onPress: () => run(() => cancelExpense(groupId!, x!.id), 'Could not cancel') },
    ]);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top']}>
      <CloseHeader title={expenseRef(x)} onClose={() => goBack(router)} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: hasAction ? 120 : 40 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 28, height: 28, borderRadius: 9, backgroundColor: intent.warning.soft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon size={15} color={intent.warning.text} />
          </View>
          <Text style={{ fontSize: 13, fontFamily: 'Poppins_500Medium', color: semantic.textSecondary }}>{CATEGORY_LABEL[x.category]}</Text>
        </View>
        <Text style={{ fontSize: 32, lineHeight: 40, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.8, marginTop: 4 }}>
          −{formatPeso(x.amount)}
        </Text>
        {x.description ? <Text style={{ fontSize: 14, color: semantic.textPrimary }}>{x.description}</Text> : null}
        <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: tone.soft, paddingVertical: 3, paddingHorizontal: 9, borderRadius: 20, marginTop: 8 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone.text }} />
          <Text style={{ fontSize: 11, fontFamily: 'Poppins_600SemiBold', color: tone.text }}>{STATUS_LABEL[x.status]}</Text>
        </View>

        {x.status === 'returned' && x.return_reason ? (
          <View style={{ backgroundColor: intent.warning.soft, borderRadius: 14, padding: 12, marginTop: 12 }}>
            <Text variant="label" style={{ fontSize: 12.5, color: intent.warning.text }}>Returned by {x.returner?.full_name ?? 'the Organizer'} · {day(x.returned_at)}</Text>
            <Text style={{ fontSize: 13, lineHeight: 18, color: semantic.textPrimary, marginTop: 2 }}>{x.return_reason}</Text>
          </View>
        ) : null}

        <View style={[{ backgroundColor: semantic.card, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 4, marginTop: 14 }, shadowToken.soft]}>
          <Row label="Date spent" value={day(x.spent_on)} />
          {payee ? <Row label="Paid to" value={`${payee}${x.payee_membership_id ? ' (paid back)' : ''}`} /> : null}
          <Row label="Paid with" value={METHOD[x.payment_method] ?? x.payment_method} />
          {x.external_reference ? <Row label="Reference no." value={x.external_reference} /> : null}
          <Row label="Recorded by" value={x.recorder?.full_name ?? 'the Treasurer'} last={!x.ledger_entry} />
          {x.ledger_entry ? <Row label="Ledger entry" value={`LE-${1000 + x.ledger_entry.entry_no}`} last /> : null}
        </View>

        <Text style={{ fontSize: 15, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginTop: 20, marginBottom: 9 }}>Receipt</Text>
        {x.proof_signed_url ? (
          <Pressable onPress={() => setViewing(true)}>
            <Image source={{ uri: x.proof_signed_url }} style={{ width: '100%', height: 220, borderRadius: 16, backgroundColor: semantic.surfaceAlt }} resizeMode="cover" />
            <Text variant="caption" color="secondary" style={{ marginTop: 4, marginLeft: 2 }}>Tap to enlarge</Text>
          </Pressable>
        ) : (
          <View style={{ backgroundColor: intent.warning.soft, borderRadius: 14, padding: 12 }}>
            <Text variant="label" style={{ fontSize: 12.5, color: intent.warning.text }}>No receipt</Text>
            <Text style={{ fontSize: 13, color: semantic.textPrimary, marginTop: 2 }}>{x.no_receipt_reason ?? 'No reason given.'}</Text>
          </View>
        )}

        <Text style={{ fontSize: 15, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginTop: 20, marginBottom: 9 }}>Approval</Text>
        <View style={[{ backgroundColor: semantic.card, borderRadius: 20, padding: 14 }, shadowToken.soft]}>
          <Step done title={`Recorded by ${x.recorder?.full_name ?? 'the Treasurer'}`} sub={day(x.created_at)} />
          {x.status === 'posted' || x.status === 'reversed' ? (
            <Step done title={x.approver?.full_name ? `Approved by ${x.approver.full_name}` : 'Posted on the Treasurer’s record (paying back the Organizer)'} sub={`${day(x.approved_at)} · posted to the group ledger`} />
          ) : x.status === 'cancelled' ? (
            <Step done={false} title="Cancelled before it posted" sub={day(x.cancelled_at)} />
          ) : (
            <Step done={false} title={x.status === 'returned' ? 'Waiting for the Treasurer to fix it' : 'The Organizer approves it'} sub="It comes out of the fund only once approved" />
          )}
          {x.status === 'reversed' ? <Step done title="Reversed by a correction" sub="The fund got the money back; both entries stay in the ledger" /> : null}
        </View>
      </ScrollView>

      {hasAction ? (
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: Math.max(insets.bottom, 12) + 4, flexDirection: 'row', gap: 10 }}>
          {canDecide ? (
            <>
              <Pressable onPress={() => setReturning(true)} disabled={busy} style={{ flex: 1, paddingVertical: 15, borderRadius: 16, alignItems: 'center', backgroundColor: semantic.surface, borderWidth: 1, borderColor: intent.warning.soft }}>
                <Text style={{ fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: intent.warning.text }}>Return</Text>
              </Pressable>
              <Pressable onPress={onApprove} disabled={busy} style={{ flex: 1.6, paddingVertical: 15, borderRadius: 16, alignItems: 'center', backgroundColor: semantic.brandDark, opacity: busy ? 0.6 : 1 }}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: '#fff' }}>Approve {formatPeso(x.amount)}</Text>}
              </Pressable>
            </>
          ) : null}
          {canCancel ? (
            <Pressable onPress={onCancel} disabled={busy} style={{ flex: 1, paddingVertical: 15, borderRadius: 16, alignItems: 'center', backgroundColor: semantic.surface, borderWidth: 1, borderColor: intent.danger.soft }}>
              <Text style={{ fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: intent.danger.text }}>Cancel</Text>
            </Pressable>
          ) : null}
          {canEdit ? (
            <Pressable onPress={() => router.push({ pathname: '/(app)/[groupId]/expenses/new' as any, params: { groupId, id: x.id } })} disabled={busy} style={{ flex: 1.6, paddingVertical: 15, borderRadius: 16, alignItems: 'center', backgroundColor: semantic.brandDark }}>
              <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: '#fff' }}>Fix and resubmit</Text>
            </Pressable>
          ) : null}
          {canCorrect ? (
            <Pressable
              onPress={() => router.push({ pathname: '/(app)/[groupId]/ledger/[entryId]' as any, params: { groupId, entryId: x.ledger_entry_id! } })}
              style={[{ flex: 1, flexDirection: 'row', gap: 8, justifyContent: 'center', paddingVertical: 15, borderRadius: 16, alignItems: 'center', backgroundColor: semantic.surface, borderWidth: 1, borderColor: intent.danger.soft }, shadowToken.soft]}
            >
              <Undo2 size={17} color={intent.danger.text} />
              <Text style={{ fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: intent.danger.text }}>Request correction</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <ReasonPrompt
        visible={returning}
        title={`Return ${expenseRef(x)}?`}
        placeholder="What needs fixing? e.g. Receipt shows ₱1,020"
        confirmLabel="Return"
        destructive
        required
        onCancel={() => setReturning(false)}
        onConfirm={(reason) => { setReturning(false); run(() => returnExpense(groupId!, x.id, reason), 'Could not return'); }}
      />
      <Modal visible={viewing} transparent animationType="fade" onRequestClose={() => setViewing(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(20,24,26,0.85)', alignItems: 'center', justifyContent: 'center', padding: 20 }} onPress={() => setViewing(false)}>
          {x.proof_signed_url ? <Image source={{ uri: x.proof_signed_url }} style={{ width: '100%', height: '80%' }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

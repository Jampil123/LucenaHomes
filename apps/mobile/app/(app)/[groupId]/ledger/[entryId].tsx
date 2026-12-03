import { useState } from 'react';
import { View, ScrollView, ActivityIndicator, Pressable, Image, Modal } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { goBack } from '@/lib/navigation';
import { Undo2, Check, Clock3 } from 'lucide-react-native';
import { Text } from '@/components/ui/Text';
import { ReasonPrompt } from '@/components/ui/ReasonPrompt';
import { CloseHeader } from '@/features/payments/PaymentPage';
import { Alert } from '@/lib/alert';
import { toast } from '@/components/ui/Toast';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { useActiveGroup } from '@/context/GroupContext';
import { useQuery } from '@/hooks/useApi';
import { listMembers } from '@/api/groups';
import { useLedgerEntryDetail } from '@/features/ledger/ledger.hooks';
import { AuditTimeline } from '@/features/auditlog/AuditTimeline';
import { ENTRY_TYPE_LABEL } from '@/features/audit/GroupLedgerView';
import { entryRef, initiateReversal, type ReversalRequest } from '@/api/ledger';
import { loanRef } from '@/api/lending';

const CHANNEL: Record<string, string> = { gcash: 'GCash', cash: 'Cash', bank_transfer: 'Bank transfer', other: 'Other' };

function longDate(iso: string | null | undefined) {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
}

function Pill({ tone, label }: { tone: { soft: string; text: string }; label: string }) {
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: tone.soft, paddingVertical: 3, paddingHorizontal: 9, borderRadius: 20 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: tone.text }} />
      <Text style={{ fontSize: 11, fontFamily: 'Poppins_600SemiBold', color: tone.text }}>{label}</Text>
    </View>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <View style={[{ flex: 1, backgroundColor: semantic.card, borderRadius: 16, paddingVertical: 12, paddingHorizontal: 14 }, shadowToken.soft]}>
      <Text style={{ fontSize: 11.5, color: semantic.textSecondary }}>{label}</Text>
      <Text style={{ fontSize: 15, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, marginTop: 1 }}>{value}</Text>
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

const REVERSAL_PILL: Record<ReversalRequest['status'], { label: string; tone: { soft: string; text: string } }> = {
  pending_verification: { label: 'Awaiting approval', tone: intent.info },
  verified: { label: 'Awaiting approval', tone: intent.info },
  finalized: { label: 'Approved', tone: intent.success },
  rejected: { label: 'Rejected', tone: intent.danger },
};

/** Where this entry's correction stands: one officer requests it, the other approves. */
function ReversalCard({ r, approver }: { r: ReversalRequest; approver: string }) {
  const pill = REVERSAL_PILL[r.status];
  return (
    <View style={[{ backgroundColor: semantic.card, borderRadius: 20, padding: 16, marginTop: 14 }, shadowToken.soft]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <Text style={{ fontSize: 15, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>Correction</Text>
        <Pill tone={pill.tone} label={pill.label} />
      </View>
      <Text variant="caption" color="secondary" style={{ marginBottom: 6 }}>Reason: {r.reason}</Text>
      <Step done title={`Requested by ${r.initiator?.full_name ?? 'an officer'}`} sub={longDate(r.initiated_at)} />
      <Step
        done={r.status === 'finalized'}
        title={r.status === 'finalized' ? `Approved by ${r.finalizer?.full_name ?? `the ${approver}`}` : `The ${approver} approves it`}
        sub={r.status === 'finalized' ? `${longDate(r.finalized_at)} · correcting entry posted` : 'Balances change only once approved'}
      />
      {r.status === 'rejected' ? (
        <Text variant="caption" style={{ color: intent.danger.text, marginTop: 6, lineHeight: 16 }}>
          Rejected by {r.rejecter?.full_name ?? `the ${approver}`}{r.rejected_at ? ` on ${longDate(r.rejected_at)}` : ''}: {r.reject_reason ?? r.verify_notes ?? 'no reason given'}. The entry stands.
        </Text>
      ) : null}
    </View>
  );
}

export default function LedgerEntryPage() {
  const { groupId, entryId } = useLocalSearchParams<{ groupId: string; entryId: string }>();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const close = () => goBack(router);
  const { role } = useActiveGroup();
  const q = useLedgerEntryDetail(groupId!, entryId!);
  const roster = useQuery(() => listMembers(groupId!), [groupId]);
  const [reversing, setReversing] = useState(false);
  const [viewingProof, setViewingProof] = useState(false);
  const d = q.data;

  if (!d) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top']}>
        <CloseHeader onClose={close} />
        {q.loading ? <ActivityIndicator color={semantic.brand} style={{ marginTop: 40 }} /> : (
          <Text variant="body" color="secondary" style={{ textAlign: 'center', marginTop: 40 }}>This entry couldn’t be found.</Text>
        )}
      </SafeAreaView>
    );
  }

  const { entry: e, record: r } = d;
  const credit = e.direction === 'credit';
  const kind = ENTRY_TYPE_LABEL[e.entry_type] ?? e.entry_type.replace(/_/g, ' ');
  const who = e.membership?.members?.full_name ?? r?.name ?? null;
  const isLoan = e.entry_type === 'loan_disbursement';
  const rows = ([
    ['Date posted', longDate(e.posted_at)],
    ['Loan', r?.loan_no ? loanRef(r.loan_no) : null],
    ['Channel', r?.channel ? CHANNEL[r.channel] ?? r.channel : null],
    ['Reference no.', r?.reference ?? null],
    [isLoan ? 'Approved by' : 'Recorded by', r?.recorded_by ?? null],
    [isLoan ? 'Released by' : 'Posted by', r?.verified_by ?? e.poster?.full_name ?? null],
    ['Reversed by', d.reversed_by ? `${entryRef(d.reversed_by)}, ${longDate(d.reversed_by.posted_at)}` : null],
  ] as [string, string | null][]).filter(([, v]) => !!v) as [string, string][];
  const rr = d.reversal_request;
  const reversalOpen = rr && (rr.status === 'pending_verification' || rr.status === 'verified');
  // Nobody approves a correction to their own entry: the Treasurer approves the
  // Organizer's, the Organizer everyone else's — and the other officer requests it.
  const entryRole = (roster.data ?? []).find((m) => m.id === e.membership_id)?.role ?? null;
  const approverRole = entryRole === 'owner' ? 'treasurer' : 'owner';
  const approverName = approverRole === 'owner' ? 'Organizer' : 'Treasurer';
  const requesterRole = approverRole === 'owner' ? 'treasurer' : 'owner';
  const canReverse = role === requesterRole && d.can_reverse && !reversalOpen && !roster.loading;
  const hasAction = canReverse;

  async function onReverse(reason: string) {
    setReversing(false);
    try {
      await initiateReversal(groupId!, entryId!, reason);
      toast(`Correction sent to the ${approverName} to approve`);
      q.refetch();
    } catch (err) {
      Alert.alert('Could not start the reversal', (err as Error).message);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top']}>
      <CloseHeader title={entryRef(e)} onClose={close} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: hasAction ? 110 : 40 }}>
        <Text style={{ fontSize: 13, fontFamily: 'Poppins_500Medium', color: semantic.textSecondary }}>{who ? `${kind}, ${who}` : kind}</Text>
        <Text style={{ fontSize: 32, lineHeight: 40, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary, letterSpacing: -0.8 }}>
          {credit ? '+' : '−'}{formatPeso(e.amount)}
        </Text>
        <View style={{ marginTop: 6 }}>
          {d.reversed_by ? <Pill tone={intent.warning} label={`Reversed by ${entryRef(d.reversed_by)}`} /> : <Pill tone={intent.success} label="Posted" />}
        </View>

        <View style={[{ backgroundColor: semantic.card, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 4, marginTop: 16 }, shadowToken.soft]}>
          {rows.map(([label, value], i) => (
            <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 13, borderBottomWidth: i < rows.length - 1 ? 1 : 0, borderColor: semantic.border }}>
              <Text style={{ fontSize: 13, color: semantic.textSecondary }}>{label}</Text>
              <Text style={{ flexShrink: 1, textAlign: 'right', fontSize: 13, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>{value}</Text>
            </View>
          ))}
        </View>

        {r?.principal != null && r?.interest != null ? (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
            <Tile label="Interest" value={formatPeso(r.interest)} />
            <Tile label="Principal" value={formatPeso(r.principal)} />
          </View>
        ) : null}

        {d.proof_url ? (
          <Pressable onPress={() => setViewingProof(true)} style={{ marginTop: 10 }}>
            <Image source={{ uri: d.proof_url }} style={{ width: '100%', height: 180, borderRadius: 16, backgroundColor: semantic.surfaceAlt }} resizeMode="cover" />
            <Text variant="caption" color="secondary" style={{ marginTop: 4, marginLeft: 2 }}>Proof of payment · tap to enlarge</Text>
          </Pressable>
        ) : null}

        {rr ? <ReversalCard r={rr} approver={approverName} /> : null}

        <Text style={{ fontSize: 15, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginTop: 22, marginBottom: 9 }}>Entry history</Text>
        <View style={[{ backgroundColor: semantic.card, borderRadius: 20, padding: 16 }, shadowToken.soft]}>
          {d.history.length ? <AuditTimeline entries={d.history} /> : <Text variant="body" color="muted">No history yet.</Text>}
        </View>
      </ScrollView>

      {canReverse ? (
        <View style={{ position: 'absolute', left: 16, right: 16, bottom: Math.max(insets.bottom, 12) + 4 }}>
          <Pressable
            onPress={() => setReversing(true)}
            style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 15, borderRadius: 16, backgroundColor: semantic.surface, borderWidth: 1, borderColor: intent.danger.soft }, shadowToken.soft]}
          >
            <Undo2 size={17} color={intent.danger.text} />
            <Text style={{ fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: intent.danger.text }}>Request correction</Text>
          </Pressable>
        </View>
      ) : null}

      <ReasonPrompt
        visible={reversing}
        title={`Correct ${entryRef(e)}?`}
        placeholder="Why? e.g. Money never arrived. Screenshot is from November."
        confirmLabel={`Send to ${approverName}`}
        destructive
        required
        onCancel={() => setReversing(false)}
        onConfirm={onReverse}
      />

      <Modal visible={viewingProof} transparent animationType="fade" onRequestClose={() => setViewingProof(false)}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(20,24,26,0.85)', alignItems: 'center', justifyContent: 'center', padding: 20 }} onPress={() => setViewingProof(false)}>
          {d.proof_url ? <Image source={{ uri: d.proof_url }} style={{ width: '100%', height: '80%' }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>

    </SafeAreaView>
  );
}

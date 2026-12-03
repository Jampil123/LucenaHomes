import { useEffect, useMemo, useState } from 'react';
import { View, ScrollView, Pressable, TextInput, Image, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { Camera, X } from 'lucide-react-native';
import { Alert } from '@/lib/alert';
import { toast } from '@/components/ui/Toast';
import { goBack } from '@/lib/navigation';
import { Text } from '@/components/ui/Text';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/shared/DateInput';
import { CloseHeader } from '@/features/payments/PaymentPage';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { typography } from '@/theme/typography';
import { formatPeso, toAmountString } from '@/lib/money';
import { uploadImage } from '@/lib/upload';
import { useQuery } from '@/hooks/useApi';
import { listMembers } from '@/api/groups';
import type { PaymentMethod } from '@/api/contributions';
import { CATEGORIES, CATEGORY_LABEL, recordExpense, resubmitExpense, type ExpenseCategory } from '@/api/expenses';
import { useExpense, useExpenseSummary } from '@/features/expenses/expenses.hooks';
import { CATEGORY_ICON } from '@/features/expenses/categoryIcons';

const METHODS: { key: PaymentMethod; label: string }[] = [
  { key: 'cash', label: 'Cash' },
  { key: 'gcash', label: 'GCash' },
  { key: 'bank_transfer', label: 'Bank' },
  { key: 'other', label: 'Other' },
];

const input = { ...typography.body, backgroundColor: semantic.surfaceAlt, borderRadius: 12, paddingHorizontal: 14, height: 50, color: semantic.textPrimary };

function Label({ children, hint }: { children: string; hint?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 18, marginBottom: 7, marginLeft: 2 }}>
      <Text variant="overline" color="secondary">{children}</Text>
      {hint ? <Text variant="caption" color="muted">{hint}</Text> : null}
    </View>
  );
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The Treasurer records money the group spent — or fixes one the Organizer returned (?id=). */
export default function RecordExpense() {
  const { groupId, id } = useLocalSearchParams<{ groupId: string; id?: string }>();
  const router = useRouter();
  const editing = useExpense(groupId!, id);
  const summary = useExpenseSummary(groupId!);
  const roster = useQuery(() => listMembers(groupId!), [groupId]);

  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory | null>(null);
  const [description, setDescription] = useState('');
  const [payeeName, setPayeeName] = useState('');
  const [payeeMembershipId, setPayeeMembershipId] = useState<string | null>(null);
  const [spentOn, setSpentOn] = useState(todayIso());
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [reference, setReference] = useState('');
  const [proofUri, setProofUri] = useState<string | null>(null);
  const [existingProof, setExistingProof] = useState<{ path: string; url: string | null } | null>(null);
  const [noReceipt, setNoReceipt] = useState(false);
  const [noReceiptReason, setNoReceiptReason] = useState('');
  const [saving, setSaving] = useState(false);

  // Editing a returned expense: start from what was recorded.
  const x = editing.data;
  useEffect(() => {
    if (!x) return;
    setAmount(String(Number(x.amount)));
    setCategory(x.category);
    setDescription(x.description ?? '');
    setPayeeName(x.payee_name ?? '');
    setPayeeMembershipId(x.payee_membership_id);
    setSpentOn(x.spent_on);
    setMethod(x.payment_method);
    setReference(x.external_reference ?? '');
    setExistingProof(x.proof_url ? { path: x.proof_url, url: x.proof_signed_url } : null);
    setNoReceipt(!x.proof_url);
    setNoReceiptReason(x.no_receipt_reason ?? '');
  }, [x]);

  const amt = Number(toAmountString(amount) ?? 0);
  const spendable = summary.data?.spendable_cash != null ? Number(summary.data.spendable_cash) : null;
  const tooMuch = spendable != null && amt > spendable + 0.005;
  const members = useMemo(() => (roster.data ?? []).filter((m) => m.status === 'active'), [roster.data]);
  const payeeMember = members.find((m) => m.id === payeeMembershipId) ?? null;
  const hasReceipt = !!proofUri || !!existingProof;

  const problem = !(amt > 0) ? 'Enter the amount spent'
    : tooMuch ? `Only ${formatPeso(spendable ?? 0)} is available`
    : !category ? 'Pick a category'
    : category === 'other' && !description.trim() ? 'Say what it was for'
    : !hasReceipt && !(noReceipt && noReceiptReason.trim()) ? 'Attach the receipt, or say why there is none'
    : null;

  async function pickProof(fromCamera: boolean) {
    const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Permission needed', 'Allow access to attach the receipt.');
    const res = fromCamera
      ? await ImagePicker.launchCameraAsync({ quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (!res.canceled) { setProofUri(res.assets[0].uri); setNoReceipt(false); }
  }

  async function onSave() {
    if (problem || !category) return;
    setSaving(true);
    try {
      const proof_url = proofUri ? await uploadImage('proofs', proofUri, 'expense') : noReceipt ? null : existingProof?.path ?? null;
      const body = {
        amount: toAmountString(amount)!,
        category,
        description: description.trim() || undefined,
        payee_name: payeeMember ? undefined : payeeName.trim() || undefined,
        payee_membership_id: payeeMembershipId,
        spent_on: spentOn,
        payment_method: method,
        proof_url,
        no_receipt_reason: proof_url ? undefined : noReceiptReason.trim(),
        external_reference: reference.trim() || undefined,
      };
      const res = id ? await resubmitExpense(groupId!, id, body) : await recordExpense(groupId!, body);
      toast(res.message);
      goBack(router);
    } catch (e) {
      Alert.alert('Could not save', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  if (id && editing.loading && !x) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top']}>
        <CloseHeader onClose={() => goBack(router)} />
        <ActivityIndicator color={semantic.brand} style={{ marginTop: 40 }} />
      </SafeAreaView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={['top', 'bottom']}>
        <CloseHeader title={id ? 'Fix returned expense' : 'Record expense'} onClose={() => goBack(router)} />
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          {x?.return_reason ? (
            <View style={{ backgroundColor: intent.warning.soft, borderRadius: 14, padding: 12, marginBottom: 4 }}>
              <Text variant="label" style={{ fontSize: 12.5, color: intent.warning.text }}>Returned by {x.returner?.full_name ?? 'the Organizer'}</Text>
              <Text style={{ fontSize: 13, lineHeight: 18, color: semantic.textPrimary, marginTop: 2 }}>{x.return_reason}</Text>
            </View>
          ) : null}

          <Label hint={spendable != null ? `${formatPeso(spendable)} available` : undefined}>Amount spent</Label>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            placeholder="0.00"
            placeholderTextColor={semantic.textMuted}
            keyboardType="decimal-pad"
            style={[input, { fontSize: 20, fontFamily: 'Poppins_700Bold' }, tooMuch ? { borderWidth: 1.5, borderColor: intent.danger.base } : null]}
          />
          {tooMuch ? <Text variant="caption" style={{ color: intent.danger.text, marginTop: 4, marginLeft: 2 }}>More than the {formatPeso(spendable ?? 0)} the fund has.</Text> : null}

          <Label>Category</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {CATEGORIES.map((c) => {
              const Icon = CATEGORY_ICON[c];
              const active = category === c;
              return (
                <Pressable
                  key={c}
                  onPress={() => setCategory(c)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 9, paddingHorizontal: 11, borderRadius: 12, backgroundColor: active ? semantic.brandDark : semantic.surfaceAlt }}
                >
                  <Icon size={14} color={active ? '#fff' : semantic.textSecondary} />
                  <Text style={{ fontSize: 12.5, fontFamily: 'Poppins_600SemiBold', color: active ? '#fff' : semantic.textPrimary }}>{CATEGORY_LABEL[c]}</Text>
                </Pressable>
              );
            })}
          </View>

          <Label hint={category === 'other' ? 'required' : 'optional'}>What was it for</Label>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="e.g. Snacks for the December meeting"
            placeholderTextColor={semantic.textMuted}
            style={input}
          />

          <Label hint="optional">Paid to</Label>
          {payeeMember ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: semantic.surfaceAlt, borderRadius: 12, paddingHorizontal: 14, height: 50 }}>
              <Text style={{ flex: 1, fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }} numberOfLines={1}>
                {payeeMember.members?.full_name ?? 'Member'} · paid back
              </Text>
              <Pressable onPress={() => setPayeeMembershipId(null)} hitSlop={8}><X size={18} color={semantic.textSecondary} /></Pressable>
            </View>
          ) : (
            <TextInput
              value={payeeName}
              onChangeText={setPayeeName}
              placeholder="Store or person, e.g. Lucena Bakery"
              placeholderTextColor={semantic.textMuted}
              style={input}
            />
          )}
          {!payeeMember ? (
            <Pressable
              onPress={() => Alert.alert('Paying back a member?', 'Pick who paid out of their own pocket.', [
                ...members.slice(0, 12).map((m) => ({ text: `${m.members?.full_name ?? 'Member'}${m.role === 'owner' ? ' (Organizer)' : m.role === 'treasurer' ? ' (Treasurer)' : ''}`, onPress: () => setPayeeMembershipId(m.id) })),
                { text: 'Cancel', style: 'cancel' as const },
              ])}
              style={{ marginTop: 6, marginLeft: 2 }}
            >
              <Text variant="caption" style={{ color: semantic.brandDark, fontFamily: 'Poppins_600SemiBold' }}>Paying back a member instead?</Text>
            </Pressable>
          ) : payeeMember.role === 'owner' ? (
            <Text variant="caption" style={{ color: intent.info.text, marginTop: 6, marginLeft: 2, lineHeight: 16 }}>
              Paying the Organizer back: it posts when you save, with the receipt, and every member is told.
            </Text>
          ) : null}

          <View style={{ marginTop: 6 }}>
            <DateInput label="Date spent" value={spentOn} onChange={setSpentOn} />
          </View>

          <Label>Paid with</Label>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {METHODS.map((m) => (
              <Pressable key={m.key} onPress={() => setMethod(m.key)} style={{ flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 12, backgroundColor: method === m.key ? semantic.brandDark : semantic.surfaceAlt }}>
                <Text style={{ fontSize: 12.5, fontFamily: 'Poppins_600SemiBold', color: method === m.key ? '#fff' : semantic.textPrimary }}>{m.label}</Text>
              </Pressable>
            ))}
          </View>
          {method !== 'cash' ? (
            <TextInput
              value={reference}
              onChangeText={setReference}
              placeholder="Reference number (optional)"
              placeholderTextColor={semantic.textMuted}
              style={[input, { marginTop: 8 }]}
            />
          ) : null}

          <Label>Receipt</Label>
          {proofUri || existingProof?.url ? (
            <View style={[{ borderRadius: 16, overflow: 'hidden', backgroundColor: semantic.surfaceAlt }, shadowToken.soft]}>
              <Image source={{ uri: proofUri ?? existingProof!.url! }} style={{ width: '100%', height: 200 }} resizeMode="cover" />
              <Pressable onPress={() => { setProofUri(null); setExistingProof(null); }} style={{ position: 'absolute', top: 8, right: 8, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 14, padding: 5 }}>
                <X size={16} color="#fff" />
              </Pressable>
            </View>
          ) : noReceipt ? (
            <View style={{ gap: 6 }}>
              <TextInput
                value={noReceiptReason}
                onChangeText={setNoReceiptReason}
                placeholder="Why is there no receipt? e.g. tricycle fare"
                placeholderTextColor={semantic.textMuted}
                style={input}
              />
              <Pressable onPress={() => setNoReceipt(false)} style={{ marginLeft: 2 }}>
                <Text variant="caption" style={{ color: semantic.brandDark, fontFamily: 'Poppins_600SemiBold' }}>Attach a receipt instead</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable onPress={() => pickProof(true)} style={{ flex: 1, alignItems: 'center', gap: 6, paddingVertical: 18, borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: semantic.borderStrong }}>
                  <Camera size={22} color={semantic.brandDark} />
                  <Text variant="caption" style={{ fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>Take a photo</Text>
                </Pressable>
                <Pressable onPress={() => pickProof(false)} style={{ flex: 1, alignItems: 'center', gap: 6, paddingVertical: 18, borderRadius: 14, borderWidth: 2, borderStyle: 'dashed', borderColor: semantic.borderStrong }}>
                  <Camera size={22} color={semantic.textSecondary} />
                  <Text variant="caption" style={{ fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>From gallery</Text>
                </Pressable>
              </View>
              <Pressable onPress={() => setNoReceipt(true)} style={{ marginLeft: 2 }}>
                <Text variant="caption" style={{ color: semantic.brandDark, fontFamily: 'Poppins_600SemiBold' }}>No receipt?</Text>
              </Pressable>
            </View>
          )}
        </ScrollView>

        <View style={{ padding: 16, paddingTop: 10, borderTopWidth: 1, borderColor: semantic.border, gap: 6 }}>
          <Text variant="caption" color="secondary" style={{ textAlign: 'center' }}>
            {problem ?? (payeeMember?.role === 'owner' ? 'Posts to the ledger when you save' : 'Goes to the Organizer to approve')}
          </Text>
          <Button label={id ? 'Send back for approval' : 'Save expense'} onPress={onSave} loading={saving} disabled={!!problem || saving} />
        </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  );
}

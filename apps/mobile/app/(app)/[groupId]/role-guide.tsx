import { View, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check, X } from 'lucide-react-native';
import { Text } from '@/components/ui/Text';
import { BandHeader } from '@/components/shared/DashboardBand';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { useActiveGroup } from '@/context/GroupContext';
import type { GroupRole } from '@/constants/roles';

/**
 * What the signed-in person's role can and can't do in this group — the
 * two-officer rules (migration 0082) in plain words, so nobody wonders why a
 * button isn't there for their own money.
 */
const GUIDE: Record<GroupRole, { title: string; can: string[]; cant: string[] }> = {
  member: {
    title: 'Member',
    can: [
      'Pay your contributions and loan repayments — they count once the Treasurer approves them',
      'Request a loan for yourself or one of your heads',
      'See the group ledger, group expenses and your own records',
      'Tell the officers when cash recorded for you isn’t right',
    ],
    cant: [
      'Approve or release anything',
      'See other members’ proofs',
    ],
  },
  treasurer: {
    title: 'Treasurer',
    can: [
      'Check that each payment arrived, then approve or reject it',
      'Request a correction if an approved payment turns out wrong',
      'Record cash handed to you — it posts right away',
      'Release approved loans and withdrawals',
      'Decide the Organizer’s own loans, penalties, payments and corrections',
    ],
    cant: [
      'Decide members’ loans (the Organizer does)',
      'Approve your own payments (the Organizer does)',
      'Approve a correction you requested',
      'Change or delete anything already in the ledger',
    ],
  },
  owner: {
    title: 'Organizer',
    can: [
      'Decide loans and approve new members',
      'Approve the Treasurer’s own payments, corrections, expenses and the year-end distribution',
      'Set up cycles, penalties and the payment channel',
      'Appoint or remove the Treasurer',
    ],
    cant: [
      'Decide your own loan, penalty or correction (the Treasurer does)',
      'Release money — the Treasurer holds the cash',
      'Change or delete anything already in the ledger',
    ],
  },
};

function List({ items, good }: { items: string[]; good: boolean }) {
  const tone = good ? intent.success : intent.danger;
  return (
    <View style={[{ backgroundColor: semantic.card, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 4 }, shadowToken.soft]}>
      {items.map((t, i) => (
        <View key={t} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 11, borderBottomWidth: i < items.length - 1 ? 1 : 0, borderColor: semantic.border }}>
          <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: tone.soft, alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
            {good ? <Check size={12} color={tone.text} strokeWidth={3} /> : <X size={12} color={tone.text} strokeWidth={3} />}
          </View>
          <Text style={{ flex: 1, fontSize: 13.5, lineHeight: 19, color: semantic.textPrimary }}>{t}</Text>
        </View>
      ))}
    </View>
  );
}

export default function RoleGuide() {
  const { role } = useActiveGroup();
  const g = GUIDE[(role ?? 'member') as GroupRole];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: semantic.background }} edges={[]}>
      <BandHeader title={`As ${g.title === 'Organizer' ? 'an' : 'a'} ${g.title}`} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        <Text style={{ fontSize: 15, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginBottom: 9 }}>You can</Text>
        <List items={g.can} good />
        <Text style={{ fontSize: 15, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary, marginTop: 22, marginBottom: 9 }}>You can’t</Text>
        <List items={g.cant} good={false} />
        <Text variant="caption" color="secondary" style={{ marginTop: 14, lineHeight: 17, paddingHorizontal: 4 }}>
          A payment counts once an officer has checked it arrived. Money only goes out when one officer decides and the other releases it, and nobody approves their own.
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

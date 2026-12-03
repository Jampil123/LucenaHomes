/**
 * Everything waiting on the signed-in officer's sign-off (features/signoff),
 * oldest first: loans and withdrawals to release, corrections to approve. Tap
 * a row for the details and the step (app/(app)/[groupId]/verify/[key].tsx).
 * The officer's own records show locked at the bottom, with who they're
 * routed to.
 */
import { View, Pressable, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowUp, Undo2, Lock } from 'lucide-react-native';
import { Text } from '@/components/ui/Text';
import { semantic, intent, shadowToken } from '@/theme/colors';
import { formatPeso } from '@/lib/money';
import { whenLabel } from '@/features/auditlog/AuditTimeline';
import { useSignoffQueue, roleName, type SignoffItem } from '@/features/signoff/signoff';

// "Loan release, approved" — the verb for where the record is in its life.
const VERB: Record<SignoffItem['action'], string> = {
  release: 'approved',
  approve: 'requested',
};

const STEP_PILL: Record<SignoffItem['action'], string> = {
  release: 'Ready to release',
  approve: 'Waiting for your approval',
};

export type PillTone = 'good' | 'bad' | 'muted';

function Pill({ text, tone }: { text: string; tone: PillTone }) {
  const t = tone === 'good' ? intent.success : tone === 'bad' ? intent.danger : { soft: semantic.surfaceAlt, text: semantic.textSecondary };
  return (
    <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: t.soft, paddingVertical: 3, paddingHorizontal: 9, borderRadius: 20, marginTop: 6 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.text }} />
      <Text style={{ fontSize: 11, fontFamily: 'Poppins_600SemiBold', color: t.text }}>{text}</Text>
    </View>
  );
}

export function signoffIcon(i: SignoffItem) {
  if (i.kind === 'reversal') return { Icon: Undo2, tone: intent.warning };
  return { Icon: ArrowUp, tone: intent.danger };
}

export function signoffPill(i: SignoffItem): { text: string; tone: PillTone } {
  return { text: STEP_PILL[i.action], tone: 'muted' };
}

export const signoffSub = (i: SignoffItem) => `${i.label}, ${VERB[i.action]}`;

/** One queue row — icon tile, who, what, when, a status pill and the amount. Shared with the Organizer's Pending actions. */
export function QueueRow({ Icon, tone, tag, title, lines, pill, amount, last, compact, dense, onPress }: {
  Icon: any;
  tone: { soft: string; text: string };
  /** Small type label above the title, e.g. "Loan request". */
  tag?: string;
  title: string;
  lines: string[];
  pill?: { text: string; tone: PillTone } | null;
  amount?: string | null;
  last: boolean;
  /** Dashboard size: type, name, amount and time only — the details are one tap away. */
  compact?: boolean;
  /** Compact sizing (icon, padding) with the full details — so a full row lines up in a list of compact ones. */
  dense?: boolean;
  onPress: () => void;
}) {
  const shown = lines.filter(Boolean);
  const small = compact || dense;
  const icon = small ? 34 : 40;
  return (
    <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: small ? 10 : 14, paddingHorizontal: 14, borderBottomWidth: last ? 0 : 1, borderColor: semantic.border }}>
      <View style={{ width: icon, height: icon, borderRadius: small ? 10 : 12, backgroundColor: tone.soft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon size={small ? 16 : 18} color={tone.text} />
      </View>
      {compact ? (
        // The name gets the full width and wraps rather than truncating; amount and time sit underneath.
        <View style={{ flex: 1, minWidth: 0 }}>
          {tag ? <Text variant="overline" color="muted">{tag}</Text> : null}
          <Text style={{ fontSize: 13.5, lineHeight: 18, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>{title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 1 }}>
            {amount ? <Text style={{ fontSize: 12.5, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{amount}</Text> : null}
            {amount && shown.length ? <Text style={{ fontSize: 11.5, color: semantic.textMuted }}>·</Text> : null}
            {shown.length ? <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 11.5, lineHeight: 16, color: semantic.textSecondary }}>{shown[shown.length - 1]}</Text> : null}
          </View>
        </View>
      ) : (
        // The name gets the row's full width (the amount no longer sits beside it), so it stays on one line.
        <View style={{ flex: 1, minWidth: 0 }}>
          {tag ? <Text variant="overline" color="muted">{tag}</Text> : null}
          <Text style={{ fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>{title}</Text>
          {shown.map((l, idx) => (
            <View key={idx} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
              <Text numberOfLines={1} style={{ flex: 1, fontSize: 11.5, lineHeight: 16, color: semantic.textSecondary }}>{l}</Text>
              {idx === 0 && amount ? <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{amount}</Text> : null}
            </View>
          ))}
          {!shown.length && amount ? <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: semantic.textPrimary }}>{amount}</Text> : null}
          {pill ? <Pill text={pill.text} tone={pill.tone} /> : null}
        </View>
      )}
    </Pressable>
  );
}

/** The sign-off queue's row — also used as-is for sign-offs in the Organizer's Pending actions. */
export function SignoffRow({ i, last, dense, onPress }: { i: SignoffItem; last: boolean; dense?: boolean; onPress: () => void }) {
  const { Icon, tone } = signoffIcon(i);
  return (
    <QueueRow
      Icon={Icon}
      tone={tone}
      title={i.name}
      lines={[signoffSub(i), whenLabel(i.since)]}
      pill={signoffPill(i)}
      amount={i.amount !== null ? formatPeso(i.amount) : null}
      last={last}
      dense={dense}
      onPress={onPress}
    />
  );
}

function OwnRow({ i, last }: { i: SignoffItem; last: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14, paddingHorizontal: 14, borderTopWidth: 1, borderBottomWidth: last ? 0 : 1, borderColor: semantic.border }}>
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: semantic.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
        <Lock size={17} color={semantic.textSecondary} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontSize: 14, fontFamily: 'Poppins_600SemiBold', color: semantic.textPrimary }}>Your own {i.label.toLowerCase()}</Text>
        <Text style={{ fontSize: 11.5, lineHeight: 16, color: semantic.textSecondary }}>
          Routed to {i.holder ? `${i.holder} (${roleName(i.role)})` : `the ${roleName(i.role)}`}
        </Text>
      </View>
      {i.amount !== null ? <Text style={{ fontSize: 14, fontFamily: 'Poppins_700Bold', color: semantic.textSecondary }}>{formatPeso(i.amount)}</Text> : null}
    </View>
  );
}

export function VerificationQueue({ groupId }: { groupId: string }) {
  const router = useRouter();
  const queue = useSignoffQueue(groupId);
  const mine = queue.mine;
  const own = queue.own;
  const othersWaiting = queue.items.filter((i) => !i.mine && !i.own).length;

  const open = (i: SignoffItem) => router.push({ pathname: '/(app)/[groupId]/verify/[key]' as any, params: { groupId, key: i.key } });

  return (
    <>
      <View style={[{ backgroundColor: semantic.card, borderRadius: 20, marginTop: 14, overflow: 'hidden' }, shadowToken.soft]}>
        {queue.loading && queue.items.length === 0 ? (
          <ActivityIndicator color={semantic.brand} style={{ margin: 24 }} />
        ) : mine.length === 0 && own.length === 0 ? (
          <Text variant="body" color="muted" style={{ padding: 18, textAlign: 'center' }}>Nothing is waiting on you.</Text>
        ) : (
          <>
            {mine.map((i, idx) => <SignoffRow key={i.key} i={i} last={idx === mine.length - 1 && own.length === 0} onPress={() => open(i)} />)}
            {own.map((i, idx) => <OwnRow key={i.key} i={i} last={idx === own.length - 1} />)}
          </>
        )}
      </View>
      {othersWaiting > 0 ? (
        <Text variant="caption" color="secondary" style={{ marginTop: 10, paddingHorizontal: 4 }}>
          {othersWaiting} more waiting on other officers.
        </Text>
      ) : null}
    </>
  );
}

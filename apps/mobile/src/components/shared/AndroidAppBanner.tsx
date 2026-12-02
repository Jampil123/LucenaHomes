import { useState } from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Smartphone, X } from 'lucide-react-native';
import { Text } from '../ui/Text';
import { semantic } from '../../theme/colors';

// Web only: points Android visitors to the native app (push notifications, native camera).
// Hidden when EXPO_PUBLIC_ANDROID_APK_URL is not set. "Not now" hides it for DISMISS_DAYS on this browser.
const APK_URL = (process.env.EXPO_PUBLIC_ANDROID_APK_URL ?? '').trim();
const DISMISS_KEY = 'kp.androidAppBanner.dismissedAt';
const DISMISS_DAYS = 14;

function shouldShow(): boolean {
  if (Platform.OS !== 'web' || !APK_URL || typeof navigator === 'undefined') return false;
  if (!/Android/i.test(navigator.userAgent)) return false;
  try {
    const at = Number(window.localStorage.getItem(DISMISS_KEY) ?? 0);
    return Date.now() - at > DISMISS_DAYS * 24 * 60 * 60 * 1000;
  } catch {
    return true;
  }
}

export function AndroidAppBanner() {
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(shouldShow);
  if (!visible) return null;

  const dismiss = () => {
    try { window.localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
    setVisible(false);
  };

  return (
    <View
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingTop: insets.top + 10, paddingBottom: 10, paddingHorizontal: 16,
        backgroundColor: semantic.dashCard,
      }}
    >
      <Smartphone size={22} color={semantic.textOnBrand} />
      <View style={{ flex: 1 }}>
        <Text variant="label" color="onBrand">Get the KapitPondo Android app</Text>
        <Text variant="caption" color="onBrand" style={{ opacity: 0.8 }}>Notifications and a smoother camera for proofs and IDs</Text>
      </View>
      <Pressable
        onPress={() => Linking.openURL(APK_URL)}
        accessibilityRole="link"
        style={{ backgroundColor: semantic.textOnBrand, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 14 }}
      >
        <Text variant="label" style={{ color: semantic.dashCard }}>Download</Text>
      </Pressable>
      <Pressable onPress={dismiss} accessibilityRole="button" accessibilityLabel="Not now" hitSlop={10}>
        <X size={20} color={semantic.textOnBrand} />
      </Pressable>
    </View>
  );
}

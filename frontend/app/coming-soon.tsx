/**
 * "We're building this" — where a tester lands when they tap a feature that
 * is not ready yet (see src/comingSoon/catalog.ts). Better than a blank,
 * half-built or erroring screen during testing.
 *
 * Route: /coming-soon?feature=<key>. An unknown key still shows the screen,
 * with a generic title.
 */
import { View, Text, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { AppHeader, Screen, Button } from '@/src/ui/kit';
import { theme } from '@/src/theme';
import { FONT_SCALE_CAP } from '@/src/ui/sizeClass';
import { BuildingAnimation } from '@/src/comingSoon/BuildingAnimation';
import { findComingSoon } from '@/src/comingSoon/catalog';

const c = theme.colors;

export default function ComingSoonScreen() {
  const router = useRouter();
  const { feature } = useLocalSearchParams<{ feature?: string }>();
  const f = findComingSoon(typeof feature === 'string' ? feature : undefined);
  const name = f?.name ?? 'This feature';

  const goHome = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(tabs)/home' as any);
  };

  return (
    <Screen
      testID="coming-soon-screen"
      header={<AppHeader title={name} onBack={goHome} />}
      footer={
        <View style={s.sheet} accessibilityRole="summary" testID="coming-soon-sheet">
          <View style={s.stripes}>
            {Array.from({ length: 14 }).map((_, i) => (
              <View key={i} style={[s.stripe, { backgroundColor: i % 2 ? c.navy : c.gold }]} />
            ))}
          </View>
          <Text style={s.sheetTitle} maxFontSizeMultiplier={FONT_SCALE_CAP.chrome} accessibilityRole="header">We're building this</Text>
          <Text style={s.sheetBody} maxFontSizeMultiplier={FONT_SCALE_CAP.body}>
            This part of DHARA isn't ready yet. Our team is putting it together and it will arrive in a later update. Thank you for testing!
          </Text>
          <Button label="Back to Home" full testID="coming-soon-back" onPress={goHome} />
        </View>
      }
    >
      <View style={s.body}>
        <BuildingAnimation />
        <Text style={s.feat} maxFontSizeMultiplier={FONT_SCALE_CAP.chrome}>{name}</Text>
        {!!f?.hi && <Text style={s.hi} maxFontSizeMultiplier={FONT_SCALE_CAP.body}>{f.hi}</Text>}
        {!!f?.what && <Text style={s.what} maxFontSizeMultiplier={FONT_SCALE_CAP.body}>{f.what}</Text>}
      </View>
    </Screen>
  );
}

const s = StyleSheet.create({
  body: { alignItems: 'center', paddingTop: 12, paddingBottom: 8 },
  feat: { marginTop: 10, fontSize: 22, fontWeight: '700', color: c.ink, textAlign: 'center' },
  hi: { marginTop: 4, fontSize: 14, fontWeight: '600', color: c.goldText, textAlign: 'center' },
  what: { marginTop: 10, fontSize: 15, lineHeight: 22, color: c.muted, textAlign: 'center', maxWidth: 340 },
  sheet: { paddingTop: 16 },
  stripes: { flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', marginBottom: 14 },
  stripe: { flex: 1 },
  sheetTitle: { fontSize: 19, fontWeight: '700', color: c.ink, marginBottom: 6 },
  sheetBody: { fontSize: 15, lineHeight: 22, color: c.muted, marginBottom: 14 },
});

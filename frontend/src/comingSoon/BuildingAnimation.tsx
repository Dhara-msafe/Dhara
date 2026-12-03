/**
 * The little construction scene on the "We're building this" screen:
 * a crane swinging a gold brick, a wall of bricks stacking up, two turning
 * gears and a hard-hat helper tapping away with a wrench.
 *
 * Built from plain Views + Animated (no SVG or Lottie dependency), driven by
 * ONE looping value on the native driver. With the OS "reduce motion"
 * setting on, the scene is drawn once, finished and still.
 */
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/src/theme';

const c = theme.colors;
const NAVY = c.navy;
const GOLD = c.gold;
const HAT = '#F6CF62';
const GROUND = '#EFE6D2';
const LOOP_MS = 4800;

const BRICKS = [
  { x: 86, y: 136 }, { x: 112, y: 136 }, { x: 138, y: 136 },
  { x: 99, y: 124 }, { x: 125, y: 124 }, { x: 112, y: 112 },
];

export function BuildingAnimation({ testID = 'building-animation' }: { testID?: string }) {
  const t = useRef(new Animated.Value(0)).current;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (alive) setReduceMotion(!!v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (v: boolean) => setReduceMotion(!!v));
    return () => { alive = false; sub?.remove?.(); };
  }, []);

  useEffect(() => {
    if (reduceMotion) { t.stopAnimation(); t.setValue(0.5); return undefined; }
    t.setValue(0);
    const loop = Animated.loop(Animated.timing(t, {
      toValue: 1, duration: LOOP_MS, easing: Easing.linear, useNativeDriver: true,
    }));
    loop.start();
    return () => loop.stop();
  }, [reduceMotion, t]);

  const wave = (a: number | string, b: number | string, cycles: number) => {
    const inputRange: number[] = [];
    const outputRange: (number | string)[] = [];
    for (let i = 0; i <= cycles * 2; i++) { inputRange.push(i / (cycles * 2)); outputRange.push(i % 2 === 0 ? a : b); }
    return t.interpolate({ inputRange, outputRange: outputRange as any });
  };

  const trolleyX = wave(0, 46, 1);
  const swing = wave('-7deg', '7deg', 2);
  const bob = wave(0, -3, 3);
  const armTap = wave('0deg', '-22deg', 6);
  const gear = t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const gearBack = t.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '-540deg'] });
  const blink = t.interpolate({ inputRange: [0, 0.9, 0.93, 0.96, 1], outputRange: [1, 1, 0.1, 1, 1] });
  const spark = (offset: number) => t.interpolate({
    inputRange: [0, offset, offset + 0.12, offset + 0.24, 1],
    outputRange: [0, 0, 1, 0, 0],
  });

  return (
    <View style={s.scene} testID={testID} accessible={false} importantForAccessibility="no-hide-descendants">
      <View style={s.ground} />

      {/* gears */}
      <Animated.View style={[s.abs, { left: 196, top: 6, transform: [{ rotate: gear }] }]}>
        <Ionicons name="settings" size={30} color={NAVY} />
      </Animated.View>
      <Animated.View style={[s.abs, { left: 214, top: 36, transform: [{ rotate: gearBack }] }]}>
        <Ionicons name="settings" size={20} color={GOLD} />
      </Animated.View>

      {/* crane */}
      <View style={[s.abs, { left: 34, top: 20, width: 7, height: 140, backgroundColor: NAVY }]} />
      <View style={[s.abs, { left: 26, top: 156, width: 23, height: 5, borderRadius: 2, backgroundColor: NAVY }]} />
      <View style={[s.abs, { left: 18, top: 18, width: 150, height: 6, borderRadius: 2, backgroundColor: NAVY }]} />
      <View style={[s.abs, { left: 20, top: 24, width: 12, height: 12, backgroundColor: GOLD }]} />
      <Animated.View style={[s.abs, { left: 76, top: 23, transform: [{ translateX: trolleyX }] }]}>
        <View style={{ width: 14, height: 6, borderRadius: 2, backgroundColor: GOLD }} />
        {/* The hook swings from the trolley: the box is twice the cable's
            length so that rotating it about its centre pivots at the top. */}
        <Animated.View style={[s.swingBox, { transform: [{ rotate: swing }] }]}>
          <View style={s.cable} />
          <View style={s.hook} />
          <View style={s.hookBrick} />
        </Animated.View>
      </Animated.View>

      {/* wall going up */}
      <View style={[s.abs, { left: 84, top: 147, width: 80, height: 6, borderRadius: 2, backgroundColor: '#D9CDB2' }]} />
      {BRICKS.map((b, i) => {
        const start = 0.02 + i * 0.09;
        return (
          <Animated.View
            key={i}
            style={[s.brick, {
              left: b.x, top: b.y, backgroundColor: i % 2 ? '#16395F' : NAVY,
              opacity: t.interpolate({ inputRange: [0, start, start + 0.06, 0.9, 1], outputRange: [0, 0, 1, 1, 0] }),
              transform: [{ translateY: t.interpolate({ inputRange: [0, start, start + 0.06, 1], outputRange: [-14, -14, 0, 0] }) }],
            }]}
          />
        );
      })}

      {/* helper */}
      <Animated.View style={[s.abs, { left: 166, top: 92, transform: [{ translateY: bob }] }]}>
        <Animated.View style={[s.arm, { transform: [{ rotate: armTap }] }]}>
          <View style={s.armStick} />
          <Ionicons name="construct" size={16} color={NAVY} style={{ position: 'absolute', left: -12, top: -10 }} />
        </Animated.View>
        <View style={s.body}>
          <Animated.View style={[s.eye, { left: 14, transform: [{ scaleY: blink }] }]} />
          <Animated.View style={[s.eye, { left: 28, transform: [{ scaleY: blink }] }]} />
          <View style={[s.cheek, { left: 7 }]} />
          <View style={[s.cheek, { left: 35 }]} />
          <View style={s.smile} />
        </View>
        <View style={s.hat} />
        <View style={s.hatBrim} />
        <View style={[s.foot, { left: 12 }]} />
        <View style={[s.foot, { left: 27 }]} />
      </Animated.View>

      {/* sparkles */}
      <Animated.View style={[s.abs, { left: 146, top: 90, opacity: spark(0.1) }]}><Ionicons name="sparkles" size={12} color={GOLD} /></Animated.View>
      <Animated.View style={[s.abs, { left: 64, top: 96, opacity: spark(0.45) }]}><Ionicons name="sparkles" size={10} color={GOLD} /></Animated.View>
      <Animated.View style={[s.abs, { left: 124, top: 80, opacity: spark(0.72) }]}><Ionicons name="sparkles" size={9} color={GOLD} /></Animated.View>
    </View>
  );
}

const CABLE = 46;
const s = StyleSheet.create({
  scene: { width: 240, height: 172, alignSelf: 'center' },
  abs: { position: 'absolute' },
  ground: { position: 'absolute', left: 10, top: 156, width: 220, height: 14, borderRadius: 7, backgroundColor: GROUND },
  swingBox: { position: 'absolute', left: -6, top: 6 - (CABLE + 16), width: 26, height: 2 * (CABLE + 16), alignItems: 'center' },
  cable: { marginTop: CABLE + 16, width: 2, height: CABLE, backgroundColor: NAVY },
  hook: { width: 8, height: 4, backgroundColor: NAVY, borderBottomLeftRadius: 2, borderBottomRightRadius: 2 },
  hookBrick: { width: 26, height: 11, borderRadius: 2, backgroundColor: GOLD, borderWidth: 1, borderColor: '#C4902D' },
  brick: { position: 'absolute', width: 24, height: 11, borderRadius: 2 },
  body: { position: 'absolute', left: 0, top: 18, width: 46, height: 46, borderRadius: 23, backgroundColor: GOLD },
  eye: { position: 'absolute', top: 18, width: 5, height: 7, borderRadius: 3, backgroundColor: NAVY },
  cheek: { position: 'absolute', top: 27, width: 6, height: 6, borderRadius: 3, backgroundColor: '#F2A07B', opacity: 0.6 },
  smile: { position: 'absolute', left: 17, top: 28, width: 12, height: 6, borderBottomLeftRadius: 6, borderBottomRightRadius: 6, borderWidth: 2, borderTopWidth: 0, borderColor: NAVY },
  hat: { position: 'absolute', left: -1, top: 6, width: 48, height: 22, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: HAT },
  hatBrim: { position: 'absolute', left: -5, top: 26, width: 56, height: 5, borderRadius: 3, backgroundColor: NAVY },
  foot: { position: 'absolute', top: 62, width: 7, height: 8, borderRadius: 3, backgroundColor: '#C4902D' },
  arm: { position: 'absolute', left: -14, top: 34, width: 16, height: 6 },
  armStick: { width: 16, height: 6, borderRadius: 3, backgroundColor: GOLD },
});

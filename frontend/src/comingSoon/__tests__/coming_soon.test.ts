/**
 * Coming soon on Home + the "We're building this" screen.
 *
 * Run: node --experimental-strip-types --import ./src/voice/core/__tests__/ts-resolve.mjs \
 *        --test src/comingSoon/__tests__/coming_soon.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  COMING_SOON_FEATURES, comingSoonFeatures, isComingSoon, findComingSoon, type LiveSwitches,
} from '../catalog';

const ALL_OFF: LiveSwitches = { familySend: false, voice: false, lawyer: false, pro: false, campus: false, liveMap: false };
const ALL_ON: LiveSwitches = { familySend: true, voice: true, lawyer: true, pro: true, campus: true, liveMap: true };
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8');

test('with every switch off, all ten features are listed, Consumer and Family first', () => {
  const keys = comingSoonFeatures(ALL_OFF).map((f) => f.key);
  assert.equal(keys.length, 10);
  assert.deepEqual(keys.slice(0, 2), ['consumer', 'family']);
});

test('a feature leaves Coming soon by itself when its switch turns on', () => {
  assert.equal(isComingSoon('family', ALL_OFF), true);
  assert.equal(isComingSoon('family', { ...ALL_OFF, familySend: true }), false);
  const keys = comingSoonFeatures(ALL_ON).map((f) => f.key);
  // Only the features with no switch at all stay.
  assert.deepEqual(keys, ['consumer', 'land', 'rti', 'savefiles']);
});

test('every feature has a name, Hindi label, one-line description and icon', () => {
  const keys = new Set<string>();
  for (const f of COMING_SOON_FEATURES) {
    assert.ok(f.name && f.hi && f.what && f.icon, f.key);
    assert.ok(!keys.has(f.key), `duplicate ${f.key}`);
    keys.add(f.key);
  }
  assert.equal(findComingSoon('lawyer')?.name, 'Lawyer mode');
  assert.equal(findComingSoon('nope'), undefined);
  assert.equal(findComingSoon(undefined), undefined);
});

test('switches are read by their literal names (Expo inlining)', () => {
  const src = read('src/comingSoon/catalog.ts');
  for (const name of [
    'EXPO_PUBLIC_COMING_SOON_V1', 'EXPO_PUBLIC_FAMILY_JOURNEY_SEND_V1', 'EXPO_PUBLIC_VOICE_COMPANION_ENABLED',
    'EXPO_PUBLIC_ADVOCATE_MODE_V2', 'EXPO_PUBLIC_PRO_UPGRADE_ENABLED', 'EXPO_PUBLIC_CAMPUS_LAYER', 'EXPO_PUBLIC_UI_V22_JOURNEY',
  ]) assert.match(src, new RegExp(`process\\.env\\.${name} === 'true'`), name);
});

test('Home: Consumer and Family Journey leave Help journeys only under the switch', () => {
  const src = read('app/(tabs)/home.tsx');
  assert.match(src, /\.\.\.\(CONSUMER_SOON \? \[\] : \[\{ key: 'j\.consumer'/);
  assert.match(src, /familyJourneyEnabled && !FAMILY_SOON/);
  assert.match(src, /testID="home-coming-soon"/);
  assert.match(src, /pathname: '\/coming-soon', params: \{ feature: f\.key \}/);
  assert.match(src, /const COMING_SOON = COMING_SOON_ENABLED \? comingSoonFeatures\(LIVE_SWITCHES\) : \[\]/);
});

test('building screen: back to Home, the message, and reduce-motion respected', () => {
  const screen = read('app/coming-soon.tsx');
  assert.match(screen, /We're building this/);
  assert.match(screen, /Back to Home/);
  assert.match(screen, /router\.canGoBack\(\)/);
  const anim = read('src/comingSoon/BuildingAnimation.tsx');
  assert.match(anim, /isReduceMotionEnabled/);
  assert.match(anim, /useNativeDriver: true/);
});

test('the switch is on in the three test builds and not in production', () => {
  const eas = JSON.parse(read('eas.json')).build;
  for (const p of ['development', 'internal_qa', 'closed_testing']) assert.equal(eas[p].env.EXPO_PUBLIC_COMING_SOON_V1, 'true', p);
  assert.equal(eas.production.env?.EXPO_PUBLIC_COMING_SOON_V1, undefined);
});

/**
 * HO-15 — v3 live-tracking map (EXPO_PUBLIC_UI_V22_JOURNEY), feature #68/#65.
 *
 * Two kinds of check:
 *  1. Pure-function tests on src/women/journeyMapV3.ts (route split, calm
 *     camera rule, arrival zone, pulse).
 *  2. Source pins on ActiveJourneyMap.tsx / .web.tsx / uiV22Flags.ts:
 *     - flag defaults OFF and flag-off renders the legacy map unchanged
 *     - gold marker, not Google blue, when on
 *     - fitToCoordinates runs once, not per fix
 *     - reduce-motion disables the pulse
 *     - no new location source (no expo-location, showsUserLocation false)
 *
 * Run:
 *  node --experimental-strip-types --import ./src/voice/core/__tests__/ts-resolve.mjs \
 *    --test src/women/__tests__/ho15_journey_map_v3.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  splitRouteAtClosest, closestPolylineIndex, shouldRecenter,
  isInsideArrivalZone, pulseScale,
  PAN_PAUSE_MS, PERIODIC_RECENTER_MS, PULSE_AMPLITUDE,
} from '../journeyMapV3';

const nativeSrc = readFileSync('src/women/ActiveJourneyMap.tsx', 'utf8');
const webSrc = readFileSync('src/women/ActiveJourneyMap.web.tsx', 'utf8');
const flagsSrc = readFileSync('src/uiV22Flags.ts', 'utf8');

// ─── Flag wiring ──────────────────────────────────────────────────────────

test('flag exists, only the exact string "true" turns it on (default OFF)', () => {
  assert.match(flagsSrc,
    /export const UI_V22_JOURNEY = process\.env\.EXPO_PUBLIC_UI_V22_JOURNEY === 'true';/);
});

test('flag OFF renders the legacy map; the legacy block is unchanged', () => {
  // The export branches on the flag, old map on the false side.
  assert.match(nativeSrc,
    /UI_V22_JOURNEY \? <JourneyMapV3 \{\.\.\.props\} \/> : <LegacyActiveJourneyMap \{\.\.\.props\} \/>/);
  // Legacy visuals exactly as before the change: blue dot colours, flat navy
  // radius, per-change fitToCoordinates effect with its original deps.
  assert.match(nativeSrc, /backgroundColor: '#1E5BD0', borderWidth: 2, borderColor: '#fff'/);
  assert.match(nativeSrc, /backgroundColor: 'rgba\(29,78,216,0\.25\)'/);
  assert.match(nativeSrc, /fillColor="rgba\(26,63,116,0\.12\)"/);
  assert.match(nativeSrc, /strokeColor="rgba\(26,63,116,0\.55\)"/);
  assert.match(nativeSrc,
    /\}, \[hasCurrent, currentLat, currentLng, destLat, destLng\]\);/,
    'legacy fit effect keeps its original dependency list');
});

// ─── Colour roles ─────────────────────────────────────────────────────────

test('v3 "you" marker is DHARA gold with white casing — not Google blue', () => {
  // Gold dot style: theme gold + thick white border.
  assert.match(nativeSrc, /goldDot: \{[\s\S]*?backgroundColor: c\.gold,[\s\S]*?borderWidth: 3\.5, borderColor: '#fff',/);
  assert.match(nativeSrc, /halo: \{[\s\S]*?rgba\(232,185,86,0\.28\)/);
  // The v3 marker view uses the gold styles, not the legacy blue ones.
  assert.match(nativeSrc, /<View style=\{v3Styles\.halo\}>\s*<View style=\{v3Styles\.goldDot\} \/>/);
  // Theme gold is #E8B956; Google's blue dot is #4285F4 — different colours.
  const themeSrc = readFileSync('src/theme.ts', 'utf8');
  assert.match(themeSrc, /gold: '#E8B956'/);
  assert.notEqual('#E8B956'.toLowerCase(), '#4285F4'.toLowerCase());
  // Web dot goes gold under the flag too.
  assert.match(webSrc, /fillColor: UI_V22_JOURNEY \? '#E8B956' : '#1E5BD0'/);
});

test('red stays destination-pin only; green only for the inside-zone ring', () => {
  const v3Block = nativeSrc.slice(nativeSrc.indexOf('function JourneyMapV3'), nativeSrc.indexOf('export function ActiveJourneyMap'));
  // Destination pin keeps emergencyRed; no other red in the v3 block.
  assert.match(v3Block, /pinColor=\{c\.emergencyRed\}/);
  assert.equal((v3Block.match(/emergencyRed/g) ?? []).length, 1);
  // Green (success #087951) appears only via the insideZone ring colours.
  assert.match(nativeSrc, /ringFillInside: 'rgba\(8,121,81,0\.14\)'/);
  assert.match(nativeSrc, /insideZone \? V3\.ringFillInside : V3\.ringFill/);
});

// ─── Calm camera ──────────────────────────────────────────────────────────

test('v3 fits once (didFitRef), then only animateCamera recentres — no fit per fix', () => {
  const v3Block = nativeSrc.slice(nativeSrc.indexOf('function JourneyMapV3'), nativeSrc.indexOf('export function ActiveJourneyMap'));
  assert.equal((v3Block.match(/fitToCoordinates/g) ?? []).length, 1, 'exactly one fitToCoordinates call in v3');
  assert.match(v3Block, /if \(!didFitRef\.current\) \{\s*didFitRef\.current = true;/);
  assert.match(v3Block, /animateCamera\(/);
  // Recentre path passes through the pure shouldRecenter rule.
  assert.match(v3Block, /shouldRecenter\(\{/);
  // User pans pause follow; span tracked from region changes.
  assert.match(v3Block, /onPanDrag=\{\(\) => \{ userPannedAtRef\.current = Date\.now\(\); \}\}/);
  assert.match(v3Block, /onRegionChangeComplete/);
});

test('shouldRecenter: pan pauses 15 s; edge or 30 s recentres; never per tick', () => {
  const base = { nowMs: 100_000, lastCenterAtMs: 95_000, userPannedAtMs: null, distFromCenterMeters: 50, visibleSpanMeters: 1000 };
  // Small move, recently centred, no pan: stay put (this is the per-tick case).
  assert.equal(shouldRecenter(base), false);
  // Near the edge: recentre (70% of half-span = 350 m).
  assert.equal(shouldRecenter({ ...base, distFromCenterMeters: 400 }), true);
  // 30 s elapsed: recentre even if the dot barely moved.
  assert.equal(shouldRecenter({ ...base, lastCenterAtMs: 100_000 - PERIODIC_RECENTER_MS }), true);
  // User panned 5 s ago: never, even at the edge or past 30 s.
  assert.equal(shouldRecenter({ ...base, distFromCenterMeters: 400, userPannedAtMs: 96_000 }), false);
  assert.equal(shouldRecenter({ ...base, lastCenterAtMs: 0, userPannedAtMs: 96_000 }), false);
  // Pan pause over (15 s): follows again.
  assert.equal(shouldRecenter({ ...base, distFromCenterMeters: 400, userPannedAtMs: 100_000 - PAN_PAUSE_MS }), true);
  // Never centred yet: centre.
  assert.equal(shouldRecenter({ ...base, lastCenterAtMs: null }), true);
});

// ─── Smooth marker ────────────────────────────────────────────────────────

test('marker animates between fixes on Android and stops re-rasterising', () => {
  const v3Block = nativeSrc.slice(nativeSrc.indexOf('function JourneyMapV3'), nativeSrc.indexOf('export function ActiveJourneyMap'));
  assert.match(v3Block, /animateMarkerToCoordinate\(next, MARKER_ANIM_MS\)/);
  assert.match(v3Block, /tracksViewChanges=\{trackChanges\}/);
  assert.match(v3Block, /setTrackChanges\(false\)/);
});

// ─── Route split ──────────────────────────────────────────────────────────

test('splitRouteAtClosest: travelled/remaining split at the closest vertex, joined', () => {
  const route: [number, number][] = [[12.0, 77.0], [12.01, 77.0], [12.02, 77.0], [12.03, 77.0]];
  // Fix nearest the third vertex.
  const { travelled, remaining } = splitRouteAtClosest(route, 12.0201, 77.0);
  assert.deepEqual(travelled, [[12.0, 77.0], [12.01, 77.0], [12.02, 77.0]]);
  assert.deepEqual(remaining, [[12.02, 77.0], [12.03, 77.0]]);
  // Shared vertex so the two lines meet.
  assert.deepEqual(travelled[travelled.length - 1], remaining[0]);
  // At the start: nothing travelled.
  assert.deepEqual(splitRouteAtClosest(route, 12.0, 77.0).travelled, []);
  // At the end: everything travelled.
  assert.deepEqual(splitRouteAtClosest(route, 12.03, 77.0).remaining, []);
  // No fix: whole route remaining (old single-colour behaviour).
  assert.deepEqual(splitRouteAtClosest(route, null, null), { travelled: [], remaining: route });
  assert.equal(closestPolylineIndex(null, 12, 77), -1);
  assert.equal(closestPolylineIndex(route, NaN, 77), -1);
});

test('v3 draws travelled grey and remaining navy (native and web)', () => {
  assert.match(nativeSrc, /routeTravelled: '#B6BDC9'/);
  assert.match(nativeSrc, /strokeColor=\{V3\.routeTravelled\}/);
  assert.match(nativeSrc, /testID="active-journey-map-route"[\s\S]*?strokeColor=\{c\.navy\}/);
  assert.match(webSrc, /ROUTE_TRAVELLED_OPTIONS/);
});

// ─── Arrival ring ─────────────────────────────────────────────────────────

test('ring: gold dashed; green only inside the zone; pulse respects reduce-motion', () => {
  const v3Block = nativeSrc.slice(nativeSrc.indexOf('function JourneyMapV3'), nativeSrc.indexOf('export function ActiveJourneyMap'));
  assert.match(v3Block, /lineDashPattern=\{\[12, 8\]\}/);
  assert.match(v3Block, /radius=\{radiusMeters \* ringScale\}/);
  // Reduce-motion: pulse interval never starts, scale pinned to 1.
  assert.match(v3Block, /if \(reduceMotion \|\| !isValidRadius\(radiusMeters\)\) \{ setRingScale\(1\); return undefined; \}/);
  assert.match(v3Block, /AccessibilityInfo\.isReduceMotionEnabled\(\)/);
  // Pulse math: gentle (±6%) around 1.
  assert.equal(PULSE_AMPLITUDE, 0.06);
  for (const t of [0, 300, 750, 1500, 2250, 2999]) {
    const s = pulseScale(t);
    assert.ok(s >= 1 - PULSE_AMPLITUDE - 1e-9 && s <= 1 + PULSE_AMPLITUDE + 1e-9);
  }
  // Inside-zone math.
  assert.equal(isInsideArrivalZone(12.0, 77.0, 12.0, 77.0, 100), true);
  assert.equal(isInsideArrivalZone(12.01, 77.0, 12.0, 77.0, 100), false); // ~1.1 km away
  assert.equal(isInsideArrivalZone(null, null, 12.0, 77.0, 100), false);
  assert.equal(isInsideArrivalZone(12.0, 77.0, 12.0, 77.0, 0), false);
});

// ─── No new location source, no wording changes ───────────────────────────

test('single location source kept: no expo-location, showsUserLocation stays false', () => {
  assert.doesNotMatch(nativeSrc, /from 'expo-location'|require\(['"]expo-location/);
  assert.doesNotMatch(nativeSrc, /showsUserLocation=\{true\}|showsUserLocation\s*$/m);
  assert.equal((nativeSrc.match(/showsUserLocation=\{false\}/g) ?? []).length, 2, 'both legacy and v3 keep it false');
  const helperSrc = readFileSync('src/women/journeyMapV3.ts', 'utf8');
  assert.doesNotMatch(helperSrc, /expo-location|fetch|AsyncStorage|watchPosition/);
});

test('no wording changes: same titles and accessibility label in v3', () => {
  const v3Block = nativeSrc.slice(nativeSrc.indexOf('function JourneyMapV3'), nativeSrc.indexOf('export function ActiveJourneyMap'));
  assert.match(v3Block, /title="You"/);
  assert.match(v3Block, /title="Destination"/);
  assert.match(v3Block, /accessibilityLabel="Live journey map showing your position, destination, and route"/);
});

// ─── Render smoke: the three call sites still use the same component/props ─

test('index.tsx call sites unchanged (same props, no new wiring needed)', () => {
  const idx = readFileSync('app/women/head-out/index.tsx', 'utf8');
  assert.equal((idx.match(/<ActiveJourneyMap/g) ?? []).length, 3);
  assert.doesNotMatch(idx, /UI_V22_JOURNEY/, 'flag lives inside the component, not the screen');
});

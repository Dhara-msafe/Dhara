/**
 * ActiveJourneyMap — native (iOS/Android) implementation.
 *
 * Read-only live map for an IN-PROGRESS Head Out journey: current position,
 * destination pin, the planned route line, and the arrival-radius circle.
 *
 * Deliberately a SEPARATE component from DestinationMapPicker, not a mode
 * flag on it — DestinationMapPicker's whole privacy contract is "never shows
 * or requests device location" (used during destination *picking*, before a
 * journey exists). Here the opposite is true and intended: the user has
 * already started a live safety journey and showing their own position is
 * the entire point. Reusing one component for both would make that contract
 * a runtime flag instead of a file-level guarantee.
 *
 * currentLat/currentLng come from the ALREADY-RUNNING useJourneyGPS hook
 * (single source of truth) — this component never calls expo-location
 * itself and never sets showsUserLocation, so no second, redundant location
 * subscription or permission prompt is created.
 *
 * HO-15 (EXPO_PUBLIC_UI_V22_JOURNEY, default off): JourneyMapV3 below is the
 * polished live-tracking look — gold "you" dot, smooth marker motion, calm
 * camera, breathing arrival ring, travelled/remaining route split. Flag off
 * renders LegacyActiveJourneyMap, which is the old map unchanged.
 *
 * Metro platform-extension resolution:
 *  iOS/Android → this file
 *  Web         → ActiveJourneyMap.web.tsx (Google Maps JavaScript API)
 */
import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';
import MapView, { Circle, Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import type { Region } from 'react-native-maps';
import { theme } from '@/src/theme';
import { isValidCoord, isValidRadius, haversineMeters } from '@/src/utils/mapValidation';
import { UI_V22_JOURNEY } from '@/src/uiV22Flags';
import {
  MARKER_ANIM_MS, PULSE_TICK_MS,
  splitRouteAtClosest, shouldRecenter, isInsideArrivalZone, pulseScale,
} from '@/src/women/journeyMapV3';

const c = theme.colors;
const DELTA = 0.012;

export interface Props {
  currentLat: number | null;
  currentLng: number | null;
  destLat: number;
  destLng: number;
  radiusMeters: number;
  /** [[lat, lng], ...] from GET /api/geo/directions — a straight 2-point line
   * when the backend fell back to its approximate estimate, a real
   * road-following path otherwise. Null/empty while the first fetch is in flight. */
  routePolyline: [number, number][] | null;
  mapHeight?: number;
  testID?: string;
}

/** Flag off (default): the old map, unchanged. */
function LegacyActiveJourneyMap({
  currentLat, currentLng, destLat, destLng, radiusMeters, routePolyline,
  mapHeight = 260, testID,
}: Props) {
  const mapRef = useRef<any>(null);
  const hasCurrent = isValidCoord(currentLat, currentLng);

  // Fit both points in view whenever either moves meaningfully — re-running
  // on every GPS tick would feel jumpy, so this only reacts to the two
  // specific coordinate pairs, not a continuous stream of micro-updates.
  useEffect(() => {
    if (!hasCurrent || !mapRef.current) return;
    mapRef.current.fitToCoordinates(
      [{ latitude: currentLat!, longitude: currentLng! }, { latitude: destLat, longitude: destLng }],
      { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true },
    );
  }, [hasCurrent, currentLat, currentLng, destLat, destLng]);

  const initialRegion: Region = {
    latitude: hasCurrent ? currentLat! : destLat,
    longitude: hasCurrent ? currentLng! : destLng,
    latitudeDelta: DELTA,
    longitudeDelta: DELTA,
  };

  return (
    <View style={styles.wrap} testID={testID ?? 'active-journey-map'}>
      <MapView
        ref={mapRef}
        testID="active-journey-map-mapview"
        style={[styles.map, { height: mapHeight }]}
        provider={PROVIDER_GOOGLE}
        // Always the light map: on Android the map otherwise follows the
        // phone's dark mode, even though the app itself is light-only.
        userInterfaceStyle="light"
        initialRegion={initialRegion}
        // The blue dot here is OUR marker below, not the OS's — see file header.
        showsUserLocation={false}
        followsUserLocation={false}
        showsMyLocationButton={false}
        rotateEnabled={false}
        pitchEnabled={false}
        accessible
        accessibilityLabel="Live journey map showing your position, destination, and route"
      >
        {!!routePolyline && routePolyline.length >= 2 && (
          <Polyline
            testID="active-journey-map-route"
            coordinates={routePolyline.map(([lat, lng]) => ({ latitude: lat, longitude: lng }))}
            strokeColor={c.navy}
            strokeWidth={4}
          />
        )}

        <Marker
          testID="active-journey-map-dest"
          coordinate={{ latitude: destLat, longitude: destLng }}
          title="Destination"
          pinColor={c.emergencyRed}
        />

        {isValidRadius(radiusMeters) && (
          <Circle
            testID="active-journey-map-radius"
            center={{ latitude: destLat, longitude: destLng }}
            radius={radiusMeters}
            fillColor="rgba(26,63,116,0.12)"
            strokeColor="rgba(26,63,116,0.55)"
            strokeWidth={1.5}
          />
        )}

        {hasCurrent && (
          <Marker
            testID="active-journey-map-current"
            coordinate={{ latitude: currentLat!, longitude: currentLng! }}
            title="You"
            anchor={{ x: 0.5, y: 0.5 }}
          >
            <View style={styles.currentDotOuter}>
              <View style={styles.currentDotInner} />
            </View>
          </Marker>
        )}
      </MapView>
    </View>
  );
}

/**
 * Flag on: v3 live-tracking map (HO-15). Same props, same single location
 * source (the parent's useJourneyGPS values), showsUserLocation still false,
 * same testIDs and the same marker titles — presentation only.
 */
function JourneyMapV3({
  currentLat, currentLng, destLat, destLng, radiusMeters, routePolyline,
  mapHeight = 260, testID,
}: Props) {
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const hasCurrent = isValidCoord(currentLat, currentLng);

  // ── Smooth marker motion ──────────────────────────────────────────────
  // The marker's React coordinate only moves once per fix; on Android the
  // native marker glides there over MARKER_ANIM_MS instead of teleporting.
  const [markerCoord, setMarkerCoord] =
    useState<{ latitude: number; longitude: number } | null>(null);
  // tracksViewChanges off shortly after first render: the custom dot view
  // never changes, and leaving it on makes Android re-rasterise (flicker)
  // on every animation frame.
  const [trackChanges, setTrackChanges] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setTrackChanges(false), 600);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!hasCurrent) return undefined;
    const next = { latitude: currentLat!, longitude: currentLng! };
    if (!markerCoord) { setMarkerCoord(next); return undefined; }
    if (next.latitude === markerCoord.latitude && next.longitude === markerCoord.longitude) return undefined;
    const m = markerRef.current;
    if (Platform.OS === 'android' && m && typeof m.animateMarkerToCoordinate === 'function') {
      m.animateMarkerToCoordinate(next, MARKER_ANIM_MS);
      // Keep React state in step so a later re-render doesn't snap the dot back.
      const t = setTimeout(() => setMarkerCoord(next), MARKER_ANIM_MS);
      return () => clearTimeout(t);
    }
    setMarkerCoord(next);
    return undefined;
    // markerCoord deliberately not a dependency: the effect must run once per
    // new FIX, not re-fire when the animation lands and syncs state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasCurrent, currentLat, currentLng]);

  // ── Calm camera ───────────────────────────────────────────────────────
  // Fit both points exactly ONCE (didFitRef); afterwards only recentre —
  // never re-zoom — when the dot nears the visible edge or every ~30 s, and
  // not at all for 15 s after the user pans (shouldRecenter()).
  const didFitRef = useRef(false);
  const lastCenterRef = useRef<{ lat: number; lng: number; atMs: number } | null>(null);
  const userPannedAtRef = useRef<number | null>(null);
  const visibleSpanMRef = useRef<number>(DELTA * 111_320);
  useEffect(() => {
    if (!hasCurrent || !mapRef.current) return;
    const now = Date.now();
    if (!didFitRef.current) {
      didFitRef.current = true;
      mapRef.current.fitToCoordinates(
        [{ latitude: currentLat!, longitude: currentLng! }, { latitude: destLat, longitude: destLng }],
        { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: true },
      );
      lastCenterRef.current = { lat: currentLat!, lng: currentLng!, atMs: now };
      return;
    }
    const last = lastCenterRef.current;
    const dist = last ? haversineMeters(currentLat!, currentLng!, last.lat, last.lng) : Infinity;
    const recenter = shouldRecenter({
      nowMs: now,
      lastCenterAtMs: last?.atMs ?? null,
      userPannedAtMs: userPannedAtRef.current,
      distFromCenterMeters: Number.isFinite(dist) ? dist : Infinity,
      visibleSpanMeters: visibleSpanMRef.current,
    });
    if (recenter && typeof mapRef.current.animateCamera === 'function') {
      // Centre only — no zoom in the camera object, so the user's zoom level
      // is never fought.
      mapRef.current.animateCamera(
        { center: { latitude: currentLat!, longitude: currentLng! } },
        { duration: 600 },
      );
      lastCenterRef.current = { lat: currentLat!, lng: currentLng!, atMs: now };
    }
    // destLat/destLng intentionally omitted: the destination never moves
    // mid-journey, and the one-time fit already included it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasCurrent, currentLat, currentLng]);

  // ── Breathing arrival ring (respects reduce-motion) ───────────────────
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => { if (alive) setReduceMotion(!!v); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const [ringScale, setRingScale] = useState(1);
  useEffect(() => {
    if (reduceMotion || !isValidRadius(radiusMeters)) { setRingScale(1); return undefined; }
    const id = setInterval(() => setRingScale(pulseScale(Date.now())), PULSE_TICK_MS);
    return () => clearInterval(id);
  }, [reduceMotion, radiusMeters]);

  const insideZone = hasCurrent
    && isInsideArrivalZone(currentLat, currentLng, destLat, destLng, radiusMeters);

  // ── Route split: travelled grey, remaining navy ───────────────────────
  const { travelled, remaining } = splitRouteAtClosest(
    routePolyline, hasCurrent ? currentLat : null, hasCurrent ? currentLng : null,
  );

  const initialRegion: Region = {
    latitude: hasCurrent ? currentLat! : destLat,
    longitude: hasCurrent ? currentLng! : destLng,
    latitudeDelta: DELTA,
    longitudeDelta: DELTA,
  };

  return (
    <View style={styles.wrap} testID={testID ?? 'active-journey-map'}>
      <MapView
        ref={mapRef}
        testID="active-journey-map-mapview"
        style={[styles.map, { height: mapHeight }]}
        provider={PROVIDER_GOOGLE}
        userInterfaceStyle="light"
        initialRegion={initialRegion}
        // The gold dot below is OUR marker, not the OS's — see file header.
        showsUserLocation={false}
        followsUserLocation={false}
        showsMyLocationButton={false}
        rotateEnabled={false}
        pitchEnabled={false}
        onPanDrag={() => { userPannedAtRef.current = Date.now(); }}
        onRegionChangeComplete={(r: Region) => {
          const span = Math.min(r.latitudeDelta, r.longitudeDelta) * 111_320;
          if (Number.isFinite(span) && span > 0) visibleSpanMRef.current = span;
        }}
        accessible
        accessibilityLabel="Live journey map showing your position, destination, and route"
      >
        {travelled.length >= 2 && (
          <Polyline
            testID="active-journey-map-route-travelled"
            coordinates={travelled.map(([lat, lng]) => ({ latitude: lat, longitude: lng }))}
            strokeColor={V3.routeTravelled}
            strokeWidth={4}
          />
        )}
        {remaining.length >= 2 && (
          <Polyline
            testID="active-journey-map-route"
            coordinates={remaining.map(([lat, lng]) => ({ latitude: lat, longitude: lng }))}
            strokeColor={c.navy}
            strokeWidth={4}
          />
        )}

        <Marker
          testID="active-journey-map-dest"
          coordinate={{ latitude: destLat, longitude: destLng }}
          title="Destination"
          pinColor={c.emergencyRed}
        />

        {isValidRadius(radiusMeters) && (
          <Circle
            testID="active-journey-map-radius"
            center={{ latitude: destLat, longitude: destLng }}
            radius={radiusMeters * ringScale}
            fillColor={insideZone ? V3.ringFillInside : V3.ringFill}
            strokeColor={insideZone ? V3.ringStrokeInside : V3.ringStroke}
            strokeWidth={2}
            lineDashPattern={[12, 8]}
          />
        )}

        {hasCurrent && markerCoord && (
          <Marker
            ref={markerRef}
            testID="active-journey-map-current"
            coordinate={markerCoord}
            title="You"
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={trackChanges}
          >
            <View style={v3Styles.halo}>
              <View style={v3Styles.goldDot} />
            </View>
          </Marker>
        )}
      </MapView>
    </View>
  );
}

export function ActiveJourneyMap(props: Props) {
  return UI_V22_JOURNEY ? <JourneyMapV3 {...props} /> : <LegacyActiveJourneyMap {...props} />;
}

/**
 * v3 colour roles (HO-15): gold = you / arrival ring; red stays destination
 * pin + SOS only; green appears only while inside the arrival zone; grey =
 * route already travelled, navy = route remaining. The gold dot (#E8B956
 * with a thick white casing) is deliberately far from Google's own blue dot
 * (#4285F4) and blue roads on the light map.
 */
const V3 = {
  routeTravelled: '#B6BDC9',
  ringFill: 'rgba(232,185,86,0.14)',
  ringStroke: 'rgba(232,185,86,0.90)',
  ringFillInside: 'rgba(8,121,81,0.14)',
  ringStrokeInside: 'rgba(8,121,81,0.80)',
} as const;

const styles = StyleSheet.create({
  wrap: { marginBottom: 14, alignSelf: 'stretch', width: '100%' },
  map: { height: 260, width: '100%', borderRadius: 14 },
  currentDotOuter: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: 'rgba(29,78,216,0.25)',
    alignItems: 'center', justifyContent: 'center',
  },
  currentDotInner: {
    width: 12, height: 12, borderRadius: 6,
    backgroundColor: '#1E5BD0', borderWidth: 2, borderColor: '#fff',
  },
});

const v3Styles = StyleSheet.create({
  // Soft gold halo around the dot.
  halo: {
    width: 38, height: 38, borderRadius: 19,
    backgroundColor: 'rgba(232,185,86,0.28)',
    alignItems: 'center', justifyContent: 'center',
  },
  // DHARA gold dot with a THICK white casing — clearly not Google blue.
  goldDot: {
    width: 18, height: 18, borderRadius: 9,
    backgroundColor: c.gold,
    borderWidth: 3.5, borderColor: '#fff',
  },
});

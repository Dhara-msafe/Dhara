/**
 * journeyMapV3 — pure helpers for the v3 live-tracking map (HO-15, behind
 * EXPO_PUBLIC_UI_V22_JOURNEY in src/uiV22Flags.ts).
 *
 * Everything here is pure math over coordinates and timestamps so it can be
 * unit-tested without react-native-maps. No network, no storage, no location
 * calls — the map component stays the single consumer of useJourneyGPS's
 * output and this module never creates a second location source.
 */
import { haversineMeters } from '../utils/mapValidation';

/** How long one marker animation between two fixes takes. */
export const MARKER_ANIM_MS = 1000;

/** After the user pans the map, auto-follow pauses this long. */
export const PAN_PAUSE_MS = 15_000;

/** Even a slow-moving dot gets recentred at least this often. */
export const PERIODIC_RECENTER_MS = 30_000;

/**
 * "Near the visible edge": the dot is further from the last camera centre
 * than this fraction of half the visible span (0.7 ⇒ 70% of the way from
 * centre to edge).
 */
export const EDGE_FRACTION = 0.7;

/** Breathing pulse for the arrival ring: period and radius amplitude. */
export const PULSE_PERIOD_MS = 3000;
export const PULSE_AMPLITUDE = 0.06;
export const PULSE_TICK_MS = 120;

export type LatLng = [number, number];

/**
 * Index of the polyline vertex closest to the given fix. Returns -1 for an
 * empty/absent polyline or an invalid fix.
 */
export function closestPolylineIndex(
  polyline: LatLng[] | null,
  lat: number | null,
  lng: number | null,
): number {
  if (!polyline || polyline.length === 0) return -1;
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return -1;
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < polyline.length; i++) {
    const d = haversineMeters(lat, lng, polyline[i][0], polyline[i][1]);
    if (Number.isFinite(d) && d < bestDist) { bestDist = d; best = i; }
  }
  return best;
}

/**
 * Split the route at the vertex closest to the current fix. The split vertex
 * is included in BOTH halves so the grey and navy lines join without a gap.
 * With no usable fix the whole route is "remaining" (navy), matching the old
 * map's single-colour behaviour.
 */
export function splitRouteAtClosest(
  polyline: LatLng[] | null,
  lat: number | null,
  lng: number | null,
): { travelled: LatLng[]; remaining: LatLng[] } {
  if (!polyline || polyline.length < 2) return { travelled: [], remaining: polyline ?? [] };
  const i = closestPolylineIndex(polyline, lat, lng);
  if (i <= 0) return { travelled: [], remaining: polyline };
  if (i >= polyline.length - 1) return { travelled: polyline, remaining: [] };
  return { travelled: polyline.slice(0, i + 1), remaining: polyline.slice(i) };
}

export interface RecenterInput {
  nowMs: number;
  /** When the camera was last centred by us (ms epoch); null = never. */
  lastCenterAtMs: number | null;
  /** When the user last panned the map (ms epoch); null = never. */
  userPannedAtMs: number | null;
  /** Metres from the dot to the last camera centre. */
  distFromCenterMeters: number;
  /** Visible map span in metres (smaller of width/height). */
  visibleSpanMeters: number;
}

/**
 * Calm-camera rule: never per tick. Recentre only when
 *  - the user hasn't panned in the last PAN_PAUSE_MS, AND
 *  - the dot is near the visible edge, OR the last recentre was
 *    PERIODIC_RECENTER_MS ago or more.
 */
export function shouldRecenter(inp: RecenterInput): boolean {
  if (inp.userPannedAtMs != null && inp.nowMs - inp.userPannedAtMs < PAN_PAUSE_MS) return false;
  if (inp.lastCenterAtMs == null) return true;
  if (inp.nowMs - inp.lastCenterAtMs >= PERIODIC_RECENTER_MS) return true;
  const halfSpan = inp.visibleSpanMeters / 2;
  if (!Number.isFinite(halfSpan) || halfSpan <= 0) return false;
  return inp.distFromCenterMeters >= halfSpan * EDGE_FRACTION;
}

/** True while the current fix sits inside the arrival zone. */
export function isInsideArrivalZone(
  lat: number | null, lng: number | null,
  destLat: number, destLng: number, radiusMeters: number,
): boolean {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0) return false;
  const d = haversineMeters(lat, lng, destLat, destLng);
  return Number.isFinite(d) && d <= radiusMeters;
}

/** Breathing-pulse radius multiplier at a moment in time (1 ± AMPLITUDE). */
export function pulseScale(nowMs: number): number {
  const phase = (nowMs % PULSE_PERIOD_MS) / PULSE_PERIOD_MS;
  return 1 + PULSE_AMPLITUDE * Math.sin(phase * 2 * Math.PI);
}

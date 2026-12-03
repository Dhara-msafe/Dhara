/**
 * Head Out route card: turn a travel time in seconds into words people read
 * at a glance ("45 min", "2 hr", "2 hr 30 min") instead of "150 min".
 * Pure and dependency-free so it can be unit-tested with node --test.
 */
export function formatTravelTime(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return '1 min';
  const totalMins = Math.max(1, Math.round(durationSeconds / 60));
  if (totalMins < 60) return `${totalMins} min`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m === 0 ? `${h} hr` : `${h} hr ${m} min`;
}

/** Spoken form for screen readers ("2 hours 30 minutes"). */
export function formatTravelTimeSpoken(durationSeconds: number): string {
  const totalMins = !Number.isFinite(durationSeconds) || durationSeconds <= 0
    ? 1 : Math.max(1, Math.round(durationSeconds / 60));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  const hs = h > 0 ? `${h} hour${h === 1 ? '' : 's'}` : '';
  const ms = m > 0 ? `${m} minute${m === 1 ? '' : 's'}` : '';
  return [hs, ms].filter(Boolean).join(' ');
}

/**
 * Head Out route card shows travel time as hours and minutes.
 *
 * Run: node --experimental-strip-types --import ./src/voice/core/__tests__/ts-resolve.mjs \
 *        --test src/women/__tests__/headout_travel_time.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatTravelTime, formatTravelTimeSpoken } from '../formatTravelTime';

test('under an hour stays in minutes', () => {
  assert.equal(formatTravelTime(20), '1 min');
  assert.equal(formatTravelTime(60), '1 min');
  assert.equal(formatTravelTime(45 * 60), '45 min');
  assert.equal(formatTravelTime(59 * 60), '59 min');
});

test('an hour or more shows hours and minutes', () => {
  assert.equal(formatTravelTime(60 * 60), '1 hr');
  assert.equal(formatTravelTime(120 * 60), '2 hr');
  assert.equal(formatTravelTime(150 * 60), '2 hr 30 min');
  assert.equal(formatTravelTime(3120), '52 min');
  assert.equal(formatTravelTime(857 * 60), '14 hr 17 min');
  // rounds to the nearest minute before splitting: 59.6 min -> 1 hr
  assert.equal(formatTravelTime(3576), '1 hr');
});

test('bad input never shows 0 or NaN', () => {
  assert.equal(formatTravelTime(0), '1 min');
  assert.equal(formatTravelTime(-5), '1 min');
  assert.equal(formatTravelTime(Number.NaN), '1 min');
});

test('spoken form for screen readers', () => {
  assert.equal(formatTravelTimeSpoken(150 * 60), '2 hours 30 minutes');
  assert.equal(formatTravelTimeSpoken(60 * 60), '1 hour');
  assert.equal(formatTravelTimeSpoken(61 * 60), '1 hour 1 minute');
  assert.equal(formatTravelTimeSpoken(5 * 60), '5 minutes');
});

test('Head Out screen uses the formatter, not raw minutes', () => {
  const src = readFileSync(join(process.cwd(), 'app/women/head-out/index.tsx'), 'utf8');
  assert.match(src, /formatTravelTime\(routeInfo\.durationSeconds\)/);
  assert.doesNotMatch(src, /routeInfo\.durationSeconds \/ 60\)\)\} min/);
});

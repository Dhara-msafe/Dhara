import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

// 2 Dec (Callistus): the Dhara logo sits before the DHARA wordmark in every
// navy header: the shared AppHeader (home + inner pages), the older
// ScreenHeader (e.g. Head out safely) and the Ask screen's own header.
const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8');

test('the light logo asset exists', () => {
  assert.ok(existsSync(new URL('../../../assets/images/dhara_mark.png', import.meta.url)));
});

test('AppHeader draws the logo before the wordmark', () => {
  const src = read('src/ui/kit.tsx');
  assert.match(src, /export function DharaMark/);
  const header = src.slice(src.indexOf('export function AppHeader'));
  assert.ok(header.indexOf('<DharaMark') > -1 && header.indexOf('<DharaMark') < header.indexOf('>DHARA<'));
});

test('ScreenHeader and the Ask header draw the logo', () => {
  assert.match(read('src/components/dhara/ScreenHeader.tsx'), /<DharaMark/);
  assert.match(read('app/(tabs)/index.tsx'), /<DharaMark/);
});

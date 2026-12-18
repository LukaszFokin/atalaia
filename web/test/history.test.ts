import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_TRAIL, step, visit, type Place } from '../src/history.ts';

const p = (tab: string, pane: string | null = null): Place => ({ tab, pane });
const all = () => true;

test('back and forward walk the places visited', () => {
  let t = visit(visit(visit(NO_TRAIL, p('a')), p('b')), p('c'));
  const b1 = step(t, -1, all)!;
  assert.deepEqual(b1.place, p('b'));
  t = b1.trail;
  const b2 = step(t, -1, all)!;
  assert.deepEqual(b2.place, p('a'));
  t = b2.trail;
  assert.equal(step(t, -1, all), null);
  const f = step(t, 1, all)!;
  assert.deepEqual(f.place, p('b'));
  assert.deepEqual(step(f.trail, 1, all)!.place, p('c'));
});

test('going somewhere new after going back drops what was ahead', () => {
  let t = visit(visit(NO_TRAIL, p('a')), p('b'));
  t = step(t, -1, all)!.trail;
  t = visit(t, p('x'));
  assert.equal(step(t, 1, all), null);
  assert.deepEqual(step(t, -1, all)!.place, p('a'));
});

test('a pane change in the same tab is a place of its own', () => {
  const t = visit(visit(NO_TRAIL, p('s', '1')), p('s', '2'));
  assert.deepEqual(step(t, -1, all)!.place, p('s', '1'));
});

test('visiting the same place twice adds nothing', () => {
  const t = visit(visit(NO_TRAIL, p('a')), p('a'));
  assert.equal(step(t, -1, all), null);
});

test('closed tabs are skipped', () => {
  const t = visit(visit(visit(NO_TRAIL, p('a')), p('gone')), p('c'));
  const b = step(t, -1, (x) => x.tab !== 'gone')!;
  assert.deepEqual(b.place, p('a'));
  // Going forward again passes the closed one too.
  assert.deepEqual(step(b.trail, 1, (x) => x.tab !== 'gone')!.place, p('c'));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickSession, prunePicked } from '../src/picking.ts';

const order = ['a', 'b', 'c', 'd', 'e'];
const list = (s: ReadonlySet<string>) => [...s].sort();

test('a click toggles one session in and out of the selection', () => {
  let p = pickSession(new Set(), order, 'b', null, false);
  assert.deepEqual(list(p), ['b']);
  p = pickSession(p, order, 'd', 'b', false);
  assert.deepEqual(list(p), ['b', 'd']);
  p = pickSession(p, order, 'b', 'd', false);
  assert.deepEqual(list(p), ['d']);
});

test('a range click adds everything between the last one and this one, in either direction', () => {
  assert.deepEqual(list(pickSession(new Set(['b']), order, 'd', 'b', true)), ['b', 'c', 'd']);
  assert.deepEqual(list(pickSession(new Set(['e']), order, 'c', 'e', true)), ['c', 'd', 'e']);
  // Ranges only add: what was picked outside stays.
  assert.deepEqual(list(pickSession(new Set(['a', 'd']), order, 'e', 'd', true)), ['a', 'd', 'e']);
});

test('a range click without an anchor, or with one that is gone, toggles just the session', () => {
  assert.deepEqual(list(pickSession(new Set(), order, 'c', null, true)), ['c']);
  assert.deepEqual(list(pickSession(new Set(['x']), order, 'c', 'x', true)), ['c', 'x']);
});

test('sessions that went away leave the selection; with none gone, the same set comes back', () => {
  const p = new Set(['a', 'c']);
  assert.equal(prunePicked(p, order), p);
  assert.deepEqual(list(prunePicked(p, ['a', 'b'])), ['a']);
});

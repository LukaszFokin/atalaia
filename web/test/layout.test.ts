import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaves, neighbour, parseLayout, place, rects, unplace, type Layout } from '../src/layout.ts';

const empty: Layout = { root: null, focus: null };

test('⌘D splits side by side, ⌘⇧D one above the other, inside the focused pane', () => {
  let l = place(empty, 'a', 'v');
  l = place(l, 'b', 'v'); // a | b
  l = place(l, 'c', 'h'); // a | (b over c)
  assert.deepEqual(leaves(l.root), ['a', 'b', 'c']);
  assert.equal(l.focus, 'c');
  const r = rects(l.root);
  assert.deepEqual(r.get('a'), { x: 0, y: 0, w: 50, h: 100 });
  assert.deepEqual(r.get('b'), { x: 50, y: 0, w: 50, h: 50 });
  assert.deepEqual(r.get('c'), { x: 50, y: 50, w: 50, h: 50 });
});

test('at most 4 panes; past that the session takes the focused pane', () => {
  let l = empty;
  for (const id of ['a', 'b', 'c', 'd', 'e']) l = place(l, id, 'h');
  assert.deepEqual(leaves(l.root), ['a', 'b', 'c', 'e']);
  assert.equal(l.focus, 'e');
});

test('closing a pane gives its space to the neighbour and moves the keyboard', () => {
  let l = place(place(place(empty, 'a', null), 'b', 'v'), 'c', 'h'); // a | (b over c)
  l = unplace(l, 'c');
  assert.deepEqual(l.root, { t: 'split', dir: 'v', a: { t: 'pane', id: 'a' }, b: { t: 'pane', id: 'b' } });
  assert.equal(l.focus, 'b');
  l = unplace(unplace(l, 'b'), 'a');
  assert.deepEqual(l, { root: null, focus: null });
});

test('opening without split replaces the focused pane; opening one on screen focuses it', () => {
  let l = place(place(empty, 'a', null), 'b', 'v');
  l = place(l, 'a', null);
  assert.equal(l.focus, 'a');
  l = place(l, 'z', null);
  assert.deepEqual(leaves(l.root), ['z', 'b']);
});

test('saved layouts: the old flat list becomes side-by-side panes; junk is ignored', () => {
  const old = parseLayout(JSON.stringify({ panes: ['a', 'b'], focus: 'b' }));
  assert.deepEqual(leaves(old.root), ['a', 'b']);
  assert.equal(old.focus, 'b');
  assert.deepEqual(parseLayout('{"root":{"t":"split","dir":"x"}}'), empty);
  assert.deepEqual(parseLayout('nope'), empty);
  const back = parseLayout(JSON.stringify(place(place(empty, 'a', null), 'b', 'h')));
  assert.deepEqual(leaves(back.root), ['a', 'b']);
});

test('⌃⌘ arrows go to the pane on that side, and stop at the edge', () => {
  // a | (b over c), then c split side by side: a | (b over (c | d))
  let l = place(place(place(empty, 'a', null), 'b', 'v'), 'c', 'h');
  l = place(l, 'd', 'v');
  assert.equal(neighbour(l, 'a', 'right'), 'b', 'top one first when both touch: b shares as much, same distance, comes first');
  assert.equal(neighbour(l, 'c', 'up'), 'b');
  assert.equal(neighbour(l, 'd', 'left'), 'c');
  assert.equal(neighbour(l, 'c', 'left'), 'a');
  assert.equal(neighbour(l, 'b', 'down'), 'c');
  assert.equal(neighbour(l, 'a', 'left'), null);
  assert.equal(neighbour(l, 'b', 'up'), null);
  assert.equal(neighbour(l, 'd', 'right'), null);
});

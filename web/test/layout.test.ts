import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dividers, insertPane, insertTree, leaves, setRatio, sideAt, movePane, neighbour, parseLayout, place, rects, spotAt, unplace, type Layout } from '../src/layout.ts';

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

test('no limit on panes: each split adds one', () => {
  let l = empty;
  for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) l = place(l, id, 'h');
  assert.deepEqual(leaves(l.root), ['a', 'b', 'c', 'd', 'e', 'f']);
  assert.equal(l.focus, 'f');
  l = place(l, 'g', null);
  assert.deepEqual(leaves(l.root), ['a', 'b', 'c', 'd', 'e', 'g'], 'without a split it takes the focused pane');
  assert.equal(l.focus, 'g');
  const wide = parseLayout(JSON.stringify({ panes: ['a', 'b', 'c', 'd', 'e', 'f'] }));
  assert.equal(leaves(wide.root).length, 6, 'a saved layout keeps every pane');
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

test('dragging a pane: onto the middle of another they trade places, onto an edge it goes to that side', () => {
  let l = place(empty, 'a', 'v');
  l = place(l, 'b', 'v');
  l = place(l, 'c', 'h'); // a | (b over c)
  const swapped = movePane(l, 'a', 'c', 'swap'); // c | (b over a)
  assert.deepEqual(leaves(swapped.root), ['c', 'b', 'a']);
  assert.equal(swapped.focus, 'a');
  assert.deepEqual(rects(swapped.root).get('a'), { x: 50, y: 50, w: 50, h: 50 });
  const below = movePane(l, 'a', 'c', 'bottom'); // b over (c over a)
  assert.deepEqual(leaves(below.root), ['b', 'c', 'a']);
  // Three rows, a third each.
  assert.equal(Math.round(rects(below.root).get('b')!.h), 33);
  assert.equal(Math.round(rects(below.root).get('a')!.y), 67);
  const left = movePane(l, 'c', 'a', 'left'); // (c | a) | b
  assert.deepEqual(leaves(left.root), ['c', 'a', 'b']);
  assert.equal(Math.round(rects(left.root).get('b')!.x), 67, 'three columns, a third each');
  assert.equal(movePane(l, 'a', 'a', 'left'), l);
  assert.equal(movePane(l, 'a', 'zz', 'swap'), l);
});

test('the spot under the pointer: a quarter in from an edge, else the middle', () => {
  assert.equal(spotAt(10, 50, 100, 100), 'left');
  assert.equal(spotAt(95, 50, 100, 100), 'right');
  assert.equal(spotAt(50, 5, 100, 100), 'top');
  assert.equal(spotAt(50, 90, 100, 100), 'bottom');
  assert.equal(spotAt(50, 50, 100, 100), 'swap');
});

test('a session brought in from outside splits the pane it lands on, or takes its place in the middle', () => {
  let l: Layout = { root: { t: 'pane', id: 'a' }, focus: 'a' };
  l = insertPane(l, 'b', 'a', 'right');
  assert.deepEqual(leaves(l.root), ['a', 'b']);
  assert.equal(l.focus, 'b');
  l = insertPane(l, 'c', 'a', 'top');
  l = insertPane(l, 'd', 'b', 'bottom');
  assert.deepEqual(leaves(l.root), ['c', 'a', 'b', 'd']);
  l = insertPane(l, 'e', 'a', 'left');
  assert.deepEqual(leaves(l.root), ['c', 'e', 'a', 'b', 'd'], 'a fifth one still splits');
  l = insertPane(l, 'f', 'a', 'swap');
  assert.deepEqual(leaves(l.root), ['c', 'e', 'f', 'b', 'd'], 'in the middle: it replaces a');
  assert.equal(insertPane(l, 'b', 'c', 'left'), l, 'already on screen: unchanged');
});

test('a whole split goes beside a pane; the side is the nearest edge', () => {
  const l: Layout = { root: { t: 'pane', id: 'a' }, focus: 'a' };
  const tree = { t: 'split', dir: 'h', a: { t: 'pane', id: 'b' }, b: { t: 'pane', id: 'c' } } as const;
  const m = insertTree(l, tree, 'a', 'right', 'c');
  assert.deepEqual(m.root, { t: 'split', dir: 'v', a: { t: 'pane', id: 'a' }, b: tree });
  assert.equal(m.focus, 'c');
  assert.equal(insertTree(l, tree, 'a', 'top').focus, 'b');
  const big = { t: 'split', dir: 'v', a: tree, b: { t: 'split', dir: 'v', a: { t: 'pane', id: 'd' }, b: { t: 'pane', id: 'e' } } } as const;
  assert.deepEqual(leaves(insertTree(l, big, 'a', 'left').root), ['b', 'c', 'd', 'e', 'a'], 'any size fits');
  assert.equal(insertTree(l, { t: 'pane', id: 'a' }, 'a', 'left'), l);
  assert.equal(sideAt(5, 50, 100, 100), 'left');
  assert.equal(sideAt(50, 49, 100, 100), 'top');
  assert.equal(sideAt(60, 50, 100, 100), 'right');
});

test('panes in a row share it equally; a dragged divider keeps its place, double click evens it again', () => {
  const row: Layout = { root: { t: 'split', dir: 'v', a: { t: 'pane', id: 'a' }, b: { t: 'split', dir: 'v', a: { t: 'pane', id: 'b' }, b: { t: 'pane', id: 'c' } } }, focus: 'a' };
  const w = (l: Layout) => [...rects(l.root).values()].map((r) => Math.round(r.w * 10) / 10);
  assert.deepEqual(w(row), [33.3, 33.3, 33.3]);
  // A split the other way counts as one column.
  const mixed: Layout = { root: { t: 'split', dir: 'v', a: { t: 'pane', id: 'a' }, b: { t: 'split', dir: 'h', a: { t: 'pane', id: 'b' }, b: { t: 'pane', id: 'c' } } }, focus: 'a' };
  assert.deepEqual(w(mixed), [50, 50, 50]);
  assert.deepEqual(dividers(row.root).map((d) => [d.path, d.dir, Math.round(d.at * 100)]), [['', 'v', 33], ['b', 'v', 50]]);
  const moved = setRatio(row, 'b', 0.7);
  assert.deepEqual(w(moved), [33.3, 46.7, 20]);
  assert.deepEqual(w(setRatio(moved, 'b', 0.99)).at(-1), 10, 'never thinner than 15% of its split');
  assert.deepEqual(setRatio(moved, 'b', null), row);
  // Kept across a reload.
  assert.deepEqual(parseLayout(JSON.stringify(moved)), moved);
  assert.equal(parseLayout(JSON.stringify({ root: { t: 'split', dir: 'v', a: { t: 'pane', id: 'a' }, b: { t: 'pane', id: 'b' }, r: 3 } })).root, null);
});

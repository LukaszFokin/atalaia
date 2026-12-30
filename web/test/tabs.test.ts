import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaves } from '../src/layout.ts';
import { activeTab, canMerge, closePane, closeTab, dropSession, mergeTab, EMPTY, moveTab, openFile, openPage, openProject, openSession, parseTabs, prune, tabOf, type Tabs } from '../src/tabs.ts';

const ids = (t: Tabs) => t.list.map((x) => x.id);

test('a session opens in its own tab, next to the active one; opening it again goes back there', () => {
  let t = openPage(EMPTY, 'overview');
  t = openSession(t, 'a');
  t = openSession(t, 'b');
  assert.deepEqual(ids(t), ['overview', 't:a', 't:b']);
  assert.equal(t.active, 't:b');
  t = openSession(t, 'a');
  assert.equal(t.active, 't:a');
  t = openPage(t, 'pulls');
  assert.deepEqual(ids(t), ['overview', 't:a', 'pulls', 't:b'], 'new tabs go just after the active one');
  t = openPage(t, 'overview');
  assert.equal(t.list.length, 4, 'pages open once');
});

test('splitting keeps the new terminal in the same tab, and a session moved there leaves its old tab', () => {
  let t = openSession(openSession(EMPTY, 'a'), 'b');
  t = openSession(t, 'c', 'v');
  const tab = activeTab(t)!;
  assert.equal(tab.kind, 'session');
  assert.deepEqual(leaves(tab.kind === 'session' ? tab.layout.root : null), ['b', 'c']);
  t = openSession(t, 'a', 'h');
  assert.deepEqual(ids(t), ['t:b'], 'the tab that only had a closed');
  assert.equal(tabOf(t, 'a')?.id, 't:b');
  t = openSession(t, 'c');
  assert.equal(t.active, 't:b', 'a session in a split opens its tab, focused');
  const cur = activeTab(t);
  assert.equal(cur?.kind === 'session' && cur.layout.focus, 'c');
});

test('closing: a tab gives way to its right neighbour; a tab closes with its last terminal', () => {
  let t = openSession(openSession(openPage(EMPTY, 'overview'), 'a'), 'b');
  t = openSession(t, 'a');
  t = closeTab(t, 't:a');
  assert.equal(t.active, 't:b');
  t = openSession(t, 'c', 'v');
  t = closePane(t, 't:b', 'b');
  assert.deepEqual(ids(t), ['overview', 't:b']);
  t = closePane(t, 't:b', 'c');
  assert.deepEqual(ids(t), ['overview']);
  assert.equal(t.active, 'overview');
  assert.equal(closeTab(t, 'overview').active, null);
});

test('files and projects: one tab each, switching between the file and its changes', () => {
  let t = openFile(EMPTY, { session: 'a', project: null, path: 'src/x.ts', diff: false });
  t = openFile(t, { session: 'a', project: null, path: 'src/x.ts', diff: true });
  assert.equal(t.list.length, 1);
  const f = activeTab(t);
  assert.equal(f?.kind === 'file' && f.diff, true);
  t = openProject(openProject(t, 'w1'), 'w1');
  assert.deepEqual(ids(t), ['f:sa:src/x.ts', 'p:w1']);
});

test('gone sessions and projects take their tabs with them', () => {
  let t = openSession(openSession(EMPTY, 'a'), 'b');
  t = openSession(t, 'c', 'v');
  t = openFile(t, { session: 'b', project: null, path: 'x', diff: false });
  t = openFile(t, { session: null, project: 'w1', path: 'y', diff: false });
  t = openProject(t, 'w2');
  t = prune(t, new Set(['a', 'c']), new Set(['w2']));
  assert.deepEqual(ids(t), ['t:a', 't:b', 'p:w2']);
  assert.deepEqual(leaves(tabOf(t, 'c')!.layout.root), ['c']);
});

test('reordering by dragging a tab', () => {
  let t = openPage(openPage(openPage(EMPTY, 'overview'), 'pulls'), 'usage');
  t = moveTab(t, 'usage', 'overview');
  assert.deepEqual(ids(t), ['usage', 'overview', 'pulls']);
  t = moveTab(t, 'usage', null);
  assert.deepEqual(ids(t), ['overview', 'pulls', 'usage']);
});

test('saved tabs come back; junk is dropped; the old single screen becomes a session tab', () => {
  let t = openSession(openPage(EMPTY, 'overview'), 'a');
  t = openSession(t, 'b', 'v');
  const back = parseTabs(JSON.stringify(t));
  assert.deepEqual(back, t);
  const junk = parseTabs(JSON.stringify({ list: [{ id: 'x', kind: 'nope' }, { id: 'usage', kind: 'usage' }, { id: 'usage', kind: 'usage' }], active: 'x' }));
  assert.deepEqual(junk, { list: [{ id: 'usage', kind: 'usage' }], active: 'usage' });
  const old = parseTabs(null, JSON.stringify({ root: { t: 'pane', id: 'z' }, focus: 'z' }));
  assert.deepEqual(ids(old), ['overview', 't:z']);
  assert.deepEqual(parseTabs('lixo'), { list: [{ id: 'overview', kind: 'overview' }], active: 'overview' });
});

test('a session dragged from the sidebar onto a terminal splits it, or takes its place', () => {
  let t = openSession(openSession(EMPTY, 'a'), 'b');
  t = dropSession(t, 't:b', 'c', 'b', 'left');
  const panes = () => {
    const x = activeTab(t);
    return x?.kind === 'session' ? leaves(x.layout.root) : [];
  };
  assert.deepEqual(panes(), ['c', 'b']);
  const x = activeTab(t);
  assert.equal(x?.kind === 'session' ? x.layout.focus : null, 'c', 'it gets the keyboard');
  // From another tab: it leaves that one (which had only it, so it closes).
  t = dropSession(t, 't:b', 'a', 'b', 'bottom');
  assert.deepEqual(ids(t), ['t:b']);
  assert.deepEqual(panes(), ['c', 'b', 'a']);
  // Already on screen: it moves, like dragging its title bar.
  t = dropSession(t, 't:b', 'a', 'c', 'swap');
  assert.deepEqual(panes(), ['a', 'b', 'c']);
  // Onto itself: nothing.
  assert.equal(dropSession(t, 't:b', 'a', 'a', 'left'), t);
});

test('a tab dragged onto a terminal of another joins it on that side, keeping its own split', () => {
  let t = openSession(openSession(EMPTY, 'a'), 'b');
  t = openSession(t, 'c', 'v');
  t = openSession(t, 'd');
  const panes = (id: string) => {
    const x = t.list.find((y) => y.id === id);
    return x?.kind === 'session' ? x.layout : null;
  };
  t = mergeTab(t, 't:b', 't:a', 'a', 'left');
  assert.deepEqual(ids(t), ['t:a', 't:d'], 'the dragged tab closes');
  assert.equal(t.active, 't:a');
  assert.deepEqual(leaves(panes('t:a')!.root), ['b', 'c', 'a']);
  assert.equal(panes('t:a')!.focus, 'c', 'the terminal that had the keyboard keeps it');
  t = mergeTab(t, 't:d', 't:a', 'a', 'bottom');
  assert.deepEqual(leaves(panes('t:a')!.root), ['b', 'c', 'a', 'd']);
  // No limit: a fifth terminal joins too.
  t = openSession(t, 'e');
  assert.equal(canMerge(t, 't:e', 't:a'), true);
  t = mergeTab(t, 't:e', 't:a', 'a', 'right');
  assert.deepEqual(leaves(panes('t:a')!.root), ['b', 'c', 'a', 'e', 'd']);
  // Onto itself, or a tab that is not a session: nothing.
  assert.equal(canMerge(t, 't:a', 't:a'), false);
  const o = openPage(t, 'overview');
  assert.equal(canMerge(o, 'overview', 't:a'), false);
});

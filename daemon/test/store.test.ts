import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../src/store.ts';

test('events skip exact repeats and are capped per session', () => {
  const st = new Store(':memory:');
  st.addEvent('s1', 1, 'working');
  st.addEvent('s1', 2, 'working');
  st.addEvent('s1', 3, 'waiting', 'Posso?');
  st.addEvent('s1', 4, 'waiting', 'Posso?');
  st.addEvent('s1', 5, 'waiting', 'Outra?');
  assert.deepEqual(st.events('s1').map((e) => e.at), [1, 3, 5]);
  for (let i = 0; i < 600; i++) st.addEvent('s2', i, i % 2 ? 'working' : 'turn');
  const e = st.events('s2');
  assert.equal(e.length, 500);
  assert.equal(e.at(-1)?.at, 599);
  st.close();
});

test('sessions, unseen, recent folders, and workspace removal', () => {
  const st = new Store(':memory:');
  st.addWorkspace({ id: 'w1', name: 'Pagamentos', root: '/r', color: '#fff', createdAt: 1 });
  const base = { name: 'n', command: 'c', workspaceId: 'w1', worktree: null, worktreeRoot: null, branch: null, unseen: false };
  st.saveSession({ ...base, id: 'a', cwd: '/x', createdAt: 1 });
  st.saveSession({ ...base, id: 'b', cwd: '/y', createdAt: 2 });
  st.saveSession({ ...base, id: 'c', cwd: '/x', createdAt: 3 });
  st.saveSession({ ...base, id: 'd', cwd: '/wt', createdAt: 4, worktree: '/wt', worktreeRoot: '/x', branch: 'b' });
  assert.deepEqual(st.recentFolders(), ['/x', '/y'], 'worktrees are not offered as folders');
  st.setUnseen('a', true);
  assert.equal(st.session('a')?.unseen, true);
  st.removeWorkspace('w1');
  assert.equal(st.session('a')?.workspaceId, null);
  assert.deepEqual(st.workspaces(), []);
  st.close();
});

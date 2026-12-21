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

test('removed sessions: newest first, plain shells only with a conversation, gone once restored', () => {
  const st = new Store(':memory:');
  const base = { name: 'claude', cwd: '/x', workspaceId: null, worktree: null, worktreeRoot: null, branch: null, unseen: false };
  st.saveSession({ ...base, id: 'a', command: 'claude', createdAt: 1 });
  st.saveSession({ ...base, id: 'b', command: '', createdAt: 2 });
  st.saveSession({ ...base, id: 'c', command: '', createdAt: 3 });
  st.saveSession({ ...base, id: 'd', name: 'Servidor', command: 'npm run dev', createdAt: 4 });
  st.saveSession({ ...base, id: 'e', command: 'claude', createdAt: 5 });
  st.setRemoved('a', 10, { name: 'Migração do banco', autoName: true, agent: 'claude', resumeId: 'r1' });
  st.setRemoved('b', 11, { name: 'x', autoName: true, agent: null, resumeId: null });
  st.setRemoved('c', 12, { name: 'y', autoName: true, agent: 'claude', resumeId: 'r2' });
  st.setRemoved('d', 13); // removed before names were kept
  assert.deepEqual(st.removed().map((r) => r.id), ['d', 'c', 'a']);
  assert.equal(st.removedSession('a')?.name, 'Migração do banco');
  assert.equal(st.removedSession('a')?.resumeId, 'r1');
  assert.equal(st.removedSession('d')?.name, 'Servidor');
  assert.equal(st.removedSession('d')?.autoName, false);
  assert.equal(st.removedSession('e'), undefined, 'still running');
  st.setRestored('a', 20);
  assert.equal(st.removedSession('a'), undefined);
  assert.deepEqual(st.removed().map((r) => r.id), ['d', 'c']);
  st.close();
});

test('open sessions: what was not removed, in list order, with its conversation and whether it had ended', () => {
  const st = new Store(':memory:');
  const base = { cwd: '/x', workspaceId: null, worktree: null, worktreeRoot: null, branch: null, unseen: false };
  st.saveSession({ ...base, id: 'a', name: 'claude', command: 'claude', createdAt: 1, autoName: true });
  st.saveSession({ ...base, id: 'b', name: 'Servidor', command: 'npm run dev', createdAt: 2, autoName: false });
  st.saveSession({ ...base, id: 'c', name: 'claude', command: 'claude', createdAt: 3 }); // from before auto_name was kept
  st.saveSession({ ...base, id: 'd', name: 'x', command: '', createdAt: 4, autoName: true });
  st.setRemoved('d', 10);
  st.setPositions([{ id: 'a', position: 5 }]);
  st.setResumeId('a', 'r1');
  st.setEnded('b', 9, 0);
  st.updateSession('c', { name: 'Meu nome', workspaceId: null, autoName: false });
  const open = st.open();
  assert.deepEqual(open.map((r) => r.id), ['b', 'c', 'a']);
  assert.equal(open[2]!.resumeId, 'r1');
  assert.equal(open[2]!.autoName, true);
  assert.equal(open[0]!.ended, true);
  assert.equal(open[0]!.autoName, false);
  assert.equal(open[1]!.name, 'Meu nome');
  assert.equal(open[1]!.autoName, false);
  st.close();
});

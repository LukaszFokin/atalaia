import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PastSession, SessionInfo, Workspace } from '../../shared/src/protocol.ts';
import { searchPast, searchPrompts, searchSessions } from '../src/search.ts';

const session = (id: string, over: Partial<SessionInfo> = {}) =>
  ({ id, name: id, agent: null, command: '', cwd: '/Users/eu/x', folder: '/Users/eu/x', worktree: null, workspaceId: null, pulls: [], ...over }) as SessionInfo;

const ws: Workspace[] = [{ id: 'w1', name: 'Pagamentos', root: '/Users/eu/pay', color: '#000', createdAt: 0 }];
const list = [
  session('a', { name: 'Retry do webhook', agent: 'claude', command: 'claude', cwd: '/Users/eu/api' }),
  session('b', { name: 'Servidor', command: 'npm run dev', workspaceId: 'w1' }),
  session('c', { name: 'Revisão', worktree: { path: '/tmp/w', branch: 'fix/login' }, pulls: [{ number: 42, title: 'Conserta o login', branch: 'fix/login' } as SessionInfo['pulls'][number]] }),
  session('d', { name: 'Webhook antigo' }),
];
const ids = (q: string) => searchSessions(list, ws, q).map((s) => s.id);

test('sem termos, todas na ordem recebida', () => {
  assert.deepEqual(ids('  '), ['a', 'b', 'c', 'd']);
});

test('cada termo precisa aparecer em algum lugar, sem ligar para maiúscula ou acento', () => {
  assert.deepEqual(ids('revisao'), ['c']);
  assert.deepEqual(ids('WEBHOOK retry'), ['a']);
  assert.deepEqual(ids('pagamentos'), ['b']); // workspace
  assert.deepEqual(ids('npm dev'), ['b']); // comando
  assert.deepEqual(ids('fix/login'), ['c']); // branch
  assert.deepEqual(ids('#42'), ['c']); // pull request
  assert.deepEqual(ids('api claude'), ['a']); // pasta e agente
  assert.deepEqual(ids('nada disso'), []);
});

test('quem começa com o termo vem antes, depois quem tem no nome, depois o resto', () => {
  assert.deepEqual(ids('webhook'), ['d', 'a']);
  assert.deepEqual(ids('eu'), ['a', 'b', 'c', 'd']); // só na pasta: mantém a ordem
});

const past = (id: string, over: Partial<PastSession> = {}): PastSession => ({
  id, name: id, cwd: '/Users/eu/x', command: '', agent: null, workspaceId: null, branch: null, createdAt: 0, removedAt: 0, resumable: false, ...over,
});

test('sessões anteriores: mesmos campos e mesma ordem', () => {
  const old = [
    past('p1', { name: 'Migração do banco', agent: 'claude', command: 'claude', resumable: true }),
    past('p2', { name: 'Build', command: 'npm run build', workspaceId: 'w1', branch: 'feat/migracao' }),
  ];
  const pids = (q: string) => searchPast(old, ws, q).map((p) => p.id);
  assert.deepEqual(pids(''), ['p1', 'p2']);
  assert.deepEqual(pids('migracao'), ['p1', 'p2']); // nome antes de branch
  assert.deepEqual(pids('pagamentos build'), ['p2']);
  assert.deepEqual(pids('claude'), ['p1']);
});

test('sem termos, quem precisa de você vem primeiro, a mais urgente antes', () => {
  const live = [
    session('calma', { kind: 'agent', state: 'working', unseen: false, stateSince: 1 }),
    session('falhou', { kind: 'command', state: 'failed', unseen: true, stateSince: 5 }),
    session('shell', { kind: 'shell', state: 'waiting', unseen: true, stateSince: 9 }), // shell nunca precisa de você
    session('pergunta', { kind: 'agent', state: 'waiting', unseen: false, stateSince: 2 }),
    session('terminou', { kind: 'agent', state: 'idle', unseen: true, stateSince: 8 }),
  ];
  assert.deepEqual(searchSessions(live, ws, '').map((s) => s.id), ['pergunta', 'falhou', 'terminou', 'calma', 'shell']);
  // Com termos, vale a relevância da busca, não a urgência.
  assert.deepEqual(searchSessions(live, ws, 'eu').map((s) => s.id), ['calma', 'falhou', 'shell', 'pergunta', 'terminou']);
});

test('prompts salvos: pelo nome ou pelo texto, os do nome primeiro', () => {
  const prompts = [
    { id: 'a', name: 'Abrir PR', text: 'abre o pull request com um resumo' },
    { id: 'b', name: 'Testes', text: 'roda os testes e corrige o que quebrar' },
    { id: 'c', name: 'Revisão', text: 'revisa o diff antes do PR' },
  ];
  const ids = (q: string) => searchPrompts(prompts, q).map((p) => p.id);
  assert.deepEqual(ids(''), ['a', 'b', 'c']);
  assert.deepEqual(ids('pr'), ['a', 'c']); // nome antes de texto
  assert.deepEqual(ids('revisao'), ['c']); // sem acento
  assert.deepEqual(ids('corrige testes'), ['b']);
  assert.deepEqual(ids('nada'), []);
});

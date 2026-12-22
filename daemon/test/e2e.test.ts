import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { after, before, test } from 'node:test';
import WebSocket from 'ws';
import { loadConfig, type Config } from '../src/config.ts';
import { createGateway } from '../src/gateway.ts';
import { installClaudeAdapter } from '../src/adapters.ts';
import { Auth, requestSignature } from '../src/auth.ts';
import { isLoginLink, localRequest, NotAtalaia } from '../src/client.ts';
import { Notifier } from '../src/notify.ts';
import { SessionManager } from '../src/sessions.ts';
import { tmux } from '../src/tmux/server.ts';
import { Store } from '../src/store.ts';
import { SettingsStore } from '../src/settings.ts';
import { followLanguage } from '../src/language.ts';
import type { DirListing, FileDiff, FilesResponse, FileText, Notice, PastSession, SessionInfo, TimelineEvent, Workspace } from '../../shared/src/protocol.ts';

// Runs a real daemon against a throwaway tmux server (own socket, own home).
let cfg: Config;
let sessions: SessionManager;
let server: ReturnType<typeof createGateway>;
let base: string;
let home: string;
let hookScript: string;
let store: Store;
let settings: SettingsStore;
let auth: Auth;
let login: string;
const systemNotices: Notice[] = [];
const pickerStarts: (string | null)[] = [];
let pickerAnswer: string | null = null;

before(async () => {
  home = mkdtempSync(join(tmpdir(), 'torre-test-'));
  const port = 40000 + Math.floor(Math.random() * 20000);
  cfg = loadConfig({ ...process.env, TORRE_HOME: home, TORRE_PORT: String(port), TORRE_TMUX_SOCKET: 'torre-test-' + process.pid, TORRE_DEV: '' });
  const tmuxPath = execFileSync('/bin/sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).trim();
  const claudeSettings = installClaudeAdapter(home, tmuxPath);
  hookScript = join(home, 'claude-hook.mjs');
  store = new Store(join(home, 'torre.db'));
  // A stand-in gh: prints whatever pull requests the test wrote, and says where it was asked from.
  const gh = join(home, 'gh');
  writeFileSync(gh, `#!/bin/sh\npwd >> '${join(home, 'gh-asked')}'\ncat '${join(home, 'pulls.json')}'\n`, { mode: 0o755 });
  writeFileSync(join(home, 'pulls.json'), '[]');
  sessions = new SessionManager(cfg.tmux, { claudeSettings, store, worktreesDir: join(home, 'worktrees'), baselinesDir: join(home, 'baselines'), gh, claudeProjects: join(home, 'claude-projects') });
  await sessions.start(200);
  const notifier = new Notifier('auto', { system: (n) => systemNotices.push(n) });
  sessions.on('notice', (n) => notifier.notify(n));
  auth = new Auth(cfg.token, store);
  login = auth.newLogin();
  settings = new SettingsStore(join(home, 'settings.json'));
  server = createGateway(cfg, sessions, notifier, auth, async (start) => {
    pickerStarts.push(start);
    return pickerAnswer;
  }, null, settings);
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  base = `http://127.0.0.1:${port}`;
});

after(() => {
  sessions.stop();
  server.close();
  store.close();
  try {
    execFileSync('tmux', ['-L', cfg.tmux.socket, 'kill-server'], { stdio: 'ignore' });
  } catch {}
  rmSync(home, { recursive: true, force: true });
});

const cookie = () => `torre_auth=${login}`;

test('rejects requests without the auth cookie', async () => {
  const res = await fetch(`${base}/api/sessions`);
  assert.equal(res.status, 401);
});

test('rejects a foreign Host header (DNS rebinding)', async () => {
  // fetch() will not let us override Host, so use a raw request.
  const status = await new Promise<number>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: cfg.port, path: '/api/sessions', headers: { Host: 'evil.example:80', Cookie: cookie() } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('login: the token never works in a URL; a one-time link works once', async () => {
  for (const q of [`token=${cfg.token}`, 'code=nope', '']) {
    const r = await fetch(`${base}/auth?${q}`, { redirect: 'manual' });
    assert.equal(r.status, 401, q);
  }
  const noBearer = await fetch(`${base}/api/login-link`, { method: 'POST', headers: { Authorization: 'Bearer errado' } });
  assert.equal(noBearer.status, 401);
  // A program on this Mac with the token file asks for a link (no Origin needed).
  const link = await fetch(`${base}/api/login-link`, { method: 'POST', headers: { Authorization: `Bearer ${cfg.token}` } });
  assert.equal(link.status, 200);
  const { url } = (await link.json()) as { url: string };
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/auth\?code=[\w-]{20,}$/);
  assert.ok(!url.includes(cfg.token));
  const first = await fetch(url, { redirect: 'manual' });
  assert.equal(first.status, 302);
  const set = first.headers.get('set-cookie') ?? '';
  assert.match(set, /HttpOnly; SameSite=Strict/);
  const browser = /torre_auth=([^;]+)/.exec(set)![1]!;
  assert.ok(!set.includes(cfg.token), 'the cookie is not the token');
  assert.equal((await fetch(url, { redirect: 'manual' })).status, 401, 'a link works only once');

  const ok = await fetch(`${base}/api/sessions`, { headers: { Cookie: `torre_auth=${browser}` } });
  assert.equal(ok.status, 200);
  const old = await fetch(`${base}/api/sessions`, { headers: { Cookie: `torre_auth=${cfg.token}` } });
  assert.equal(old.status, 401, 'the old cookie (the token itself) no longer works');

  const out = await fetch(`${base}/api/logout`, { method: 'POST', headers: { Cookie: `torre_auth=${browser}`, Origin: base } });
  assert.equal(out.status, 204);
  assert.equal((await fetch(`${base}/api/sessions`, { headers: { Cookie: `torre_auth=${browser}` } })).status, 401, 'logged out');
});

test('local programs: the daemon proves itself first, then each request is signed once', async () => {
  // The client helper: a login link, without the token on the wire.
  const res = await localRequest(base, cfg.token, 'POST', '/api/login-link');
  assert.equal(res.status, 200);
  const { url } = (await res.json()) as { url: string };
  assert.ok(isLoginLink(url, base));
  assert.ok(!isLoginLink('/Users/Shared/x.command', base), 'anything else is refused');
  assert.ok(!isLoginLink(`${base}/auth?code=x' && rm`, base));

  // A daemon that does not know the token cannot pass as Atalaia.
  await assert.rejects(localRequest(base, 'outro-token', 'GET', '/api/sessions'), NotAtalaia);

  // By hand: a signature works once, only for its method and path, only with a nonce from this daemon.
  const hello = async () => ((await (await fetch(`${base}/api/hello?c=abcdefghijklmnop1234`)).json()) as { nonce: string }).nonce;
  const signed = (nonce: string, method: string, path: string, token = cfg.token) => ({ Authorization: `Atalaia ${nonce}.${requestSignature(token, nonce, method, path)}` });
  let n = await hello();
  assert.equal((await fetch(`${base}/api/sessions`, { headers: signed(n, 'GET', '/api/sessions') })).status, 200);
  assert.equal((await fetch(`${base}/api/sessions`, { headers: signed(n, 'GET', '/api/sessions') })).status, 401, 'replay');
  n = await hello();
  assert.equal((await fetch(`${base}/api/workspaces`, { headers: signed(n, 'GET', '/api/sessions') })).status, 401, 'other path');
  n = await hello();
  assert.equal((await fetch(`${base}/api/sessions`, { headers: signed(n, 'GET', '/api/sessions', 'errado') })).status, 401, 'wrong token');
  assert.equal((await fetch(`${base}/api/sessions`, { headers: signed('naoemitidonaoemitido', 'GET', '/api/sessions') })).status, 401, 'nonce not issued here');
  assert.equal((await fetch(`${base}/api/hello?c=x`)).status, 400);
});

test('rejects a POST from another origin even with the cookie', async () => {
  const res = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: cookie(), Origin: 'https://evil.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd: '/tmp', command: 'cat' }),
  });
  assert.equal(res.status, 403);
});

test('rejects a WebSocket from another origin', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${cfg.port}/ws/events`, { headers: { Cookie: cookie(), Origin: 'https://evil.example' } });
  const status = await new Promise<number>((resolve) => {
    ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
    ws.on('open', () => resolve(101));
    ws.on('error', () => {});
  });
  assert.equal(status, 403);
});

test('creates a session, streams output, takes input with accents, reports exit', async () => {
  const create = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: cookie(), Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd: '/tmp', command: "echo pronto; read linha; echo \"recebi:$linha\"; exit 3", name: 'teste' }),
  });
  assert.equal(create.status, 201);
  const { session } = (await create.json()) as { session: { id: string; name: string } };
  assert.equal(session.name, 'teste');

  const ws = new WebSocket(`ws://127.0.0.1:${cfg.port}/ws/term/${session.id}`, { headers: { Cookie: cookie(), Origin: base } });
  let screen = '';
  let exitCode: number | null | undefined;
  ws.on('message', (data, isBinary) => {
    if (isBinary) screen += data.toString();
    else {
      const msg = JSON.parse(data.toString());
      if (msg.t === 'exited') exitCode = msg.code;
    }
  });
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'resize', cols: 100, rows: 30 }));

  await waitFor(() => screen.includes('pronto'), 'prompt output');
  ws.send(JSON.stringify({ t: 'input', data: 'olá ção\r' }));
  await waitFor(() => screen.includes('recebi:olá ção'), 'echoed input');
  await waitFor(() => exitCode !== undefined, 'exit notice');
  assert.equal(exitCode, 3);

  const list = (await (await fetch(`${base}/api/sessions`, { headers: { Cookie: cookie() } })).json()) as { sessions: Array<{ id: string; status: string; exitCode: number }> };
  const s = list.sessions.find((x) => x.id === session.id);
  assert.equal(s?.status, 'exited');
  assert.equal(s?.exitCode, 3);
  ws.close();

  const del = await fetch(`${base}/api/sessions/${session.id}`, { method: 'DELETE', headers: { Cookie: cookie(), Origin: base } });
  assert.equal(del.status, 200);
});

test('reconnecting to a full-screen app shows its screen, not the shell behind it', async () => {
  const create = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: cookie(), Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd: '/tmp', command: "echo NORMAL-LINE; printf '\\033[?1049h\\033[HTELA-ALT'; sleep 30" }),
  });
  const { session } = (await create.json()) as { session: { id: string } };
  await new Promise((r) => setTimeout(r, 1500));
  const ws = new WebSocket(`ws://127.0.0.1:${cfg.port}/ws/term/${session.id}`, { headers: { Cookie: cookie(), Origin: base } });
  let snapshot = '';
  ws.on('message', (data, isBinary) => {
    if (isBinary) snapshot += data.toString();
  });
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'resize', cols: 80, rows: 24 }));
  await waitFor(() => snapshot.includes('TELA-ALT'), 'alternate screen content');
  const altAt = snapshot.indexOf('\x1b[?1049h');
  assert.ok(altAt !== -1, 'switches to the alternate screen');
  assert.ok(snapshot.indexOf('TELA-ALT') > altAt, 'draws the app after switching');
  ws.close();
});

async function createSession(command: string): Promise<string> {
  const res = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: cookie(), Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd: '/tmp', command }),
  });
  assert.equal(res.status, 201);
  return ((await res.json()) as { session: SessionInfo }).session.id;
}

async function getSession(id: string): Promise<SessionInfo | undefined> {
  const res = await fetch(`${base}/api/sessions`, { headers: { Cookie: cookie() } });
  return ((await res.json()) as { sessions: SessionInfo[] }).sessions.find((s) => s.id === id);
}

async function waitForSession(id: string, cond: (s: SessionInfo) => boolean, what: string): Promise<SessionInfo> {
  let last: SessionInfo | undefined;
  try {
    await waitFor(() => !!last && cond(last), what, 8000, async () => {
      last = await getSession(id);
    });
  } catch (err) {
    // Say what the session looked like, so a failure on CI can be understood from the log.
    const { id: _id, ...seen } = last ?? ({} as SessionInfo);
    throw new Error(`${(err as Error).message}; last seen: ${JSON.stringify(seen)}`);
  }
  return last!;
}

test('a bell marks the session as waiting and unseen, notifies, and clears when you look and answer', async () => {
  const id = await createSession("sleep 1; printf 'Posso apagar a pasta? '; printf '\\a'; read r; echo ok; sleep 30");
  const s = await waitForSession(id, (s) => s.state === 'waiting', 'waiting state');
  assert.equal(s.unseen, true);
  assert.match(s.lastLine, /Posso apagar a pasta\?/);
  await waitFor(() => systemNotices.some((n) => n.sessionId === id), 'system notification');
  const n = systemNotices.find((n) => n.sessionId === id)!;
  assert.equal(n.kind, 'waiting');
  assert.match(n.title, /esperando você/);

  const ws = new WebSocket(`ws://127.0.0.1:${cfg.port}/ws/term/${id}`, { headers: { Cookie: cookie(), Origin: base } });
  await new Promise((r) => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'resize', cols: 80, rows: 24 }));
  await waitForSession(id, (s) => !s.unseen, 'seen after opening');
  ws.send(JSON.stringify({ t: 'input', data: 'sim\r' }));
  await waitForSession(id, (s) => s.state !== 'waiting', 'answered');
  ws.close();
});

test('a confirmation left on screen counts as waiting even without a bell', async () => {
  const id = await createSession("sleep 0.5; printf 'Apagar 3 arquivos? [y/N] '; read r; echo feito; sleep 30");
  const s = await waitForSession(id, (s) => s.state === 'waiting', 'waiting from screen');
  assert.equal(s.notice, 'Apagar 3 arquivos? [y/N]');
  await waitFor(() => systemNotices.some((n) => n.sessionId === id && n.kind === 'waiting'), 'notice');
  // The notice carries the question's options, to answer from it (the app shows them as buttons).
  assert.deepEqual(systemNotices.find((n) => n.sessionId === id && n.kind === 'waiting')!.options, ['Sim', 'Não']);
});

test('Claude hooks: Stop means your turn, a permission Notification means a question', async () => {
  const hook = (json: string) => `echo '${json}' | node '${hookScript}'`;
  const id = await createSession(
    `sleep 0.5; ${hook('{"hook_event_name":"UserPromptSubmit","session_id":"0a1b2c3d-1111-2222-3333-444455556666"}')}; sleep 1; ${hook('{"hook_event_name":"Stop"}')}; sleep 2; ` +
      `${hook('{"hook_event_name":"UserPromptSubmit"}')}; sleep 1; ${hook('{"hook_event_name":"Notification","message":"Claude needs your permission to use Bash","notification_type":"permission_prompt"}')}; sleep 30`,
  );
  await waitForSession(id, (s) => s.state === 'waiting' && s.waitReason === 'turn', 'your turn');
  await waitFor(() => systemNotices.some((n) => n.sessionId === id && n.kind === 'turn'), 'turn notice');
  // An agent whose turn ended takes a typed reply from the notice.
  assert.equal(systemNotices.find((n) => n.sessionId === id && n.kind === 'turn')!.canReply, true);
  const s = await waitForSession(id, (s) => s.waitReason === 'ask', 'permission question');
  assert.equal(s.notice, 'Claude needs your permission to use Bash');
  // The conversation's id is kept with the session, to read the pull requests it links.
  const kept = await tmux(cfg.tmux, ['show-options', '-v', '-t', '=' + id + ':', '@torre_claude']);
  assert.equal(kept.trim(), '0a1b2c3d-1111-2222-3333-444455556666');
});

test('quick reply picks a choice, refuses an answer for a question that changed, and sends text', async () => {
  const id = await createSession("sleep 0.5; printf 'Apagar? [y/N] '; read r; echo \"resp=$r\"; sleep 1; printf 'Nome do episódio?\\a'; read n; echo \"nome=$n\"; sleep 30");
  const s = await waitForSession(id, (s) => s.prompt?.options.length === 2, 'prompt with options');
  assert.deepEqual(s.prompt!.options, [{ label: 'Sim' }, { label: 'Não' }]);
  const post = (body: unknown) =>
    fetch(`${base}/api/sessions/${id}/reply`, {
      method: 'POST',
      headers: { Cookie: cookie(), Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const stale = await post({ option: 0, label: 'Outra coisa' });
  assert.equal(stale.status, 400);
  assert.match(((await stale.json()) as { error: string }).error, /pergunta mudou/);
  assert.equal((await post({ option: 0, label: 'Sim' })).status, 204);
  await waitForSession(id, (s) => s.state === 'waiting' && s.notice === null && /Nome do episódio/.test(s.lastLine), 'second question');
  assert.equal((await post({ text: 'Romeu 12' })).status, 204);
  const done = await waitForSession(id, (s) => s.lastLine === 'nome=Romeu 12', 'text answer');
  assert.match(done.lastLine, /nome=Romeu 12/);
  const screen = execFileSync('tmux', ['-L', cfg.tmux.socket, 'capture-pane', '-p', '-t', '=' + id + ':'], { encoding: 'utf8' });
  assert.match(screen, /resp=y/);
});

test('a page that shows notifications gets them instead of macOS', async () => {
  const events = new WebSocket(`ws://127.0.0.1:${cfg.port}/ws/events`, { headers: { Cookie: cookie(), Origin: base } });
  const received: Notice[] = [];
  events.on('message', (data) => {
    const msg = JSON.parse(data.toString()) as { t: string } & Notice;
    if (msg.t === 'notify') received.push(msg);
  });
  await new Promise((r) => events.on('open', r));
  events.send(JSON.stringify({ t: 'notifications', enabled: true }));
  const before = systemNotices.length;
  const id = await createSession("sleep 1; printf '\\033]9;Preciso de você\\007'; sleep 30");
  await waitFor(() => received.some((n) => n.sessionId === id), 'page notification');
  assert.equal(received.find((n) => n.sessionId === id)!.body, 'Preciso de você');
  assert.equal(systemNotices.length, before, 'macOS stays quiet while a page handles it');
  assert.equal((await getSession(id))!.notice, 'Preciso de você');
  events.close();
});

test('a command that fails unwatched shows as failed and unseen', async () => {
  const id = await createSession('sleep 0.5; echo deu ruim; exit 2');
  const s = await waitForSession(id, (s) => s.status === 'exited', 'exit');
  assert.equal(s.state, 'failed');
  await waitForSession(id, (s) => s.unseen && s.lastLine === 'deu ruim', 'unseen with last line');
});

test('a new daemon picks up sessions left running in tmux', async () => {
  const create = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: cookie(), Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd: '/tmp', command: 'sleep 30', name: 'sobrevive' }),
  });
  const { session } = (await create.json()) as { session: { id: string } };
  const second = new SessionManager(cfg.tmux, { gh: null });
  await second.start(10_000);
  try {
    const found = second.list().find((s) => s.id === session.id);
    assert.equal(found?.name, 'sobrevive');
    assert.equal(found?.status, 'running');
  } finally {
    second.stop();
  }
});

async function api<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const res = await fetch(base + path, {
    method,
    headers: { Cookie: cookie(), Origin: base, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : undefined) as T };
}

function gitRepo(): string {
  const dir = join(home, 'repo-' + Math.random().toString(36).slice(2, 8));
  mkdirSync(join(dir, 'src'), { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'src', 'a.txt'), 'a\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return dir;
}

test('workspaces: create, assign a session, remember it across a restart, delete', async () => {
  const bad = await api<{ error: string }>('POST', '/api/workspaces', { name: 'X', root: join(home, 'nao-existe') });
  assert.equal(bad.status, 400);
  const { data } = await api<{ workspace: Workspace }>('POST', '/api/workspaces', { name: 'Fábrica', root: home });
  const ws = data.workspace;
  assert.equal(ws.name, 'Fábrica');
  const created = await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: home, command: 'sleep 30', name: 'no ws', workspaceId: ws.id });
  assert.equal(created.data.session.workspaceId, ws.id);
  const list = await api<{ workspaces: Workspace[]; recentFolders: string[] }>('GET', '/api/workspaces');
  assert.ok(list.data.workspaces.some((w) => w.id === ws.id));
  assert.equal(list.data.recentFolders[0], realpathSync(home));

  const second = new SessionManager(cfg.tmux, { store: new Store(join(home, 'torre.db')), gh: null });
  await second.start(10_000);
  try {
    assert.equal(second.list().find((s) => s.id === created.data.session.id)?.workspaceId, ws.id);
  } finally {
    second.stop();
  }

  assert.equal((await api('DELETE', `/api/workspaces/${ws.id}`)).status, 204);
  assert.equal((await getSession(created.data.session.id))?.workspaceId, null);
});

test('sessions keep the order you drag them into, also after a restart; new ones go to the end', async () => {
  const a = await createSession('sleep 30');
  const b = await createSession('sleep 30');
  const c = await createSession('sleep 30');
  const ids = async () => (await api<{ sessions: SessionInfo[] }>('GET', '/api/sessions')).data.sessions.map((s) => s.id).filter((id) => [a, b, c].includes(id));
  assert.deepEqual(await ids(), [a, b, c]);
  assert.equal((await api('POST', '/api/sessions/order', { ids: [c, a, b] })).status, 204);
  assert.deepEqual(await ids(), [c, a, b]);
  // Only the ones sent trade places.
  assert.equal((await api('POST', '/api/sessions/order', { ids: [b, a] })).status, 204);
  assert.deepEqual(await ids(), [c, b, a]);
  assert.equal((await api('POST', '/api/sessions/order', { ids: [a, 'nope'] })).status, 400);
  assert.equal((await api('POST', '/api/sessions/order', { ids: [a, a] })).status, 400);
  const d = await createSession('sleep 30');
  const all = (await api<{ sessions: SessionInfo[] }>('GET', '/api/sessions')).data.sessions.map((s) => s.id);
  assert.equal(all.at(-1), d);

  const second = new SessionManager(cfg.tmux, { store: new Store(join(home, 'torre.db')), gh: null });
  await second.start(10_000);
  try {
    assert.deepEqual(second.list().map((s) => s.id).filter((id) => [a, b, c].includes(id)), [c, b, a]);
  } finally {
    second.stop();
  }
});

test('a session in its own worktree runs on a new branch in the same subfolder, and removal can delete it', async () => {
  const repo = gitRepo();
  const folder = await api<{ exists: boolean; repo: { root: string; branch: string } | null }>('GET', `/api/folder?path=${encodeURIComponent(join(repo, 'src'))}`);
  assert.equal(folder.data.repo?.branch, 'main');
  const plain = await api<{ repo: unknown }>('GET', `/api/folder?path=${encodeURIComponent(home)}`);
  assert.equal(plain.data.repo, null);
  const refused = await api<{ error: string }>('POST', '/api/sessions', { cwd: home, command: 'sleep 30', worktree: {} });
  assert.equal(refused.status, 400);
  assert.match(refused.data.error, /não é um repositório git/);

  const { data, status } = await api<{ session: SessionInfo }>('POST', '/api/sessions', {
    cwd: join(repo, 'src'),
    command: 'pwd; git branch --show-current; sleep 30',
    name: 'Retry do webhook',
    worktree: {},
  });
  assert.equal(status, 201, JSON.stringify(data));
  const s = data.session;
  assert.ok(s.worktree, 'has a worktree');
  assert.match(s.worktree.branch, /^torre\/retry-do-webhook-/);
  assert.ok(s.worktree.path.startsWith(join(home, 'worktrees')));
  assert.equal(s.cwd, join(s.worktree.path, 'src'));
  assert.ok(existsSync(join(s.worktree.path, 'src', 'a.txt')));
  await waitForSession(s.id, (x) => x.lastLine === s.worktree!.branch, 'runs on the new branch');
  // Your checkout is untouched.
  assert.equal(execFileSync('git', ['-C', repo, 'branch', '--show-current'], { encoding: 'utf8' }).trim(), 'main');

  // A branch already open in another folder (here, your checkout): the session starts there, on it.
  const taken = await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: repo, command: '', worktree: { branch: 'main' } });
  assert.equal(taken.status, 201);
  assert.equal(realpathSync(taken.data.session.cwd), realpathSync(repo));
  assert.equal(taken.data.session.worktree, null);
  await api('DELETE', `/api/sessions/${taken.data.session.id}`);

  const removed = await api<{ worktreeKept: string | null }>('DELETE', `/api/sessions/${s.id}?worktree=remove`);
  assert.equal(removed.data.worktreeKept, null);
  assert.ok(!existsSync(s.worktree.path), 'worktree folder removed');
});

test('a worktree with changes not committed is kept when removing', async () => {
  const repo = gitRepo();
  const { data } = await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: repo, command: 'sleep 30', worktree: { branch: 'feature/x' } });
  const wt = data.session.worktree!;
  assert.equal(wt.branch, 'feature/x');
  writeFileSync(join(wt.path, 'src', 'a.txt'), 'mudou\n');
  const removed = await api<{ worktreeKept: string | null }>('DELETE', `/api/sessions/${data.session.id}?worktree=remove`);
  assert.match(removed.data.worktreeKept ?? '', /ficou em .*: tem mudança não commitada\.$/);
  assert.ok(existsSync(wt.path));
});

test('dismiss takes a waiting session out of "needs you" and keeps the same question out', async () => {
  const id = await createSession("sleep 1; printf 'Continuar? [y/N] '; read r");
  await waitForSession(id, (s) => s.state === 'waiting', 'waiting');
  const { status, data } = await api<{ session: SessionInfo }>('POST', `/api/sessions/${id}/dismiss`);
  assert.equal(status, 200);
  assert.equal(data.session.state, 'idle');
  assert.equal(data.session.unseen, false);
  await new Promise((r) => setTimeout(r, 1500));
  const after = await waitForSession(id, () => true, 'session');
  assert.notEqual(after.state, 'waiting', 'the question still on screen does not come back');
  assert.equal((await api('POST', '/api/sessions/nope/dismiss')).status, 400);
  await api('DELETE', `/api/sessions/${id}`);
});

test('the timeline records start, waiting with the question, your answer and the end', async () => {
  const id = await createSession("sleep 1; printf 'Continuar? [y/N] '; read r; echo r=$r; sleep 1.5; exit 3");
  const s = await waitForSession(id, (s) => s.state === 'waiting' && (s.prompt?.options.length ?? 0) > 0, 'waiting with options');
  assert.equal((await api('POST', `/api/sessions/${id}/reply`, { option: 0, label: s.prompt!.options[0]!.label })).status, 204);
  await waitForSession(id, (s) => s.state === 'failed', 'exit 3');
  const { data } = await api<{ events: TimelineEvent[] }>('GET', `/api/sessions/${id}/timeline`);
  const kinds = data.events.map((e) => e.kind);
  assert.equal(kinds[0], 'created');
  const waiting = data.events.find((e) => e.kind === 'waiting');
  assert.match(waiting?.text ?? '', /Continuar\?/);
  assert.equal(data.events.find((e) => e.kind === 'answered')?.text, 'Sim');
  assert.equal(data.events.at(-1)?.kind, 'exited');
  assert.equal(data.events.at(-1)?.text, 'código 3');
  assert.ok(data.events.every((e) => !/r=y/.test(e.text ?? '')), 'terminal output is not stored');
});

async function waitFor(cond: () => boolean, what: string, ms = 8000, refresh?: () => Promise<void>): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    await refresh?.();
    if (cond()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('files: what a session changed, its diff, and nothing outside the list', async () => {
  const folder = join(home, 'pasta-' + Math.random().toString(36).slice(2, 8));
  mkdirSync(folder);
  writeFileSync(join(folder, 'velho.txt'), 'x\n');
  await new Promise((r) => setTimeout(r, 30));
  const { data } = await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: folder, command: "printf 'oi\\n' > novo.txt; sleep 30" });
  const id = data.session.id;
  let files: FilesResponse | null = null;
  for (let i = 0; i < 40 && !files?.files.length; i++) {
    await new Promise((r) => setTimeout(r, 250));
    files = (await api<FilesResponse>('GET', `/api/sessions/${id}/files`)).data;
  }
  assert.equal(files!.mode, 'folder');
  assert.deepEqual(files!.files.map((f) => [f.path, f.op, f.added]), [['novo.txt', 'added', 1]]);
  const diff = await api<FileDiff>('GET', `/api/sessions/${id}/diff?path=novo.txt`);
  assert.equal(diff.data.kind, 'diff');
  assert.match(diff.data.text, /^\+oi$/m);
  const outside = await api<{ error: string }>('GET', `/api/sessions/${id}/diff?path=${encodeURIComponent('velho.txt')}`);
  assert.equal(outside.status, 400);
  const baseline = join(home, 'baselines', id + '.gz');
  assert.ok(existsSync(baseline));
  await api('DELETE', `/api/sessions/${id}`);
  assert.ok(!existsSync(baseline), 'start list deleted with the session');
});

test('tree: the folders and files, for a session and for a workspace, never outside it', async () => {
  const folder = join(home, 'arvore-' + Math.random().toString(36).slice(2, 8));
  mkdirSync(join(folder, 'src'), { recursive: true });
  writeFileSync(join(folder, 'src', 'app.ts'), 'export {};\n');
  writeFileSync(join(folder, 'LEIA.md'), 'oi\n');
  const { data } = await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: folder, command: 'sleep 30' });
  const id = data.session.id;
  try {
    const top = await api<DirListing>('GET', `/api/sessions/${id}/tree`);
    assert.deepEqual(top.data.entries, [{ name: 'src', dir: true }, { name: 'LEIA.md', dir: false }]);
    const src = await api<DirListing>('GET', `/api/sessions/${id}/tree?path=src`);
    assert.deepEqual(src.data.entries, [{ name: 'app.ts', dir: false }]);
    const file = await api<FileText>('GET', `/api/sessions/${id}/file?path=src/app.ts`);
    assert.equal(file.data.text, 'export {};\n');
    const saved = await api<FileText>('PUT', `/api/sessions/${id}/file`, { path: 'src/app.ts', text: 'export const b = 1;\n', version: file.data.version });
    assert.equal(saved.status, 200);
    assert.equal(readFileSync(join(folder, 'src', 'app.ts'), 'utf8'), 'export const b = 1;\n');
    assert.equal((await api('PUT', `/api/sessions/${id}/file`, { path: 'src/app.ts', text: 'x', version: file.data.version })).status, 409, 'stale version');
    assert.equal((await api('GET', `/api/sessions/${id}/file?path=${encodeURIComponent('../token')}`)).status, 400);

    const ws = (await api<{ workspace: Workspace }>('POST', '/api/workspaces', { name: 'Árvore', root: folder })).data.workspace;
    const wtop = await api<DirListing>('GET', `/api/workspaces/${ws.id}/tree`);
    assert.equal(wtop.data.entries.length, 2);
    assert.equal((await api<FileText>('GET', `/api/workspaces/${ws.id}/file?path=LEIA.md`)).data.text, 'oi\n');
    await api('DELETE', `/api/workspaces/${ws.id}`);
    assert.equal((await api('GET', `/api/workspaces/${ws.id}/tree`)).status, 400);
  } finally {
    await api('DELETE', `/api/sessions/${id}`);
  }
});

test('media: served with byte ranges, sandboxed, only for changed files', async () => {
  const folder = join(home, 'midia-' + Math.random().toString(36).slice(2, 8));
  mkdirSync(folder);
  await new Promise((r) => setTimeout(r, 30));
  const { data } = await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: folder, command: 'sleep 30' });
  writeFileSync(join(folder, 'clipe.mp4'), Buffer.from('0123456789'));
  const url = `${base}/api/sessions/${data.session.id}/media?path=clipe.mp4`;
  const whole = await fetch(url, { headers: { Cookie: cookie() } });
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get('content-type'), 'video/mp4');
  assert.match(whole.headers.get('content-security-policy') ?? '', /sandbox/);
  assert.equal(await whole.text(), '0123456789');
  const part = await fetch(url, { headers: { Cookie: cookie(), Range: 'bytes=2-5' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await part.text(), '2345');
  const tail = await fetch(url, { headers: { Cookie: cookie(), Range: 'bytes=-3' } });
  assert.equal(await tail.text(), '789');
  const bad = await fetch(url, { headers: { Cookie: cookie(), Range: 'bytes=20-' } });
  assert.equal(bad.status, 416);
  const other = await fetch(`${base}/api/sessions/${data.session.id}/media?path=${encodeURIComponent('../../etc/hosts')}`, { headers: { Cookie: cookie() } });
  assert.equal(other.status, 400);
  const noAuth = await fetch(url);
  assert.equal(noAuth.status, 401);
  await api('DELETE', `/api/sessions/${data.session.id}`);
});

test('a shell beside a session opens where that session is now, in its workspace; exit closes it; clear wipes history', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'torre-beside-')));
  mkdirSync(join(dir, 'sub'));
  const ws = await api<{ workspace: { id: string } }>('POST', '/api/workspaces', { name: 'Lado', root: dir });
  const first = await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: dir, command: '', workspaceId: ws.data.workspace.id });
  const a = first.data.session;
  assert.equal(a.name, basename(dir), 'a shell is named after its folder');
  await api('POST', `/api/sessions/${a.id}/reply`, { text: 'cd sub' });
  const real = join(dir, 'sub');
  let beside: SessionInfo | undefined;
  await waitFor(() => beside?.cwd === real, 'shell beside, in the folder the first one moved to', 8000, async () => {
    beside = (await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: '/', beside: a.id })).data.session;
    if (beside.cwd !== real) await api('DELETE', `/api/sessions/${beside.id}`);
  });
  assert.equal(beside!.name, 'sub');
  const moved = await waitForSession(a.id, (s) => s.folder === real, 'first shell follows its cd');
  assert.equal(moved.name, 'sub', 'an unnamed shell is named after the folder it is in now');
  assert.equal(moved.cwd, dir, 'cwd stays where it started');
  assert.equal(beside!.workspaceId, ws.data.workspace.id);
  const unknown = await api<{ error: string }>('POST', '/api/sessions', { cwd: '/', beside: 'snope' });
  assert.equal(unknown.status, 400);

  // Clear: the scrollback goes, the shell stays.
  const term = new WebSocket(`ws://127.0.0.1:${cfg.port}/ws/term/${beside!.id}`, { headers: { Cookie: cookie(), Origin: base } });
  let screen = '';
  term.on('message', (data, isBinary) => {
    if (isBinary) screen += data.toString();
  });
  await new Promise((r) => term.on('open', r));
  term.send(JSON.stringify({ t: 'resize', cols: 80, rows: 10 }));
  term.send(JSON.stringify({ t: 'input', data: 'for i in $(seq 1 40); do echo linha-$i; done\r' }));
  await waitFor(() => screen.includes('linha-40'), 'output');
  term.send(JSON.stringify({ t: 'clear' }));
  await new Promise((r) => setTimeout(r, 600));
  const history = await tmux(cfg.tmux, ['capture-pane', '-p', '-S', '-200', '-t', '=' + beside!.id + ':']);
  assert.ok(!history.includes('linha-1\n'), 'history cleared');
  term.close();

  // exit closes a plain shell: it leaves the list instead of staying as "Pronta".
  await api('POST', `/api/sessions/${beside!.id}/reply`, { text: 'exit' });
  let gone = false;
  await waitFor(() => gone, 'shell removed after exit', 8000, async () => {
    gone = !(await getSession(beside!.id));
  });
  await api('DELETE', `/api/sessions/${a.id}`);
  await api('DELETE', `/api/workspaces/${ws.data.workspace.id}`);
});

test('pull requests: a session gets yours from the branches it was on, nothing from other branches', async () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'torre-pr-')));
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'one');
  git('remote', 'add', 'origin', 'git@github.com:acme/app.git');
  git('checkout', '-q', '-b', 'feat/login');
  const pull = (n: number, branch: string, extra: object = {}) => ({
    number: n,
    title: `PR ${n}`,
    url: `https://github.com/acme/app/pull/${n}`,
    isDraft: false,
    reviewDecision: 'REVIEW_REQUIRED',
    headRefName: branch,
    statusCheckRollup: [{ __typename: 'CheckRun', status: 'COMPLETED', conclusion: 'SUCCESS' }],
    updatedAt: '2026-12-15T10:00:00Z',
    reviewRequests: [{ __typename: 'User', login: 'ana' }],
    ...extra,
  });
  writeFileSync(join(home, 'pulls.json'), JSON.stringify([pull(7, 'feat/login'), pull(8, 'other', { isDraft: true })]));
  const res = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { Cookie: cookie(), Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ cwd: repo, command: '' }),
  });
  const id = ((await res.json()) as { session: SessionInfo }).session.id;
  try {
    const refresh = async () => {
      const r = await fetch(`${base}/api/pulls/refresh`, { method: 'POST', headers: { Cookie: cookie(), Origin: base } });
      assert.equal(r.status, 200);
      return (await r.json()) as { checkedAt: number | null; error: string | null };
    };
    let s: SessionInfo | undefined;
    await waitFor(() => !!s?.pulls.length, 'pull request on the session', 8000, async () => {
      await refresh();
      s = await getSession(id);
    });
    assert.deepEqual(
      s!.pulls.map((p) => [p.number, p.repo, p.branch, p.review, p.checks, p.reviewers]),
      [[7, 'acme/app', 'feat/login', 'waiting', 'pass', ['ana']]],
    );
    const news: Notice[] = [];
    const listen = (n: Notice) => n.kind === 'pull' && news.push(n);
    sessions.on('notice', listen);
    // Moving on to another branch keeps the pull request of the branch it was on.
    git('checkout', '-q', 'main');
    writeFileSync(join(home, 'pulls.json'), JSON.stringify([pull(7, 'feat/login', { reviewDecision: 'APPROVED', statusCheckRollup: [{ status: 'IN_PROGRESS', conclusion: '' }] })]));
    await waitFor(() => s?.pulls[0]?.review === 'approved', 'approved', 8000, async () => {
      await refresh();
      s = await getSession(id);
    });
    assert.equal(s!.pulls[0]!.checks, 'pending');
    // Approved: a notice, with the pull request's page. Then its checks fail: another.
    assert.deepEqual(news.map((n) => [n.sessionId, n.title, n.link]), [[id, 'PR #7 aprovado', 'https://github.com/acme/app/pull/7']]);
    writeFileSync(join(home, 'pulls.json'), JSON.stringify([pull(7, 'feat/login', { reviewDecision: 'APPROVED', statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'FAILURE' }] })]));
    await waitFor(() => news.length === 2, 'CI failure notice', 8000, async () => void (await refresh()));
    assert.equal(news[1]!.title, 'PR #7: o CI falhou');
    sessions.off('notice', listen);
    // A merged or closed one leaves the list.
    writeFileSync(join(home, 'pulls.json'), '[]');
    const status = await refresh();
    assert.equal(status.error, null);
    assert.ok(status.checkedAt);
    assert.deepEqual((await getSession(id))!.pulls, []);
    // A broken gh says so, and keeps what it had.
    writeFileSync(join(home, 'pulls.json'), JSON.stringify([pull(7, 'feat/login')]));
    await refresh();
    writeFileSync(join(home, 'gh'), '#!/bin/sh\necho "gh: To get started with GitHub CLI, please run:  gh auth login" >&2\nexit 4\n', { mode: 0o755 });
    const broken = await refresh();
    assert.match(broken.error ?? '', /gh auth login/);
    assert.deepEqual((await getSession(id))!.pulls.map((p) => p.number), [7]);
  } finally {
    await fetch(`${base}/api/sessions/${id}`, { method: 'DELETE', headers: { Cookie: cookie(), Origin: base } });
    rmSync(repo, { recursive: true, force: true });
  }
});

test("pull requests: a session gets the ones its Claude conversations linked, wherever Claude worked", async () => {
  // Claude ran in this session: its conversation id is in the session's tmux option, and its file
  // (in Claude's projects folder) says it linked a pull request. The terminal's folder is not git.
  const cid = '7e57c0de-0000-4000-8000-00000000aaaa';
  mkdirSync(join(home, 'claude-projects', '-tmp'), { recursive: true });
  writeFileSync(
    join(home, 'claude-projects', '-tmp', cid + '.jsonl'),
    JSON.stringify({ type: 'user', cwd: '/nowhere/worktree', gitBranch: 'feat/api' }) + '\n' +
      JSON.stringify({ type: 'pr-link', sessionId: cid, prNumber: 21, prUrl: 'https://github.com/acme/api/pull/21', prRepository: 'acme/api' }) + '\n',
  );
  // Like gh, answers only about the repository asked (--repo owner/name), once per question.
  writeFileSync(
    join(home, 'gh'),
    `#!/bin/sh\necho "$@" >> '${join(home, 'gh-asked')}'\nrepo=$4\nnode -e 'const r=process.argv[1].toLowerCase();console.log(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[2],"utf8")).filter(p=>p.url.toLowerCase().startsWith("https://github.com/"+r+"/pull/"))))' "$repo" '${join(home, 'pulls.json')}'\n`,
    { mode: 0o755 },
  );
  writeFileSync(
    join(home, 'pulls.json'),
    JSON.stringify([
      { number: 21, title: 'API de frete', url: 'https://github.com/acme/api/pull/21', isDraft: false, reviewDecision: '', headRefName: 'feat/api', statusCheckRollup: [], updatedAt: '2026-12-15T10:00:00Z', reviewRequests: [] },
      { number: 22, title: 'De outra pessoa', url: 'https://github.com/acme/api/pull/22', isDraft: false, reviewDecision: '', headRefName: 'other', statusCheckRollup: [], updatedAt: '2026-12-15T10:00:00Z', reviewRequests: [] },
    ]),
  );
  const id = await createSession('');
  try {
    await tmux(cfg.tmux, ['set-option', '-t', '=' + id + ':', '@torre_claude', cid]);
    let s: SessionInfo | undefined;
    await waitFor(() => !!s?.pulls.length, 'linked pull request', 8000, async () => {
      await fetch(`${base}/api/pulls/refresh`, { method: 'POST', headers: { Cookie: cookie(), Origin: base } });
      s = await getSession(id);
    });
    assert.deepEqual(s!.pulls.map((p) => [p.number, p.repo, p.review]), [[21, 'acme/api', 'waiting']]);
    const asked = readFileSync(join(home, 'gh-asked'), 'utf8');
    assert.match(asked, /pr list --repo acme\/api --author @me --state open/);
  } finally {
    await fetch(`${base}/api/sessions/${id}`, { method: 'DELETE', headers: { Cookie: cookie(), Origin: base } });
  }
});

test('rename and move a session; a renamed shell keeps its name after cd', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'torre-rename-')));
  const ws = (await api<{ workspace: Workspace }>('POST', '/api/workspaces', { name: 'Destino', root: dir })).data.workspace;
  const s = (await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: dir, command: '' })).data.session;
  const renamed = await api<{ session: SessionInfo }>('PATCH', `/api/sessions/${s.id}`, { name: '  Build   do app ' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.session.name, 'Build do app');
  assert.equal((await api('PATCH', `/api/sessions/${s.id}`, { workspaceId: 'wnope' })).status, 400);
  const moved = await api<{ session: SessionInfo }>('PATCH', `/api/sessions/${s.id}`, { workspaceId: ws.id });
  assert.equal(moved.data.session.workspaceId, ws.id);
  assert.equal(moved.data.session.name, 'Build do app', 'moving keeps the name');
  assert.equal(store.session(s.id)?.workspaceId, ws.id, 'saved');
  await api('POST', `/api/sessions/${s.id}/reply`, { text: 'cd /' });
  const after = await waitForSession(s.id, (x) => x.folder === '/', 'cd');
  assert.equal(after.name, 'Build do app', 'a name you gave stays');
  assert.equal(after.autoName, false);
  const cleared = await api<{ session: SessionInfo }>('PATCH', `/api/sessions/${s.id}`, { name: '   ' });
  assert.equal(cleared.data.session.name, '/', 'an empty name follows the folder again');
  assert.equal(cleared.data.session.autoName, true);
  assert.equal(cleared.data.session.kind, 'shell');
  const out = await api<{ session: SessionInfo }>('PATCH', `/api/sessions/${s.id}`, { workspaceId: null });
  assert.equal(out.data.session.workspaceId, null);
  assert.equal((await api('PATCH', '/api/sessions/snope', { name: 'x' })).status, 400);
  const edited = await api<{ workspace: Workspace }>('PATCH', `/api/workspaces/${ws.id}`, { name: ' Novo  nome ', color: '#34D399' });
  assert.equal(edited.data.workspace.name, 'Novo nome');
  assert.equal(edited.data.workspace.color, '#34d399');
  assert.equal(store.workspaces().find((w) => w.id === ws.id)?.color, '#34d399', 'saved');
  assert.equal((await api('PATCH', `/api/workspaces/${ws.id}`, { color: 'red; x' })).status, 400);
  assert.equal((await api('PATCH', `/api/workspaces/${ws.id}`, { name: ' ' })).status, 400);
  assert.equal((await api('PATCH', '/api/workspaces/wnope', { name: 'x' })).status, 400);
  await api('DELETE', `/api/sessions/${s.id}`);
  await api('DELETE', `/api/workspaces/${ws.id}`);
});

test('folders suggests the subfolders that complete a typed path', async () => {
  const repo = gitRepo();
  const r = await api<{ folders: string[] }>('GET', `/api/folders?path=${encodeURIComponent(repo + '/s')}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.folders, [join(repo, 'src')]);
});

test('pick-folder asks the picker on this machine and returns its answer; cancel is null', async () => {
  pickerAnswer = '/tmp/escolhida';
  const r = await api<{ path: string | null }>('POST', '/api/pick-folder', { start: '~/Documents' });
  assert.equal(r.data.path, '/tmp/escolhida');
  assert.equal(pickerStarts.at(-1), join(homedir(), 'Documents'));
  pickerAnswer = null;
  assert.equal((await api<{ path: string | null }>('POST', '/api/pick-folder', {})).data.path, null);
  assert.equal(pickerStarts.at(-1), null);
  const foreign = await fetch(`${base}/api/pick-folder`, { method: 'POST', headers: { Cookie: cookie(), Origin: 'http://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(foreign.status, 403, 'other sites cannot open the dialog');
});

test("a Claude session shows its running subagents and background commands, until they end", async () => {
  // A stand-in claude: its hook says which conversation it is, then it stays up.
  const cid = '7e57c0de-0000-4000-8000-00000000bbbb';
  const fake = join(home, 'bin', 'claude');
  mkdirSync(join(home, 'bin'), { recursive: true });
  writeFileSync(fake, `#!/bin/sh\necho '{"hook_event_name":"UserPromptSubmit","session_id":"${cid}"}' | node '${hookScript}'\nsleep 60\n`, { mode: 0o755 });
  const dir = join(home, 'claude-projects', '-work');
  mkdirSync(join(dir, cid, 'subagents'), { recursive: true });
  const file = join(dir, cid + '.jsonl');
  const now = new Date().toISOString();
  writeFileSync(
    file,
    JSON.stringify({ type: 'user', timestamp: now, message: { content: 'sobe o servidor' } }) + '\n' +
      JSON.stringify({ type: 'assistant', timestamp: now, message: { content: [{ type: 'tool_use', id: 'toolu_x', name: 'Bash', input: { command: 'npm run dev', description: 'Servidor', run_in_background: true } }] } }) + '\n' +
      JSON.stringify({ type: 'user', timestamp: now, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_x', content: 'ok' }] }, toolUseResult: { backgroundTaskId: 'bdev1' } }) + '\n',
  );
  writeFileSync(join(dir, cid, 'subagents', 'agent-ax1.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Mapear rotas', requestShape: 'foreground' }));
  writeFileSync(join(dir, cid, 'subagents', 'agent-ax1.jsonl'), '');
  const id = await createSession(fake);
  try {
    const s = await waitForSession(id, (s) => s.tasks.length === 2, 'two running tasks');
    assert.deepEqual(
      s.tasks.map((t) => [t.kind, t.label, t.detail]).sort(),
      [['agent', 'Mapear rotas', 'Explore'], ['command', 'Servidor', 'npm run dev']],
    );
    // What you asked and, once Claude writes back, its answer: for the overview's card.
    assert.deepEqual([s.said?.ask?.text, s.said?.reply], ['sobe o servidor', null]);
    appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: now, message: { content: [{ type: 'text', text: 'Servidor no ar na porta 3000.' }] } }) + '\n');
    const answered = await waitForSession(id, (s) => !!s.said?.reply, 'the reply');
    assert.equal(answered.said?.reply?.text, 'Servidor no ar na porta 3000.');
    appendFileSync(file, JSON.stringify({ type: 'queue-operation', content: '<task-notification> <task-id>bdev1</task-id> <status>killed</status>' }) + '\n');
    const after = await waitForSession(id, (s) => s.tasks.length === 1, 'the command ended');
    assert.equal(after.tasks[0]!.label, 'Mapear rotas');
  } finally {
    await api('DELETE', `/api/sessions/${id}`);
  }
});

test('a Claude stopped at a usage limit gets "continue" a minute after it renews, unless you say no', async () => {
  const cid = '7e57c0de-0000-4000-8000-00000000eeee';
  const fake = join(home, 'bin-limit', 'claude');
  const got = join(home, 'limit-got');
  mkdirSync(join(home, 'bin-limit'), { recursive: true });
  // Says which conversation it is, ends its turn, then notes every line typed into it.
  writeFileSync(
    fake,
    `#!/bin/sh\necho '{"hook_event_name":"UserPromptSubmit","session_id":"${cid}"}' | node '${hookScript}'\necho '{"hook_event_name":"Stop","session_id":"${cid}"}' | node '${hookScript}'\nwhile IFS= read -r l; do echo "$l" >> '${got}'; done\n`,
    { mode: 0o755 },
  );
  const dir = join(home, 'claude-projects', '-limit');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, cid + '.jsonl');
  const record = (text: string, at: number) =>
    JSON.stringify({ type: 'assistant', isApiErrorMessage: true, timestamp: new Date(at).toISOString(), message: { model: '<synthetic>', content: [{ type: 'text', text }] } }) + '\n';
  const later = Math.floor(Date.now() / 1000) + 3600;
  writeFileSync(file, JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { content: 'refatora o login' } }) + '\n' + record(`Claude AI usage limit reached|${later}`, Date.now()));
  const id = await createSession(fake);
  try {
    const s = await waitForSession(id, (s) => !!s.limit, 'the limit');
    assert.equal(s.limit!.resetsAt, later * 1000);
    assert.equal(s.limit!.continueAt, later * 1000 + 60_000, 'a minute after it renews');

    // "Não continuar": nothing planned, and it stays so.
    const off = await api<{ session: SessionInfo }>('POST', `/api/sessions/${id}/continue`, { on: false });
    assert.equal(off.data.session.limit!.continueAt, null);
    assert.ok((await api<{ events: TimelineEvent[] }>('GET', `/api/sessions/${id}/timeline`)).data.events.some((e) => e.text === 'Não vai continuar sozinho depois do limite'));

    // A new limit that already renewed (a minute ago): "continue" goes now that Claude waits for you.
    appendFileSync(file, record(`Claude AI usage limit reached|${Math.floor(Date.now() / 1000) - 120}`, Date.now() + 1000));
    await waitFor(() => existsSync(got) && readFileSync(got, 'utf8').includes('continue'), '"continue" typed', 12_000);
    const after = await waitForSession(id, (s) => s.limit?.continueAt === null, 'nothing planned after it went');
    assert.ok(after.limit, 'still at the limit until Claude answers');
    assert.ok((await api<{ events: TimelineEvent[] }>('GET', `/api/sessions/${id}/timeline`)).data.events.some((e) => e.text === 'Continuou depois do limite de uso'));

    // Claude answered: the limit is past.
    appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Voltei.' }] } }) + '\n');
    await waitForSession(id, (s) => s.limit === null, 'limit cleared');
    assert.equal((await api('POST', `/api/sessions/${id}/continue`, { on: true })).status, 400, 'no limit, nothing to continue');
  } finally {
    await api('DELETE', `/api/sessions/${id}`);
  }
});

test('an ended Claude session can be resumed in its conversation, in the same session', async () => {
  const cid = '7e57c0de-0000-4000-8000-00000000dddd';
  const dir = join(home, 'bin-resume');
  mkdirSync(dir, { recursive: true });
  const runs = join(home, 'resume-runs');
  // First run: its hook says which conversation it is, then it ends. Later runs: note the arguments, stay up.
  writeFileSync(
    join(dir, 'claude'),
    `#!/bin/sh\nif [ -f '${runs}' ]; then echo "$@" >> '${runs}'; sleep 30; exit 0; fi\n` +
      `echo started > '${runs}'\necho '{"hook_event_name":"Stop","session_id":"${cid}"}' | node '${hookScript}'\nsleep 1\nexit 0\n`,
    { mode: 0o755 },
  );
  const id = await createSession(join(dir, 'claude') + ' --model sonnet');
  try {
    const ended = await waitForSession(id, (s) => s.status === 'exited', 'claude ended');
    assert.equal(ended.resumable, true);
    assert.equal(ended.runs, 1);
    const plain = await createSession('sleep 0.2');
    await waitForSession(plain, (s) => s.status === 'exited', 'command ended');
    assert.equal((await getSession(plain))?.resumable, false);
    assert.equal((await api('POST', `/api/sessions/${plain}/resume`)).status, 400);

    const { status, data } = await api<{ session: SessionInfo }>('POST', `/api/sessions/${id}/resume`);
    assert.equal(status, 200);
    assert.equal(data.session.status, 'running');
    assert.equal(data.session.runs, 2);
    await waitFor(() => readFileSync(runs, 'utf8').includes('--resume'), 'claude started again');
    // Same command and flags, plus the conversation.
    assert.match(readFileSync(runs, 'utf8'), new RegExp(`--model sonnet --resume ${cid}`));
    const s = await waitForSession(id, (s) => s.status === 'running', 'running again');
    assert.equal(s.resumable, false);
    assert.equal((await api('POST', `/api/sessions/${id}/resume`)).status, 400);
    await api('DELETE', `/api/sessions/${plain}`);
  } finally {
    await api('DELETE', `/api/sessions/${id}`);
  }
});

test('a removed session can be brought back: same folder and command, its Claude conversation reopened', async () => {
  const cid = '7e57c0de-0000-4000-8000-00000000eeee';
  const dir = join(home, 'bin-restore');
  mkdirSync(dir, { recursive: true });
  const runs = join(home, 'restore-runs');
  // First run: its hook says which conversation it is, then it waits. Later runs: note the arguments.
  writeFileSync(
    join(dir, 'claude'),
    `#!/bin/sh\nif [ -f '${runs}' ]; then echo "$@" >> '${runs}'; sleep 30; exit 0; fi\n` +
      `echo started > '${runs}'\necho '{"hook_event_name":"Stop","session_id":"${cid}"}' | node '${hookScript}'\nsleep 30\n`,
    { mode: 0o755 },
  );
  const past = async () => (await api<{ sessions: PastSession[] }>('GET', '/api/sessions/past')).data.sessions;
  const id = await createSession(join(dir, 'claude') + ' --model sonnet');
  const shell = await createSession('');
  let restored: string | null = null;
  try {
    await waitFor(() => existsSync(runs), 'claude started');
    await waitForSession(id, (s) => s.agent === 'claude', 'claude seen');
    await new Promise((r) => setTimeout(r, 600)); // the hook is read on the next polls
    await api('DELETE', `/api/sessions/${id}`);
    await api('DELETE', `/api/sessions/${shell}`);
    const list = await past();
    const p = list.find((x) => x.id === id);
    assert.ok(p, 'listed among the past ones');
    assert.equal(p.resumable, true);
    assert.equal(p.agent, 'claude');
    assert.ok(!list.some((x) => x.id === shell), 'a plain shell has nothing to bring back');

    const { status, data } = await api<{ session: SessionInfo }>('POST', `/api/sessions/${id}/restore`);
    assert.equal(status, 201);
    restored = data.session.id;
    assert.notEqual(restored, id);
    assert.equal(data.session.cwd, realpathSync('/tmp'));
    assert.equal(data.session.command, join(dir, 'claude') + ' --model sonnet', 'the command stays as you gave it');
    await waitFor(() => readFileSync(runs, 'utf8').includes('--resume'), 'claude started again');
    assert.match(readFileSync(runs, 'utf8'), new RegExp(`--model sonnet --resume ${cid}`));
    assert.ok(!(await past()).some((x) => x.id === id), 'no longer among the past ones');
    assert.equal((await api('POST', `/api/sessions/${id}/restore`)).status, 400);
    assert.equal((await api('POST', `/api/sessions/${restored}/restore`)).status, 400, 'a live session is not a past one');
    const events = (await api<{ events: TimelineEvent[] }>('GET', `/api/sessions/${restored}/timeline`)).data.events;
    assert.ok(events.some((e) => e.text === 'Conversa do Claude retomada'));
  } finally {
    if (restored) await api('DELETE', `/api/sessions/${restored}`);
    if (await getSession(id)) await api('DELETE', `/api/sessions/${id}`);
  }
});

test('after the Mac restarts (tmux gone), open sessions come back with the same id, Claude in its conversation', async () => {
  // Its own tmux server and database, so the "restart" leaves the other tests' sessions alone.
  const opts = { ...cfg.tmux, socket: cfg.tmux.socket + '-reboot' };
  const db = join(home, 'reboot.db');
  const cid = '7e57c0de-0000-4000-8000-00000000b007';
  const dir = join(home, 'bin-reboot');
  mkdirSync(dir, { recursive: true });
  const runs = join(home, 'reboot-runs');
  writeFileSync(
    join(dir, 'claude'),
    `#!/bin/sh\nif [ -f '${runs}' ]; then echo "$@" >> '${runs}'; sleep 30; exit 0; fi\n` +
      `echo started > '${runs}'\necho '{"hook_event_name":"Stop","session_id":"${cid}"}' | node '${hookScript}'\nsleep 30\n`,
    { mode: 0o755 },
  );
  const claudeSettings = installClaudeAdapter(home, execFileSync('/bin/sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).trim());
  const firstStore = new Store(db);
  let first: SessionManager | null = new SessionManager(opts, { claudeSettings, store: firstStore, gh: null });
  let second: SessionManager | null = null;
  try {
    await first.start(200);
    const ws = await first.addWorkspace('Fábrica', home);
    const agent = await first.create({ cwd: home, command: join(dir, 'claude') + ' --model sonnet', name: 'Roteiro', workspaceId: ws.id });
    const shell = await first.create({ cwd: home, command: '' });
    const done = await first.create({ cwd: home, command: 'true' });
    await waitFor(() => existsSync(runs), 'claude started');
    // The conversation is kept in the database as soon as the hook says it, not only when the session goes.
    await waitFor(() => firstStore.open().find((r) => r.id === agent.id)?.resumeId === cid, 'conversation kept');
    await waitFor(() => first!.list().find((s) => s.id === done.id)?.status === 'exited', 'true ended');
    await new Promise((r) => setTimeout(r, 300)); // its end is written on the next poll
    first.stop();
    first = null;
    execFileSync('tmux', ['-L', opts.socket, 'kill-server'], { stdio: 'ignore' });

    second = new SessionManager(opts, { claudeSettings, store: new Store(db), gh: null });
    await second.start(200);
    const list = second.list();
    assert.deepEqual(list.map((s) => s.id), [agent.id, shell.id], 'the open ones, in their order; the ended one is not started again');
    const back = list[0]!;
    assert.equal(back.name, 'Roteiro');
    assert.equal(back.workspaceId, ws.id);
    assert.equal(back.command, join(dir, 'claude') + ' --model sonnet');
    await waitFor(() => readFileSync(runs, 'utf8').includes('--resume'), 'claude started again');
    assert.match(readFileSync(runs, 'utf8'), new RegExp(`--model sonnet --resume ${cid}`));
    assert.ok(second.timeline(agent.id).some((e) => e.text === 'Reaberta depois de um reinício, na mesma conversa do Claude'));
    assert.ok(second.timeline(agent.id).some((e) => e.kind === 'created'), 'its history stays');
    assert.ok(second.past().some((p) => p.id === done.id), 'the ended one goes to Anteriores');
  } finally {
    first?.stop();
    second?.stop();
    firstStore.close();
    try {
      execFileSync('tmux', ['-L', opts.socket, 'kill-server'], { stdio: 'ignore' });
    } catch {}
  }
});

test('o modelo escolhido vai para o agente como --model e fica no comando da sessão', async () => {
  const dir = join(home, 'bin-model');
  mkdirSync(dir, { recursive: true });
  const args = join(home, 'model-args');
  writeFileSync(join(dir, 'claude'), `#!/bin/sh\necho "$@" > '${args}'\nsleep 30\n`, { mode: 0o755 });
  const post = (body: object) => api<{ session: SessionInfo; error?: string }>('POST', '/api/sessions', { cwd: '/tmp', ...body });
  const { status, data } = await post({ command: join(dir, 'claude'), model: 'opus' });
  assert.equal(status, 201);
  const id = data.session.id;
  try {
    assert.equal(data.session.command, `${join(dir, 'claude')} --model 'opus'`);
    await waitFor(() => existsSync(args) && readFileSync(args, 'utf8').trim() === '--model opus', 'claude started with the model');
    const bad = await post({ command: join(dir, 'claude'), model: 'opus;ls' });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error ?? '', /modelo inválido/);
  } finally {
    await api('DELETE', `/api/sessions/${id}`);
  }
});

test('queued messages go to the agent one at a time, each when its turn ends', async () => {
  const cid = '7e57c0de-0000-4000-8000-00000000eeee';
  const dir = join(home, 'bin-queue');
  mkdirSync(dir, { recursive: true });
  const got = join(home, 'queue-got');
  // Says its turn ended; each line it reads starts a turn of 2 s, then ends it.
  const hook = (e: string) => `echo '{"hook_event_name":"${e}","session_id":"${cid}"}' | node '${hookScript}'`;
  writeFileSync(
    join(dir, 'claude'),
    `#!/bin/bash\n${hook('Stop')}\nwhile IFS= read -r line; do\n${hook('UserPromptSubmit')}\necho "$line" >> '${got}'\nsleep 2\n${hook('Stop')}\ndone\n`,
    { mode: 0o755 },
  );
  const id = await createSession(join(dir, 'claude'));
  try {
    await waitForSession(id, (s) => s.waitReason === 'turn', 'first turn ended');
    // A plain shell has no agent to queue for.
    const shell = await createSession('');
    assert.equal((await api('POST', `/api/sessions/${shell}/queue`, { text: 'x' })).status, 400);
    await api('DELETE', `/api/sessions/${shell}`);
    assert.equal((await api('POST', `/api/sessions/${id}/queue`, { text: '  ' })).status, 400);

    // The agent is free: the first goes now; the others wait, even sent at once.
    for (const text of ['um', 'dois', 'tres']) assert.equal((await api('POST', `/api/sessions/${id}/queue`, { text })).status, 200);
    await waitFor(() => existsSync(got) && readFileSync(got, 'utf8') === 'um\n', 'first sent');
    const waiting = (await getSession(id))!.queue;
    assert.deepEqual(waiting.map((m) => m.text), ['dois', 'tres']);
    // Taken out of the queue: never sent.
    const out = await api<{ queue: { text: string }[] }>('DELETE', `/api/sessions/${id}/queue/${waiting[1]!.id}`);
    assert.deepEqual(out.data.queue.map((m) => m.text), ['dois']);
    await waitFor(() => readFileSync(got, 'utf8') === 'um\ndois\n', 'second sent after the turn', 10000);
    await waitForSession(id, (s) => s.queue.length === 0 && s.waitReason === 'turn', 'queue empty');
    await new Promise((r) => setTimeout(r, 2500));
    assert.equal(readFileSync(got, 'utf8'), 'um\ndois\n');
    const events = (await api<{ events: TimelineEvent[] }>('GET', `/api/sessions/${id}/timeline`)).data.events;
    assert.deepEqual(events.filter((e) => e.text?.startsWith('Enviada da fila')).map((e) => e.text), ['Enviada da fila: um', 'Enviada da fila: dois']);
  } finally {
    await api('DELETE', `/api/sessions/${id}`);
  }
});

test('file paths in a line: found with spaces and relative to the folder, opened on the Mac', async () => {
  process.env.TORRE_OPEN = 'off';
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'atalaia-paths-')));
  const file = join(dir, 'Vídeo novo', 'narração final.wav');
  mkdirSync(join(dir, 'Vídeo novo'));
  writeFileSync(file, '');
  const id = await createSession(`cd '${dir}'; sleep 30`);
  try {
    await waitForSession(id, (s) => s.folder === dir, 'session in the folder');
    const text = `- ${file}, e também Vídeo novo/narração final.wav:3 e nada.wav`;
    const { status, data } = await api<{ paths: { start: number; end: number; path: string }[] }>('POST', `/api/sessions/${id}/paths`, { text });
    assert.equal(status, 200);
    assert.deepEqual(data.paths.map((p) => p.path), [file, file]);
    assert.equal(text.slice(data.paths[0]!.start, data.paths[0]!.end), file);
    const opened = await api<{ opened: string[] }>('POST', '/api/open', { path: file });
    assert.deepEqual(opened.data.opened, [file]);
    assert.equal((await api('POST', '/api/open', { path: join(dir, 'nada.wav') })).status, 404);
    assert.equal((await api('POST', '/api/open', { path: 'relativo.wav' })).status, 400);
  } finally {
    await api('DELETE', `/api/sessions/${id}`);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('editor: opens the session\'s folder, or a changed file at a line, in the chosen editor', async () => {
  process.env.TORRE_OPEN = 'off';
  const apps = realpathSync(mkdtempSync(join(tmpdir(), 'atalaia-apps-')));
  for (const [name, rel] of [['Code', 'Contents/Resources/app/bin/code'], ['Zed', 'Contents/MacOS/cli']] as const) {
    mkdirSync(join(apps, name + '.app', rel, '..'), { recursive: true });
    writeFileSync(join(apps, name + '.app', rel), '#!/bin/sh\n', { mode: 0o755 });
  }
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'atalaia-ed-')));
  writeFileSync(join(folder, 'velho.txt'), 'x\n');
  process.env.TORRE_APPS = apps;
  await new Promise((r) => setTimeout(r, 30));
  const id = (await api<{ session: SessionInfo }>('POST', '/api/sessions', { cwd: folder, command: "printf 'a\\nb\\n' > novo.txt; sleep 30" })).data.session.id;
  try {
    const list = await api<{ editors: { name: string }[]; current: { name: string } | null }>('GET', '/api/editors');
    assert.deepEqual(list.data.editors.map((e) => e.name), ['Code', 'Zed']);
    assert.equal(list.data.current?.name, 'Code');

    const code = join(apps, 'Code.app/Contents/Resources/app/bin/code');
    assert.deepEqual((await api<{ opened: string[] }>('POST', `/api/sessions/${id}/editor`, {})).data.opened, [code, folder]);
    let opened: { status: number; data: { opened: string[] } } | null = null;
    for (let i = 0; i < 40 && opened?.status !== 200; i++) {
      await new Promise((r) => setTimeout(r, 250));
      opened = await api<{ opened: string[] }>('POST', `/api/sessions/${id}/editor`, { path: 'novo.txt', line: 2 });
    }
    assert.deepEqual(opened!.data.opened, [code, folder, '-g', join(folder, 'novo.txt') + ':2']);
    // Only changed files: nothing else in the folder, nothing outside it.
    assert.equal((await api('POST', `/api/sessions/${id}/editor`, { path: 'velho.txt' })).status, 400);
    assert.equal((await api('POST', `/api/sessions/${id}/editor`, { path: '../../etc/passwd' })).status, 400);

    // The editor chosen in Configurações.
    await api('PATCH', '/api/settings', { editor: join(apps, 'Zed.app') });
    assert.deepEqual((await api<{ opened: string[] }>('POST', `/api/sessions/${id}/editor`, { path: 'novo.txt', line: 1 })).data.opened, [join(apps, 'Zed.app/Contents/MacOS/cli'), folder, join(folder, 'novo.txt') + ':1']);
    await api('PATCH', '/api/settings', { editor: '' });

    process.env.TORRE_APPS = join(apps, 'vazio');
    assert.equal((await api('POST', `/api/sessions/${id}/editor`, {})).status, 404);
  } finally {
    delete process.env.TORRE_APPS;
    await api('DELETE', `/api/sessions/${id}`);
    rmSync(apps, { recursive: true, force: true });
    rmSync(folder, { recursive: true, force: true });
  }
});

test('settings: read, changed in parts, and pushed to every open page', async () => {
  const events = new WebSocket(`ws://127.0.0.1:${cfg.port}/ws/events`, { headers: { Cookie: cookie(), Origin: base } });
  const seen: { theme: string; fontSize: number }[] = [];
  events.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as { t: string; settings?: { theme: string; fontSize: number } };
    if (msg.t === 'settings') seen.push(msg.settings!);
  });
  try {
    await waitFor(() => seen.length === 1, 'settings on connect');
    assert.equal(seen[0]!.theme, 'dark');
    const { status, data } = await api<{ theme: string; fontSize: number; keys: Record<string, string> }>('PATCH', '/api/settings', { theme: 'light', keys: { shell: 'ctrl+alt+KeyS' } });
    assert.equal(status, 200);
    assert.equal(data.theme, 'light');
    assert.equal(data.fontSize, 13);
    await waitFor(() => seen.length === 2, 'settings pushed');
    assert.equal(seen[1]!.theme, 'light');
    assert.deepEqual((await api<{ keys: Record<string, string> }>('GET', '/api/settings')).data.keys, { shell: 'ctrl+alt+KeyS' });
    // Manter acordado vem desligado e só liga quando pedem.
    assert.equal((await api<{ keepAwake: boolean }>('GET', '/api/settings')).data.keepAwake, false);
    assert.equal((await api<{ keepAwake: boolean }>('PATCH', '/api/settings', { keepAwake: true })).data.keepAwake, true);
    // Prompts salvos: the whole list goes each time; what is not whole is dropped.
    const prompts = [{ id: 'p1', name: 'Testes', text: 'roda os testes' }, { id: 'p2', name: '', text: 'sem nome' }];
    const saved = await api<{ prompts: unknown[] }>('PATCH', '/api/settings', { prompts });
    assert.deepEqual(saved.data.prompts, [prompts[0]]);
    assert.deepEqual((await api<{ prompts: unknown[] }>('PATCH', '/api/settings', { theme: 'light' })).data.prompts, [prompts[0]], 'kept when not given');
  } finally {
    events.close();
    settings.update({ theme: 'dark', keys: {}, keepAwake: false, prompts: [] });
  }
});

test('errors come out in the language chosen in the settings', async () => {
  followLanguage(settings, ['pt-BR']);
  try {
    assert.equal((await api<{ error: string }>('POST', '/api/sessions/nope/dismiss')).data.error, 'Sessão não existe');
    await api('PATCH', '/api/settings', { language: 'en' });
    assert.equal((await api<{ error: string }>('POST', '/api/sessions/nope/dismiss')).data.error, 'That session doesn’t exist');
    await api('PATCH', '/api/settings', { language: 'system' });
    assert.equal((await api<{ error: string }>('POST', '/api/sessions/nope/dismiss')).data.error, 'Sessão não existe');
  } finally {
    settings.update({ language: 'pt-BR' });
  }
});

import type { SettingsStore } from './settings.ts';
import { chooseEditor, editorArgs, findEditors, openInEditor } from './editor.ts';
import { findPaths, openPath } from './links.ts';
import { BrowseError, listDir, MAX_SAVE, readText, writeText } from './browse.ts';
import { suggestFolders } from './folders.ts';
import { DEFAULT_SETTINGS, type PlanStatus, type Settings } from '../../shared/src/protocol.ts';
import type { Updates } from './updates.ts';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ReorderSessionsRequest, SaveFileRequest, CreateSessionRequest, CreateWorkspaceRequest, UpdateSessionRequest, UpdateWorkspaceRequest, EventsClientMessage, FolderInfo, ReplyRequest, EventsServerMessage, Notice, TermClientMessage, TermServerMessage, UpdateInfo } from '../../shared/src/protocol.ts';
import { LOGIN_TTL_MS, type Auth } from './auth.ts';
import type { Media } from './changes.ts';
import type { Config } from './config.ts';
import { repoInfo } from './git.ts';
import type { Notifier } from './notify.ts';
import { macFolderPicker, type FolderPicker } from './picker.ts';
import { expandHome, UserError, type SessionManager, type Subscriber } from './sessions.ts';

const COOKIE = 'torre_auth';
const HOW_TO_LOGIN = 'Para entrar, abra o app Atalaia, ou rode <code>npm run open</code> na pasta dele. Isso abre um link de login que vale uma vez.';

/** A small page in Torre's look, for the browser that is not logged in. */
function loginPage(title: string): string {
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Atalaia</title>
<body style="margin:0;height:100vh;display:grid;place-items:center;background:#0f1115;color:#e8eaed;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Helvetica Neue',sans-serif">
<main style="max-width:440px;padding:24px"><h1 style="font-size:18px;margin:0 0 8px">${title}</h1>
<p style="color:#c3c8d0;margin:0">${HOW_TO_LOGIN.replace('<code>', '<code style="font-family:SF Mono,Menlo,monospace;background:#1d2129;padding:1px 5px;border-radius:4px">')}</p></main>`;
}
const MAX_BODY = 64 * 1024;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
};

/**
 * HTTP + WebSocket gateway. Everything here runs a shell on this machine, so:
 * - only 127.0.0.1 is bound;
 * - the Host header must be ours (blocks DNS rebinding);
 * - every request needs a login cookie (from a one-time link) or, for programs on this Mac, the
 *   token from ~/.torre/token in an Authorization header (never in a URL);
 * - state-changing requests and WebSockets need an Origin that is ours (blocks other sites).
 */
export function createGateway(cfg: Config, sessions: SessionManager, notifier: Notifier, auth: Auth, pickFolder: FolderPicker = macFolderPicker, updates: Updates | null = null, settings: SettingsStore | null = null): Server {
  let picking = false;
  const hosts = new Set([`127.0.0.1:${cfg.port}`, `localhost:${cfg.port}`]);
  const origins = new Set([`http://127.0.0.1:${cfg.port}`, `http://localhost:${cfg.port}`]);
  if (cfg.dev) for (const h of ['127.0.0.1', 'localhost']) origins.add(`http://${h}:5173`);

  const hostOk = (req: IncomingMessage) => hosts.has(String(req.headers.host ?? '').toLowerCase());
  const originOk = (req: IncomingMessage) => origins.has(String(req.headers.origin ?? ''));
  /**
   * A program on this Mac that can read the token file: the app and `npm run open` sign each request
   * (Auth.signedOk); a plain `Bearer <token>` still works for scripts and tests. Checked once per
   * request, since a signature spends its nonce.
   */
  const viaToken = new WeakMap<IncomingMessage, boolean>();
  const local = (req: IncomingMessage) => {
    let ok = viaToken.get(req);
    if (ok === undefined) {
      const h = String(req.headers.authorization ?? '');
      const m = /^Bearer (\S+)$/.exec(h);
      ok = m ? auth.tokenOk(m[1]) : auth.signedOk(h, req.method ?? 'GET', req.url ?? '/');
      viaToken.set(req, ok);
    }
    return ok;
  };
  const authed = (req: IncomingMessage) => auth.loginOk(readCookie(req, COOKIE)) || local(req);
  const linkBase = cfg.dev ? 'http://localhost:5173' : `http://127.0.0.1:${cfg.port}`;

  const server = createServer((req, res) => {
    void handle(req, res).catch((err) => {
      if (err instanceof BrowseError) return sendJson(res, err.status, { error: err.message });
      if (err instanceof UserError) return sendJson(res, 400, { error: err.message });
      console.error('[atalaia] request failed:', err);
      sendJson(res, 500, { error: 'Erro interno' });
    });
  });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    setSecurityHeaders(res, cfg.port);
    if (!hostOk(req)) return sendText(res, 403, 'Host não permitido.');
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${cfg.port}`);

    if (url.pathname === '/auth') {
      if (!auth.useCode(url.searchParams.get('code'))) return sendHtml(res, 401, loginPage('Este link de login venceu ou já foi usado'));
      const login = auth.newLogin();
      res.setHeader('Set-Cookie', `${COOKIE}=${login}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(LOGIN_TTL_MS / 1000)}`);
      const session = url.searchParams.get('s');
      res.writeHead(302, { Location: session && /^[a-z0-9]{1,24}$/.test(session) ? `/#s=${session}` : '/' }).end();
      return;
    }

    // The handshake's first half needs no login: it only proves who is listening on this port.
    if (url.pathname === '/api/hello' && req.method === 'GET') {
      const c = url.searchParams.get('c') ?? '';
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(c)) return sendJson(res, 400, { error: 'Nonce inválido' });
      return sendJson(res, 200, auth.hello(c));
    }

    if (!authed(req)) {
      if (url.pathname.startsWith('/api/')) return sendJson(res, 401, { error: 'Não autenticado' });
      return sendHtml(res, 401, loginPage('Você não está logado neste navegador'));
    }

    // Browsers cannot send an Authorization header to another site without its consent (CORS),
    // so the Origin check is for cookie requests.
    if (req.method !== 'GET' && req.method !== 'HEAD' && !local(req) && !originOk(req)) return sendJson(res, 403, { error: 'Origem não permitida' });

    if (url.pathname === '/api/login-link' && req.method === 'POST') {
      // Optionally straight to one session (the menu bar app's list).
      const session = url.searchParams.get('session');
      const to = session && /^[a-z0-9]{1,24}$/.test(session) ? `&s=${session}` : '';
      return sendJson(res, 200, { url: `${linkBase}/auth?code=${auth.newCode()}${to}` });
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      auth.logout(readCookie(req, COOKIE));
      res.writeHead(204, { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` }).end();
      return;
    }

    if (url.pathname === '/api/sessions' && req.method === 'GET') return sendJson(res, 200, { sessions: sessions.list() });
    if (url.pathname === '/api/sessions' && req.method === 'POST') {
      const body = (await readJson(req)) as CreateSessionRequest;
      return sendJson(res, 201, { session: await sessions.create(body) });
    }
    if (url.pathname === '/api/sessions/past' && req.method === 'GET') return sendJson(res, 200, { sessions: sessions.past() });
    if (url.pathname === '/api/sessions/order' && req.method === 'POST') {
      sessions.reorder(((await readJson(req)) as ReorderSessionsRequest).ids);
      res.writeHead(204).end();
      return;
    }
    const r = /^\/api\/sessions\/([a-z0-9]+)\/reply$/.exec(url.pathname);
    if (r && req.method === 'POST') {
      await sessions.reply(r[1]!, (await readJson(req)) as ReplyRequest);
      res.writeHead(204).end();
      return;
    }
    const dm = /^\/api\/sessions\/([a-z0-9]+)\/dismiss$/.exec(url.pathname);
    if (dm && req.method === 'POST') return sendJson(res, 200, { session: sessions.dismiss(dm[1]!) });
    const rs = /^\/api\/sessions\/([a-z0-9]+)\/resume$/.exec(url.pathname);
    if (rs && req.method === 'POST') return sendJson(res, 200, { session: await sessions.resume(rs[1]!) });
    const rt = /^\/api\/sessions\/([a-z0-9]+)\/restore$/.exec(url.pathname);
    if (rt && req.method === 'POST') return sendJson(res, 201, { session: await sessions.restore(rt[1]!) });
    const tl = /^\/api\/sessions\/([a-z0-9]+)\/timeline$/.exec(url.pathname);
    if (tl && req.method === 'GET') return sendJson(res, 200, { events: sessions.timeline(tl[1]!) });
    const fl = /^\/api\/sessions\/([a-z0-9]+)\/files$/.exec(url.pathname);
    if (fl && req.method === 'GET') return sendJson(res, 200, await sessions.files(fl[1]!));
    const md = /^\/api\/sessions\/([a-z0-9]+)\/media$/.exec(url.pathname);
    if (md && (req.method === 'GET' || req.method === 'HEAD')) {
      const media = await sessions.fileMedia(md[1]!, url.searchParams.get('path') ?? '', url.searchParams.get('version') === 'before');
      return sendMedia(req, res, media);
    }
    const df = /^\/api\/sessions\/([a-z0-9]+)\/diff$/.exec(url.pathname);
    if (df && req.method === 'GET') return sendJson(res, 200, await sessions.fileDiff(df[1]!, url.searchParams.get('path') ?? ''));
    // The project's files, for the tree beside the terminal: a folder's entries, or a file's text.
    const br = /^\/api\/(sessions|workspaces)\/([a-z0-9]+)\/(tree|file)$/.exec(url.pathname);
    if (br && req.method === 'GET') {
      const root = await sessions.treeRoot(br[1] === 'sessions' ? { session: br[2]! } : { workspace: br[2]! });
      const path = url.searchParams.get('path') ?? '';
      return sendJson(res, 200, br[3] === 'tree' ? await listDir(root, path) : await readText(root, path));
    }
    if (br && br[3] === 'file' && req.method === 'PUT') {
      const root = await sessions.treeRoot(br[1] === 'sessions' ? { session: br[2]! } : { workspace: br[2]! });
      const body = (await readJson(req, MAX_SAVE * 2 + 4096)) as Partial<SaveFileRequest>;
      if (typeof body.path !== 'string' || typeof body.text !== 'string' || typeof body.version !== 'string') throw new UserError('Faltam path, text e version');
      return sendJson(res, 200, await writeText(root, body.path, body.text, body.version));
    }
    const ct = /^\/api\/sessions\/([a-z0-9]+)\/continue$/.exec(url.pathname);
    if (ct && req.method === 'POST') {
      const on = ((await readJson(req)) as { on?: unknown }).on === true;
      return sendJson(res, 200, { session: sessions.setContinue(ct[1]!, on) });
    }
    const ed = /^\/api\/sessions\/([a-z0-9]+)\/editor$/.exec(url.pathname);
    if (ed && req.method === 'POST') {
      const body = (await readJson(req)) as { path?: unknown; line?: unknown };
      const path = typeof body.path === 'string' && body.path ? body.path : null;
      const line = typeof body.line === 'number' && Number.isInteger(body.line) && body.line > 0 ? body.line : null;
      const editor = chooseEditor(findEditors(), settings?.get().editor ?? '');
      if (!editor) return sendJson(res, 404, { error: 'Nenhum editor de código encontrado em Aplicativos (VS Code, Cursor, Zed, Sublime Text…).' });
      const target = await sessions.editorTarget(ed[1]!, path);
      const opened = await openInEditor(editor, editorArgs(editor, target.folder, target.file, line)).catch((err: Error) => {
        throw new UserError(`Não consegui abrir o ${editor.name}: ${err.message}`);
      });
      return sendJson(res, 200, { opened });
    }
    const m = /^\/api\/sessions\/([a-z0-9]+)$/.exec(url.pathname);
    if (m && req.method === 'PATCH') {
      return sendJson(res, 200, { session: await sessions.update(m[1]!, (await readJson(req)) as UpdateSessionRequest) });
    }
    if (m && req.method === 'DELETE') {
      const result = await sessions.kill(m[1]!, { removeWorktree: url.searchParams.get('worktree') === 'remove' });
      return sendJson(res, 200, result);
    }
    if (url.pathname === '/api/pulls' && req.method === 'GET') {
      return sendJson(res, 200, sessions.pullStatus());
    }
    if (url.pathname === '/api/pulls/refresh' && req.method === 'POST') {
      return sendJson(res, 200, await sessions.refreshPulls());
    }
    if (url.pathname === '/api/usage' && req.method === 'GET') {
      return sendJson(res, 200, await sessions.usageReport());
    }
    if (url.pathname === '/api/editors' && req.method === 'GET') {
      const editors = findEditors();
      const current = chooseEditor(editors, settings?.get().editor ?? '');
      const info = (e: { name: string; app: string }) => ({ name: e.name, app: e.app });
      return sendJson(res, 200, { editors: editors.map(info), current: current && info(current) });
    }
    if (url.pathname === '/api/settings' && req.method === 'GET') {
      return sendJson(res, 200, settings?.get() ?? DEFAULT_SETTINGS);
    }
    if (url.pathname === '/api/settings' && req.method === 'PATCH') {
      if (!settings) return sendJson(res, 404, { error: 'Não encontrado' });
      return sendJson(res, 200, settings.update(await readJson(req)));
    }
    if (url.pathname === '/api/update' && req.method === 'GET') {
      return sendJson(res, 200, updates?.get() ?? { current: '', latest: null, notes: [], checkedAt: null, error: null });
    }
    if (url.pathname === '/api/update/check' && req.method === 'POST') {
      if (!updates) return sendJson(res, 404, { error: 'Não encontrado' });
      return sendJson(res, 200, await updates.check());
    }
    if (url.pathname === '/api/workspaces' && req.method === 'GET') {
      return sendJson(res, 200, { workspaces: sessions.workspaces(), recentFolders: sessions.recentFolders() });
    }
    if (url.pathname === '/api/workspaces' && req.method === 'POST') {
      const body = (await readJson(req)) as CreateWorkspaceRequest;
      return sendJson(res, 201, { workspace: await sessions.addWorkspace(body.name, body.root) });
    }
    const w = /^\/api\/workspaces\/([a-z0-9]+)$/.exec(url.pathname);
    if (w && req.method === 'PATCH') {
      return sendJson(res, 200, { workspace: sessions.updateWorkspace(w[1]!, (await readJson(req)) as UpdateWorkspaceRequest) });
    }
    if (w && req.method === 'DELETE') {
      sessions.removeWorkspace(w[1]!);
      res.writeHead(204).end();
      return;
    }
    // The Mac's folder dialog, on this machine: the browser cannot give a page a folder's path.
    if (url.pathname === '/api/pick-folder' && req.method === 'POST') {
      if (picking) return sendJson(res, 409, { error: 'O seletor de pastas já está aberto.' });
      const body = (await readJson(req)) as { start?: string };
      picking = true;
      try {
        const start = typeof body.start === 'string' && body.start.trim() ? expandHome(body.start.trim()) : null;
        return sendJson(res, 200, { path: await pickFolder(start) });
      } finally {
        picking = false;
      }
    }
    // File paths in a terminal's line, to open with a click: only what exists on this Mac.
    const lp = /^\/api\/sessions\/([a-z0-9]+)\/paths$/.exec(url.pathname);
    if (lp && req.method === 'POST') {
      const text = String(((await readJson(req)) as { text?: unknown }).text ?? '').slice(0, 4000);
      return sendJson(res, 200, { paths: findPaths(text, sessions.folderOf(lp[1]!)) });
    }
    if (url.pathname === '/api/open' && req.method === 'POST') {
      const path = ((await readJson(req)) as { path?: unknown }).path;
      if (typeof path !== 'string' || !path.startsWith('/')) return sendJson(res, 400, { error: 'Caminho inválido.' });
      const args = await openPath(path);
      if (!args) return sendJson(res, 404, { error: 'Esse arquivo não existe mais.' });
      return sendJson(res, 200, { opened: args });
    }
    const q = /^\/api\/sessions\/([a-z0-9]+)\/queue(?:\/(\d+))?$/.exec(url.pathname);
    if (q && !q[2] && req.method === 'POST') {
      await sessions.enqueue(q[1]!, String(((await readJson(req)) as { text?: unknown }).text ?? ''));
      return sendJson(res, 200, { queue: sessions.queueOf(q[1]!) });
    }
    if (q && q[2] && req.method === 'DELETE') {
      sessions.dequeue(q[1]!, Number(q[2]));
      return sendJson(res, 200, { queue: sessions.queueOf(q[1]!) });
    }
    if (url.pathname === '/api/branches' && req.method === 'GET') {
      const path = expandHome(String(url.searchParams.get('path') ?? '').trim() || '~');
      return sendJson(res, 200, await sessions.branchesOf(path));
    }
    if (url.pathname === '/api/folders' && req.method === 'GET') {
      return sendJson(res, 200, { folders: await suggestFolders(String(url.searchParams.get('path') ?? '')) });
    }
    if (url.pathname === '/api/folder' && req.method === 'GET') {
      const path = expandHome(String(url.searchParams.get('path') ?? '').trim() || '~');
      const st = await stat(path).catch(() => null);
      const info: FolderInfo = { exists: !!st?.isDirectory(), repo: st?.isDirectory() ? await repoInfo(path) : null };
      return sendJson(res, 200, info);
    }
    if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'Não encontrado' });

    if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Método não permitido.');
    await serveStatic(cfg.webDist, url.pathname, res);
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const deny = (code: number) => {
      socket.write(`HTTP/1.1 ${code} Forbidden\r\nConnection: close\r\n\r\n`);
      socket.destroy();
    };
    if (!hostOk(req) || !originOk(req) || !authed(req)) return deny(403);
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${cfg.port}`);
    if (url.pathname === '/ws/events') {
      return wss.handleUpgrade(req, socket, head, (ws) => onEvents(ws));
    }
    const m = /^\/ws\/term\/([a-z0-9]+)$/.exec(url.pathname);
    if (m && sessions.has(m[1]!)) {
      return wss.handleUpgrade(req, socket, head, (ws) => onTerm(ws, m[1]!));
    }
    deny(404);
  });

  function onEvents(ws: WebSocket): void {
    const send = (msg: EventsServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    // Several changes often land together (a state flip and a new last line); send one list.
    let queued = false;
    const push = () => {
      if (queued) return;
      queued = true;
      setImmediate(() => {
        queued = false;
        send({ t: 'sessions', sessions: sessions.list() });
      });
    };
    const pushWorkspaces = () => send({ t: 'workspaces', workspaces: sessions.workspaces(), recentFolders: sessions.recentFolders() });
    pushWorkspaces();
    sessions.on('workspaces', pushWorkspaces);
    const pushPast = () => send({ t: 'past', sessions: sessions.past() });
    pushPast();
    sessions.on('past', pushPast);
    const show = (n: Notice) => send({ t: 'notify', ...n });
    push();
    sessions.on('changed', push);
    const pushUpdate = (update: UpdateInfo) => send({ t: 'update', update });
    if (updates) {
      pushUpdate(updates.get());
      updates.on('changed', pushUpdate);
    }
    const pushSettings = (s: Settings) => send({ t: 'settings', settings: s });
    pushSettings(settings?.get() ?? DEFAULT_SETTINGS);
    settings?.on('changed', pushSettings);
    const pushPlan = (plan: PlanStatus) => send({ t: 'plan', plan });
    pushPlan(sessions.plan());
    sessions.on('plan', pushPlan);
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      let msg: EventsClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as EventsClientMessage;
      } catch {
        return;
      }
      if (msg.t === 'notifications') {
        if (msg.enabled === true) notifier.addPage(show);
        else notifier.removePage(show);
      }
    });
    ws.on('close', () => {
      sessions.off('changed', push);
      sessions.off('workspaces', pushWorkspaces);
      sessions.off('past', pushPast);
      updates?.off('changed', pushUpdate);
      settings?.off('changed', pushSettings);
      sessions.off('plan', pushPlan);
      notifier.removePage(show);
    });
  }

  function onTerm(ws: WebSocket, id: string): void {
    const sub: Subscriber = {
      sendBytes: (bytes) => {
        if (ws.readyState === ws.OPEN) ws.send(bytes, { binary: true });
      },
      sendMessage: (msg: TermServerMessage) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    let subscribed = false;
    const subscribe = (cols: number, rows: number) => {
      if (subscribed) return;
      subscribed = true;
      sessions.subscribe(id, sub, cols, rows).catch((err) => {
        sub.sendMessage({ t: 'error', message: err instanceof UserError ? err.message : 'Falha ao abrir a sessão' });
        if (!(err instanceof UserError)) console.error('[atalaia] subscribe failed:', err);
      });
    };
    const fallback = setTimeout(() => subscribe(120, 32), 1000);

    ws.on('message', (raw, isBinary) => {
      if (isBinary) return;
      let msg: TermClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as TermClientMessage;
      } catch {
        return;
      }
      if (msg.t === 'resize' && Number.isFinite(msg.cols) && Number.isFinite(msg.rows)) {
        if (!subscribed) {
          clearTimeout(fallback);
          subscribe(msg.cols, msg.rows);
        } else {
          void sessions.resize(id, msg.cols, msg.rows).catch(() => {});
        }
      } else if (msg.t === 'input' && typeof msg.data === 'string') {
        void sessions.input(id, msg.data).catch(() => {});
      } else if (msg.t === 'visible' && typeof msg.value === 'boolean') {
        sessions.setVisible(id, sub, msg.value);
      } else if (msg.t === 'clear') {
        void sessions.clear(id).catch(() => {});
      }
    });
    ws.on('close', () => {
      clearTimeout(fallback);
      sessions.unsubscribe(id, sub);
    });
  }

  return server;
}

function readCookie(req: IncomingMessage, name: string): string | null {
  for (const part of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

function setSecurityHeaders(res: ServerResponse, port: number): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'`,
  );
}

/**
 * Sends a media file, with byte ranges (video players seek with them). It is shown inside Torre's
 * page; opened on its own it is sandboxed (no script can run from it).
 */
function sendMedia(req: IncomingMessage, res: ServerResponse, media: Media): void {
  const size = 'data' in media ? media.data.length : media.size;
  const headers: Record<string, string | number> = {
    'Content-Type': media.type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "sandbox; default-src 'none'",
  };
  let start = 0;
  let end = size - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (range && (range[1] || range[2])) {
    if (range[1]) {
      start = Number(range[1]);
      if (range[2]) end = Math.min(Number(range[2]), size - 1);
    } else start = Math.max(0, size - Number(range[2]));
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = size ? end - start + 1 : 0;
  res.writeHead(range && (range[1] || range[2]) ? 206 : 200, headers);
  if (req.method === 'HEAD' || !size) {
    res.end();
    return;
  }
  if ('data' in media) res.end(media.data.subarray(start, end + 1));
  else createReadStream(media.file, { start, end }).on('error', () => res.destroy()).pipe(res);
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
}

function sendHtml(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(body);
}

function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' }).end(body);
}

async function readJson(req: IncomingMessage, max = MAX_BODY): Promise<unknown> {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new UserError('Envie JSON');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new UserError('Corpo grande demais');
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new UserError('JSON inválido');
  }
}

async function serveStatic(root: string, pathname: string, res: ServerResponse): Promise<void> {
  const rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  let file = join(root, rel);
  if (file !== root && !file.startsWith(root + sep)) return sendText(res, 403, 'Caminho não permitido.');
  let st = await stat(file).catch(() => null);
  if (!st?.isFile()) {
    file = join(root, 'index.html');
    st = await stat(file).catch(() => null);
    if (!st?.isFile()) return sendText(res, 503, 'Interface não compilada. Rode: npm run build');
  }
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Cache-Control': file.endsWith('index.html') ? 'no-store' : 'public, max-age=31536000, immutable',
  });
  createReadStream(file).pipe(res);
}

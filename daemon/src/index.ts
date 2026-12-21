import { loadConfig } from './config.ts';
import { createGateway } from './gateway.ts';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { installClaudeAdapter } from './adapters.ts';
import { Auth } from './auth.ts';
import { KeepAwake } from './awake.ts';
import { Notifier } from './notify.ts';
import { playFile, writeSounds } from './sounds.ts';
import { SessionManager } from './sessions.ts';
import { Store } from './store.ts';
import { SettingsStore } from './settings.ts';
import { Updates } from './updates.ts';
import { followLanguage } from './language.ts';
import type { Settings, UpdateInfo } from '../../shared/src/protocol.ts';
import { m } from '../../shared/src/i18n/index.ts';

const cfg = loadConfig();
// The hook script calls tmux by full path: Claude may run hooks with a PATH that lacks Homebrew.
const tmuxPath = (() => {
  try {
    return execFileSync('/bin/sh', ['-c', 'command -v tmux'], { env: cfg.tmux.env, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
})();
if (!tmuxPath) {
  // Without tmux there is nothing to run sessions in. Say so plainly; it lands in daemon.log and
  // in what `npm run service -- install` (and the app's "Ligar o Atalaia") shows.
  console.error(`[atalaia] tmux não encontrado (PATH=${cfg.tmux.env?.PATH ?? process.env.PATH}). Instale com: brew install tmux`);
  process.exit(1);
}
const claudeSettings = installClaudeAdapter(cfg.home, tmuxPath);
const store = new Store(join(cfg.home, 'torre.db'));
const sessions = new SessionManager(cfg.tmux, { claudeSettings, limitsFile: join(cfg.home, 'limits.json'), store, worktreesDir: join(cfg.home, 'worktrees'), baselinesDir: join(cfg.home, 'baselines'), gh: process.env.TORRE_GH === 'off' ? null : process.env.TORRE_GH || 'gh' });
const settings = new SettingsStore(join(cfg.home, 'settings.json'));
// Before anything can say something: errors, notices and timeline lines come out in your language.
followLanguage(settings);
sessions.setQuota(settings.get().quota);
sessions.setAutoContinue(settings.get().autoContinue);
settings.on('changed', (s: Settings) => {
  sessions.setQuota(s.quota);
  sessions.setAutoContinue(s.autoContinue);
});
const awake = new KeepAwake();
awake.set(settings.get().keepAwake);
settings.on('changed', (s: Settings) => awake.set(s.keepAwake));
const sounds = cfg.sound ? writeSounds(join(cfg.home, 'sounds')) : null;
const notifier = new Notifier(cfg.notify, { sound: sounds ? (n) => playFile(sounds[n.kind]) : undefined, prefs: () => settings.get() });
sessions.on('error', (err) => console.error('[atalaia] erro:', err));
sessions.on('notice', (n) => notifier.notify(n));
await sessions.start();

const auth = new Auth(cfg.token, store);
const updates = new Updates({ seenFile: join(cfg.home, 'update-seen') });
// Once per new version: a notice like any app's, which opens the notes when clicked.
updates.on('new', (info: UpdateInfo) =>
  notifier.notify({ sessionId: '', kind: 'update', title: m.daemon.updateTitle(info.latest ?? ''), body: m.daemon.updateBody }),
);
updates.start();
const server = createGateway(cfg, sessions, notifier, auth, undefined, updates, settings);
server.listen(cfg.port, '127.0.0.1', () => {
  const base = cfg.dev ? 'http://localhost:5173' : `http://127.0.0.1:${cfg.port}`;
  // A login link only on a terminal you are looking at, never into the service's log file.
  if (process.stdout.isTTY) console.log(`[atalaia] rodando. Link de login (vale uma vez, por 10 minutos):\n\n  ${base}/auth?code=${auth.newCode()}\n`);
  else console.log(`[atalaia] rodando em ${base}.`);
  console.log('[atalaia] Para entrar: abra o app Atalaia, ou rode `npm run open` nesta pasta.');
  console.log(`[atalaia] ${sessions.list().length} sessão(ões) retomada(s) do tmux.`);
});

let stopping = false;
const shutdown = () => {
  // A second signal (Ctrl-C twice, or the terminal closing) while stopping changes nothing.
  if (stopping) return;
  stopping = true;
  // Sessions keep running in tmux; only the daemon stops.
  sessions.stop();
  awake.stop();
  store.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);

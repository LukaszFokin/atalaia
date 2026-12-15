import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NotifyMode } from './notify.ts';
import { TMUX_CONFIG, type TmuxOptions } from './tmux/server.ts';

export interface Config {
  home: string;
  port: number;
  token: string;
  dev: boolean;
  webDist: string;
  /** TORRE_NOTIFY=off turns off macOS notifications (pages can still show their own). */
  notify: NotifyMode;
  /** TORRE_SOUND=off silences Torre's sounds. */
  sound: boolean;
  tmux: TmuxOptions;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const home = env.TORRE_HOME || join(homedir(), '.torre');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  // Only you get in, even if the folder was made some other way: everything inside (token, database,
  // log, worktrees) is protected by it. Not by umask, which would also reach the shells in sessions.
  chmodSync(home, 0o700);

  const tokenPath = join(home, 'token');
  if (!existsSync(tokenPath)) writeFileSync(tokenPath, randomBytes(24).toString('base64url') + '\n', { mode: 0o600 });
  chmodSync(tokenPath, 0o600);
  const token = readFileSync(tokenPath, 'utf8').trim();

  const configPath = join(home, 'tmux.conf');
  writeFileSync(configPath, TMUX_CONFIG);

  const lang = env.LANG && /utf-?8/i.test(env.LANG) ? env.LANG : 'en_US.UTF-8';
  const tmuxEnv: NodeJS.ProcessEnv = { ...env, LANG: lang, LC_CTYPE: env.LC_CTYPE || lang };
  delete tmuxEnv.TMUX;
  delete tmuxEnv.TMUX_PANE;

  return {
    home,
    port: Number(env.TORRE_PORT) || 4477,
    token,
    dev: env.TORRE_DEV === '1',
    notify: env.TORRE_NOTIFY === 'off' ? 'off' : 'auto',
    sound: env.TORRE_SOUND !== 'off',
    webDist: env.TORRE_WEB_DIST || fileURLToPath(new URL('../../web/dist', import.meta.url)),
    tmux: { socket: env.TORRE_TMUX_SOCKET || 'torre', configPath, env: tmuxEnv },
  };
}

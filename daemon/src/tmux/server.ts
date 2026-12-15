import { execFile } from 'node:child_process';

export interface TmuxOptions {
  /** Name for `tmux -L`: our own server, apart from the user's tmux. */
  socket: string;
  /** Config file read when our tmux server starts. */
  configPath: string;
  env: NodeJS.ProcessEnv;
}

/** Arguments that go before every tmux subcommand. */
export function baseArgs(opts: TmuxOptions): string[] {
  return ['-u', '-L', opts.socket, '-f', opts.configPath];
}

export function tmux(opts: TmuxOptions, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('tmux', [...baseArgs(opts), ...args], { env: opts.env, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = String(stderr || err.message).trim();
        reject(Object.assign(new Error(msg), { stderr: msg }));
      } else {
        resolve(stdout);
      }
    });
  });
}

/** True when tmux says there is no server or no sessions, which is not an error for us. */
export function isNoServer(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no server running|error connecting|no sessions/i.test(msg);
}

export const TMUX_CONFIG = `# Written by Torre. Only read by Torre's own tmux server (tmux -L).
set -g status off
set -g escape-time 0
set -g history-limit 10000
set -g remain-on-exit on
set -g mouse off
# Output goes straight to xterm.js, so apps must target xterm, not screen
# (screen-only codes like ESC k would show up as text).
set -g default-terminal "xterm-256color"
set -g window-size latest
set -g allow-rename off
set -g set-titles off
set -g focus-events on
set -g allow-passthrough on
set -g bell-action none
set -g visual-bell off
`;

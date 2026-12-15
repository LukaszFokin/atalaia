// Per-agent adjustments for sessions Torre starts. Your own configuration is never changed: what
// is added here applies to the runs Torre starts, through files in Torre's home.

import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Claude Code hook script. Claude runs it on its hooks; it tells the daemon what happened by setting
 * a tmux pane option (@torre_hook) that the daemon reads. It prints nothing: output from some hooks
 * would become part of the model's context.
 */
function hookScript(tmuxPath: string): string {
  return `// Written by Torre. Claude Code runs this on its hooks inside a Torre session.
import { execFileSync } from 'node:child_process';
const pane = process.env.TMUX_PANE;
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { if (raw.length < 65536) raw += d; });
process.stdin.on('end', () => {
  if (!pane || !process.env.TMUX) return;
  let input = {};
  try { input = JSON.parse(raw); } catch {}
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const value = JSON.stringify({
    e: str(input.hook_event_name, 40) || str(process.argv[2], 40),
    m: str(input.message, 300),
    k: str(input.notification_type, 40),
    // The conversation's id: names its transcript, where Claude records the pull requests it opens.
    s: /^[0-9a-f-]{36}$/i.test(str(input.session_id, 36)) ? str(input.session_id, 36) : '',
    t: Date.now(),
  });
  try {
    execFileSync(${JSON.stringify(tmuxPath)}, ['set-option', '-p', '-t', pane, '@torre_hook', value], { stdio: 'ignore', timeout: 3000 });
  } catch {}
});
`;
}

export const CLAUDE_HOOK_EVENTS = ['UserPromptSubmit', 'Notification', 'Stop'] as const;

/** Writes the hook script and the settings file Claude sessions get. Returns the settings path. */
export function installClaudeAdapter(home: string, tmuxPath: string, nodePath = process.execPath): string {
  const script = join(home, 'claude-hook.mjs');
  writeFileSync(script, hookScript(tmuxPath));
  chmodSync(script, 0o600);
  const hook = (event: string) => [{ hooks: [{ type: 'command', command: `"${nodePath}" "${script}" ${event}`, timeout: 10 }] }];
  const settings = {
    // Also ring the bell: a second, simpler signal if a hook ever fails.
    preferredNotifChannel: 'terminal_bell',
    hooks: Object.fromEntries(CLAUDE_HOOK_EVENTS.map((e) => [e, hook(e)])),
  };
  const path = join(home, 'claude-settings.json');
  writeFileSync(path, JSON.stringify(settings, null, 2) + '\n');
  return path;
}

/** The command line to actually run for what you typed. */
export function commandToRun(command: string, claudeSettings: string | null): string {
  const m = /^(\s*claude)(\s|$)/.exec(command);
  if (m && claudeSettings && !/--settings\b/.test(command) && !claudeSettings.includes("'")) {
    return `${m[1]} --settings '${claudeSettings}'${command.slice(m[1]!.length)}`;
  }
  return command;
}

// Per-agent adjustments for sessions Torre starts. Your own configuration is never changed: what
// is added here applies to the runs Torre starts, through files in Torre's home.

import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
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

/**
 * Claude Code status line for Atalaia's sessions. Claude gives it the context's size and, on Pro and
 * Max plans (or behind a gateway with a spend limit), where the plan's limits stand. It notes the
 * context in a pane option (@torre_status) and the limits in a file, then runs your own status line
 * with the same input, so what you see in Claude stays what you had.
 */
function statusScript(tmuxPath: string, limitsFile: string): string {
  return `// Written by Atalaia. Claude Code runs this as its status line inside an Atalaia session.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const TMUX = ${JSON.stringify(tmuxPath)};
const LIMITS = ${JSON.stringify(limitsFile)};
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => {
  let input = {};
  try { input = JSON.parse(raw) ?? {}; } catch {}
  try { note(input); } catch {}
  yours(input);
});
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
function note(input) {
  const pane = process.env.TMUX_PANE;
  const c = input.context_window ?? {};
  if (pane && process.env.TMUX) {
    const value = JSON.stringify({ p: num(c.used_percentage), u: num(c.total_input_tokens), w: num(c.context_window_size), t: Date.now() });
    execFileSync(TMUX, ['set-option', '-p', '-t', pane, '@torre_status', value], { stdio: 'ignore', timeout: 3000 });
  }
  const r = input.rate_limits;
  if (r && typeof r === 'object') {
    const win = (x) => (x && typeof x === 'object' ? { p: num(x.used_percentage), r: num(x.resets_at) } : null);
    const s = r.spend_limit && typeof r.spend_limit === 'object' ? r.spend_limit : null;
    const out = {
      t: Date.now(),
      five: win(r.five_hour),
      week: win(r.seven_day),
      spend: s && { p: num(s.used_percentage), r: num(s.resets_at), used: num(s.used_usd), limit: num(s.limit_usd), period: typeof s.period === 'string' ? s.period.slice(0, 20) : null },
    };
    const tmp = LIMITS + '.' + process.pid;
    writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    renameSync(tmp, LIMITS);
  }
}
// Your status line: the one Claude would have run without Atalaia's (local, project, then yours).
function command(input) {
  const project = (input.workspace && input.workspace.project_dir) || input.cwd || process.cwd();
  const files = [
    join(project, '.claude', 'settings.local.json'),
    join(project, '.claude', 'settings.json'),
    join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json'),
  ];
  for (const f of files) {
    let s;
    try { s = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
    if (s && s.disableAllHooks === true) return null;
    const line = s && s.statusLine;
    if (line && line.type === 'command' && typeof line.command === 'string' && line.command.trim()) {
      return line.command.includes('claude-status.mjs') ? null : line.command;
    }
  }
  return null;
}
function yours(input) {
  const cmd = command(input);
  if (!cmd) return;
  const child = spawn('/bin/sh', ['-c', cmd], { stdio: ['pipe', 'inherit', 'inherit'] });
  child.on('error', () => process.exit(0));
  child.stdin.on('error', () => {});
  child.stdin.end(raw);
  child.on('exit', (code) => process.exit(code ?? 0));
}
`;
}

/** Your own status line's layout (padding, refresh), kept for the one Atalaia's sessions run. */
function yourStatusLine(): Record<string, unknown> {
  try {
    const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
    const line = JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))?.statusLine;
    const out: Record<string, unknown> = {};
    if (typeof line?.padding === 'number') out.padding = line.padding;
    if (typeof line?.refreshInterval === 'number') out.refreshInterval = line.refreshInterval;
    return out;
  } catch {
    return {};
  }
}

export const CLAUDE_HOOK_EVENTS = ['UserPromptSubmit', 'Notification', 'Stop'] as const;

/** Writes the hook script and the settings file Claude sessions get. Returns the settings path. */
export function installClaudeAdapter(home: string, tmuxPath: string, nodePath = process.execPath): string {
  const script = join(home, 'claude-hook.mjs');
  writeFileSync(script, hookScript(tmuxPath));
  chmodSync(script, 0o600);
  const hook = (event: string) => [{ hooks: [{ type: 'command', command: `"${nodePath}" "${script}" ${event}`, timeout: 10 }] }];
  const status = join(home, 'claude-status.mjs');
  writeFileSync(status, statusScript(tmuxPath, join(home, 'limits.json')));
  chmodSync(status, 0o600);
  const settings = {
    statusLine: { type: 'command', command: `"${nodePath}" "${status}"`, ...yourStatusLine() },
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

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installClaudeAdapter } from '../src/adapters.ts';
import { limitResetsAt, planStatus, quotaPeriod, readLimits } from '../src/plan.ts';
import { contextOf } from '../src/sessions.ts';
import { cleanSettings } from '../src/settings.ts';
import { DEFAULT_SETTINGS, type PlanStatus } from '../../shared/src/protocol.ts';

const HOUR = 3600_000;
const none = { usd: null, day: 1 };

test('plan windows: percent, renewal, and what was used since each began', () => {
  const now = Date.UTC(2026, 11, 15, 12);
  const asked: number[] = [];
  const used = (from: number) => (asked.push(from), { tokens: 1000, cost: 2 });
  const raw = { t: now - 60_000, five: { p: 42.5, r: (now + 2 * HOUR) / 1000 }, week: { p: 61, r: (now + 3 * 24 * HOUR) / 1000 }, spend: null };
  const p = planStatus(raw, none, used, now);
  assert.equal(p.at, now - 60_000);
  assert.deepEqual(p.fiveHour, { percent: 42.5, resetsAt: now + 2 * HOUR, tokens: 1000, cost: 2 });
  assert.equal(p.week!.percent, 61);
  // The 5-hour window began 5 hours before it renews; the week, 7 days before.
  assert.deepEqual(asked, [now - 3 * HOUR, now - 4 * 24 * HOUR]);
  assert.equal(p.spend, null);
  assert.equal(p.quota, null);

  // Past its renewal and not reported again: empty, with no time to renew.
  const later = planStatus(raw, none, used, now + 2 * HOUR + 1);
  assert.equal(later.fiveHour!.percent, 0);
  assert.equal(later.fiveHour!.resetsAt, null);

  // Nothing reported (Enterprise without a gateway): no windows.
  assert.deepEqual(planStatus(null, none, used, now), { at: null, fiveHour: null, week: null, spend: null, quota: null });
});

test('a gateway spend limit and a monthly quota of your own', () => {
  const now = new Date(2026, 11, 15, 12).getTime();
  const raw = { t: now, spend: { p: 104, r: new Date(2027, 0, 1).getTime() / 1000, used: 520, limit: 500, period: 'monthly' } };
  const p = planStatus(raw, { usd: 300, day: 10 }, () => ({ tokens: 5, cost: 120 }), now);
  assert.deepEqual(p.spend, { percent: 104, resetsAt: new Date(2027, 0, 1).getTime(), usedUsd: 520, limitUsd: 500, period: 'monthly' });
  assert.deepEqual(p.quota, { usd: 300, spent: 120, tokens: 5, since: new Date(2026, 11, 10).getTime(), renews: new Date(2027, 0, 10).getTime() });
  // Before the day of this month: it began last month.
  assert.deepEqual(quotaPeriod(20, now), { since: new Date(2026, 10, 20).getTime(), renews: new Date(2026, 11, 20).getTime() });
  assert.deepEqual(quotaPeriod(1, new Date(2027, 0, 1, 0, 0).getTime()), { since: new Date(2027, 0, 1).getTime(), renews: new Date(2027, 1, 1).getTime() });
});

test('the quota setting: dollars or none, a day from 1 to 28', () => {
  assert.deepEqual(cleanSettings({}).quota, { usd: null, day: 1 });
  assert.deepEqual(cleanSettings({ quota: { usd: 250.555, day: 31 } }).quota, { usd: 250.56, day: 28 });
  const base = { ...DEFAULT_SETTINGS, quota: { usd: 100, day: 5 } };
  assert.deepEqual(cleanSettings({ quota: { usd: null } }, base).quota, { usd: null, day: 5 });
  assert.deepEqual(cleanSettings({ quota: { usd: -3, day: 'x' } }, base).quota, { usd: 100, day: 5 });
  assert.deepEqual(cleanSettings({ quota: 'muito' }, base).quota, { usd: 100, day: 5 });
});

test('context from the status line', () => {
  assert.deepEqual(contextOf(JSON.stringify({ p: 34, u: 68000, w: 200000, t: 5 })), { percent: 34, used: 68000, size: 200000, at: 5 });
  assert.equal(contextOf(JSON.stringify({ p: null, u: 50000, w: 200000, t: 5 }))!.percent, 25);
  assert.equal(contextOf(JSON.stringify({ p: null, u: null, w: null })), null);
  assert.equal(contextOf(''), null);
  assert.equal(contextOf('{bad'), null);
});

test('the status line notes the limits and still runs your own', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaia-status-'));
  try {
    const home = join(dir, 'home');
    const config = join(dir, 'claude');
    mkdirSync(home);
    mkdirSync(config);
    // Your status line prints what Claude gave it.
    writeFileSync(join(config, 'settings.json'), JSON.stringify({ statusLine: { type: 'command', command: `cat > '${join(dir, 'seen.json')}'; printf 'minha linha'`, padding: 2 } }));
    const prev = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = config;
    let settingsPath: string;
    try {
      settingsPath = installClaudeAdapter(home, '/usr/bin/false');
    } finally {
      if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = prev;
    }
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8'));
    assert.match(settings.statusLine.command, /claude-status\.mjs/);
    assert.equal(settings.statusLine.padding, 2);
    assert.ok(settings.hooks.Stop);

    const input = JSON.stringify({
      cwd: dir,
      context_window: { used_percentage: 34, total_input_tokens: 68000, context_window_size: 200000 },
      rate_limits: { five_hour: { used_percentage: 42, resets_at: 1797400000 }, seven_day: { used_percentage: 61, resets_at: 1797900000 } },
    });
    const env = { ...process.env, CLAUDE_CONFIG_DIR: config, TMUX: '', TMUX_PANE: '' };
    const out = execFileSync(process.execPath, [join(home, 'claude-status.mjs')], { input, env, encoding: 'utf8' });
    assert.equal(out, 'minha linha');
    assert.equal(readFileSync(join(dir, 'seen.json'), 'utf8'), input);
    const limits = readLimits(join(home, 'limits.json'))!;
    assert.deepEqual([limits.five, limits.week, limits.spend], [{ p: 42, r: 1797400000 }, { p: 61, r: 1797900000 }, null]);

    // No status line of your own: prints nothing. No limits in the input: the last ones stay.
    writeFileSync(join(config, 'settings.json'), '{}');
    const quiet = execFileSync(process.execPath, [join(home, 'claude-status.mjs')], { input: JSON.stringify({ cwd: dir }), env, encoding: 'utf8' });
    assert.equal(quiet, '');
    assert.equal(readLimits(join(home, 'limits.json'))!.five!.p, 42);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('usage limit: when it renews, from its message or the plan', () => {
  const at = new Date(2026, 11, 16, 14, 20).getTime(); // a Wednesday, 14:20 here
  const local = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(limitResetsAt('Claude AI usage limit reached|1797472800', at, null), 1797472800_000);
  assert.equal(limitResetsAt("You've hit your limit · resets 3pm (America/Sao_Paulo)", at, null), local(16, 15));
  assert.equal(limitResetsAt('5-hour limit reached ∙ resets 2am', at, null), local(17, 2), 'tomorrow, when the hour has passed');
  assert.equal(limitResetsAt('limit reached, resets 3:30pm', at, null), local(16, 15, 30));
  assert.equal(limitResetsAt('limit reached, resets 12am', at, null), local(17, 0));
  assert.equal(limitResetsAt('Weekly limit reached ∙ resets Mon 9am', at, null), local(21, 9));
  assert.equal(limitResetsAt('Weekly limit reached ∙ resets Wed 9am', at, null), local(23, 9), 'the same weekday, already past: next week');
  assert.equal(limitResetsAt('limite atingido, renova 18:45', at, null), null, 'only the words Claude Code uses');
  const plan = (five: number, week: number) => ({
    at, spend: null, quota: null,
    fiveHour: { percent: five, resetsAt: local(16, 17), tokens: 0, cost: 0 },
    week: { percent: week, resetsAt: local(20, 10), tokens: 0, cost: 0 },
  }) as unknown as PlanStatus;
  assert.equal(limitResetsAt('Usage limit reached', at, plan(100, 40)), local(16, 17));
  assert.equal(limitResetsAt('Usage limit reached', at, plan(100, 100)), local(20, 10), 'both full: the later one');
  assert.equal(limitResetsAt('Usage limit reached', at, plan(80, 50)), local(16, 17), 'none full: the 5-hour one');
  assert.equal(limitResetsAt('Usage limit reached', at, null), null);
});

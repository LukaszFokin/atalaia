// Where you stand against your plan: the limits Claude Code reports to the status line Atalaia gives
// its sessions (Pro and Max plans; a gateway's spend limit), and the monthly quota you set yourself
// (Enterprise plans, which report none).

import { readFileSync } from 'node:fs';
import type { PlanStatus, PlanWindow, Settings } from '../../shared/src/protocol.ts';

const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** What the status line wrote (see adapters.ts): times in seconds, as Claude gives them. */
interface RawLimits {
  t?: unknown;
  five?: { p?: unknown; r?: unknown } | null;
  week?: { p?: unknown; r?: unknown } | null;
  spend?: { p?: unknown; r?: unknown; used?: unknown; limit?: unknown; period?: unknown } | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function readLimits(file: string): RawLimits | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return raw && typeof raw === 'object' ? (raw as RawLimits) : null;
  } catch {
    return null;
  }
}

/** The start of the quota's month: the last time it was that day of the month, at midnight. */
export function quotaPeriod(day: number, now = Date.now()): { since: number; renews: number } {
  const d = new Date(now);
  let since = new Date(d.getFullYear(), d.getMonth(), day);
  if (since.getTime() > now) since = new Date(d.getFullYear(), d.getMonth() - 1, day);
  const renews = new Date(since.getFullYear(), since.getMonth() + 1, day);
  return { since: since.getTime(), renews: renews.getTime() };
}

export function planStatus(
  raw: RawLimits | null,
  quota: Settings['quota'],
  used: (from: number) => { tokens: number; cost: number },
  now = Date.now(),
): PlanStatus {
  const window = (w: RawLimits['five'], length: number): PlanWindow | null => {
    const percent = num(w?.p);
    const reset = num(w?.r);
    if (percent === null || reset === null) return null;
    const resetsAt = reset * 1000;
    // Past its renewal: Claude says the new window's state with its next reply.
    if (resetsAt <= now) return { percent: 0, resetsAt: null, ...used(resetsAt) };
    return { percent: Math.max(0, Math.min(100, percent)), resetsAt, ...used(resetsAt - length) };
  };
  const s = raw?.spend;
  const spendPercent = num(s?.p);
  const spendReset = num(s?.r);
  let q: PlanStatus['quota'] = null;
  if (quota.usd) {
    const { since, renews } = quotaPeriod(quota.day, now);
    const u = used(since);
    q = { usd: quota.usd, spent: u.cost, tokens: u.tokens, since, renews };
  }
  return {
    at: num(raw?.t),
    fiveHour: window(raw?.five, 5 * HOUR),
    week: window(raw?.week, 7 * DAY),
    spend:
      s && spendPercent !== null
        ? {
            percent: Math.max(0, spendPercent),
            resetsAt: spendReset === null ? null : spendReset * 1000,
            usedUsd: num(s.used),
            limitUsd: num(s.limit),
            period: typeof s.period === 'string' ? s.period : null,
          }
        : null,
    quota: q,
  };
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/**
 * When a usage limit Claude Code hit renews: the time its message gives ("…limit reached|1767225600",
 * "resets 3pm", "resets Mon 9:30am", "resets 15:00"), read in this Mac's time zone, else the end of the
 * plan's window that is full (or of the 5-hour one). Null when nothing says.
 */
export function limitResetsAt(text: string, at: number, plan: PlanStatus | null): number | null {
  const epoch = /\|(\d{10})\b/.exec(text);
  if (epoch) return Number(epoch[1]) * 1000;
  const m = /resets?\s+(?:at\s+)?(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?,?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (m) {
    let hour = Number(m[2]);
    const minute = Number(m[3] ?? 0);
    const half = m[4]?.toLowerCase();
    if (half === 'pm' && hour < 12) hour += 12;
    if (half === 'am' && hour === 12) hour = 0;
    if (hour < 24 && minute < 60) {
      const d = new Date(at);
      d.setHours(hour, minute, 0, 0);
      if (m[1]) {
        const want = WEEKDAYS.indexOf(m[1].toLowerCase());
        d.setDate(d.getDate() + ((want - d.getDay() + 7) % 7));
        if (d.getTime() <= at) d.setDate(d.getDate() + 7);
      } else if (d.getTime() <= at) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
  }
  const windows = [plan?.fiveHour, plan?.week].filter((w): w is PlanWindow => !!w && w.resetsAt !== null);
  const full = windows.filter((w) => w.percent >= 100).map((w) => w.resetsAt!);
  if (full.length) return Math.max(...full);
  return plan?.fiveHour?.resetsAt ?? null;
}

// How much Claude Code used: every reply in a transcript records its model and tokens (input,
// output, cache writes and reads). Summed per conversation and per day, with an estimate of what it
// would cost at API prices (on a Claude plan you do not pay per token; it shows the size of the work).
// Read a bit at a time, only what was added since the last look; only files changed in the last 31 days.

import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { PlanStatus, UsageReport, UsageRow } from '../../shared/src/protocol.ts';
import { m } from '../../shared/src/i18n/index.ts';

export interface Reply {
  at: number;
  model: string;
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  fast: boolean;
}

/** $ per million tokens: input, output, cache read. Cache writes: 1.25× input (5 min), 2× (1 hour). */
const PRICES: [RegExp, number, number, number][] = [
  [/(fable|mythos)-5-2/, 8, 40, 0.2],
  [/(fable|mythos)-5/, 10, 50, 1],
  [/opus-5-5/, 4, 20, 0.2],
  [/opus-(5|4-[5-9])/, 5, 25, 0.5],
  [/opus-4/, 15, 75, 1.5],
  [/sonnet-5-5/, 2, 10, 0.1],
  [/sonnet-5/, 2, 10, 0.2],
  [/sonnet-(4|3)/, 3, 15, 0.3],
  [/haiku-5-5/, 0.1, 0.5, 0.01],
  [/haiku-4-5/, 1, 5, 0.1],
  [/haiku-3-5/, 0.8, 4, 0.08],
];

/** What a reply would cost at API prices, in dollars; null for a model with no known price. */
export function costOf(r: Reply): number | null {
  const p = PRICES.find(([re]) => re.test(r.model));
  if (!p) return null;
  const [, inp, out, read] = p;
  const usd = (r.input * inp + r.cacheWrite5m * inp * 1.25 + r.cacheWrite1h * inp * 2 + r.cacheRead * read + r.output * out) / 1e6;
  return r.fast ? usd * 2 : usd;
}

export const tokensOf = (r: Reply) => r.input + r.output + r.cacheWrite5m + r.cacheWrite1h + r.cacheRead;

const MSG = /"message":\{"model":"([^"]+)","id":"(msg_[\w-]+)"/;
const AT = /"timestamp":"([^"]+)"/;
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * A copy of a short ASCII string that does not point into the text it came from. A regex capture
 * is a slice of the whole chunk read from the file; keeping one keeps the whole chunk alive.
 */
export const own = (s: string): string => Buffer.from(s, 'latin1').toString('latin1');

/** Model names, one copy each: there are only a few, and every reply has one. */
const MODELS = new Map<string, string>();
const modelName = (s: string): string => {
  let v = MODELS.get(s);
  if (v === undefined) MODELS.set((v = own(s)), v);
  return v;
};

/** The top-level usage object of a record: the last one on the line, after the message's content. */
function usageOf(line: string): Record<string, unknown> | null {
  const i = line.lastIndexOf('"usage":{');
  if (i < 0) return null;
  let depth = 0;
  const start = i + 8;
  for (let j = start; j < line.length; j++) {
    const c = line[j];
    if (c === '"') {
      // Skip a string, with its escapes.
      for (j++; j < line.length && line[j] !== '"'; j++) if (line[j] === '\\') j++;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(line.slice(start, j + 1)) as Record<string, unknown>;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Replies in some whole lines of a transcript, by message id (a reply spans several records: the last wins). */
export function scanUsage(text: string, into: Map<string, Reply>, onLimit?: (at: number, text: string) => void): void {
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"assistant"')) continue;
    const m = MSG.exec(line);
    if (!m) continue;
    const at = Date.parse(AT.exec(line)?.[1] ?? '') || 0;
    if (m[1] === '<synthetic>') {
      // Claude Code's own messages, such as hitting a usage limit.
      if (onLimit && line.includes('"isApiErrorMessage":true') && /limit/i.test(line)) {
        const t = /"text":"((?:[^"\\]|\\.){1,300})"/.exec(line)?.[1];
        if (t) onLimit(at, JSON.parse(`"${t}"`) as string);
      }
      continue;
    }
    const u = usageOf(line);
    if (!u) continue;
    const cw = (u.cache_creation ?? {}) as Record<string, unknown>;
    const write = n(u.cache_creation_input_tokens);
    const w1h = n(cw.ephemeral_1h_input_tokens);
    into.set(own(m[2]!), {
      at,
      model: modelName(m[1]!),
      input: n(u.input_tokens),
      output: n(u.output_tokens),
      cacheWrite1h: w1h,
      cacheWrite5m: Math.max(0, write - w1h),
      cacheRead: n(u.cache_read_input_tokens),
      fast: u.speed === 'fast',
    });
  }
}

interface FileState {
  offset: number;
  /** The conversation it belongs to: its own id, or for a subagent, its parent's. */
  conversation: string;
  /** The folder it ran in (its first "cwd"), else the transcripts folder name. */
  project: string;
  cwdKnown: boolean;
  replies: Map<string, Reply>;
}

const MONTH_MS = 31 * 24 * 3600 * 1000;
/** Read 1 MB at a time, into one buffer; a longer line, up to 8 MB, gets a window of its own. */
const CHUNK = 1 << 20;
const LONGEST_LINE = 8 << 20;

export class UsageIndex {
  private readonly root: string;
  private files = new Map<string, FileState>();
  private refreshing: Promise<void> | null = null;
  limit: { at: number; text: string } | null = null;
  readyAt = 0;

  constructor(root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')) {
    this.root = root;
  }

  /** Read what was added to the transcripts since the last time. One at a time. */
  refresh(): Promise<void> {
    this.refreshing ??= this.scan().finally(() => {
      this.refreshing = null;
      this.readyAt = Date.now();
    });
    return this.refreshing;
  }

  private async scan(): Promise<void> {
    const since = Date.now() - MONTH_MS;
    const seen = new Set<string>();
    const buf = Buffer.allocUnsafe(CHUNK);
    const projects = await readdir(this.root, { withFileTypes: true }).catch(() => null);
    if (!projects) return;
    for (const p of projects) {
      if (!p.isDirectory()) continue;
      const dir = join(this.root, p.name);
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const e of entries) {
        if (e.isFile() && e.name.endsWith('.jsonl')) await this.readFile(join(dir, e.name), e.name.slice(0, -6), p.name, since, buf, seen);
        else if (e.isDirectory()) {
          const sub = join(dir, e.name, 'subagents');
          for (const s of await readdir(sub).catch(() => [] as string[])) {
            if (s.endsWith('.jsonl')) await this.readFile(join(sub, s), e.name, p.name, since, buf, seen);
          }
        }
      }
    }
    // Files gone, or untouched for a month (so with no reply in the last 31 days), are let go.
    for (const path of this.files.keys()) if (!seen.has(path)) this.files.delete(path);
  }

  private async readFile(path: string, conversation: string, project: string, since: number, buf: Buffer, seen: Set<string>): Promise<void> {
    const st = await stat(path).catch(() => null);
    if (!st || st.mtimeMs < since) return;
    seen.add(path);
    let f = this.files.get(path);
    if (!f || st.size < f.offset) {
      f = { offset: 0, conversation, project, cwdKnown: false, replies: new Map() };
      this.files.set(path, f);
    }
    if (st.size === f.offset) return;
    const fh = await open(path, 'r').catch(() => null);
    if (!fh) return;
    try {
      let window = buf;
      while (f.offset < st.size) {
        const { bytesRead } = await fh.read(window, 0, Math.min(window.length, st.size - f.offset), f.offset);
        if (!bytesRead) break;
        // Whole lines only: a line still being written is read next time.
        const end = window.subarray(0, bytesRead).lastIndexOf(0x0a);
        if (end < 0) {
          if (bytesRead < window.length) break;
          if (window === buf) {
            // A line longer than a chunk: read it again, whole, in a window that fits it.
            window = Buffer.allocUnsafe(LONGEST_LINE);
            continue;
          }
          f.offset += bytesRead; // longer than that: no reply is that long, skip it
          window = buf;
          continue;
        }
        const text = window.toString('utf8', 0, end);
        window = buf;
        if (!f.cwdKnown) {
          const cwd = /"cwd":"((?:[^"\\]|\\.)+)"/.exec(text)?.[1];
          if (cwd) {
            f.project = JSON.parse(`"${cwd}"`) as string;
            f.cwdKnown = true;
          }
        }
        scanUsage(text, f.replies, (at, t) => {
          if (!this.limit || at > this.limit.at) this.limit = { at, text: t };
        });
        f.offset += end + 1;
      }
    } finally {
      await fh.close();
    }
  }

  /** Every reply, with the conversation and project it belongs to. */
  *replies(): Generator<Reply & { conversation: string; project: string }> {
    for (const f of this.files.values()) for (const r of f.replies.values()) yield { ...r, conversation: f.conversation, project: f.project };
  }

  /** Everything since a time (ms), every conversation on this Mac: tokens and estimated cost. */
  since(from: number): { tokens: number; cost: number } {
    let tokens = 0;
    let cost = 0;
    for (const f of this.files.values()) {
      for (const r of f.replies.values()) {
        if (r.at < from) continue;
        tokens += tokensOf(r);
        cost += costOf(r) ?? 0;
      }
    }
    return { tokens, cost };
  }

  /** The total of some conversations (a session's): tokens and estimated cost. */
  total(conversations: Iterable<string>): { tokens: number; cost: number } {
    const want = new Set(conversations);
    let tokens = 0;
    let cost = 0;
    for (const f of this.files.values()) {
      if (!want.has(f.conversation)) continue;
      for (const r of f.replies.values()) {
        tokens += tokensOf(r);
        cost += costOf(r) ?? 0;
      }
    }
    return { tokens, cost };
  }
}

/** A folder's last part ("~/code/app" → "app"); a transcripts folder name ("-Users-me-code-app") as it is. */
export function projectLabel(project: string): string {
  return project.startsWith('/') ? basename(project) || project : project;
}

const DAY_MS = 24 * 3600 * 1000;
const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * The last 30 days: per day, per model, per Atalaia session and workspace, and the conversations
 * that ran outside Atalaia, by project folder.
 */
export function buildReport(
  index: UsageIndex,
  sessions: { id: string; name: string; workspaceId: string | null; conversations: string[] }[],
  workspaces: { id: string; name: string }[],
  plan: PlanStatus,
  now = Date.now(),
): UsageReport {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const from = midnight.getTime() - 29 * DAY_MS;
  const owner = new Map<string, (typeof sessions)[number]>();
  for (const s of sessions) for (const c of s.conversations) owner.set(c, s);
  const days = new Map<string, UsageRow>();
  for (let i = 0; i < 30; i++) {
    const key = dayKey(from + i * DAY_MS + 3 * 3600 * 1000); // past midnight, whatever the clock change
    days.set(key, { key, label: key, tokens: 0, cost: 0 });
  }
  const add = (map: Map<string, UsageRow>, key: string, label: string, tokens: number, cost: number) => {
    const row = map.get(key) ?? { key, label, tokens: 0, cost: 0 };
    row.tokens += tokens;
    row.cost += cost;
    map.set(key, row);
  };
  const models = new Map<string, UsageRow>();
  const bySession = new Map<string, UsageRow>();
  const byWorkspace = new Map<string, UsageRow>();
  const outside = new Map<string, UsageRow>();
  const wsName = new Map(workspaces.map((w) => [w.id, w.name]));
  const totals = { today: { tokens: 0, cost: 0 }, week: { tokens: 0, cost: 0 }, month: { tokens: 0, cost: 0 } };
  let unpriced = 0;
  for (const r of index.replies()) {
    if (r.at < from) continue;
    const tokens = tokensOf(r);
    const c = costOf(r);
    if (c === null) unpriced += tokens;
    const cost = c ?? 0;
    add(days, dayKey(r.at), dayKey(r.at), tokens, cost);
    add(models, r.model, r.model.replace(/^claude-/, ''), tokens, cost);
    const s = owner.get(r.conversation);
    if (s) {
      add(bySession, s.id, s.name, tokens, cost);
      add(byWorkspace, s.workspaceId ?? '', s.workspaceId ? wsName.get(s.workspaceId) ?? m.daemon.project : m.daemon.noProject, tokens, cost);
    } else add(outside, r.project, projectLabel(r.project), tokens, cost);
    for (const [k, start] of [['today', midnight.getTime()], ['week', midnight.getTime() - 6 * DAY_MS], ['month', from]] as const) {
      if (r.at >= start) {
        totals[k].tokens += tokens;
        totals[k].cost += cost;
      }
    }
  }
  const sorted = (m: Map<string, UsageRow>) => [...m.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens);
  return {
    totals,
    days: [...days.values()].filter((d) => d.key >= dayKey(from)).slice(0, 30),
    models: sorted(models),
    sessions: sorted(bySession),
    workspaces: sorted(byWorkspace),
    outside: sorted(outside).slice(0, 20),
    unpricedTokens: unpriced,
    limit: index.limit,
    plan,
    updatedAt: index.readyAt || null,
  };
}

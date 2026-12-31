// What a Claude Code conversation did, from its own file (~/.claude/projects/<folder>/<id>.jsonl):
// the pull requests it opened or worked on (Claude writes a "pr-link" record for each) and the
// folders and branches it worked in (every record carries "cwd" and "gitBranch"). Claude works with
// `cd`, worktrees and background conversations, so the terminal's own folder says little; this does.
// Read a bit at a time: only what was added since the last look, and only those fields.

import { existsSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { AgentTask, Said } from '../../shared/src/protocol.ts';
import { m } from '../../shared/src/i18n/index.ts';

export interface TranscriptFacts {
  /** Pull request links Claude recorded, https://github.com/owner/name/pull/N. */
  prUrls: Set<string>;
  /** Folders and the branch checked out there, as cwd + "\n" + branch. */
  places: Set<string>;
  /** Commands Claude left running in the background, by task id. */
  commands: Map<string, AgentTask>;
  /** Background tasks that ended (a <task-notification> came, or Claude stopped them). */
  ended: Set<string>;
  /** Background calls seen, by tool call id, until their task id comes back. */
  launched: Map<string, { label: string; detail: string }>;
  /** The last thing you asked in the conversation, and the last text Claude wrote back. */
  ask: Said | null;
  reply: Said | null;
  /** Claude Code's message that a usage limit was hit, while it is the last thing in the conversation. */
  limit: Said | null;
}

export function emptyFacts(): TranscriptFacts {
  return { prUrls: new Set(), places: new Set(), commands: new Map(), ended: new Set(), launched: new Map(), ask: null, reply: null, limit: null };
}

/**
 * A copy of a string that does not point into the text it came from. A regex capture is a slice of
 * the whole chunk read from the file; keeping one keeps the whole chunk alive.
 */
const own = (s: string): string => Buffer.from(s, 'utf8').toString('utf8');

const SAID_ASSISTANT = /"type"\s*:\s*"assistant"/;
const SAID_USER = /"type"\s*:\s*"user"/;
const SAID_TEXT = /"type"\s*:\s*"text"/;

/** How much of a message is kept: enough for a card, not a whole answer. */
const SAID_MAX = 1500;

/**
 * Your messages and Claude's text, for "what happened while you were away". Tool results, commands
 * (/clear), and what Claude Code adds on its own (isMeta, <local-command-…>, <task-notification>) are not
 * something you said.
 */
function scanSaid(line: string, facts: TranscriptFacts): void {
  const assistant = SAID_ASSISTANT.test(line) && SAID_TEXT.test(line);
  const user = SAID_USER.test(line) && !line.includes('"tool_result"');
  if (!assistant && !user) return;
  let rec: { type?: string; isMeta?: boolean; isSidechain?: boolean; isApiErrorMessage?: boolean; timestamp?: string; message?: { content?: unknown } };
  try {
    rec = JSON.parse(line);
  } catch {
    return;
  }
  if (rec.isMeta || rec.isSidechain || (rec.type !== 'assistant' && rec.type !== 'user')) return;
  const c = rec.message?.content;
  const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? (c as { type?: string; text?: unknown }[]).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text as string) : [];
  const text = parts.join('\n\n').trim();
  if (!text || (rec.type === 'user' && text.startsWith('<'))) return;
  const at = Date.parse(rec.timestamp ?? '');
  const said = { text: text.length > SAID_MAX ? own(text.slice(0, SAID_MAX).trimEnd() + '…') : text, at: Number.isFinite(at) ? at : Date.now() };
  if (rec.type === 'user') {
    facts.ask = said;
    // A new question: the answer to the last one is no longer the reply to it, and a limit hit before is past.
    facts.reply = null;
    facts.limit = null;
  } else if (rec.isApiErrorMessage) {
    // Claude Code's own error, not an answer: a usage limit is noted, other errors are left out.
    if (/limit/i.test(text)) facts.limit = said;
  } else {
    facts.reply = said;
    facts.limit = null;
  }
}

const TASK_ID = /<task-id>([\w-]+)<\/task-id>/g;
const BG_TASK = /"backgroundTaskId"\s*:\s*"([\w-]+)"/;
const TOOL_USE_ID = /"tool_use_id"\s*:\s*"([\w-]+)"/;
const TIMESTAMP = /"timestamp"\s*:\s*"([^"]+)"/;
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** Claude's own message with tool calls: background launches, and tasks it stopped. */
function scanAssistant(line: string, facts: TranscriptFacts): void {
  let rec: { type?: string; message?: { content?: unknown } };
  try {
    rec = JSON.parse(line);
  } catch {
    return;
  }
  if (rec.type !== 'assistant' || !Array.isArray(rec.message?.content)) return;
  for (const b of rec.message.content as { type?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) {
    if (b?.type !== 'tool_use' || !b.input) continue;
    const bg = b.input.run_in_background === true || b.input.run_in_background === 'true';
    if (bg && b.name === 'Bash' && b.id) {
      const command = clip(b.input.command, 300);
      facts.launched.set(b.id, { label: clip(b.input.description, 120) || command.slice(0, 120), detail: command });
    }
    const stopped = b.input.task_id ?? b.input.shell_id;
    if ((b.name === 'TaskStop' || b.name === 'KillShell') && typeof stopped === 'string') facts.ended.add(stopped);
  }
}

const PR_URL = /"prUrl"\s*:\s*"(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+)"/;
const CWD = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const BRANCH = /"gitBranch"\s*:\s*"((?:[^"\\]|\\.)*)"/;

function unescape(s: string): string {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return own(s);
  }
}

/** Take the facts out of some lines of a transcript (whole lines only). */
export function scanLines(text: string, facts: TranscriptFacts): void {
  for (const line of text.split('\n')) {
    if (!line.includes('"type":"api-request')) scanSaid(line, facts);
    if (line.includes('"pr-link"')) {
      const m = PR_URL.exec(line);
      if (m) facts.prUrls.add(own(m[1]!));
    }
    // Background work. The requests Claude sends (api-request records) repeat the tool list: skipped.
    if (!line.includes('"type":"api-request')) {
      if (line.includes('<task-notification>')) for (const m of line.matchAll(TASK_ID)) facts.ended.add(own(m[1]!));
      if (line.includes('"run_in_background"') || line.includes('"TaskStop"') || line.includes('"KillShell"')) scanAssistant(line, facts);
      const bg = BG_TASK.exec(line);
      if (bg) {
        const call = TOOL_USE_ID.exec(line)?.[1];
        const what = (call && facts.launched.get(call)) || { label: m.daemon.bgCommand, detail: '' };
        const at = Date.parse(TIMESTAMP.exec(line)?.[1] ?? '');
        const id = own(bg[1]!);
        facts.commands.set(id, { id, kind: 'command', ...what, startedAt: Number.isFinite(at) ? at : Date.now(), background: true });
        if (call) facts.launched.delete(call);
      }
    }
    const b = BRANCH.exec(line);
    if (!b) continue;
    const branch = unescape(b[1]!);
    const c = CWD.exec(line);
    if (!c || !branch || branch === 'HEAD') continue;
    facts.places.add(unescape(c[1]!) + '\n' + branch);
  }
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHUNK = 1 << 20;
/** A conversation not asked about for this long is forgotten; read again from the start if asked. */
const IDLE_MS = 6 * 3600_000;

export class Transcripts {
  private readonly root: string;
  private files = new Map<string, { path: string | null; offset: number; facts: TranscriptFacts; lookedAt: number; usedAt: number }>();
  private sweptAt = Date.now();

  constructor(root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')) {
    this.root = root;
  }

  /** What the conversation with this id did so far; empty while its file is not found. */
  async facts(sessionId: string): Promise<TranscriptFacts> {
    const now = Date.now();
    if (now - this.sweptAt > 600_000) {
      this.sweptAt = now;
      for (const [id, old] of this.files) if (now - old.usedAt > IDLE_MS) this.files.delete(id);
    }
    let f = this.files.get(sessionId);
    if (!f) {
      f = { path: null, offset: 0, facts: emptyFacts(), lookedAt: 0, usedAt: now };
      this.files.set(sessionId, f);
    }
    f.usedAt = now;
    if (!ID.test(sessionId)) return f.facts;
    if (!f.path || !existsSync(f.path)) {
      // Looking for it means listing the project folders: not more than once a minute per conversation.
      if (Date.now() - f.lookedAt < 60_000) return f.facts;
      f.lookedAt = Date.now();
      f.path = await this.find(sessionId);
      f.offset = 0;
      if (!f.path) return f.facts;
    }
    await this.readNew(f);
    return f.facts;
  }

  /**
   * What this conversation has running now: background commands not yet ended, and subagents
   * (Claude keeps each in <conversation>/subagents/agent-*.meta.json, marked "finished" when done).
   * Only what started after `since` (when its claude process started): a conversation resumed after
   * a crash never heard of the end of what was running then.
   */
  async tasks(sessionId: string, since: number): Promise<AgentTask[]> {
    const facts = await this.facts(sessionId);
    const path = this.files.get(sessionId)?.path;
    if (!path) return [];
    const out: AgentTask[] = [];
    for (const c of facts.commands.values()) if (!facts.ended.has(c.id) && c.startedAt >= since) out.push(c);
    const dir = join(dirname(path), sessionId, 'subagents');
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      const m = /^agent-([\w-]+)\.meta\.json$/.exec(name);
      if (!m || facts.ended.has(m[1]!)) continue;
      let meta: Record<string, unknown>;
      try {
        meta = JSON.parse(await readFile(join(dir, name), 'utf8')) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (meta.finished === true) continue;
      const born = await stat(join(dir, `agent-${m[1]}.jsonl`)).catch(() => stat(join(dir, name)).catch(() => null));
      const startedAt = born ? born.birthtimeMs || born.mtimeMs : 0;
      if (startedAt < since) continue;
      out.push({
        id: m[1]!,
        kind: 'agent',
        label: clip(meta.description, 120) || 'Subagente',
        detail: clip(meta.agentType, 60),
        startedAt,
        background: meta.requestShape === 'background',
      });
    }
    return out.sort((a, b) => a.startedAt - b.startedAt);
  }

  private async find(sessionId: string): Promise<string | null> {
    const dirs = await readdir(this.root).catch(() => [] as string[]);
    for (const d of dirs) {
      const p = join(this.root, d, sessionId + '.jsonl');
      if (existsSync(p)) return p;
    }
    return null;
  }

  private async readNew(f: { path: string | null; offset: number; facts: TranscriptFacts }): Promise<void> {
    const size = (await stat(f.path!).catch(() => null))?.size ?? 0;
    if (size < f.offset) f.offset = 0; // rewritten
    if (size === f.offset) return;
    const fh = await open(f.path!, 'r').catch(() => null);
    if (!fh) return;
    try {
      // Cut on the newline byte, so a character split between two reads is never decoded in halves.
      // A line longer than a read is gathered until it ends.
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, size - f.offset));
      let parts: Buffer[] = [];
      let start = f.offset;
      let pos = f.offset;
      while (pos < size) {
        const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, size - pos), pos);
        if (!bytesRead) break;
        pos += bytesRead;
        const chunk = buf.subarray(0, bytesRead);
        const cut = chunk.lastIndexOf(0x0a);
        if (cut < 0) {
          parts.push(Buffer.from(chunk));
          continue;
        }
        const head = chunk.subarray(0, cut + 1);
        scanLines((parts.length ? Buffer.concat([...parts, head]) : head).toString('utf8'), f.facts);
        start = pos - bytesRead + cut + 1;
        parts = cut + 1 < bytesRead ? [Buffer.from(chunk.subarray(cut + 1))] : [];
      }
      // A line still being written is read again next time.
      f.offset = start;
    } finally {
      await fh.close();
    }
  }
}

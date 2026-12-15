// What a Claude Code conversation did, from its own file (~/.claude/projects/<folder>/<id>.jsonl):
// the pull requests it opened or worked on (Claude writes a "pr-link" record for each) and the
// folders and branches it worked in (every record carries "cwd" and "gitBranch"). Claude works with
// `cd`, worktrees and background conversations, so the terminal's own folder says little; this does.
// Read a bit at a time: only what was added since the last look, and only those fields.

import { existsSync } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface TranscriptFacts {
  /** Pull request links Claude recorded, https://github.com/owner/name/pull/N. */
  prUrls: Set<string>;
  /** Folders and the branch checked out there, as cwd + "\n" + branch. */
  places: Set<string>;
}

const PR_URL = /"prUrl"\s*:\s*"(https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/\d+)"/;
const CWD = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const BRANCH = /"gitBranch"\s*:\s*"((?:[^"\\]|\\.)*)"/;

function unescape(s: string): string {
  try {
    return JSON.parse(`"${s}"`) as string;
  } catch {
    return s;
  }
}

/** Take the facts out of some lines of a transcript (whole lines only). */
export function scanLines(text: string, facts: TranscriptFacts): void {
  for (const line of text.split('\n')) {
    if (line.includes('"pr-link"')) {
      const m = PR_URL.exec(line);
      if (m) facts.prUrls.add(m[1]!);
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
const CHUNK = 8 << 20;

export class Transcripts {
  private readonly root: string;
  private files = new Map<string, { path: string | null; offset: number; facts: TranscriptFacts; lookedAt: number }>();

  constructor(root = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects')) {
    this.root = root;
  }

  /** What the conversation with this id did so far; empty while its file is not found. */
  async facts(sessionId: string): Promise<TranscriptFacts> {
    let f = this.files.get(sessionId);
    if (!f) {
      f = { path: null, offset: 0, facts: { prUrls: new Set(), places: new Set() }, lookedAt: 0 };
      this.files.set(sessionId, f);
    }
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
      let rest = '';
      while (f.offset < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - f.offset));
        const { bytesRead } = await fh.read(buf, 0, buf.length, f.offset);
        if (!bytesRead) break;
        f.offset += bytesRead;
        const text = rest + buf.subarray(0, bytesRead).toString('utf8');
        const cut = text.lastIndexOf('\n');
        scanLines(text.slice(0, cut + 1), f.facts);
        rest = text.slice(cut + 1);
      }
      // A line still being written is read again next time.
      f.offset -= Buffer.byteLength(rest);
    } finally {
      await fh.close();
    }
  }
}

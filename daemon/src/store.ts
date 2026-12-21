import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { TimelineEvent, Workspace, QueuedMessage } from '../../shared/src/protocol.ts';

/** A session you removed, as it was when it went: what "Anteriores" lists and can bring back. */
export interface RemovedRecord {
  id: string;
  name: string;
  autoName: boolean;
  cwd: string;
  command: string;
  agent: string | null;
  createdAt: number;
  removedAt: number;
  workspaceId: string | null;
  worktree: string | null;
  worktreeRoot: string | null;
  branch: string | null;
  resumeId: string | null;
}

/**
 * What Torre remembers between runs, in SQLite (~/.torre/torre.db, readable only by you).
 * Terminal contents are never stored: only session facts, states and the questions asked.
 */
export interface SessionRecord {
  id: string;
  name: string;
  cwd: string;
  command: string;
  createdAt: number;
  workspaceId: string | null;
  worktree: string | null;
  worktreeRoot: string | null;
  branch: string | null;
  unseen: boolean;
  /** Where it goes in the list, among the others; null until you move it (then it sorts by creation). */
  position?: number | null;
  /** Its name follows the agent's title or the folder (you did not name it). */
  autoName?: boolean;
}

/** A session that was open when Torre last ran: what it needs to open it again. */
export interface OpenRecord extends SessionRecord {
  autoName: boolean;
  agent: string | null;
  resumeId: string | null;
  /** Its command had already ended (the pane showed it exited). */
  ended: boolean;
}

const MAX_EVENTS_PER_SESSION = 500;

export class Store {
  private db: DatabaseSync;

  constructor(path: string) {
    const fresh = path !== ':memory:' && !existsSync(path);
    this.db = new DatabaseSync(path);
    if (fresh) chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT NOT NULL, color TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, cwd TEXT NOT NULL, command TEXT NOT NULL,
        created_at INTEGER NOT NULL, workspace_id TEXT, worktree TEXT, worktree_root TEXT, branch TEXT,
        unseen INTEGER NOT NULL DEFAULT 0, ended_at INTEGER, exit_code INTEGER, removed_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT
      );
      CREATE INDEX IF NOT EXISTS events_by_session ON events (session_id, id);
      CREATE TABLE IF NOT EXISTS baselines (session_id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS logins (hash TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS queued (
        id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL
      );
    `);
    // Added in 0.8.4: the order you dragged the sessions into.
    const cols = this.db.prepare('PRAGMA table_info(sessions)').all() as { name: string }[];
    if (!cols.some((c) => c.name === 'position')) this.db.exec('ALTER TABLE sessions ADD COLUMN position REAL');
    // Added for "Anteriores": how a session was when removed, and whether it was brought back.
    for (const [col, type] of [['last_name', 'TEXT'], ['auto_name', 'INTEGER'], ['agent', 'TEXT'], ['resume_id', 'TEXT'], ['restored_at', 'INTEGER']]) {
      if (!cols.some((c) => c.name === col)) this.db.exec(`ALTER TABLE sessions ADD COLUMN ${col} ${type}`);
    }
  }

  /** How a session's folder was at its start (see changes.ts), as JSON. */
  saveBaseline(sessionId: string, data: unknown): void {
    this.db.prepare('INSERT OR REPLACE INTO baselines (session_id, data) VALUES (?, ?)').run(sessionId, JSON.stringify(data));
  }

  baseline<T>(sessionId: string): T | null {
    const row = this.db.prepare('SELECT data FROM baselines WHERE session_id = ?').get(sessionId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as T) : null;
  }

  removeBaseline(sessionId: string): void {
    this.db.prepare('DELETE FROM baselines WHERE session_id = ?').run(sessionId);
  }

  /** Browser logins, by hash of the cookie (see auth.ts). */
  addLogin(hash: string, createdAt: number, expiresAt: number): void {
    this.db.prepare('INSERT OR REPLACE INTO logins (hash, created_at, expires_at) VALUES (?, ?, ?)').run(hash, createdAt, expiresAt);
  }

  loginExpiry(hash: string): number | null {
    const row = this.db.prepare('SELECT expires_at AS e FROM logins WHERE hash = ?').get(hash) as { e: number } | undefined;
    return row ? row.e : null;
  }

  removeLogin(hash: string): void {
    this.db.prepare('DELETE FROM logins WHERE hash = ?').run(hash);
  }

  /** Drops expired logins, and all but the newest `keep` (each link opened makes one). */
  pruneLogins(now: number, keep = 50): void {
    this.db.prepare('DELETE FROM logins WHERE expires_at <= ?').run(now);
    this.db.prepare('DELETE FROM logins WHERE hash NOT IN (SELECT hash FROM logins ORDER BY created_at DESC LIMIT ?)').run(keep);
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }

  workspaces(): Workspace[] {
    return this.db
      .prepare('SELECT id, name, root, color, created_at AS createdAt FROM workspaces ORDER BY created_at')
      .all() as unknown as Workspace[];
  }

  addWorkspace(w: Workspace): void {
    this.db.prepare('INSERT INTO workspaces (id, name, root, color, created_at) VALUES (?, ?, ?, ?, ?)').run(w.id, w.name, w.root, w.color, w.createdAt);
  }

  updateWorkspace(w: Workspace): void {
    this.db.prepare('UPDATE workspaces SET name = ?, color = ? WHERE id = ?').run(w.name, w.color, w.id);
  }

  removeWorkspace(id: string): void {
    this.db.prepare('UPDATE sessions SET workspace_id = NULL WHERE workspace_id = ?').run(id);
    this.db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
  }

  saveSession(r: SessionRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO sessions (id, name, cwd, command, created_at, workspace_id, worktree, worktree_root, branch, unseen, auto_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(r.id, r.name, r.cwd, r.command, r.createdAt, r.workspaceId, r.worktree, r.worktreeRoot, r.branch, r.unseen ? 1 : 0, r.autoName === undefined ? null : r.autoName ? 1 : 0);
  }

  session(id: string): SessionRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT id, name, cwd, command, created_at AS createdAt, workspace_id AS workspaceId, worktree,
                worktree_root AS worktreeRoot, branch, unseen, position FROM sessions WHERE id = ?`,
      )
      .get(id) as (Omit<SessionRecord, 'unseen'> & { unseen: number }) | undefined;
    return row ? { ...row, unseen: row.unseen === 1 } : undefined;
  }

  updateSession(id: string, r: { name: string; workspaceId: string | null; autoName?: boolean }): void {
    this.db.prepare('UPDATE sessions SET name = ?, workspace_id = ?, auto_name = COALESCE(?, auto_name) WHERE id = ?').run(r.name, r.workspaceId, r.autoName === undefined ? null : r.autoName ? 1 : 0, id);
  }

  setPositions(list: { id: string; position: number }[]): void {
    const st = this.db.prepare('UPDATE sessions SET position = ? WHERE id = ?');
    this.db.exec('BEGIN');
    try {
      for (const p of list) st.run(p.position, p.id);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  setUnseen(id: string, unseen: boolean): void {
    this.db.prepare('UPDATE sessions SET unseen = ? WHERE id = ?').run(unseen ? 1 : 0, id);
  }

  setEnded(id: string, at: number | null, code: number | null): void {
    this.db.prepare('UPDATE sessions SET ended_at = ?, exit_code = ? WHERE id = ?').run(at, code, id);
  }

  /** The Claude conversation an open session is in, kept so it can come back after a restart. */
  setResumeId(id: string, resumeId: string): void {
    this.db.prepare('UPDATE sessions SET resume_id = ? WHERE id = ?').run(resumeId, id);
  }

  /**
   * Sessions that were open (not removed), oldest first: after the Mac restarts, the tmux server that
   * ran them is gone and these are what to open again.
   */
  open(): OpenRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, cwd, command, created_at AS createdAt, workspace_id AS workspaceId, worktree,
                worktree_root AS worktreeRoot, branch, unseen, position, auto_name AS autoName, agent,
                resume_id AS resumeId, ended_at AS endedAt
         FROM sessions WHERE removed_at IS NULL ORDER BY COALESCE(position, created_at), created_at`,
      )
      .all() as unknown as (Omit<OpenRecord, 'unseen' | 'autoName' | 'ended'> & { unseen: number; autoName: number | null; endedAt: number | null })[];
    // Sessions from before auto_name was kept for open ones: named after their command's first word means automatic.
    const auto = (r: { autoName: number | null; name: string; command: string }) =>
      r.autoName === null ? !!r.command && r.name === r.command.trim().split(/\s+/)[0] : r.autoName === 1;
    return rows.map(({ unseen, endedAt, ...r }) => ({ ...r, unseen: unseen === 1, autoName: auto(r), ended: endedAt !== null }));
  }

  /** It went: keeps the name it showed, its agent and its Claude conversation, to bring it back later. */
  setRemoved(id: string, at: number, last: { name: string; autoName: boolean; agent: string | null; resumeId: string | null } | null = null): void {
    this.db
      .prepare('UPDATE sessions SET removed_at = ?, last_name = ?, auto_name = ?, agent = ?, resume_id = ? WHERE id = ?')
      .run(at, last?.name ?? null, last ? (last.autoName ? 1 : 0) : null, last?.agent ?? null, last?.resumeId ?? null, id);
    this.db.prepare('DELETE FROM queued WHERE session_id = ?').run(id);
  }

  /**
   * Sessions you removed and did not bring back, newest first. Plain shells are left out (nothing to
   * bring back), unless an agent conversation ran in them.
   */
  removed(limit = 50): RemovedRecord[] {
    return (this.db.prepare(`${REMOVED} ORDER BY removed_at DESC LIMIT ?`).all(limit) as unknown as RemovedRow[]).map(removedRecord);
  }

  removedSession(id: string): RemovedRecord | undefined {
    const row = this.db.prepare(`${REMOVED} AND id = ?`).get(id) as RemovedRow | undefined;
    return row ? removedRecord(row) : undefined;
  }

  setRestored(id: string, at: number): void {
    this.db.prepare('UPDATE sessions SET restored_at = ? WHERE id = ?').run(at, id);
  }

  /** Messages waiting to go to a session's agent, oldest first. */
  queued(sessionId: string): QueuedMessage[] {
    return this.db.prepare('SELECT id, text, at FROM queued WHERE session_id = ? ORDER BY id').all(sessionId) as unknown as QueuedMessage[];
  }

  addQueued(sessionId: string, text: string, at: number): void {
    this.db.prepare('INSERT INTO queued (session_id, text, at) VALUES (?, ?, ?)').run(sessionId, text, at);
  }

  removeQueued(sessionId: string, id: number): boolean {
    return Number(this.db.prepare('DELETE FROM queued WHERE session_id = ? AND id = ?').run(sessionId, id).changes) > 0;
  }

  /** Folders sessions were started in, most recent first. */
  recentFolders(limit = 6): string[] {
    const rows = this.db
      .prepare('SELECT cwd, MAX(created_at) AS last FROM sessions WHERE worktree IS NULL GROUP BY cwd ORDER BY last DESC LIMIT ?')
      .all(limit) as { cwd: string }[];
    return rows.map((r) => r.cwd);
  }

  /** Adds an event unless it repeats the previous one. */
  addEvent(sessionId: string, at: number, kind: TimelineEvent['kind'], text: string | null = null): void {
    const last = this.db.prepare('SELECT kind, text FROM events WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(sessionId) as
      | { kind: string; text: string | null }
      | undefined;
    if (last && last.kind === kind && last.text === text) return;
    this.db.prepare('INSERT INTO events (session_id, at, kind, text) VALUES (?, ?, ?, ?)').run(sessionId, at, kind, text);
    this.db
      .prepare('DELETE FROM events WHERE session_id = ? AND id <= (SELECT id FROM events WHERE session_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)')
      .run(sessionId, sessionId, MAX_EVENTS_PER_SESSION);
  }

  events(sessionId: string): TimelineEvent[] {
    return this.db.prepare('SELECT at, kind, text FROM events WHERE session_id = ? ORDER BY id').all(sessionId) as unknown as TimelineEvent[];
  }
}

const REMOVED = `SELECT id, COALESCE(last_name, name) AS name, auto_name AS autoName, cwd, command, agent,
  created_at AS createdAt, removed_at AS removedAt, workspace_id AS workspaceId, worktree, worktree_root AS worktreeRoot,
  branch, resume_id AS resumeId FROM sessions
  WHERE removed_at IS NOT NULL AND restored_at IS NULL AND (command != '' OR resume_id IS NOT NULL)`;

type RemovedRow = Omit<RemovedRecord, 'autoName'> & { autoName: number | null };

function removedRecord(r: RemovedRow): RemovedRecord {
  // Removed before names were kept: it showed the name it was saved with, which you may have given.
  return { ...r, autoName: r.autoName === 1 };
}

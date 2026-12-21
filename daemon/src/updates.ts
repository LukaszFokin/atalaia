// Is there a newer release? Looks at the git tags of this checkout's origin (the private GitHub
// repository, with your own SSH key), like `npm run update` does, and reads what changed from the
// release's CHANGELOG.md. Never changes anything: updating is `npm run update` (or the app's button).

import { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ReleaseNote, UpdateInfo } from '../../shared/src/protocol.ts';
import { m } from '../../shared/src/i18n/index.ts';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** Looking costs one `git fetch --tags`: cheap enough to notice a release within minutes. */
const CHECK_EVERY_MS = 15 * 60 * 1000;

/** "1.2.3" as numbers, for comparing; null when it is not a version. */
export function parseVersion(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function newer(a: string, b: string): boolean {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i]! > y[i]!;
  return false;
}

/** The CHANGELOG's sections for versions after `since`, newest first ("## 0.8.0 — 2026-12-15"). */
export function notesSince(changelog: string, since: string): ReleaseNote[] {
  const notes: ReleaseNote[] = [];
  let cur: ReleaseNote | null = null;
  for (const line of changelog.split('\n')) {
    const h = /^##\s+v?(\d+\.\d+\.\d+)\s*(?:[—–-]\s*(.+))?$/.exec(line.trim());
    if (h) {
      cur = newer(h[1]!, since) ? { version: h[1]!, date: h[2]?.trim() ?? null, body: '' } : null;
      if (cur) notes.push(cur);
      continue;
    }
    if (/^#\s/.test(line)) cur = null;
    else if (cur) cur.body += line + '\n';
  }
  for (const n of notes) n.body = n.body.trim();
  return notes;
}

function git(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd: repo,
        timeout: 30_000,
        // Never ask for a password or a host key: a background check must not hang.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=10' },
      },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim().split('\n').pop())) : resolve(stdout)),
    );
  });
}

function currentVersion(): string {
  try {
    return (JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { version: string }).version;
  } catch {
    return '0.0.0';
  }
}

/**
 * Emits 'changed' (UpdateInfo) when the newest version found changes, and 'new' (UpdateInfo) once per
 * version, the first time it is seen (remembered in `seenFile`, so a restart does not announce it again).
 */
export class Updates extends EventEmitter {
  private info: UpdateInfo = { current: currentVersion(), latest: null, notes: [], checkedAt: null, error: null };
  private timer: NodeJS.Timeout | null = null;
  private checking: Promise<UpdateInfo> | null = null;
  private readonly seenFile: string | null;
  private readonly git: (args: string[]) => Promise<string>;

  constructor(opts: { seenFile?: string | null; git?: (args: string[]) => Promise<string>; current?: string } = {}) {
    super();
    this.seenFile = opts.seenFile ?? null;
    this.git = opts.git ?? git;
    if (opts.current) this.info.current = opts.current;
  }

  /** First check a little after start (the network may not be up yet at login), then every 15 minutes. */
  start(): void {
    const first = setTimeout(() => void this.check(), 20_000);
    first.unref();
    this.timer = setInterval(() => void this.check(), CHECK_EVERY_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  get(): UpdateInfo {
    return this.info;
  }

  check(): Promise<UpdateInfo> {
    this.checking ??= this.run().finally(() => (this.checking = null));
    return this.checking;
  }

  private async run(): Promise<UpdateInfo> {
    const current = this.info.current;
    const before = this.info.latest;
    try {
      await this.git(['fetch', '--quiet', '--tags', '--force', 'origin']);
      const tags = (await this.git(['tag', '-l', 'v*', '--sort=-v:refname'])).split('\n').filter((t) => parseVersion(t));
      const top = tags[0]?.replace(/^v/, '') ?? null;
      const latest = top && newer(top, current) ? top : null;
      const notes = latest ? notesSince(await this.git(['show', `v${latest}:CHANGELOG.md`]).catch(() => ''), current) : [];
      this.info = { current, latest, notes, checkedAt: Date.now(), error: null };
    } catch (err) {
      this.info = { ...this.info, current, checkedAt: Date.now(), error: m.daemon.updateCheckFailed((err as Error).message) };
    }
    if (this.info.latest !== before) this.emit('changed', this.info);
    if (this.info.latest && this.info.latest !== this.seen()) {
      this.remember(this.info.latest);
      this.emit('new', this.info);
    }
    return this.info;
  }

  private seen(): string | null {
    if (!this.seenFile) return null;
    try {
      return readFileSync(this.seenFile, 'utf8').trim() || null;
    } catch {
      return null;
    }
  }

  private remember(version: string): void {
    if (!this.seenFile) return;
    try {
      writeFileSync(this.seenFile, version + '\n');
    } catch {}
  }
}

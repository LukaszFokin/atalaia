import { execFile } from 'node:child_process';
import { watch, type FSWatcher, type Stats } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { FileChange, FileDiff, FilesResponse } from '../../shared/src/protocol.ts';

const run = promisify(execFile);

/** git's id for "no files", to compare with in a repository that had no commit yet. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
/** Folders never looked into: tools' caches and dependencies, not the work. */
const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', '.cache', '.npm', '.Trash', '.torre']);
const SKIP_FILES = new Set(['.DS_Store']);
/** A folder bigger than this is only partly looked at (the list then says truncated). */
const MAX_ENTRIES = 200_000;
/** How much of a file a diff or preview shows. */
const MAX_SHOW = 512 * 1024;
/** Text files up to this size get their lines counted. */
const MAX_COUNT = 1024 * 1024;
/** At most this many files are listed. */
const MAX_LIST = 2000;
/** The earlier version of a media file (from git) is read whole into memory, up to this. */
const MAX_BEFORE = 64 * 1024 * 1024;

/** Media the browser can show, by extension. SVG is left out: opened directly it could run script. */
export const MEDIA_TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', opus: 'audio/ogg',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
};

export function mediaType(path: string): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  return (ext && MEDIA_TYPES[ext]) || null;
}

/** A media file to send: on disk (now) or from git (the version at the start). */
export type Media = { type: string; file: string; size: number } | { type: string; data: Buffer };

/**
 * How a session's folder was when it started, to compare with later.
 * git: the commit checked out then, and the files already changed then.
 * folder: the list of files then, kept gzipped in `manifest` (a folder can hold many thousands).
 */
export interface Baseline {
  mode: 'git' | 'folder';
  root: string;
  since: number;
  /** git: full commit id; null compares with HEAD (a session from before Torre kept baselines). */
  commit: string | null;
  /** git: files with changes not committed at the start. */
  before: string[];
  /** folder: file with the list of paths at the start; null when there is none. */
  manifest: string | null;
  /** folder: the list at the start was cut short (a very big folder). */
  truncated: boolean;
}

/**
 * Git runs here on its own, in any folder a session uses, so the repository's own config must not
 * be able to run programs: no fsmonitor hook, no textconv or external diff drivers.
 */
export const SAFE_GIT = ['-c', 'core.fsmonitor=false', '-c', 'diff.external=', '-c', 'core.pager=cat'];

async function gitOut(cwd: string, args: string[], maxBuffer = 64 * 1024 * 1024): Promise<string> {
  const { stdout } = await run('git', [...SAFE_GIT, '-C', cwd, ...args], { timeout: 30_000, maxBuffer, encoding: 'utf8' });
  return stdout;
}

/** The repository root for a folder, or null. */
async function repoRoot(cwd: string): Promise<string | null> {
  return gitOut(cwd, ['rev-parse', '--show-toplevel']).then(
    (s) => s.trim() || null,
    () => null,
  );
}

/** Paths in `git status` (changed, staged or untracked), relative to the root. */
async function dirtyPaths(root: string): Promise<string[]> {
  const out = await gitOut(root, ['status', '--porcelain', '-z', '--untracked-files=all']).catch(() => '');
  const tok = out.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < tok.length; i++) {
    const t = tok[i]!;
    if (t.length < 4) continue;
    paths.push(t.slice(3));
    if (t[0] === 'R' || t[0] === 'C') i++; // the next token is the old path
  }
  return paths;
}

interface WalkFile {
  path: string;
  st: Stats | null;
}

/**
 * Every file under root (no symlinks, skipping SKIP_DIRS), with lstat when `stats`.
 * Stops after MAX_ENTRIES entries or `budgetMs`, and then says truncated.
 */
async function walk(root: string, stats: boolean, budgetMs: number): Promise<{ files: WalkFile[]; truncated: boolean }> {
  const files: WalkFile[] = [];
  const started = Date.now();
  const home = homedir();
  const dirs = [''];
  let seen = 0;
  while (dirs.length) {
    if (seen > MAX_ENTRIES || Date.now() - started > budgetMs) return { files, truncated: true };
    const rel = dirs.pop()!;
    const abs = rel ? join(root, rel) : root;
    const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
    seen += entries.length;
    const here: string[] = [];
    for (const e of entries) {
      const p = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        if (join(abs, e.name) === join(home, 'Library')) continue;
        dirs.push(p);
      } else if (e.isFile() && !SKIP_FILES.has(e.name)) {
        here.push(p);
      }
    }
    if (!stats) {
      for (const p of here) files.push({ path: p, st: null });
      continue;
    }
    for (let i = 0; i < here.length; i += 64) {
      const chunk = here.slice(i, i + 64);
      const sts = await Promise.all(chunk.map((p) => lstat(join(root, p)).catch(() => null)));
      chunk.forEach((p, j) => sts[j] && files.push({ path: p, st: sts[j] }));
    }
  }
  return { files, truncated: false };
}

/** Takes the baseline of a folder at the start of a session. */
export async function takeBaseline(cwd: string, since: number, manifestFile: string): Promise<Baseline> {
  const root = await repoRoot(cwd);
  if (root) {
    const commit = await gitOut(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).then(
      (s) => s.trim(),
      () => EMPTY_TREE, // no commit yet: everything is new
    );
    return { mode: 'git', root, since, commit, before: await dirtyPaths(root), manifest: null, truncated: false };
  }
  // Names only (no stat): quick even for tens of thousands of files.
  const { files, truncated } = await walk(cwd, false, 3000);
  await mkdir(dirname(manifestFile), { recursive: true, mode: 0o700 });
  await writeFile(manifestFile, gzipSync(files.map((f) => f.path).join('\n')), { mode: 0o600 });
  return { mode: 'folder', root: cwd, since, commit: null, before: [], manifest: manifestFile, truncated };
}

/** A baseline for a session that has none (started before Torre kept them). */
export async function fallbackBaseline(cwd: string, since: number): Promise<Baseline> {
  const root = await repoRoot(cwd);
  if (root) return { mode: 'git', root, since, commit: null, before: [], manifest: null, truncated: false };
  return { mode: 'folder', root: cwd, since, commit: null, before: [], manifest: null, truncated: false };
}

/** Reads up to MAX_SHOW bytes; null when it is not a regular file. */
async function head(path: string): Promise<{ buf: Buffer; size: number } | null> {
  const st = await lstat(path).catch(() => null);
  if (!st?.isFile()) return null;
  const fh = await open(path, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, MAX_SHOW));
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return { buf: buf.subarray(0, bytesRead), size: st.size };
  } finally {
    await fh.close();
  }
}

const isBinary = (buf: Buffer) => buf.subarray(0, 8000).includes(0);

function lineCount(buf: Buffer): number {
  if (!buf.length) return 0;
  let n = 0;
  for (const b of buf) if (b === 10) n++;
  return buf[buf.length - 1] === 10 ? n : n + 1;
}

/** Text cut at the last whole line under MAX_SHOW. */
function cut(text: string): { text: string; truncated: boolean } {
  if (text.length <= MAX_SHOW) return { text, truncated: false };
  const end = text.lastIndexOf('\n', MAX_SHOW);
  return { text: text.slice(0, end > 0 ? end : MAX_SHOW), truncated: true };
}

/** A whole file shown as added, in unified diff form. */
function asAdded(path: string, buf: Buffer, size: number): FileDiff {
  if (!buf.length) return { path, kind: 'empty', text: '', truncated: false };
  if (isBinary(buf)) return { path, kind: 'binary', text: '', truncated: false };
  let text = buf.toString('utf8');
  const truncated = size > buf.length;
  if (truncated) text = text.slice(0, Math.max(0, text.lastIndexOf('\n')));
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n');
  const body = `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n` + lines.map((l) => '+' + l).join('\n');
  return { path, kind: 'diff', text: body, truncated };
}

/**
 * What changed in one session's folder. Asked for on demand (when the person looks), so nothing
 * runs while nobody looks, except a folder watcher that only notes "something changed".
 */
export class Changes {
  readonly baseline: Baseline;
  private watcher: FSWatcher | null = null;
  private changed = true;
  private cache: { at: number; res: FilesResponse } | null = null;
  private inflight: Promise<FilesResponse> | null = null;
  private manifest: Set<string> | null | undefined;

  constructor(baseline: Baseline) {
    this.baseline = baseline;
    if (baseline.mode === 'folder') {
      try {
        this.watcher = watch(baseline.root, { recursive: true }, () => {
          this.changed = true;
        });
        this.watcher.on('error', () => {
          this.watcher?.close();
          this.watcher = null;
        });
      } catch {
        this.watcher = null;
      }
    }
  }

  close(): void {
    this.watcher?.close();
    this.watcher = null;
  }

  /** Forgets the baseline's file list. */
  async discard(): Promise<void> {
    this.close();
    if (this.baseline.manifest) await rm(this.baseline.manifest, { force: true });
  }

  list(): Promise<FilesResponse> {
    if (this.baseline.mode === 'git') return this.gitList();
    const c = this.cache;
    const age = c ? Date.now() - c.at : Infinity;
    // Walk again only when the watcher saw something (at most every 2 s), or after a minute anyway.
    if (c && (age < 2000 || (!this.changed && this.watcher && age < 60_000))) return Promise.resolve(c.res);
    this.inflight ??= this.folderList().finally(() => (this.inflight = null));
    return this.inflight;
  }

  /** Where a changed file is on disk; only files in the list, so nothing else is reachable through here. */
  async located(path: string): Promise<string> {
    const res = await this.list();
    const f = res.files.find((x) => x.path === path && x.op !== 'deleted');
    if (!f) throw new Error('Esse arquivo não está entre os alterados');
    return join(this.baseline.root, f.path);
  }

  async diff(path: string): Promise<FileDiff> {
    // Only files in the list can be shown: no way to read anything else through here.
    const res = await this.list();
    const f = res.files.find((x) => x.path === path);
    if (!f) throw new Error('Esse arquivo não está entre os alterados');
    const abs = join(this.baseline.root, f.path);
    if (f.op === 'deleted' && this.baseline.mode === 'folder') return { path, kind: 'deleted', text: '', truncated: false };
    const st = await lstat(abs).catch(() => null);
    if (st?.isSymbolicLink()) return { path, kind: 'text', text: `link para ${await readlink(abs).catch(() => '?')}`, truncated: false };

    if (this.baseline.mode === 'folder') {
      const h = await head(abs);
      if (!h) return { path, kind: 'deleted', text: '', truncated: false };
      if (f.op === 'added') return asAdded(path, h.buf, h.size);
      if (!h.buf.length) return { path, kind: 'empty', text: '', truncated: false };
      if (isBinary(h.buf)) return { path, kind: 'binary', text: '', truncated: false };
      return { path, kind: 'text', text: h.buf.toString('utf8'), truncated: h.size > h.buf.length };
    }

    if (f.binary) return { path, kind: 'binary', text: '', truncated: false };
    const base = this.baseline.commit ?? 'HEAD';
    const paths = f.oldPath ? [f.oldPath, f.path] : [f.path];
    const out = await gitOut(this.baseline.root, ['diff', '-M', '--no-color', '--no-ext-diff', '--no-textconv', base, '--', ...paths]);
    if (!out.trim()) {
      // Untracked: git has no earlier version.
      const h = await head(abs);
      if (!h) return { path, kind: 'deleted', text: '', truncated: false };
      return asAdded(path, h.buf, h.size);
    }
    const { text, truncated } = cut(out);
    return { path, kind: 'diff', text, truncated };
  }

  /**
   * A changed media file, to show in the browser. Like diff(), only files in the list.
   * before: the version at the start (git only).
   */
  async media(path: string, before = false): Promise<Media> {
    const type = mediaType(path);
    if (!type) throw new Error('Esse arquivo não é imagem, áudio ou vídeo');
    const res = await this.list();
    const f = res.files.find((x) => x.path === path);
    if (!f) throw new Error('Esse arquivo não está entre os alterados');
    if (before) {
      if (this.baseline.mode !== 'git' || f.op === 'added') throw new Error('Não há versão anterior desse arquivo');
      const { stdout } = await run('git', ['-C', this.baseline.root, 'cat-file', 'blob', `${this.baseline.commit ?? 'HEAD'}:${f.oldPath ?? f.path}`], {
        encoding: 'buffer',
        maxBuffer: MAX_BEFORE,
        timeout: 30_000,
      });
      return { type, data: stdout };
    }
    if (f.op === 'deleted') throw new Error('O arquivo foi removido');
    const file = join(this.baseline.root, f.path);
    const st = await lstat(file).catch(() => null);
    if (!st?.isFile()) throw new Error('O arquivo não está mais lá');
    return { type, file, size: st.size };
  }

  private async gitList(): Promise<FilesResponse> {
    const b = this.baseline;
    const base = b.commit ?? 'HEAD';
    const [ns, st, un, short, branch] = await Promise.all([
      gitOut(b.root, ['diff', '--numstat', '-z', '-M', '--no-ext-diff', '--no-textconv', base]),
      gitOut(b.root, ['diff', '--name-status', '-z', '-M', '--no-ext-diff', '--no-textconv', base]),
      gitOut(b.root, ['ls-files', '--others', '--exclude-standard', '-z']),
      b.commit === EMPTY_TREE ? Promise.resolve('') : gitOut(b.root, ['rev-parse', '--short', base]).catch(() => ''),
      gitOut(b.root, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => ''),
    ]);
    const before = new Set(b.before);
    const byPath = new Map<string, FileChange>();

    const t = st.split('\0');
    for (let i = 0; i < t.length - 1; ) {
      const code = t[i]!;
      if (!code) break;
      const renamed = code[0] === 'R' || code[0] === 'C';
      const path = renamed ? t[i + 2]! : t[i + 1]!;
      const oldPath = renamed ? t[i + 1]! : null;
      i += renamed ? 3 : 2;
      const op: FileChange['op'] = code[0] === 'A' || code[0] === 'C' ? 'added' : code[0] === 'D' ? 'deleted' : code[0] === 'R' ? 'renamed' : 'modified';
      byPath.set(path, { path, oldPath: code[0] === 'R' ? oldPath : null, op, added: null, removed: null, size: null, binary: false, before: before.has(path) || (!!oldPath && before.has(oldPath)) });
    }
    const n = ns.split('\0');
    for (let i = 0; i < n.length - 1; ) {
      const parts = n[i]!.split('\t');
      if (parts.length < 3) break;
      let path: string;
      if (parts[2] === '') {
        path = n[i + 2]!;
        i += 3;
      } else {
        path = parts.slice(2).join('\t');
        i += 1;
      }
      const f = byPath.get(path);
      if (!f) continue;
      f.binary = parts[0] === '-';
      f.added = f.binary ? null : Number(parts[0]);
      f.removed = f.binary ? null : Number(parts[1]);
    }
    for (const path of un.split('\0')) {
      if (!path || byPath.has(path)) continue;
      byPath.set(path, { path, oldPath: null, op: 'added', added: null, removed: null, size: null, binary: false, before: before.has(path) });
    }

    let files = [...byPath.values()].sort((a, c) => a.path.localeCompare(c.path));
    const truncated = files.length > MAX_LIST;
    files = files.slice(0, MAX_LIST);
    await Promise.all(
      files.map(async (f) => {
        if (f.op === 'deleted') return;
        const s = await lstat(join(b.root, f.path)).catch(() => null);
        f.size = s?.isFile() ? s.size : null;
        // Changed before the start but touched again since: the session's work too.
        if (f.before && s && s.mtimeMs >= b.since) f.before = false;
        if (f.op === 'added' && f.added === null && s?.isFile()) await this.countNew(f, s.size);
      }),
    );
    return { mode: 'git', root: b.root, since: b.since, base: short.trim() || null, branch: branch.trim() || null, files, truncated };
  }

  private async folderList(): Promise<FilesResponse> {
    const b = this.baseline;
    this.changed = false;
    const manifest = await this.loadManifest();
    const { files: now, truncated } = await walk(b.root, true, 8000);
    const files: FileChange[] = [];
    const seen = new Set<string>();
    for (const { path, st } of now) {
      seen.add(path);
      const known = manifest?.has(path);
      // Not in the list at the start: new, even with an old date (copied or moved in).
      const added = manifest && !b.truncated ? !known : st!.birthtimeMs >= b.since;
      if (!added && st!.mtimeMs < b.since) continue;
      files.push({ path, oldPath: null, op: added ? 'added' : 'modified', added: null, removed: null, size: st!.size, binary: false, before: false });
    }
    if (manifest && !truncated && !b.truncated) {
      for (const path of manifest) {
        if (!seen.has(path)) files.push({ path, oldPath: null, op: 'deleted', added: null, removed: null, size: null, binary: false, before: false });
      }
    }
    files.sort((a, c) => a.path.localeCompare(c.path));
    const list = files.slice(0, MAX_LIST);
    await Promise.all(list.filter((f) => f.op === 'added').map((f) => this.countNew(f, f.size ?? 0)));
    const res: FilesResponse = { mode: 'folder', root: b.root, since: b.since, base: null, branch: null, files: list, truncated: truncated || b.truncated || files.length > MAX_LIST };
    this.cache = { at: Date.now(), res };
    return res;
  }

  /** Lines of a new text file (all added), and whether it is binary. */
  private async countNew(f: FileChange, size: number): Promise<void> {
    if (size > MAX_COUNT) return;
    const buf = await readFile(join(this.baseline.root, f.path)).catch(() => null);
    if (!buf) return;
    if (isBinary(buf)) f.binary = true;
    else {
      f.added = lineCount(buf);
      f.removed = 0;
    }
  }

  private async loadManifest(): Promise<Set<string> | null> {
    if (this.manifest !== undefined) return this.manifest;
    const file = this.baseline.manifest;
    const buf = file ? await readFile(file).catch(() => null) : null;
    this.manifest = buf ? new Set(gunzipSync(buf).toString('utf8').split('\n').filter(Boolean)) : null;
    return this.manifest;
  }
}

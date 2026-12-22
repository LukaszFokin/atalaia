// Reading a project's folder from the page: one folder level at a time, and a file's text.
// Paths are relative to the project's root and never leave it: no '..', no absolute paths, and no
// symbolic links on the way (one could point anywhere). Git's and Atalaia's own folders stay hidden.

import { createHash } from 'node:crypto';
import { lstat, open, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DirEntry, DirListing, FileText } from '../../shared/src/protocol.ts';
import { lang, m } from '../../shared/src/i18n/index.ts';

/** Never listed or read: git's internals and Atalaia's home (it holds the login token). */
const HIDDEN = new Set(['.git', '.torre']);
const SKIP_FILES = new Set(['.DS_Store']);
/** At most this many entries of one folder are listed. */
const MAX_ENTRIES = 2000;
/** How much of a file is shown. */
const MAX_SHOW = 512 * 1024;
/** The biggest text saved from the page. */
export const MAX_SAVE = 1024 * 1024;

export class BrowseError extends Error {
  /** 409 when the file changed on disk since it was read. */
  status = 400;
}

/** What a file's content was when the page read it: saving checks it has not changed since. */
const versionOf = (data: Buffer): string => createHash('sha1').update(data).digest('hex');

/** The parts of a relative path, checked: each one a plain name. */
function parts(path: string): string[] {
  const clean = String(path ?? '').replace(/^\/+|\/+$/g, '');
  if (!clean) return [];
  const list = clean.split('/');
  for (const p of list) {
    if (!p || p === '.' || p === '..' || p.includes('\\') || p.includes('\0')) throw new BrowseError(m.daemon.badPathShort);
    if (HIDDEN.has(p)) throw new BrowseError(m.daemon.hiddenFolder);
  }
  return list;
}

/** The absolute path under root, after making sure nothing on the way is a symbolic link. */
async function resolveInside(root: string, path: string): Promise<{ abs: string; rel: string }> {
  const list = parts(path);
  let abs = root;
  for (const p of list) {
    abs = join(abs, p);
    const st = await lstat(abs).catch(() => null);
    if (!st) throw new BrowseError(m.daemon.notFoundShort);
    if (st.isSymbolicLink()) throw new BrowseError(m.daemon.noSymlinks);
  }
  return { abs, rel: list.join('/') };
}

/** One folder: subfolders first, then files, each by name. Symbolic links are left out. */
export async function listDir(root: string, path: string): Promise<DirListing> {
  const { abs, rel } = await resolveInside(root, path);
  const st = await lstat(abs).catch(() => null);
  if (!st?.isDirectory()) throw new BrowseError(m.daemon.notAFolder);
  const all = await readdir(abs, { withFileTypes: true }).catch(() => {
    throw new BrowseError(m.daemon.noAccess);
  });
  const entries: DirEntry[] = [];
  for (const e of all) {
    if (HIDDEN.has(e.name) || SKIP_FILES.has(e.name)) continue;
    if (e.isDirectory()) entries.push({ name: e.name, dir: true });
    else if (e.isFile()) entries.push({ name: e.name, dir: false });
  }
  entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, lang, { numeric: true }) : a.dir ? -1 : 1));
  return { path: rel, entries: entries.slice(0, MAX_ENTRIES), truncated: entries.length > MAX_ENTRIES };
}

/** A file's text (its first part when big); binary files come back without content. */
export async function readText(root: string, path: string): Promise<FileText> {
  const { abs, rel } = await resolveInside(root, path);
  if (!rel) throw new BrowseError(m.daemon.notAFile);
  const st = await lstat(abs);
  if (!st.isFile()) throw new BrowseError(m.daemon.notAFile);
  if (st.size === 0) return { path: rel, kind: 'empty', text: '', truncated: false, version: versionOf(Buffer.alloc(0)) };
  const fh = await open(abs, 'r');
  try {
    const buf = Buffer.alloc(Math.min(st.size, MAX_SHOW));
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const data = buf.subarray(0, bytesRead);
    const truncated = st.size > MAX_SHOW;
    // Only a whole file can be edited, so only a whole file gets a version.
    const version = truncated ? null : versionOf(data);
    if (data.subarray(0, 8000).includes(0)) return { path: rel, kind: 'binary', text: '', truncated: false, version: null };
    return { path: rel, kind: 'text', text: data.toString('utf8'), truncated, version };
  } finally {
    await fh.close();
  }
}

/**
 * Save a file edited in the page. `version` is what it was when read: if the file changed on disk
 * since (an agent wrote it), nothing is written. Only existing text files are written, never created.
 */
export async function writeText(root: string, path: string, text: string, version: string): Promise<FileText> {
  const { abs, rel } = await resolveInside(root, path);
  if (!rel) throw new BrowseError(m.daemon.notAFile);
  const st = await lstat(abs);
  if (!st.isFile()) throw new BrowseError(m.daemon.notAFile);
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_SAVE) throw new BrowseError(m.daemon.tooBigToSave);
  const now = await readFile(abs);
  if (now.subarray(0, 8000).includes(0)) throw new BrowseError(m.daemon.binaryFile);
  if (versionOf(now) !== version) {
    const err = new BrowseError('O arquivo mudou no disco depois que você abriu');
    err.status = 409;
    throw err;
  }
  await writeFile(abs, text, 'utf8');
  return readText(root, rel);
}

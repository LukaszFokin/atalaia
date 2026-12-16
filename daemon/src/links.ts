// File paths in a terminal's text, to open with a click: absolute (/…, ~/…), which may have spaces and
// accents, and relative ones (src/app.ts, notes.md) found in the session's folder. Only what exists
// on disk is a link, so a path with spaces ends where the real file's name ends.

import { execFile } from 'node:child_process';
import { readdirSync, statSync, type Stats } from 'node:fs';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';

export interface FoundPath {
  /** Where it is in the text (UTF-16 indices, end not included). */
  start: number;
  end: number;
  /** Absolute. */
  path: string;
}

/** Characters a path may follow: the start of a word. */
const BEFORE = /[\s([{<"'`=:,]/;
/** Characters that end a path whatever comes next. */
const STOP = /["'`<>|\u0000-\u001f]/;
/** What may come right after a path: its end, a space, punctuation, a line number. */
const AFTER = /[\s.,;:!?)\]}"'`>]/;

function exists(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

/**
 * Follow the text down the folders, one name at a time, taking the longest name in each folder that
 * the text continues with. So a name with spaces is found whole, and the path ends where the real
 * file's name ends. Returns where it ends in the text and the path on disk, or null.
 */
function walk(text: string, from: number, dir: string, list: (dir: string) => string[]): { end: number; path: string } | null {
  let pos = from;
  let path = dir;
  let matched = false;
  for (;;) {
    const rest = text.slice(pos);
    let best = '';
    let bestName = '';
    for (const name of list(path)) {
      const n = name.normalize('NFC');
      if (n.length > best.length && rest.startsWith(n)) {
        best = n;
        bestName = name;
      }
    }
    if (!best) break;
    const next = text[pos + best.length];
    // A name must end where the word does, or go on into its folder.
    if (next !== undefined && next !== '/' && !AFTER.test(next)) break;
    path = join(path, bestName);
    pos += best.length;
    matched = true;
    if (next !== '/') break;
    if (pos + 1 >= text.length || /\s/.test(text[pos + 1]!)) {
      pos += 1; // "folder/" at the end of a word
      break;
    }
    if (!exists(path)?.isDirectory()) return null;
    pos += 1;
  }
  if (!matched) return null;
  // Stopped inside a word ("dir/nada.ts"): not a path that exists.
  const after = text[pos];
  if (after !== undefined && after !== '/' && !AFTER.test(after)) return null;
  if (after === '/' && pos + 1 < text.length && !/\s/.test(text[pos + 1]!)) return null;
  return { end: pos, path };
}

/** The paths in one line of text (a terminal line, wrapped lines joined). */
export function findPaths(text: string, cwd: string | null, max = 20): FoundPath[] {
  text = text.normalize('NFC');
  const out: FoundPath[] = [];
  const cache = new Map<string, string[]>();
  const list = (dir: string): string[] => {
    let names = cache.get(dir);
    if (!names) {
      try {
        names = readdirSync(dir);
      } catch {
        names = [];
      }
      cache.set(dir, names);
    }
    return names;
  };
  let i = 0;
  while (i < text.length && out.length < max) {
    const at = i;
    const ch = text[i]!;
    const boundary = at === 0 || BEFORE.test(text[at - 1]!);
    let found: FoundPath | null = null;
    if (boundary && !/\s/.test(ch) && !STOP.test(ch)) {
      let r: { end: number; path: string } | null = null;
      if (ch === '/') r = walk(text, at + 1, '/', list);
      else if (text.startsWith('~/', at)) r = walk(text, at + 2, homedir(), list);
      else if (cwd && /[\w@.]/.test(ch)) {
        r = walk(text, at, cwd, list);
        // A relative one names a folder inside (src/app.ts) or a file with an extension (notes.md).
        const name = r ? text.slice(at, r.end) : '';
        if (r && !name.replace(/\/$/, '').includes('/') && !/\.[A-Za-z0-9]{1,8}$/.test(name)) r = null;
      }
      if (r && r.path !== '/') found = { start: at, end: r.end, path: r.path };
    }
    if (found) {
      out.push(found);
      i = found.end;
    } else {
      // A path starts only at a word's start.
      i = at + 1;
      while (i < text.length && !/\s/.test(text[i]!) && !BEFORE.test(text[i - 1]!)) i++;
    }
  }
  return out;
}

/** Opened in Finder instead of run: programs, scripts, installers. */
const RUNNABLE = new Set(['.app', '.command', '.sh', '.zsh', '.bash', '.tool', '.terminal', '.workflow', '.pkg', '.mpkg', '.scpt', '.applescript', '.jar', '.dmg', '.action', '.prefpane', '.webloc', '.inetloc', '.fileloc']);

/** How a path opens: folders and files in their Mac app; anything that would run, shown in Finder. */
export function openArgs(path: string): string[] | null {
  const st = exists(path);
  if (!st) return null;
  const runnable = RUNNABLE.has(extname(path).toLowerCase()) || (st.isFile() && (st.mode & 0o111) !== 0);
  return runnable ? ['-R', path] : [path];
}

/** Open on this Mac (`open`). TORRE_OPEN=off: only say what would open (tests). */
export function openPath(path: string, run = process.env.TORRE_OPEN !== 'off'): Promise<string[] | null> {
  const args = openArgs(path);
  if (!args || !run) return Promise.resolve(args);
  return new Promise((ok, fail) => execFile('open', args, { timeout: 10_000 }, (err) => (err ? fail(err) : ok(args))));
}

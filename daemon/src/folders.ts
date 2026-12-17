import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MAX = 30;

/**
 * Folders that complete what you typed in "Pasta": the subfolders of the last folder written that
 * start with the rest. Written the way you wrote it (with ~ when you used ~). Hidden folders only
 * when you type the dot.
 */
export async function suggestFolders(input: string, home = homedir()): Promise<string[]> {
  const typed = input.trim();
  if (!typed.startsWith('/') && !typed.startsWith('~')) return [];
  const cut = typed.lastIndexOf('/');
  // "~" alone completes inside the home folder, as "~/" does.
  const base = cut < 0 ? typed + '/' : typed.slice(0, cut + 1);
  const prefix = cut < 0 ? '' : typed.slice(cut + 1);
  const abs = base.startsWith('~') ? join(home, base.slice(1)) : base;
  const entries = await readdir(abs, { withFileTypes: true }).catch(() => []);
  const want = prefix.toLowerCase();
  const names: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.') && !prefix.startsWith('.')) continue;
    if (!e.name.toLowerCase().startsWith(want)) continue;
    // A link counts when it points at a folder.
    const dir = e.isDirectory() || (e.isSymbolicLink() && !!(await stat(join(abs, e.name)).catch(() => null))?.isDirectory());
    if (dir) names.push(e.name);
  }
  names.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return names.slice(0, MAX).map((n) => base + n);
}

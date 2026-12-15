import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { SAFE_GIT } from './changes.ts';

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run('git', [...SAFE_GIT, '-C', cwd, ...args], { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 });
  return stdout.trim();
}

/** The repository a folder belongs to, or null when it is not in one (or git is missing). */
export async function repoInfo(path: string): Promise<{ root: string; branch: string } | null> {
  try {
    const root = await git(path, ['rev-parse', '--show-toplevel']);
    const branch = await git(path, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
    return { root, branch };
  } catch {
    return null;
  }
}

export function slug(text: string): string {
  const s = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || 'sessao';
}

export class GitError extends Error {}

/**
 * A new worktree of `root` under `dir`, on `branch` (created from the current HEAD if it does not
 * exist yet). Your checkout is not touched.
 */
export async function addWorktree(root: string, dir: string, name: string, branch: string): Promise<{ path: string; branch: string }> {
  try {
    await git(root, ['check-ref-format', '--branch', branch]);
  } catch {
    throw new GitError(`Nome de branch inválido: ${branch}`);
  }
  await mkdir(dir, { recursive: true });
  const base = `${slug(basename(root))}-${slug(name)}`;
  let path = join(dir, base);
  for (let i = 2; existsSync(path); i++) path = join(dir, `${base}-${i}`);
  const exists = await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(
    () => true,
    () => false,
  );
  try {
    await git(root, exists ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path]);
  } catch (err) {
    const msg = String((err as { stderr?: string }).stderr ?? (err as Error).message).trim().split('\n').at(-1);
    throw new GitError(`Não consegui criar a worktree: ${msg}`);
  }
  return { path, branch };
}

/** Removes a worktree. Refuses (git's own check) when it has changes not committed. */
export async function removeWorktree(root: string, path: string): Promise<void> {
  try {
    await git(root, ['worktree', 'remove', path]);
  } catch (err) {
    const msg = String((err as { stderr?: string }).stderr ?? (err as Error).message).trim().split('\n').at(-1) ?? '';
    if (/modified or untracked files/.test(msg)) throw new GitError('tem mudança não commitada');
    if (/locked working tree/.test(msg)) throw new GitError('a worktree está travada (git worktree lock)');
    throw new GitError(msg.replace(/^fatal:\s*/, '') || 'git worktree remove falhou');
  }
}

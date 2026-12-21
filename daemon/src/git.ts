import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import { SAFE_GIT } from './changes.ts';
import { m } from '../../shared/src/i18n/index.ts';

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  // Never waits for a password: a fetch that needs one fails instead.
  const { stdout } = await run('git', [...SAFE_GIT, '-C', cwd, ...args], { timeout: 30_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return stdout.trim();
}

const hasRef = (root: string, ref: string) =>
  git(root, ['rev-parse', '--verify', '--quiet', ref]).then(
    () => true,
    () => false,
  );

/** Branches of a repository, newest first: local ones, then origin's that are not local. */
export async function branches(root: string): Promise<{ name: string; remote: boolean }[]> {
  const out = await git(root, ['for-each-ref', '--sort=-committerdate', '--count=200', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin']).catch(() => '');
  const local = new Set<string>();
  const list: { name: string; remote: boolean }[] = [];
  for (const ref of out.split('\n')) {
    if (ref.startsWith('refs/heads/')) {
      local.add(ref.slice(11));
      list.push({ name: ref.slice(11), remote: false });
    }
  }
  for (const ref of out.split('\n')) {
    const name = ref.startsWith('refs/remotes/origin/') ? ref.slice(20) : '';
    if (name && name !== 'HEAD' && !local.has(name)) list.push({ name, remote: true });
  }
  return list;
}

/** The branch is checked out in another folder already: where. */
export class CheckedOutError extends Error {
  readonly path: string;
  constructor(branch: string, path: string) {
    super(m.daemon.branchOpen(branch, path));
    this.path = path;
  }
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
/**
 * A new worktree on this branch. A branch that is not here yet is fetched from origin (or, for a
 * pull request from a fork, from the pull request itself) and followed.
 */
export async function addWorktree(root: string, dir: string, name: string, branch: string, pull?: number): Promise<{ path: string; branch: string }> {
  try {
    if (branch.startsWith('-')) throw new Error('option');
    await git(root, ['check-ref-format', '--branch', branch]);
  } catch {
    throw new GitError(m.daemon.badBranch(branch));
  }
  await mkdir(dir, { recursive: true });
  const base = `${slug(basename(root))}-${slug(name)}`;
  let path = join(dir, base);
  for (let i = 2; existsSync(path); i++) path = join(dir, `${base}-${i}`);
  let args = ['worktree', 'add', path, branch];
  if (!(await hasRef(root, `refs/heads/${branch}`))) {
    // On origin? Fetch it fresh; else, for a pull request, its head.
    const fetched = await git(root, ['fetch', '--quiet', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`]).then(
      () => true,
      () => false,
    );
    if (fetched || (await hasRef(root, `refs/remotes/origin/${branch}`))) args = ['worktree', 'add', '--track', '-b', branch, path, `origin/${branch}`];
    else if (pull && (await git(root, ['fetch', '--quiet', 'origin', `pull/${pull}/head:refs/heads/${branch}`]).then(() => true, () => false))) args = ['worktree', 'add', path, branch];
    else args = ['worktree', 'add', '-b', branch, path];
  }
  try {
    await git(root, args);
  } catch (err) {
    const msg = String((err as { stderr?: string }).stderr ?? (err as Error).message).trim().split('\n').at(-1) ?? '';
    const at = /(?:already checked out at|is already used by worktree at) '([^']+)'/.exec(msg)?.[1];
    if (at) throw new CheckedOutError(branch, at);
    throw new GitError(m.daemon.worktreeFailed(msg));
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

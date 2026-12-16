import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addWorktree, branches, CheckedOutError } from '../src/git.ts';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], { stdio: 'pipe' }).toString().trim();

test('worktree on a branch only on origin, on a pull request from a fork, and one already open', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaia-git-'));
  try {
    const origin = join(dir, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    const seed = join(dir, 'seed');
    execFileSync('git', ['clone', '-q', origin, seed], { stdio: 'pipe' });
    git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i');
    git(seed, 'push', '-q', 'origin', 'main');
    git(seed, 'checkout', '-q', '-b', 'feat/a');
    writeFileSync(join(seed, 'a.txt'), 'a');
    git(seed, 'add', '.');
    git(seed, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'a');
    git(seed, 'push', '-q', 'origin', 'feat/a');
    git(seed, 'push', '-q', 'origin', 'HEAD:refs/pull/5/head');
    const repo = join(dir, 'repo');
    execFileSync('git', ['clone', '-q', origin, repo], { stdio: 'pipe' });
    // Pushed after the clone: only a fetch finds it.
    git(seed, 'push', '-q', 'origin', 'feat/a:feat/late');

    assert.deepEqual((await branches(repo)).map((b) => [b.name, b.remote]), [['main', false], ['feat/a', true]]);
    const wts = join(dir, 'wts');
    const a = await addWorktree(repo, wts, 'a', 'feat/late');
    assert.ok(existsSync(join(a.path, 'a.txt')));
    assert.equal(git(repo, 'rev-parse', '--abbrev-ref', 'feat/late@{upstream}'), 'origin/feat/late');
    // Not on origin by that name: the pull request's head.
    const fork = await addWorktree(repo, wts, 'fork', 'their-branch', 5);
    assert.ok(existsSync(join(fork.path, 'a.txt')));
    // A new name with no pull request: a new branch from HEAD.
    const fresh = await addWorktree(repo, wts, 'new', 'torre/new');
    assert.ok(!existsSync(join(fresh.path, 'a.txt')));
    // Already open somewhere: says where.
    await assert.rejects(addWorktree(repo, wts, 'again', 'feat/late'), (err) => err instanceof CheckedOutError && err.path.endsWith('a'));
    await assert.rejects(addWorktree(repo, wts, 'bad', '--force'), /inválido/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

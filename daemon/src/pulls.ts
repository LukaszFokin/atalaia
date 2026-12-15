// Pull requests your sessions opened. Each session remembers the git branches it has been on; for
// every GitHub repository among them, `gh pr list --author @me` lists your open pull requests, and a
// pull request whose branch a session was on belongs to that session. Uses your own `gh` login; a
// folder without a GitHub remote, or a Mac without `gh`, simply has none.

import { execFile } from 'node:child_process';
import type { PullInfo, PullReview, PullChecks } from '../../shared/src/protocol.ts';

/** Where a folder is in git: the remote it pushes to and the branch checked out. */
export interface GitPlace {
  /** The origin's URL, when it is on GitHub; the key that groups worktrees of one repository. */
  remote: string | null;
  branch: string | null;
}

function run(cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv; timeout: number }): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd: opts.cwd, env: opts.env, timeout: opts.timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(new Error((stderr || err.message).trim().split('\n').pop())) : resolve(stdout),
    );
  });
}

/** The branch and GitHub remote of a folder; nulls outside git or for a detached HEAD. */
export async function gitPlace(dir: string, env?: NodeJS.ProcessEnv): Promise<GitPlace> {
  const out = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, env, timeout: 5000 }).catch(() => '');
  const branch = out.trim();
  if (!branch) return { remote: null, branch: null };
  const url = (await run('git', ['remote', 'get-url', 'origin'], { cwd: dir, env, timeout: 5000 }).catch(() => '')).trim();
  return { remote: /github\.com[:/]/i.test(url) ? url : null, branch: branch === 'HEAD' ? null : branch };
}

const FAILED = new Set(['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE']);

/** All the checks of a pull request as one: failing if any failed, else running if any runs. */
export function checksOf(rollup: unknown): PullChecks {
  if (!Array.isArray(rollup) || !rollup.length) return null;
  let pending = false;
  for (const c of rollup as Record<string, unknown>[]) {
    const result = String(c.conclusion ?? c.state ?? '').toUpperCase();
    if (FAILED.has(result)) return 'fail';
    if ((c.status !== undefined && c.status !== 'COMPLETED') || result === 'PENDING' || result === 'EXPECTED' || result === '') pending = true;
  }
  return pending ? 'pending' : 'pass';
}

/** Where the review stands. Without required reviews GitHub says nothing: that counts as waiting too. */
export function reviewOf(decision: unknown, draft: boolean): PullReview {
  if (draft) return 'draft';
  if (decision === 'APPROVED') return 'approved';
  if (decision === 'CHANGES_REQUESTED') return 'changes';
  return 'waiting';
}

/** Parse `gh pr list --json …`; anything unexpected is dropped, never thrown. */
export function parsePulls(text: string): PullInfo[] {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: PullInfo[] = [];
  for (const p of raw as Record<string, unknown>[]) {
    if (!p || typeof p !== 'object' || typeof p.number !== 'number' || typeof p.url !== 'string') continue;
    const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(p.url);
    if (!m) continue;
    const draft = p.isDraft === true;
    const reviewers = Array.isArray(p.reviewRequests)
      ? (p.reviewRequests as Record<string, unknown>[]).map((r) => String(r?.login ?? r?.slug ?? r?.name ?? '')).filter(Boolean)
      : [];
    out.push({
      number: p.number,
      title: String(p.title ?? '').slice(0, 200),
      url: p.url,
      repo: m[1]!,
      branch: String(p.headRefName ?? ''),
      review: reviewOf(p.reviewDecision, draft),
      checks: checksOf(p.statusCheckRollup),
      reviewers,
      updatedAt: Date.parse(String(p.updatedAt ?? '')) || 0,
    });
  }
  return out;
}

const FIELDS = 'number,title,url,isDraft,reviewDecision,headRefName,statusCheckRollup,updatedAt,reviewRequests';

/** Your open pull requests in the repository of `dir`. Throws when gh is missing or not logged in. */
export async function listPulls(dir: string, gh: string, env?: NodeJS.ProcessEnv): Promise<PullInfo[]> {
  const out = await run(gh, ['pr', 'list', '--author', '@me', '--state', 'open', '--limit', '100', '--json', FIELDS], {
    cwd: dir,
    env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
    timeout: 30_000,
  });
  return parsePulls(out);
}

/**
 * Which session each pull request belongs to: the one that was on its branch (the most recent such
 * session, when several were). A pull request no session was on is left out.
 */
export function matchPulls(
  pulls: { remote: string; pulls: PullInfo[] }[],
  sessions: { id: string; createdAt: number; places: { remote: string; branch: string }[] }[],
): Map<string, PullInfo[]> {
  const found = new Map<string, PullInfo[]>();
  const newest = [...sessions].sort((a, b) => b.createdAt - a.createdAt);
  for (const { remote, pulls: list } of pulls) {
    for (const p of list) {
      const s = newest.find((s) => s.places.some((pl) => pl.remote === remote && pl.branch === p.branch));
      if (!s) continue;
      const mine = found.get(s.id) ?? [];
      mine.push(p);
      found.set(s.id, mine);
    }
  }
  for (const list of found.values()) list.sort((a, b) => b.updatedAt - a.updatedAt);
  return found;
}

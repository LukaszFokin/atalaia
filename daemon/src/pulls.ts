// Pull requests your sessions opened. A session knows the pull requests its Claude conversations
// linked (claude-transcripts.ts) and the GitHub branches it has been on, in its terminal or in
// Claude's own folders. For every repository among them, `gh pr list --author @me` lists your open
// pull requests; one belongs to a session that linked it, else to the newest session that was on its
// branch. Uses your own `gh` login; a Mac without `gh` simply has none.

import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import type { PullInfo, PullReview, PullChecks } from '../../shared/src/protocol.ts';

/** Where a folder is in git: the GitHub repository it pushes to and the branch checked out. */
export interface GitPlace {
  /** owner/name, when origin is on GitHub. */
  repo: string | null;
  branch: string | null;
}

/** owner/name of a GitHub remote URL (ssh or https), or null. */
export function repoOf(url: string): string | null {
  const m = /github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/** owner/name of a pull request's URL. */
export function repoOfPull(url: string): string | null {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(url);
  return m ? m[1]! : null;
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
  if (!branch) return { repo: null, branch: null };
  return { repo: await remoteRepo(dir, env), branch: branch === 'HEAD' ? null : branch };
}

/** owner/name of a folder's origin, or null (not git, not GitHub, or gone). */
export async function remoteRepo(dir: string, env?: NodeJS.ProcessEnv): Promise<string | null> {
  const url = (await run('git', ['remote', 'get-url', 'origin'], { cwd: dir, env, timeout: 5000 }).catch(() => '')).trim();
  return repoOf(url);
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
    const repo = repoOfPull(p.url);
    if (!repo) continue;
    const draft = p.isDraft === true;
    const reviewers = Array.isArray(p.reviewRequests)
      ? (p.reviewRequests as Record<string, unknown>[]).map((r) => String(r?.login ?? r?.slug ?? r?.name ?? '')).filter(Boolean)
      : [];
    out.push({
      number: p.number,
      title: String(p.title ?? '').slice(0, 200),
      url: p.url,
      repo,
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

/** Your open pull requests in a repository (owner/name). Throws when gh is missing or not logged in. */
export async function listPulls(repo: string, gh: string, env?: NodeJS.ProcessEnv): Promise<PullInfo[]> {
  const out = await run(gh, ['pr', 'list', '--repo', repo, '--author', '@me', '--state', 'open', '--limit', '100', '--json', FIELDS], {
    cwd: homedir(),
    env: { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' },
    timeout: 30_000,
  });
  return parsePulls(out);
}

/**
 * Which session each pull request belongs to: the one whose Claude linked it, else the newest one
 * that was on its branch. A pull request no session touched is left out.
 */
export function matchPulls(
  pulls: PullInfo[],
  sessions: { id: string; createdAt: number; urls: string[]; places: { repo: string; branch: string }[] }[],
): Map<string, PullInfo[]> {
  const found = new Map<string, PullInfo[]>();
  const newest = [...sessions].sort((a, b) => b.createdAt - a.createdAt);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  for (const p of pulls) {
    const s =
      newest.find((s) => s.urls.some((u) => same(u, p.url))) ??
      newest.find((s) => s.places.some((pl) => same(pl.repo, p.repo) && pl.branch === p.branch));
    if (!s) continue;
    const mine = found.get(s.id) ?? [];
    mine.push(p);
    found.set(s.id, mine);
  }
  for (const list of found.values()) list.sort((a, b) => b.updatedAt - a.updatedAt);
  return found;
}

/**
 * What happened to pull requests since the last look, worth a notice: approved, changes asked, its
 * checks failed. Only for one already known (the first look after a start says nothing).
 */
export function pullNews(before: PullInfo[], after: PullInfo[]): { pull: PullInfo; what: 'approved' | 'changes' | 'failed' }[] {
  const out: { pull: PullInfo; what: 'approved' | 'changes' | 'failed' }[] = [];
  for (const p of after) {
    const old = before.find((b) => b.url === p.url);
    if (!old) continue;
    if (p.review !== old.review && (p.review === 'approved' || p.review === 'changes')) out.push({ pull: p, what: p.review });
    if (p.checks === 'fail' && old.checks !== 'fail') out.push({ pull: p, what: 'failed' });
  }
  return out;
}

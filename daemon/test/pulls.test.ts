import assert from 'node:assert/strict';
import test from 'node:test';
import type { PullInfo } from '../../shared/src/protocol.ts';
import { checksOf, matchPulls, parsePulls, pullNews, repoOf, reviewOf } from '../src/pulls.ts';

test('checks: any failure fails, else anything running is pending, else they pass', () => {
  assert.equal(checksOf([]), null);
  assert.equal(checksOf(undefined), null);
  assert.equal(checksOf([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'SKIPPED' }]), 'pass');
  assert.equal(checksOf([{ status: 'IN_PROGRESS', conclusion: '' }, { status: 'COMPLETED', conclusion: 'SUCCESS' }]), 'pending');
  assert.equal(checksOf([{ status: 'IN_PROGRESS', conclusion: '' }, { status: 'COMPLETED', conclusion: 'FAILURE' }]), 'fail');
  assert.equal(checksOf([{ __typename: 'StatusContext', state: 'PENDING' }]), 'pending');
  assert.equal(checksOf([{ __typename: 'StatusContext', state: 'ERROR' }]), 'fail');
});

test('review: a draft is a draft; no decision (no required reviews) still waits', () => {
  assert.equal(reviewOf('APPROVED', true), 'draft');
  assert.equal(reviewOf('APPROVED', false), 'approved');
  assert.equal(reviewOf('CHANGES_REQUESTED', false), 'changes');
  assert.equal(reviewOf('REVIEW_REQUIRED', false), 'waiting');
  assert.equal(reviewOf('', false), 'waiting');
});

test('parse: keeps GitHub pull requests, drops what does not look like one', () => {
  const pulls = parsePulls(
    JSON.stringify([
      { number: 3, title: 'Login', url: 'https://github.com/a/b/pull/3', headRefName: 'x', reviewRequests: [{ login: 'ana' }, { slug: 'core' }], updatedAt: '2026-12-15T10:00:00Z' },
      { number: 4, url: 'https://evil.example/a/b/pull/4' },
      { title: 'no number' },
    ]),
  );
  assert.equal(pulls.length, 1);
  assert.equal(pulls[0]!.repo, 'a/b');
  assert.deepEqual(pulls[0]!.reviewers, ['ana', 'core']);
  assert.equal(pulls[0]!.checks, null);
  assert.deepEqual(parsePulls('not json'), []);
});

test('repository of a remote: ssh or https, with or without .git', () => {
  assert.equal(repoOf('git@github.com:acme/app.git'), 'acme/app');
  assert.equal(repoOf('https://github.com/acme/my.app'), 'acme/my.app');
  assert.equal(repoOf('https://github.com/acme/app.git/'), 'acme/app');
  assert.equal(repoOf('git@gitlab.com:acme/app.git'), null);
  assert.equal(repoOf(''), null);
});

test('match: the session whose Claude linked it, else the newest that was on its branch', () => {
  const p = (n: number, branch: string, repo = 'a/b') => parsePulls(JSON.stringify([{ number: n, url: `https://github.com/${repo}/pull/${n}`, headRefName: branch }]))[0]!;
  const found = matchPulls(
    [p(1, 'feat'), p(2, 'fix'), p(3, 'nobody'), p(4, 'feat'), p(5, 'fix', 'z/z')],
    [
      { id: 'old', createdAt: 1, urls: [], places: [{ repo: 'a/b', branch: 'feat' }, { repo: 'A/B', branch: 'fix' }] },
      { id: 'new', createdAt: 2, urls: [], places: [{ repo: 'a/b', branch: 'feat' }] },
      { id: 'claude', createdAt: 0, urls: ['https://github.com/a/b/pull/4'], places: [] },
      { id: 'other', createdAt: 3, urls: [], places: [{ repo: 'x/y', branch: 'fix' }] },
    ],
  );
  assert.deepEqual(found.get('new')?.map((x) => x.number), [1]);
  assert.deepEqual(found.get('old')?.map((x) => x.number), [2]);
  assert.deepEqual(found.get('claude')?.map((x) => x.number), [4]);
  assert.equal(found.has('other'), false);
});

test('news: approved, changes asked or checks failed, only for a pull request already known', () => {
  const base = { number: 3, title: 't', url: 'https://github.com/a/b/pull/3', repo: 'a/b', branch: 'x', reviewers: [], updatedAt: 0 };
  const p = (review: PullInfo['review'], checks: PullInfo['checks']): PullInfo => ({ ...base, review, checks });
  assert.deepEqual(pullNews([], [p('approved', 'fail')]), []);
  assert.deepEqual(pullNews([p('waiting', 'pending')], [p('approved', 'pending')]).map((n) => n.what), ['approved']);
  assert.deepEqual(pullNews([p('waiting', 'pending')], [p('changes', 'fail')]).map((n) => n.what), ['changes', 'failed']);
  assert.deepEqual(pullNews([p('approved', 'fail')], [p('approved', 'fail')]), []);
  assert.deepEqual(pullNews([p('waiting', 'pass')], [p('draft', 'pending')]), []);
});

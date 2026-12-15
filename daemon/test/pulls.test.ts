import assert from 'node:assert/strict';
import test from 'node:test';
import { checksOf, matchPulls, parsePulls, reviewOf } from '../src/pulls.ts';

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

test('match: the newest session that was on the branch of the same repository gets it', () => {
  const r = 'git@github.com:a/b.git';
  const p = (n: number, branch: string) => parsePulls(JSON.stringify([{ number: n, url: `https://github.com/a/b/pull/${n}`, headRefName: branch }]))[0]!;
  const found = matchPulls(
    [{ remote: r, pulls: [p(1, 'feat'), p(2, 'fix'), p(3, 'nobody')] }],
    [
      { id: 'old', createdAt: 1, places: [{ remote: r, branch: 'feat' }, { remote: r, branch: 'fix' }] },
      { id: 'new', createdAt: 2, places: [{ remote: r, branch: 'feat' }] },
      { id: 'other', createdAt: 3, places: [{ remote: 'git@github.com:z/z.git', branch: 'fix' }] },
    ],
  );
  assert.deepEqual(found.get('new')?.map((x) => x.number), [1]);
  assert.deepEqual(found.get('old')?.map((x) => x.number), [2]);
  assert.equal(found.has('other'), false);
});

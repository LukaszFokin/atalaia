import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { scanLines, Transcripts, type TranscriptFacts } from '../src/claude-transcripts.ts';

const line = (o: object) => JSON.stringify(o) + '\n';

test('transcript lines: pull request links and the folders and branches Claude worked on', () => {
  const facts: TranscriptFacts = { prUrls: new Set(), places: new Set() };
  scanLines(
    line({ type: 'user', cwd: '/w/app', gitBranch: 'main', message: { content: 'abre um PR "cwd":"/fake"' } }) +
      line({ type: 'assistant', cwd: '/w/app/.claude/worktrees/x', gitBranch: 'feat/login' }) +
      line({ type: 'pr-link', sessionId: 'x', prNumber: 12, prUrl: 'https://github.com/acme/app/pull/12', prRepository: 'acme/app' }) +
      line({ type: 'user', cwd: '/w/app', gitBranch: 'HEAD' }) +
      line({ type: 'user', text: 'https://github.com/other/repo/pull/9 mentioned in passing' }),
    facts,
  );
  assert.deepEqual([...facts.prUrls], ['https://github.com/acme/app/pull/12']);
  assert.deepEqual([...facts.places], ['/w/app\nmain', '/w/app/.claude/worktrees/x\nfeat/login']);
});

test('transcripts: found by conversation id in any project folder, read again only where they grew', async () => {
  const root = mkdtempSync(join(tmpdir(), 'torre-tr-'));
  try {
    const id = '0a1b2c3d-1111-2222-3333-444455556666';
    mkdirSync(join(root, '-w-app'));
    const file = join(root, '-w-app', id + '.jsonl');
    writeFileSync(file, line({ cwd: '/w/app', gitBranch: 'feat/a' }));
    const t = new Transcripts(root);
    assert.deepEqual([...(await t.facts(id)).places], ['/w/app\nfeat/a']);
    // Half a line is left for later; the rest of it, and what follows, is read next time.
    const pr = line({ type: 'pr-link', prUrl: 'https://github.com/acme/app/pull/3' });
    appendFileSync(file, pr.slice(0, 20));
    assert.equal((await t.facts(id)).prUrls.size, 0);
    appendFileSync(file, pr.slice(20));
    assert.deepEqual([...(await t.facts(id)).prUrls], ['https://github.com/acme/app/pull/3']);
    assert.equal((await t.facts('../../etc/passwd')).prUrls.size, 0, 'only conversation ids');
    assert.equal((await t.facts('ffffffff-1111-2222-3333-444455556666')).places.size, 0, 'no file yet');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

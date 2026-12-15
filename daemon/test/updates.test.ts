import assert from 'node:assert/strict';
import test from 'node:test';
import { newer, notesSince } from '../src/updates.ts';

test('versions compare as numbers, not text', () => {
  assert.equal(newer('0.10.0', '0.9.9'), true);
  assert.equal(newer('v1.0.0', '0.12.3'), true);
  assert.equal(newer('0.7.2', '0.7.2'), false);
  assert.equal(newer('0.7.1', '0.7.2'), false);
  assert.equal(newer('lixo', '0.1.0'), false);
});

test('release notes: the sections after the version you have, newest first', () => {
  const log = `# Novidades

## 0.9.0 — 2026-12-20
### Novo
- Coisa A

## 0.8.0 — 2026-12-15
- Coisa B

## 0.7.2 — 2026-12-14
- Velha
`;
  const notes = notesSince(log, '0.7.2');
  assert.deepEqual(notes.map((n) => n.version), ['0.9.0', '0.8.0']);
  assert.equal(notes[0]!.date, '2026-12-20');
  assert.equal(notes[0]!.body, '### Novo\n- Coisa A');
  assert.deepEqual(notesSince(log, '0.9.0'), []);
});

test('a new release is announced once, even across restarts; the page hears of every change', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { Updates } = await import('../src/updates.ts');
  const dir = mkdtempSync(join(tmpdir(), 'torre-upd-'));
  try {
    let tags = 'v0.8.1\nv0.8.0\n';
    const git = async (args: string[]) => {
      if (args[0] === 'tag') return tags;
      if (args[0] === 'show') return '## 0.8.2 — 2026-12-16\n- Coisa nova\n';
      return '';
    };
    const seenFile = join(dir, 'update-seen');
    const make = () => new Updates({ seenFile, git, current: '0.8.1' });
    const a = make();
    const news: string[] = [];
    const changes: (string | null)[] = [];
    a.on('new', (i) => news.push(i.latest));
    a.on('changed', (i) => changes.push(i.latest));
    await a.check();
    assert.deepEqual([news, changes], [[], []], 'nothing newer yet');
    tags = 'v0.8.2\n' + tags;
    await a.check();
    await a.check();
    assert.deepEqual(news, ['0.8.2'], 'announced once');
    assert.deepEqual(changes, ['0.8.2']);
    assert.deepEqual(a.get().notes.map((n) => n.version), ['0.8.2']);
    // The daemon restarts (an update of something else, a reboot): no second notice for the same version.
    const b = make();
    const again: string[] = [];
    b.on('new', (i) => again.push(i.latest));
    await b.check();
    assert.deepEqual(again, []);
    assert.equal(b.get().latest, '0.8.2', 'but the page still shows it');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

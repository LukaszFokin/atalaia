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

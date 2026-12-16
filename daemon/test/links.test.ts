import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { findPaths, openArgs } from '../src/links.ts';

test('paths in terminal text: with spaces and accents, relative ones, only what exists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaia-links-'));
  try {
    const ep = join(dir, 'Fabrica de Vídeo', 'episodios', '010 - Por que música gruda na cabeça');
    mkdirSync(ep, { recursive: true });
    writeFileSync(join(ep, 'narracao_encavalada.wav'), '');
    writeFileSync(join(ep, 'narracao normal.wav'), '');
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'app.ts'), '');
    writeFileSync(join(dir, 'notes.md'), '');

    const a = join(ep, 'narracao_encavalada.wav');
    const line = `- ${a}`;
    assert.deepEqual(findPaths(line, null), [{ start: 2, end: line.length, path: a }]);

    // A name with a space, then words that are not part of it, then a period.
    const b = join(ep, 'narracao normal.wav');
    const text = `Abri ${b} e mais nada.`;
    const found = findPaths(text, null);
    assert.equal(found.length, 1);
    assert.equal(found[0]!.path, b);
    assert.equal(text.slice(found[0]!.start, found[0]!.end), b);

    // The folder alone, then punctuation; relative paths with a line number; things that do not exist.
    const rel = `veja (${ep}), src/app.ts:42:7 e notes.md. Também src/nada.ts, x.y e https://example.com/a`;
    const r = findPaths(rel, dir);
    assert.deepEqual(r.map((f) => f.path), [ep, join(dir, 'src', 'app.ts'), join(dir, 'notes.md')]);
    assert.equal(rel.slice(r[1]!.start, r[1]!.end), 'src/app.ts');
    // No folder to look in: relative ones are not links.
    assert.deepEqual(findPaths('src/app.ts', null), []);
    // Not in the middle of a word, and never "/" alone.
    assert.deepEqual(findPaths('a/b e / sozinho', '/'), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('what would run is shown in Finder, not opened', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaia-open-'));
  try {
    writeFileSync(join(dir, 'som.wav'), '');
    writeFileSync(join(dir, 'roda.command'), '');
    writeFileSync(join(dir, 'script'), '');
    chmodSync(join(dir, 'script'), 0o755);
    assert.deepEqual(openArgs(join(dir, 'som.wav')), [join(dir, 'som.wav')]);
    assert.deepEqual(openArgs(dir), [dir]);
    assert.deepEqual(openArgs(join(dir, 'roda.command')), ['-R', join(dir, 'roda.command')]);
    assert.deepEqual(openArgs(join(dir, 'script')), ['-R', join(dir, 'script')]);
    assert.equal(openArgs(join(dir, 'nada.wav')), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

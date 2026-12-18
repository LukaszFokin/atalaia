import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BrowseError, listDir, readText, writeText } from '../src/browse.ts';

function project(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'torre-browse-')));
  mkdirSync(join(dir, 'src'));
  mkdirSync(join(dir, '.git'));
  mkdirSync(join(dir, 'b-pasta'));
  writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1;\n');
  writeFileSync(join(dir, 'README.md'), '# Oi\n');
  writeFileSync(join(dir, 'a.txt'), '');
  writeFileSync(join(dir, '.DS_Store'), 'x');
  writeFileSync(join(dir, 'img.bin'), Buffer.from([1, 0, 2, 3]));
  return dir;
}

test('a folder lists subfolders first, then files, hiding .git and .DS_Store', async () => {
  const root = project();
  const top = await listDir(root, '');
  assert.deepEqual(top.entries.map((e) => (e.dir ? e.name + '/' : e.name)), ['b-pasta/', 'src/', 'a.txt', 'img.bin', 'README.md']);
  assert.equal(top.truncated, false);
  const src = await listDir(root, 'src');
  assert.equal(src.path, 'src');
  assert.deepEqual(src.entries, [{ name: 'app.ts', dir: false }]);
});

test('a file reads as text; empty and binary files say so', async () => {
  const root = project();
  const app = await readText(root, 'src/app.ts');
  assert.deepEqual({ ...app, version: undefined }, { path: 'src/app.ts', kind: 'text', text: 'export const a = 1;\n', truncated: false, version: undefined });
  assert.match(app.version ?? '', /^[0-9a-f]{40}$/);
  assert.equal((await readText(root, 'a.txt')).kind, 'empty');
  const bin = await readText(root, 'img.bin');
  assert.equal(bin.kind, 'binary');
  assert.equal(bin.text, '');
});

test('nothing outside the root: no .., no hidden folders, no symbolic links', async () => {
  const root = project();
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'torre-outside-')));
  writeFileSync(join(outside, 'segredo.txt'), 'não\n');
  symlinkSync(outside, join(root, 'atalho'));
  symlinkSync(join(outside, 'segredo.txt'), join(root, 'src', 'link.txt'));
  for (const bad of ['../x', 'src/../../x', '.git', '.git/config', 'atalho/segredo.txt', 'src/link.txt', '../../etc/passwd']) {
    await assert.rejects(readText(root, bad), BrowseError, bad);
  }
  await assert.rejects(listDir(root, 'atalho'), BrowseError);
  const top = await listDir(root, '');
  assert.ok(!top.entries.some((e) => e.name === 'atalho'), 'links are not listed');
  await assert.rejects(readText(root, 'src'), BrowseError, 'a folder is not a file');
  await assert.rejects(listDir(root, 'README.md'), BrowseError, 'a file is not a folder');
});

test('saving an edited file: only over the version it was read at, never outside the root', async () => {
  const root = project();
  const read = await readText(root, 'src/app.ts');
  const saved = await writeText(root, 'src/app.ts', 'export const a = 2;\n', read.version!);
  assert.equal(saved.text, 'export const a = 2;\n');
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'export const a = 2;\n');
  assert.notEqual(saved.version, read.version);
  // Someone else wrote it meanwhile: the old version no longer saves, and the file stays theirs.
  writeFileSync(join(root, 'src/app.ts'), 'export const a = 3;\n');
  const err = await writeText(root, 'src/app.ts', 'mine', saved.version!).catch((e: BrowseError) => e);
  assert.ok(err instanceof BrowseError);
  assert.equal(err.status, 409);
  assert.equal(readFileSync(join(root, 'src/app.ts'), 'utf8'), 'export const a = 3;\n');
  await assert.rejects(writeText(root, '../x', 'a', 'v'), BrowseError);
  await assert.rejects(writeText(root, 'novo.txt', 'a', 'v'), BrowseError, 'files are not created');
  await assert.rejects(writeText(root, 'img.bin', 'a', (await readText(root, 'img.bin')).version ?? ''), BrowseError, 'binary files are not written');
});

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Changes, fallbackBaseline, takeBaseline } from '../src/changes.ts';

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'torre-changes-')));

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
}

function repo(): string {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'a.txt'), 'um\ndois\ntres\n');
  writeFileSync(join(dir, 'b.txt'), 'apagar\n');
  writeFileSync(join(dir, 'c.txt'), 'renomear\nlinha\n');
  writeFileSync(join(dir, 'd.txt'), 'antes\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'inicio');
  writeFileSync(join(dir, 'd.txt'), 'antes\nja mexido\n'); // changed before the session
  writeFileSync(join(dir, 'f.txt'), 'nao commitado\n'); // also before, and touched again later
  return dir;
}

test('git: lists added, changed, deleted, renamed and committed files since the start', async () => {
  const dir = repo();
  await pause(30);
  const b = await takeBaseline(dir, Date.now(), join(tmp(), 'm.gz'));
  assert.equal(b.mode, 'git');
  assert.deepEqual(b.before.sort(), ['d.txt', 'f.txt']);
  const ch = new Changes(b);

  writeFileSync(join(dir, 'a.txt'), 'um\nDOIS\ntres\nquatro\n');
  writeFileSync(join(dir, 'f.txt'), 'nao commitado\nmexido pela sessao\n');
  rmSync(join(dir, 'b.txt'));
  renameSync(join(dir, 'c.txt'), join(dir, 'e.txt'));
  git(dir, 'add', '-A', 'c.txt', 'e.txt');
  writeFileSync(join(dir, 'novo.md'), 'linha 1\nlinha 2\n');
  writeFileSync(join(dir, 'img.bin'), Buffer.from([0, 1, 2, 0, 3]));
  mkdirSync(join(dir, 'sub'));
  writeFileSync(join(dir, 'sub', 'commitado.txt'), 'x\n');
  git(dir, 'add', 'sub');
  git(dir, 'commit', '-qm', 'agente');

  const res = await ch.list();
  assert.equal(res.mode, 'git');
  assert.equal(res.branch, 'main');
  assert.ok(res.base && res.base.length >= 7);
  const by = Object.fromEntries(res.files.map((f) => [f.path, f]));
  assert.deepEqual(Object.keys(by).sort(), ['a.txt', 'b.txt', 'd.txt', 'e.txt', 'f.txt', 'img.bin', 'novo.md', 'sub/commitado.txt']);
  assert.equal(by['a.txt']!.op, 'modified');
  assert.equal(by['a.txt']!.added, 2);
  assert.equal(by['a.txt']!.removed, 1);
  assert.equal(by['b.txt']!.op, 'deleted');
  assert.equal(by['b.txt']!.size, null);
  assert.equal(by['e.txt']!.op, 'renamed');
  assert.equal(by['e.txt']!.oldPath, 'c.txt');
  assert.equal(by['novo.md']!.op, 'added');
  assert.equal(by['novo.md']!.added, 2);
  assert.equal(by['img.bin']!.binary, true);
  assert.equal(by['sub/commitado.txt']!.op, 'added', 'committed work counts too');
  assert.equal(by['d.txt']!.before, true);
  assert.equal(by['a.txt']!.before, false);
  assert.equal(by['f.txt']!.before, false, 'touched again during the session');

  const d = await ch.diff('a.txt');
  assert.equal(d.kind, 'diff');
  assert.match(d.text, /^-dois$/m);
  assert.match(d.text, /^\+DOIS$/m);
  assert.match(d.text, /^\+quatro$/m);
  const n = await ch.diff('novo.md');
  assert.equal(n.kind, 'diff');
  assert.match(n.text, /@@ -0,0 \+1,2 @@\n\+linha 1\n\+linha 2/);
  assert.equal((await ch.diff('img.bin')).kind, 'binary');
  assert.match((await ch.diff('b.txt')).text, /^-apagar$/m);
  await assert.rejects(ch.diff('../../etc/passwd'), /não está entre os alterados/);
  await assert.rejects(ch.diff('c.txt'), /não está entre os alterados/);
});

test('git: a repository with no commit yet shows everything as new', async () => {
  const dir = tmp();
  git(dir, 'init', '-q');
  const ch = new Changes(await takeBaseline(dir, Date.now(), join(tmp(), 'm.gz')));
  writeFileSync(join(dir, 'x.txt'), 'a\n');
  const res = await ch.list();
  assert.deepEqual(res.files.map((f) => [f.path, f.op]), [['x.txt', 'added']]);
  assert.equal(res.base, null);
});

test('folder without git: new, changed and deleted files, skipping dependencies', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'roteiro.md'), 'v1\n');
  writeFileSync(join(dir, 'velho.txt'), 'fica\n');
  writeFileSync(join(dir, 'sai.txt'), 'sai\n');
  mkdirSync(join(dir, 'node_modules'));
  await pause(30);
  const manifest = join(tmp(), 'base', 's1.gz');
  const b = await takeBaseline(dir, Date.now(), manifest);
  assert.equal(b.mode, 'folder');
  assert.ok(existsSync(manifest));
  const ch = new Changes(b);
  try {
    writeFileSync(join(dir, 'roteiro.md'), 'v2\nmais\n');
    rmSync(join(dir, 'sai.txt'));
    mkdirSync(join(dir, 'ep'));
    writeFileSync(join(dir, 'ep', 'legendas.json'), '{\n  "a": 1\n}\n');
    writeFileSync(join(dir, 'node_modules', 'lixo.js'), 'x');
    writeFileSync(join(dir, '.DS_Store'), 'x');

    const res = await ch.list();
    assert.equal(res.mode, 'folder');
    assert.equal(res.truncated, false);
    assert.deepEqual(res.files.map((f) => [f.path, f.op]), [
      ['ep/legendas.json', 'added'],
      ['roteiro.md', 'modified'],
      ['sai.txt', 'deleted'],
    ]);
    assert.equal(res.files[0]!.added, 3);
    assert.equal(res.files[1]!.added, null, 'no earlier version, so no line counts');

    const added = await ch.diff('ep/legendas.json');
    assert.equal(added.kind, 'diff');
    assert.match(added.text, /^\+  "a": 1$/m);
    const changed = await ch.diff('roteiro.md');
    assert.equal(changed.kind, 'text');
    assert.equal(changed.text, 'v2\nmais\n');
    assert.equal((await ch.diff('sai.txt')).kind, 'deleted');
    await assert.rejects(ch.diff('velho.txt'), /não está entre os alterados/);

    await ch.discard();
    assert.ok(!existsSync(manifest), 'the start list is deleted with the session');
  } finally {
    ch.close();
  }
});

test('folder without a start list (older session) goes by file dates', async () => {
  const dir = tmp();
  writeFileSync(join(dir, 'velho.txt'), 'x\n');
  await pause(30);
  const since = Date.now();
  const ch = new Changes(await fallbackBaseline(dir, since));
  try {
    writeFileSync(join(dir, 'novo.txt'), 'y\n');
    const res = await ch.list();
    assert.deepEqual(res.files.map((f) => [f.path, f.op]), [['novo.txt', 'added']]);
  } finally {
    ch.close();
  }
});

test('media: now and (git) before, only for listed image/audio/video files', async () => {
  const dir = tmp();
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'capa.png'), Buffer.from('PNG-ANTES'));
  writeFileSync(join(dir, 'fixo.png'), Buffer.from('nao muda'));
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'i');
  const ch = new Changes(await takeBaseline(dir, Date.now(), join(tmp(), 'm.gz')));
  writeFileSync(join(dir, 'capa.png'), Buffer.from('PNG-DEPOIS!'));
  writeFileSync(join(dir, 'narracao.mp3'), Buffer.from('ID3...'));
  writeFileSync(join(dir, 'notas.txt'), 'x\n');

  const now = await ch.media('capa.png');
  assert.ok('file' in now && now.type === 'image/png' && now.size === 11);
  const before = await ch.media('capa.png', true);
  assert.ok('data' in before && before.data.toString() === 'PNG-ANTES');
  const mp3 = await ch.media('narracao.mp3');
  assert.equal(mp3.type, 'audio/mpeg');
  await assert.rejects(ch.media('narracao.mp3', true), /Não há versão anterior/);
  await assert.rejects(ch.media('notas.txt'), /não é imagem, áudio ou vídeo/);
  await assert.rejects(ch.media('fixo.png'), /não está entre os alterados/);
});

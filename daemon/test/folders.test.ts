import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { suggestFolders } from '../src/folders.ts';

test('folder suggestions complete what you typed, with ~ kept', async () => {
  const home = await mkdtemp(join(tmpdir(), 'folders-'));
  try {
    await mkdir(join(home, 'Projects/atalaia'), { recursive: true });
    await mkdir(join(home, 'Projects/api'));
    await mkdir(join(home, 'Projects/.cache'));
    await mkdir(join(home, 'Pictures'));
    await writeFile(join(home, 'Projects/app.txt'), '');
    await symlink(join(home, 'Pictures'), join(home, 'Projects/pics'));
    assert.deepEqual(await suggestFolders('~/P', home), ['~/Pictures', '~/Projects']);
    assert.deepEqual(await suggestFolders('~/Projects/', home), ['~/Projects/api', '~/Projects/atalaia', '~/Projects/pics']);
    assert.deepEqual(await suggestFolders('~/Projects/A', home), ['~/Projects/api', '~/Projects/atalaia']);
    assert.deepEqual(await suggestFolders('~/Projects/.', home), ['~/Projects/.cache']);
    assert.deepEqual(await suggestFolders(join(home, 'Projects/at'), home), [join(home, 'Projects/atalaia')]);
    assert.deepEqual(await suggestFolders('~/nope/', home), []);
    assert.deepEqual(await suggestFolders('relative', home), []);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

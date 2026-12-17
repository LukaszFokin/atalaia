import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chooseEditor, editorArgs, findEditors } from '../src/editor.ts';

/** A fake app with an executable at `rel` inside it. */
function app(dir: string, name: string, rel: string | null): void {
  const path = join(dir, name + '.app');
  mkdirSync(path, { recursive: true });
  if (!rel) return;
  mkdirSync(join(path, rel, '..'), { recursive: true });
  writeFileSync(join(path, rel), '#!/bin/sh\n', { mode: 0o755 });
}

test('editors: found by the app, not by the name of their command', () => {
  const a = mkdtempSync(join(tmpdir(), 'atalaia-apps-'));
  const b = mkdtempSync(join(tmpdir(), 'atalaia-apps-'));
  try {
    app(a, 'Visual Studio Code', 'Contents/Resources/app/bin/code');
    // A fork whose command is called cursor, but also ships code: code is used.
    app(a, 'Grok Build', 'Contents/Resources/app/bin/cursor');
    writeFileSync(join(a, 'Grok Build.app/Contents/Resources/app/bin/code'), '', { mode: 0o755 });
    writeFileSync(join(a, 'Grok Build.app/Contents/Resources/app/bin/code-tunnel'), '', { mode: 0o755 });
    app(a, 'Notas', null); // not an editor
    app(b, 'Zed', 'Contents/MacOS/cli');
    app(b, 'Sublime Text', 'Contents/SharedSupport/bin/subl');
    // Not executable: not usable.
    app(b, 'Quebrado', null);
    mkdirSync(join(b, 'Quebrado.app/Contents/Resources/app/bin'), { recursive: true });
    writeFileSync(join(b, 'Quebrado.app/Contents/Resources/app/bin/code'), '', { mode: 0o644 });

    const found = findEditors([a, b, join(a, 'nao-existe')]);
    assert.deepEqual(found.map((e) => [e.name, e.style, e.cli.slice(e.app.length + 1)]), [
      ['Grok Build', 'vscode', 'Contents/Resources/app/bin/code'],
      ['Sublime Text', 'plain', 'Contents/SharedSupport/bin/subl'],
      ['Visual Studio Code', 'vscode', 'Contents/Resources/app/bin/code'],
      ['Zed', 'plain', 'Contents/MacOS/cli'],
    ]);

    // The one chosen, or the first when none was chosen or it is gone.
    assert.equal(chooseEditor(found, join(b, 'Zed.app'))?.name, 'Zed');
    assert.equal(chooseEditor(found, '')?.name, 'Grok Build');
    assert.equal(chooseEditor(found, '/Applications/Sumiu.app')?.name, 'Grok Build');
    assert.equal(chooseEditor([], ''), null);
  } finally {
    rmSync(a, { recursive: true, force: true });
    rmSync(b, { recursive: true, force: true });
  }
});

test('editors: the folder, and a file at a line the way each editor takes it', () => {
  const code = { name: 'Code', app: '/A/Code.app', cli: '/A/code', style: 'vscode' as const };
  const zed = { name: 'Zed', app: '/A/Zed.app', cli: '/A/cli', style: 'plain' as const };
  assert.deepEqual(editorArgs(code, '/p', null, null), ['/p']);
  assert.deepEqual(editorArgs(code, '/p', '/p/a.ts', 12), ['/p', '-g', '/p/a.ts:12']);
  assert.deepEqual(editorArgs(zed, '/p', '/p/a.ts', null), ['/p', '/p/a.ts:1']);
});

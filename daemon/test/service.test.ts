import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LABEL, plist } from '../src/service.ts';

test('the launchd plist is valid, runs this node on index.ts, and escapes paths', { skip: process.platform !== 'darwin' && 'plutil só existe no macOS' }, () => {
  const text = plist({ node: '/opt/node & co/bin/node', daemonDir: '/Users/x/Documents/a<b>/daemon', path: '/opt/homebrew/bin:/usr/bin', logFile: '/Users/x/.torre/daemon.log' });
  const file = join(mkdtempSync(join(tmpdir(), 'atalaia-plist-')), 'agent.plist');
  writeFileSync(file, text);
  execFileSync('plutil', ['-lint', file]);
  const json = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' })) as {
    Label: string; ProgramArguments: string[]; WorkingDirectory: string; EnvironmentVariables: Record<string, string>; KeepAlive: { SuccessfulExit: boolean };
  };
  assert.equal(json.Label, LABEL);
  assert.deepEqual(json.ProgramArguments, ['/opt/node & co/bin/node', '/Users/x/Documents/a<b>/daemon/src/index.ts']);
  assert.equal(json.WorkingDirectory, '/Users/x/Documents/a<b>/daemon');
  assert.equal(json.EnvironmentVariables.PATH, '/opt/homebrew/bin:/usr/bin');
  assert.equal(json.KeepAlive.SuccessfulExit, false, 'comes back after a crash, not after a clean stop');
});

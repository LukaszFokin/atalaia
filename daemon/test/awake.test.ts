import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { test } from 'node:test';
import { KeepAwake } from '../src/awake.ts';

function fakeSpawner() {
  const runs: { cmd: string; args: string[]; child: ChildProcess & { killed: boolean } }[] = [];
  const spawner = (cmd: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), { killed: false }) as unknown as ChildProcess & { killed: boolean };
    child.kill = () => {
      child.killed = true;
      child.emit('exit', null, 'SIGTERM');
      return true;
    };
    runs.push({ cmd, args, child });
    return child;
  };
  return { runs, spawner };
}

test('keep awake runs one caffeinate tied to the daemon, and stops it when turned off', () => {
  const { runs, spawner } = fakeSpawner();
  const awake = new KeepAwake(spawner);
  awake.set(false);
  assert.equal(runs.length, 0);
  awake.set(true);
  awake.set(true);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].cmd, '/usr/bin/caffeinate');
  assert.deepEqual(runs[0].args, ['-i', '-w', String(process.pid)]);
  assert.equal(awake.on, true);
  awake.set(false);
  assert.equal(runs[0].child.killed, true);
  assert.equal(awake.on, false);
});

test('a caffeinate that died is started again the next time it is turned on', () => {
  const { runs, spawner } = fakeSpawner();
  const awake = new KeepAwake(spawner);
  awake.set(true);
  runs[0].child.emit('exit', 1, null);
  assert.equal(awake.on, false);
  awake.set(true);
  assert.equal(runs.length, 2);
  awake.stop();
  assert.equal(runs[1].child.killed, true);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Notice } from '../../shared/src/protocol.ts';
import { commandToRun } from '../src/adapters.ts';
import { Notifier } from '../src/notify.ts';
import { synth } from '../src/sounds.ts';

const notice: Notice = { sessionId: 's1', title: 't', body: 'b', kind: 'waiting' };

test('synth writes a valid 16-bit mono WAV of the right length', () => {
  const wav = synth([{ hz: 440, at: 0, len: 0.5, gain: 0.5 }]);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 44100);
  const samples = wav.readUInt32LE(40) / 2;
  assert.ok(Math.abs(samples / 44100 - 0.55) < 0.01);
});

test('the sound plays once per notice, whoever shows it', () => {
  const played: string[] = [];
  const shown: string[] = [];
  const n = new Notifier('auto', { system: () => shown.push('mac'), sound: (x) => played.push(x.kind) });
  n.notify(notice);
  const page = () => shown.push('page');
  n.addPage(page);
  n.notify(notice);
  assert.deepEqual(played, ['waiting', 'waiting']);
  assert.deepEqual(shown, ['mac', 'page']);
});

test('TORRE_NOTIFY=off silences the macOS banner but not the sound', () => {
  const played: string[] = [];
  const shown: string[] = [];
  new Notifier('off', { system: () => shown.push('mac'), sound: (x) => played.push(x.kind) }).notify(notice);
  assert.deepEqual(shown, []);
  assert.deepEqual(played, ['waiting']);
});

test('claude sessions get Torre settings for this run only; other commands are untouched', () => {
  const f = '/Users/x/.torre/claude-settings.json';
  assert.equal(commandToRun('claude', f), `claude --settings '${f}'`);
  assert.equal(commandToRun('claude --resume', f), `claude --settings '${f}' --resume`);
  assert.equal(commandToRun('claude --settings x.json', f), 'claude --settings x.json');
  assert.equal(commandToRun('claude', null), 'claude');
  assert.equal(commandToRun('claudette', f), 'claudette');
  assert.equal(commandToRun('npm test', f), 'npm test');
});

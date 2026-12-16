import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, type Notice } from '../../shared/src/protocol.ts';
import { Notifier } from '../src/notify.ts';
import { cleanSettings, SettingsStore } from '../src/settings.ts';

test('settings keep what is valid and the default for the rest', () => {
  const s = cleanSettings({
    theme: 'neon',
    fontSize: 300,
    fontFamily: 'Menlo; } body { color: red',
    lineHeight: 1.234,
    cursorBlink: 'yes',
    notices: { turn: false, other: true },
    keys: { shell: 'alt+KeyS', 'split-v': '', bad: 'rm -rf', 'x y': 'alt+KeyX' },
  });
  assert.equal(s.theme, 'dark');
  assert.equal(s.fontSize, 28);
  assert.equal(s.fontFamily, 'Menlo  body  color: red');
  assert.equal(s.lineHeight, 1.23);
  assert.equal(s.cursorBlink, true);
  assert.deepEqual(s.notices, { ...DEFAULT_SETTINGS.notices, turn: false });
  assert.deepEqual(s.keys, { shell: 'alt+KeyS', 'split-v': '' });
  assert.equal(s.keepAwake, false);
  assert.equal(cleanSettings({ keepAwake: 1 }).keepAwake, false);
  assert.equal(cleanSettings({ keepAwake: true }).keepAwake, true);
});

test('settings are saved to a file, changed in parts, and read back', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaia-settings-'));
  try {
    const file = join(dir, 'settings.json');
    const store = new SettingsStore(file);
    assert.deepEqual(store.get(), DEFAULT_SETTINGS);
    let pushed = 0;
    store.on('changed', () => pushed++);
    store.update({ theme: 'light', notices: { waiting: false } });
    store.update({ fontSize: 15 });
    assert.equal(pushed, 2);
    const again = new SettingsStore(file);
    assert.equal(again.get().theme, 'light');
    assert.equal(again.get().fontSize, 15);
    assert.equal(again.get().notices.waiting, false);
    assert.equal(again.get().notices.failed, true);
    // A broken file: defaults, never a crash.
    writeFileSync(file, '{oops');
    assert.deepEqual(new SettingsStore(file).get(), DEFAULT_SETTINGS);
    assert.match(readFileSync(file, 'utf8'), /oops/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('notices you turned off are neither shown nor heard; sound can go alone', () => {
  let prefs = { ...DEFAULT_SETTINGS, notices: { ...DEFAULT_SETTINGS.notices, turn: false, done: false } };
  const shown: string[] = [];
  const heard: string[] = [];
  const n = new Notifier('auto', { system: (x) => shown.push(x.kind), sound: (x) => heard.push(x.kind), prefs: () => prefs });
  const notice = (kind: Notice['kind']): Notice => ({ sessionId: kind === 'update' ? '' : 's1', title: kind, body: '', kind });
  for (const k of ['waiting', 'turn', 'stopped', 'done', 'failed', 'update'] as const) n.notify(notice(k));
  assert.deepEqual(shown, ['waiting', 'failed', 'update']);
  assert.deepEqual(heard, ['waiting', 'failed', 'update']);
  prefs = { ...prefs, sound: false };
  n.notify(notice('waiting'));
  assert.deepEqual(shown.at(-1), 'waiting');
  assert.equal(heard.length, 3);
});

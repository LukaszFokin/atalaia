import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFor, browserTakes, comboLabel, setKeys, setRecording } from '../src/keys.ts';

const key = (code: string, mods: { alt?: boolean; meta?: boolean; shift?: boolean; ctrl?: boolean } = {}) =>
  ({ type: 'keydown', code, key: '', altKey: !!mods.alt, metaKey: !!mods.meta, shiftKey: !!mods.shift, ctrlKey: !!mods.ctrl }) as KeyboardEvent;

test('in a browser the defaults use ⌥, plus ⌘K, ⇧⌘K, ⌘F, ⌘B, ⌘Enter and ⌃⌘ arrows', () => {
  setKeys({});
  assert.deepEqual(actionFor(key('KeyT', { alt: true })), { kind: 'shell' });
  assert.deepEqual(actionFor(key('KeyD', { alt: true, shift: true })), { kind: 'split', dir: 'h' });
  assert.deepEqual(actionFor(key('KeyK', { meta: true })), { kind: 'search' });
  assert.deepEqual(actionFor(key('KeyK', { alt: true })), { kind: 'search' });
  assert.deepEqual(actionFor(key('KeyK', { meta: true, shift: true })), { kind: 'clear' });
  assert.deepEqual(actionFor(key('Enter', { meta: true })), { kind: 'zoom' });
  assert.deepEqual(actionFor(key('KeyB', { alt: true })), { kind: 'sidebar' });
  assert.deepEqual(actionFor(key('Digit3', { alt: true })), { kind: 'goto', index: 3 });
  assert.deepEqual(actionFor(key('Digit0', { alt: true })), { kind: 'goto', index: 0 });
  assert.deepEqual(actionFor(key('ArrowLeft', { meta: true, ctrl: true })), { kind: 'paneDir', dir: 'left' });
  assert.deepEqual(actionFor(key('Comma', { alt: true })), { kind: 'settings' });
  // ⌘T is the browser's, and plain keys are the terminal's.
  assert.equal(actionFor(key('KeyT', { meta: true })), null);
  assert.equal(actionFor(key('KeyT')), null);
});

test('a shortcut you change replaces its default; "" leaves it with none', () => {
  setKeys({ shell: 'ctrl+alt+KeyS', find: '' });
  assert.deepEqual(actionFor(key('KeyS', { alt: true, ctrl: true })), { kind: 'shell' });
  assert.equal(actionFor(key('KeyT', { alt: true })), null);
  assert.equal(actionFor(key('KeyF', { meta: true })), null);
  // The others keep theirs.
  assert.deepEqual(actionFor(key('KeyD', { alt: true })), { kind: 'split', dir: 'v' });
  setKeys({});
});

test('while a shortcut is being recorded no key does anything', () => {
  setRecording(true);
  assert.equal(actionFor(key('KeyT', { alt: true })), null);
  setRecording(false);
  assert.deepEqual(actionFor(key('KeyT', { alt: true })), { kind: 'shell' });
});

test('combos read as on a Mac', () => {
  assert.equal(comboLabel('alt+shift+KeyD'), '⌥⇧D');
  assert.equal(comboLabel('ctrl+meta+ArrowLeft'), '⌃⌘←');
  assert.equal(comboLabel('meta+Comma'), '⌘,');
  assert.equal(comboLabel(''), '');
  assert.equal(browserTakes('meta+KeyT'), true);
  assert.equal(browserTakes('alt+KeyT'), false);
});

test('⌘\\ shows and hides the sidebar (⌘B still does), ⌥⇧N starts a quick session, and zoom is the browser\'s', () => {
  setKeys({});
  assert.deepEqual(actionFor(key('Backslash', { meta: true })), { kind: 'sidebar' });
  assert.deepEqual(actionFor(key('KeyB', { meta: true })), { kind: 'sidebar' });
  assert.deepEqual(actionFor(key('KeyN', { alt: true, shift: true })), { kind: 'quick' });
  // Outside the app ⌘⇧+ zooms the browser's page.
  assert.equal(actionFor(key('Equal', { meta: true, shift: true })), null);
});

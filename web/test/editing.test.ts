import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editingInput } from '../src/editing.ts';

const key = (k: string, mods: { meta?: boolean; alt?: boolean; ctrl?: boolean; shift?: boolean } = {}) =>
  editingInput({ key: k, metaKey: !!mods.meta, altKey: !!mods.alt, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift });

test('⌘ apaga e anda até as pontas da linha', () => {
  assert.equal(key('Backspace', { meta: true }), '\x15');
  assert.equal(key('Delete', { meta: true }), '\x0b');
  assert.equal(key('ArrowLeft', { meta: true }), '\x01');
  assert.equal(key('ArrowRight', { meta: true }), '\x05');
});

test('⌥ apaga e anda de palavra em palavra', () => {
  assert.equal(key('Backspace', { alt: true }), '\x17');
  assert.equal(key('Delete', { alt: true }), '\x1bd');
  assert.equal(key('ArrowLeft', { alt: true }), '\x1bb');
  assert.equal(key('ArrowRight', { alt: true }), '\x1bf');
});

test('o resto continua sendo do terminal', () => {
  assert.equal(key('Backspace'), null);
  assert.equal(key('ArrowLeft', { meta: true, shift: true }), null);
  assert.equal(key('ArrowLeft', { meta: true, ctrl: true }), null); // ⌃⌘←: troca de painel
  assert.equal(key('Backspace', { meta: true, alt: true }), null);
  assert.equal(key('k', { meta: true }), null);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearsScrollback } from '../src/scrollback.ts';

const bytes = (s: string) => new TextEncoder().encode(s);

test('a full redraw is spotted by its ESC[3J; other output is not', () => {
  assert.equal(clearsScrollback(bytes('\x1b[2J\x1b[3J\x1b[Hhello')), true);
  assert.equal(clearsScrollback(bytes('end\x1b[3J')), true);
  assert.equal(clearsScrollback(bytes('\x1b[2J\x1b[H plain 3J text')), false);
  assert.equal(clearsScrollback(bytes('\x1b[3')), false);
});

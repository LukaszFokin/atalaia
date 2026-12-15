import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ControlParser } from '../src/tmux/control.ts';
import { decodeOctal, toHexKeys } from '../src/tmux/escape.ts';

test('decodeOctal turns \\ooo escapes into bytes and keeps UTF-8 as is', () => {
  const out = decodeOctal(Buffer.from('a\\015\\012é\\134z', 'utf8'));
  assert.equal(out.toString('utf8'), 'a\r\né\\z');
});

test('decodeOctal leaves a lone backslash alone', () => {
  assert.equal(decodeOctal(Buffer.from('x\\9y')).toString(), 'x\\9y');
});

test('toHexKeys encodes every byte', () => {
  assert.equal(toHexKeys(Buffer.from('é\r', 'utf8')), 'c3 a9 0d');
});

test('parser emits output split across chunks and replies in order', () => {
  const p = new ControlParser();
  const outputs: string[] = [];
  const replies: Array<[string[], boolean, boolean]> = [];
  p.on('output', (pane: string, b: Buffer) => outputs.push(pane + ':' + b.toString('utf8')));
  p.on('reply', (lines: string[], err: boolean, ours: boolean) => replies.push([lines, err, ours]));

  const stream = Buffer.from(
    '%begin 1 10 0\n%end 1 10 0\n' +
      '%output %3 ol\\303\\241\\015\\012\n' +
      '%begin 2 11 1\n%not-a-notification inside a reply\nsecond line\n%end 2 11 1\n' +
      '%begin 3 12 1\nbad\n%error 3 12 1\n',
    'latin1',
  );
  // Feed byte by byte to prove partial lines are handled.
  for (let i = 0; i < stream.length; i++) p.push(stream.subarray(i, i + 1));

  assert.deepEqual(outputs, ['%3:olá\r\n']);
  assert.deepEqual(replies, [
    [[], false, false],
    [['%not-a-notification inside a reply', 'second line'], false, true],
    [['bad'], true, true],
  ]);
});

test('parser reports %exit', () => {
  const p = new ControlParser();
  let exited = false;
  p.on('exit', () => (exited = true));
  p.push(Buffer.from('%exit\n'));
  assert.equal(exited, true);
});

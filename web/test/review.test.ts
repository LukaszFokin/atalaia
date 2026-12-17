import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeOf, reviewMessage, sortComments, type ReviewComment } from '../src/review.ts';

const c = (over: Partial<ReviewComment>): ReviewComment => ({ id: 'x', path: 'a.ts', side: 'new', start: 1, end: 1, quote: ['linha'], text: 'muda', at: 0, ...over });

test('review: where each comment is, as the agent reads it', () => {
  assert.equal(placeOf(c({ start: 12, end: 12 })), 'a.ts:12');
  assert.equal(placeOf(c({ start: 12, end: 15 })), 'a.ts:12-15');
  assert.match(placeOf(c({ side: 'old', start: 3, end: 3 })), /^a\.ts:3 \(linhas removidas/);
});

test('review: comments in file and line order', () => {
  const list = [c({ id: '1', path: 'b.ts', start: 1 }), c({ id: '2', path: 'a.ts', start: 9 }), c({ id: '3', path: 'a.ts', start: 2 })];
  assert.deepEqual(sortComments(list).map((x) => x.id), ['3', '2', '1']);
});

test('review: one message with every comment, the lines it is about, and the general one', () => {
  const msg = reviewMessage(
    [
      c({ path: 'src/login.ts', start: 20, end: 26, quote: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], text: 'Extrai isso\nnuma função.' }),
      c({ path: 'src/login.ts', start: 4, end: 4, quote: ['const email = input.email'], text: 'Normaliza antes.' }),
    ],
    '  Roda os testes no fim. ',
  );
  assert.equal(
    msg,
    [
      'Review das suas mudanças, com 2 comentários em linhas dos arquivos. Ajuste o código conforme cada um:',
      '1. src/login.ts:4\n   > const email = input.email\n   Normaliza antes.',
      '2. src/login.ts:20-26\n   > a\n   > b\n   > c\n   > d\n   > …\n   Extrai isso\n   numa função.',
      'Geral:\nRoda os testes no fim.',
    ].join('\n\n'),
  );
  assert.match(reviewMessage([c({})], ''), /^Review das suas mudanças, com 1 comentário/);
});

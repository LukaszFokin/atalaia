import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languageOf } from '../src/languages.ts';

test('a file is colored by the language its name says', () => {
  assert.equal(languageOf('src/App.tsx')?.name, 'TSX');
  assert.equal(languageOf('daemon/src/index.ts')?.name, 'TypeScript');
  assert.equal(languageOf('scripts/build.py')?.name, 'Python');
  assert.equal(languageOf('README.md')?.name, 'Markdown');
  assert.equal(languageOf('package.json')?.name, 'JSON');
  assert.equal(languageOf('app/Atalaia.swift')?.name, 'Swift');
  assert.equal(languageOf('Dockerfile')?.name, 'Dockerfile');
  assert.equal(languageOf('notas.txt'), null, 'plain text stays plain');
});

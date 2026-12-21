import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lang, setLang } from '../../shared/src/i18n/index.ts';
import { followLanguage, parseAppleLanguages, systemLanguages } from '../src/language.ts';
import { SettingsStore } from '../src/settings.ts';

test('reads the Mac’s language list as defaults prints it', () => {
  assert.deepEqual(parseAppleLanguages('(\n    "pt-BR",\n    "en-BR",\n    en\n)\n'), ['pt-BR', 'en-BR', 'en']);
  assert.deepEqual(parseAppleLanguages(''), []);
});

test('TORRE_LANG stands in for the Mac’s languages', () => {
  assert.deepEqual(systemLanguages({ TORRE_LANG: 'en-US' }), ['en-US']);
});

test('the daemon follows the language in the settings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'atalaia-lang-'));
  const before = lang;
  try {
    const settings = new SettingsStore(join(dir, 'settings.json'));
    followLanguage(settings, ['en-GB']);
    assert.equal(lang, 'en');
    settings.update({ language: 'pt-BR' });
    assert.equal(lang, 'pt-BR');
    settings.update({ language: 'system' });
    assert.equal(lang, 'en');
  } finally {
    setLang(before);
    rmSync(dir, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalog, lang, LANGS, m, num, parseNum, resolveLang, setLang, type Lang } from '../../shared/src/i18n/index.ts';

/** Every leaf of a catalog: its path, and a string or a function's arity. */
function leaves(o: Record<string, unknown>, at = ''): Map<string, string | number> {
  const out = new Map<string, string | number>();
  for (const [k, v] of Object.entries(o)) {
    const path = at ? `${at}.${k}` : k;
    if (typeof v === 'function') out.set(path, v.length);
    else if (typeof v === 'string') out.set(path, v);
    else for (const [p, x] of leaves(v as Record<string, unknown>, path)) out.set(p, x);
  }
  return out;
}

test('every language has every text, with the same parameters', () => {
  const source = leaves(catalog('pt-BR'));
  for (const [l] of LANGS) {
    const other = leaves(catalog(l));
    assert.deepEqual([...other.keys()].sort(), [...source.keys()].sort(), l);
    for (const [path, v] of source) {
      const w = other.get(path)!;
      assert.equal(typeof w, typeof v, `${l} ${path}`);
      if (typeof v === 'number') assert.equal(w, v, `${l} ${path} takes ${v} values`);
      else assert.ok((w as string).trim() || !v.trim(), `${l} ${path} is empty`);
    }
  }
});

test('the system language: Portuguese of any country, else English', () => {
  assert.equal(resolveLang('system', ['pt-BR']), 'pt-BR');
  assert.equal(resolveLang('system', ['pt-PT', 'en-US']), 'pt-BR');
  assert.equal(resolveLang('system', ['en-GB', 'pt-BR']), 'en');
  assert.equal(resolveLang('system', ['fr-FR', 'pt-BR']), 'pt-BR');
  assert.equal(resolveLang('system', ['fr-FR', 'de']), 'en');
  assert.equal(resolveLang('system', []), 'en');
  assert.equal(resolveLang('en', ['pt-BR']), 'en');
  assert.equal(resolveLang('pt-BR', ['en-US']), 'pt-BR');
});

test('switching the language switches the texts and the number format', () => {
  const before: Lang = lang;
  try {
    setLang('en');
    assert.equal(m.common.cancel, 'Cancel');
    assert.equal(num(1.5, { minimumFractionDigits: 1 }), '1.5');
    assert.equal(parseNum('1,234.5'), 1234.5);
    setLang('pt-BR');
    assert.equal(m.common.cancel, 'Cancelar');
    assert.equal(num(1.5, { minimumFractionDigits: 1 }), '1,5');
    assert.equal(parseNum('1.234,5'), 1234.5);
    assert.ok(Number.isNaN(parseNum('abc')));
  } finally {
    setLang(before);
  }
});

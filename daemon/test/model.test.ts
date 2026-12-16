import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanSettings } from '../src/settings.ts';
import { UserError, withModel } from '../src/sessions.ts';

test('o modelo vira --model só para claude e codex, e um --model já escrito vale mais', () => {
  assert.equal(withModel('claude', 'opus'), "claude --model 'opus'");
  assert.equal(withModel('/opt/bin/codex --full-auto', 'gpt-5-codex'), "/opt/bin/codex --full-auto --model 'gpt-5-codex'");
  assert.equal(withModel('claude', 'sonnet[1m]'), "claude --model 'sonnet[1m]'");
  assert.equal(withModel('claude', ''), 'claude');
  assert.equal(withModel('claude', undefined), 'claude');
  assert.equal(withModel('', 'opus'), '');
  assert.equal(withModel('npm run dev', 'opus'), 'npm run dev');
  assert.equal(withModel('claude --model haiku', 'opus'), 'claude --model haiku');
  assert.equal(withModel('codex -m gpt-5', 'o3'), 'codex -m gpt-5');
  assert.throws(() => withModel('claude', 'opus; rm -rf ~'), UserError);
});

test('o modelo favorito de cada agente: um nome válido, "" para o padrão, e o anterior se vier lixo', () => {
  assert.deepEqual(cleanSettings({}).models, { claude: '', codex: '' });
  assert.deepEqual(cleanSettings({ models: { claude: ' opus ', codex: 'gpt-5-codex', other: 'x' } }).models, { claude: 'opus', codex: 'gpt-5-codex' });
  const base = cleanSettings({ models: { claude: 'sonnet' } });
  assert.deepEqual(cleanSettings({ models: { claude: '$(boom)', codex: 3 } }, base).models, { claude: 'sonnet', codex: '' });
  assert.equal(cleanSettings({ models: { claude: '' } }, base).models.claude, '');
});

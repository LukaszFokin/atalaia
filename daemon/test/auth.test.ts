import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Auth, CODE_TTL_MS, LOGIN_TTL_MS } from '../src/auth.ts';
import { Store } from '../src/store.ts';

test('codes work once and expire; logins expire and survive in the store', () => {
  const store = new Store(':memory:');
  const a = new Auth('segredo', store);
  assert.ok(a.tokenOk('segredo'));
  assert.ok(!a.tokenOk('outro'));
  assert.ok(!a.tokenOk(''));

  const t = 1_000_000;
  const c = a.newCode(t);
  assert.ok(a.useCode(c, t + 1000));
  assert.ok(!a.useCode(c, t + 2000), 'second use');
  const late = a.newCode(t);
  assert.ok(!a.useCode(late, t + CODE_TTL_MS + 1), 'expired');
  assert.ok(!a.useCode('qualquer', t));

  const id = a.newLogin(t);
  assert.ok(a.loginOk(id, t + 1));
  assert.ok(new Auth('segredo', store).loginOk(id, t + 1), 'kept across a restart');
  assert.ok(!a.loginOk(id, t + LOGIN_TTL_MS + 1), 'expired');
  a.logout(id);
  assert.ok(!a.loginOk(id, t + 1));
  assert.ok(!a.loginOk('nada', t));
  store.close();
});

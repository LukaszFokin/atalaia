import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { emptyFacts, scanLines, Transcripts } from '../src/claude-transcripts.ts';

const line = (o: object) => JSON.stringify(o) + '\n';

test('transcript lines: pull request links and the folders and branches Claude worked on', () => {
  const facts = emptyFacts();
  scanLines(
    line({ type: 'user', cwd: '/w/app', gitBranch: 'main', message: { content: 'abre um PR "cwd":"/fake"' } }) +
      line({ type: 'assistant', cwd: '/w/app/.claude/worktrees/x', gitBranch: 'feat/login' }) +
      line({ type: 'pr-link', sessionId: 'x', prNumber: 12, prUrl: 'https://github.com/acme/app/pull/12', prRepository: 'acme/app' }) +
      line({ type: 'user', cwd: '/w/app', gitBranch: 'HEAD' }) +
      line({ type: 'user', text: 'https://github.com/other/repo/pull/9 mentioned in passing' }),
    facts,
  );
  assert.deepEqual([...facts.prUrls], ['https://github.com/acme/app/pull/12']);
  assert.deepEqual([...facts.places], ['/w/app\nmain', '/w/app/.claude/worktrees/x\nfeat/login']);
});

test('transcripts: found by conversation id in any project folder, read again only where they grew', async () => {
  const root = mkdtempSync(join(tmpdir(), 'torre-tr-'));
  try {
    const id = '0a1b2c3d-1111-2222-3333-444455556666';
    mkdirSync(join(root, '-w-app'));
    const file = join(root, '-w-app', id + '.jsonl');
    writeFileSync(file, line({ cwd: '/w/app', gitBranch: 'feat/a' }));
    const t = new Transcripts(root);
    assert.deepEqual([...(await t.facts(id)).places], ['/w/app\nfeat/a']);
    // Half a line is left for later; the rest of it, and what follows, is read next time.
    const pr = line({ type: 'pr-link', prUrl: 'https://github.com/acme/app/pull/3' });
    appendFileSync(file, pr.slice(0, 20));
    assert.equal((await t.facts(id)).prUrls.size, 0);
    appendFileSync(file, pr.slice(20));
    assert.deepEqual([...(await t.facts(id)).prUrls], ['https://github.com/acme/app/pull/3']);
    assert.equal((await t.facts('../../etc/passwd')).prUrls.size, 0, 'only conversation ids');
    assert.equal((await t.facts('ffffffff-1111-2222-3333-444455556666')).places.size, 0, 'no file yet');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('what a conversation has running: background commands until they end, subagents until they finish', async () => {
  const root = mkdtempSync(join(tmpdir(), 'torre-tasks-'));
  try {
    const id = '0a1b2c3d-1111-2222-3333-444455556666';
    const dir = join(root, '-w-app');
    mkdirSync(join(dir, id, 'subagents'), { recursive: true });
    const file = join(dir, id + '.jsonl');
    const at = (s: number) => new Date(Date.parse('2026-12-15T10:00:00Z') + s * 1000).toISOString();
    const launch = (call: string, input: object, s: number) =>
      line({ type: 'assistant', timestamp: at(s), message: { content: [{ type: 'tool_use', id: call, name: 'Bash', input: { ...input, run_in_background: true } }] } });
    const started = (call: string, task: string, s: number) =>
      line({ type: 'user', timestamp: at(s), message: { content: [{ type: 'tool_result', tool_use_id: call, content: 'running' }] }, toolUseResult: { backgroundTaskId: task } });
    writeFileSync(
      file,
      // The tool list Claude sends repeats "run_in_background": not a launch.
      line({ type: 'api-request', params: { tools: [{ name: 'Bash', input_schema: { run_in_background: { type: 'boolean' } } }] } }) +
        launch('toolu_a', { command: 'npm run dev', description: 'Servidor de desenvolvimento' }, 0) +
        started('toolu_a', 'b111', 1) +
        launch('toolu_b', { command: 'npm test' }, 2) +
        started('toolu_b', 'b222', 3) +
        launch('toolu_c', { command: 'sleep 99', description: 'Espera' }, 4) +
        started('toolu_c', 'b333', 5),
    );
    const meta = (agent: string, o: object) => {
      writeFileSync(join(dir, id, 'subagents', `agent-${agent}.meta.json`), JSON.stringify(o));
      writeFileSync(join(dir, id, 'subagents', `agent-${agent}.jsonl`), '');
    };
    meta('a1', { agentType: 'Explore', description: 'Achar o parser', requestShape: 'foreground' });
    meta('a2', { agentType: 'general-purpose', description: 'Revisar segurança', requestShape: 'background' });
    meta('a3', { agentType: 'general-purpose', description: 'Já acabou', requestShape: 'foreground', finished: true });

    const tr = new Transcripts(root);
    const since = Date.parse('2026-12-15T09:00:00Z');
    const list = (await tr.tasks(id, since)).map((t) => [t.kind, t.label, t.detail, t.background]);
    assert.deepEqual(list.filter((t) => t[0] === 'command'), [
      ['command', 'Servidor de desenvolvimento', 'npm run dev', true],
      ['command', 'npm test', 'npm test', true],
      ['command', 'Espera', 'sleep 99', true],
    ]);
    assert.deepEqual(list.filter((t) => t[0] === 'agent').sort(), [
      ['agent', 'Achar o parser', 'Explore', false],
      ['agent', 'Revisar segurança', 'general-purpose', true],
    ]);

    // One ends with a notice, one is stopped by Claude, the background agent's notice comes too.
    appendFileSync(
      file,
      line({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification> <task-id>b111</task-id> <status>completed</status>' }) +
        line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_d', name: 'TaskStop', input: { task_id: 'b333' } }] } }) +
        line({ type: 'user', message: { content: '<task-notification> <task-id>a2</task-id> <status>completed</status>' } }),
    );
    meta('a1', { agentType: 'Explore', description: 'Achar o parser', requestShape: 'foreground', finished: true });
    assert.deepEqual((await tr.tasks(id, since)).map((t) => t.id), ['b222']);
    // A claude started later never heard of these: nothing.
    assert.deepEqual(await tr.tasks(id, Date.parse('2026-12-15T11:00:00Z')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('transcript lines: what you last asked and the last text Claude wrote after it', () => {
  const facts = emptyFacts();
  const at = (s: number) => new Date(Date.UTC(2026, 11, 16, 12, 0, s)).toISOString();
  scanLines(
    line({ type: 'user', isMeta: true, timestamp: at(0), message: { content: '<local-command-caveat>nada</local-command-caveat>' } }) +
      line({ type: 'user', timestamp: at(1), message: { content: '<command-name>/clear</command-name>' } }) +
      line({ type: 'user', timestamp: at(2), message: { content: 'corrige o login' } }) +
      line({ type: 'assistant', timestamp: at(3), message: { content: [{ type: 'text', text: 'Vou olhar.' }] } }) +
      line({ type: 'assistant', timestamp: at(4), message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] } }) +
      line({ type: 'user', timestamp: at(5), message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.ts' }] } }) +
      line({ type: 'assistant', isSidechain: true, timestamp: at(6), message: { content: [{ type: 'text', text: 'de um subagente' }] } }) +
      line({ type: 'assistant', timestamp: at(7), message: { content: [{ type: 'text', text: 'Pronto: o login aceita e-mail com maiúscula.' }] } }),
    facts,
  );
  assert.deepEqual(facts.ask, { text: 'corrige o login', at: Date.parse(at(2)) });
  assert.deepEqual(facts.reply, { text: 'Pronto: o login aceita e-mail com maiúscula.', at: Date.parse(at(7)) });

  // A new message: the old answer is not the reply to it.
  scanLines(line({ type: 'user', timestamp: at(8), message: { content: [{ type: 'text', text: 'e o logout?' }] } }), facts);
  assert.equal(facts.ask?.text, 'e o logout?');
  assert.equal(facts.reply, null);

  // Long answers are cut for the card.
  scanLines(line({ type: 'assistant', timestamp: at(9), message: { content: [{ type: 'text', text: 'x'.repeat(5000) }] } }), facts);
  // Written with spaces, as other tools do: read the same.
  const spaced = emptyFacts();
  scanLines(JSON.stringify({ type: 'user', message: { content: 'oi' } }, null, 1).replace(/\n/g, '') + '\n', spaced);
  assert.equal(spaced.ask?.text, 'oi');

  const cut = facts.reply as { text: string } | null; // TypeScript still thinks it is null from above
  assert.equal(cut?.text.length, 1501);
  assert.ok(cut?.text.endsWith('…'));
});

test('transcripts: a line longer than a read, and characters split between reads, come out whole', async () => {
  const root = mkdtempSync(join(tmpdir(), 'torre-tr-'));
  try {
    const id = '0a1b2c3d-1111-2222-3333-444455556666';
    mkdirSync(join(root, '-w-ação'));
    const file = join(root, '-w-ação', id + '.jsonl');
    // 'ç' is two bytes: an odd number of one-byte characters before it puts it across a 1 MB read.
    writeFileSync(file, line({ type: 'user', message: { content: 'a'.repeat((1 << 20) + 1) } }) + line({ cwd: '/w/ação', gitBranch: 'feat/ção' }) + line({ cwd: '/w/ação', gitBranch: 'feat/ç'.padEnd(3 << 20, 'ç') }));
    const tr = new Transcripts(root);
    const facts = await tr.facts(id);
    assert.equal(facts.places.size, 2);
    assert.ok(facts.places.has('/w/ação\nfeat/ção'));
    assert.ok([...facts.places].every((p) => !p.includes('\uFFFD')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

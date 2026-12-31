import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildReport, costOf, UsageIndex } from '../src/usage.ts';
import type { PlanStatus } from '../../shared/src/protocol.ts';

const NO_PLAN: PlanStatus = { at: null, fiveHour: null, week: null, spend: null, quota: null };

const reply = (id: string, model: string, at: string, usage: object, text = 'ok') =>
  JSON.stringify({ type: 'assistant', message: { model, id, type: 'message', role: 'assistant', content: [{ type: 'text', text }], usage }, cwd: '/Users/me/code/Loja', timestamp: at }) + '\n';

test('usage: replies summed once each, priced per model, per session and per day', async () => {
  const root = mkdtempSync(join(tmpdir(), 'atalaia-usage-'));
  try {
    const conv = '11111111-2222-4333-8444-555555555555';
    const dir = join(root, '-Users-me-code-Loja');
    mkdirSync(join(dir, conv, 'subagents'), { recursive: true });
    const today = new Date().toISOString();
    const usage = { input_tokens: 1000, output_tokens: 2000, cache_creation_input_tokens: 4000, cache_read_input_tokens: 100000, cache_creation: { ephemeral_1h_input_tokens: 4000, ephemeral_5m_input_tokens: 0 } };
    // A reply spans several records with the same id; text that looks like usage is never read as it.
    writeFileSync(join(dir, conv + '.jsonl'), reply('msg_1', 'claude-opus-5-5', today, usage, '"usage":{"input_tokens":999999}') + reply('msg_1', 'claude-opus-5-5', today, usage));
    writeFileSync(join(dir, conv, 'subagents', 'agent-a1.jsonl'), reply('msg_2', 'claude-haiku-5-5', today, { input_tokens: 1e6, output_tokens: 0 }));
    const index = new UsageIndex(root);
    await index.refresh();
    const replies = [...index.replies()];
    assert.equal(replies.length, 2);
    // Opus 5.5: 1000×4 + 4000×4×2 + 100000×0.2 + 2000×20, per million.
    assert.equal(Math.round(costOf(replies.find((r) => r.model === 'claude-opus-5-5')!)! * 1e6), 4000 + 32000 + 20000 + 40000);
    assert.equal(costOf({ ...replies[0]!, model: 'gpt-9' }), null);
    const total = index.total([conv]);
    assert.equal(total.tokens, 107000 + 1e6);
    assert.ok(Math.abs(total.cost - (0.096 + 0.1)) < 1e-9);

    // Only what was added is read later.
    appendFileSync(join(dir, conv + '.jsonl'), reply('msg_3', 'claude-sonnet-5-5', today, { input_tokens: 0, output_tokens: 1e6 }));
    await index.refresh();
    const report = buildReport(index, [{ id: 's1', name: 'Loja', workspaceId: null, conversations: [conv] }], [], NO_PLAN);
    assert.equal(report.sessions[0]!.label, 'Loja');
    assert.ok(Math.abs(report.totals.today.cost - (0.196 + 10)) < 1e-9);
    assert.equal(report.days.length, 30);
    assert.equal(report.days.at(-1)!.cost, report.totals.today.cost);
    assert.deepEqual(report.outside, []);
    // Outside Atalaia: grouped by the folder it ran in.
    const other = buildReport(index, [], [], NO_PLAN);
    assert.equal(other.outside[0]!.label, 'Loja');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** Memory in use after a full collection; `gc` is exposed for this file only. */
async function settledMemory(): Promise<number> {
  const { setFlagsFromString } = await import('node:v8');
  const { runInNewContext } = await import('node:vm');
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  gc();
  await new Promise((r) => setTimeout(r, 50));
  gc();
  const m = process.memoryUsage();
  return m.heapUsed + m.external;
}

test('usage: what is kept after reading does not hold on to the text read', async () => {
  const root = mkdtempSync(join(tmpdir(), 'atalaia-usage-'));
  try {
    const dir = join(root, '-Users-me-code-Loja');
    mkdirSync(dir);
    const today = new Date().toISOString();
    // 64 replies, each next to about 1 MB of other records: one reply per chunk read.
    const pad = JSON.stringify({ type: 'user', message: { content: 'x'.repeat(1 << 20) } }) + '\n';
    let text = '';
    for (let i = 0; i < 64; i++) text += pad + reply(`msg_${i}`, 'claude-opus-5-5', today, { input_tokens: 1, output_tokens: 1 });
    writeFileSync(join(dir, '11111111-2222-4333-8444-555555555555.jsonl'), text);
    text = '';
    const before = await settledMemory();
    const index = new UsageIndex(root);
    await index.refresh();
    const after = await settledMemory();
    assert.equal([...index.replies()].length, 64);
    // Keeping a slice of each chunk would keep 64 MB or more.
    assert.ok(after - before < 16 << 20, `${((after - before) / 1e6).toFixed(1)} MB kept`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('usage: a reply on a line longer than a chunk counts; deleted transcripts are let go', async () => {
  const root = mkdtempSync(join(tmpdir(), 'atalaia-usage-'));
  try {
    const dir = join(root, '-Users-me-code-Loja');
    mkdirSync(dir);
    const today = new Date().toISOString();
    const a = join(dir, '11111111-2222-4333-8444-555555555555.jsonl');
    const b = join(dir, '22222222-2222-4333-8444-555555555555.jsonl');
    // A 3 MB reply between a short one and a line still being written, split across reads.
    writeFileSync(a, reply('msg_1', 'claude-opus-5-5', today, { input_tokens: 1, output_tokens: 0 }) + reply('msg_2', 'claude-opus-5-5', today, { input_tokens: 2, output_tokens: 0 }, 'ã'.repeat(3 << 19)) + '{"type":"assistant"');
    writeFileSync(b, reply('msg_3', 'claude-haiku-5-5', today, { input_tokens: 4, output_tokens: 0 }));
    const index = new UsageIndex(root);
    await index.refresh();
    assert.equal(index.since(0).tokens, 7);
    appendFileSync(a, ',"rest":1}\n' + reply('msg_4', 'claude-opus-5-5', today, { input_tokens: 8, output_tokens: 0 }));
    rmSync(b);
    await index.refresh();
    assert.equal(index.since(0).tokens, 11);
    assert.deepEqual([...index.replies()].map((r) => r.model), ['claude-opus-5-5', 'claude-opus-5-5', 'claude-opus-5-5']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

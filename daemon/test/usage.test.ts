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

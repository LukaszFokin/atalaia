import assert from 'node:assert/strict';
import test from 'node:test';
import { assign, conversationState, parseAgents, parsePs } from '../src/claude-agents.ts';
import { agentInArgs, agentOf, agentTitle, foregroundArgs } from '../src/sessions.ts';

const LIST = JSON.stringify([
  { pid: 300, cwd: '/w/app', kind: 'interactive', sessionId: 'a', name: 'Corrigir login', status: 'busy' },
  { pid: null, cwd: '/w/app', kind: 'background', sessionId: 'b', name: 'Revisar testes', status: 'idle', state: 'blocked' },
  { cwd: '/w/other', kind: 'background', sessionId: 'c', name: 'Outra pasta' },
  { pid: 999, cwd: '/w/app', kind: 'interactive', sessionId: 'd', name: 'Fora do Atalaia', status: 'idle' },
  'lixo',
]);

test('claude agents: the interactive one names its pane, background ones go under the claude in their folder', () => {
  const agents = parseAgents(LIST);
  assert.equal(agents.length, 4);
  // 300 is claude, child of the pane's shell 200.
  const parent = parsePs('  200   1\n  300 200\n  999   1\n');
  const sessions = [
    { id: 's1', panePid: 200, folder: '/w/app', createdAt: 1, claude: true },
    { id: 's2', panePid: 500, folder: '/w/app', createdAt: 0, claude: true },
  ];
  const got = assign(agents, sessions, parent);
  assert.equal(got.get('s1')!.title, 'Corrigir login');
  assert.equal(got.get('s1')!.sessionId, 'a', 'its conversation id, to read what it did');
  assert.equal(got.get('s2')!.sessionId, null);
  assert.deepEqual(got.get('s1')!.conversations, [{ id: 'b', name: 'Revisar testes', state: 'waiting' }], 'newest claude session in the folder');
  assert.equal(got.get('s2')!.title, null, 'a claude outside Atalaia names nothing');
  assert.deepEqual(got.get('s2')!.conversations, []);
  assert.deepEqual(parseAgents('not json'), []);
});

test('claude agents: states', () => {
  assert.equal(conversationState({ status: 'busy', state: null }), 'working');
  assert.equal(conversationState({ status: 'idle', state: null }), 'idle');
  assert.equal(conversationState({ status: null, state: 'failed' }), 'failed');
  assert.equal(conversationState({ status: 'idle', state: 'done' }), 'done');
});

test('agents and their titles', () => {
  assert.equal(agentOf('claude --resume'), 'claude');
  assert.equal(agentOf('/opt/homebrew/bin/codex'), 'codex');
  assert.equal(agentOf('agy'), 'agy', 'Antigravity CLI');
  assert.equal(agentOf('npm test'), null);
  assert.equal(agentOf(''), null);
  assert.equal(agentTitle('✳ Corrigir o login', 'claude'), 'Corrigir o login');
  assert.equal(agentTitle('⠂ Corrigir o login', 'claude'), 'Corrigir o login');
  assert.equal(agentTitle('you@mac:~/Documents', 'claude'), null);
  assert.equal(agentTitle('claude', 'claude'), null);
  assert.equal(agentTitle('✳ Claude Code', 'claude'), null);
});

test('an agent installed with npm, run in a shell, is found in its command line', () => {
  assert.equal(agentInArgs('node /usr/local/bin/codex --full-auto'), 'codex');
  assert.equal(agentInArgs('/usr/bin/env node /Users/me/.npm-global/bin/gemini'), 'gemini');
  assert.equal(agentInArgs('node /opt/lib/node_modules/@anthropic-ai/claude-code/cli.js'), 'claude');
  assert.equal(agentInArgs('node /Users/me/.npm/_npx/1/bin/npx @anthropic-ai/claude-code@latest'), 'claude');
  assert.equal(agentInArgs('bun x opencode-ai'), 'opencode');
  assert.equal(agentInArgs('python3 -m aider --model x'), 'aider');
  assert.equal(agentInArgs('aider --model x'), 'aider');
  // A folder or file named after an agent is not the agent.
  assert.equal(agentInArgs('node /Users/me/claude/server.js'), null);
  assert.equal(agentInArgs('vim codex.md'), null);
  assert.equal(agentInArgs('npm run dev'), null);
});

test('the foreground program on a terminal is its process group leader', () => {
  const ps = ['  100   100   300 -zsh', '  300   300   300 node /usr/local/bin/codex', '  301   300   300 /bin/sh -c git status'].join('\n');
  assert.equal(foregroundArgs(ps), 'node /usr/local/bin/codex');
  assert.equal(foregroundArgs('  100   100   100 -zsh'), '-zsh');
  assert.equal(foregroundArgs(''), null);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Activity, drawsText, findPrompt, lastMeaningfulLine, SignalScanner, type ActivityTiming } from '../src/activity.ts';

const b = (s: string) => Buffer.from(s, 'utf8');
const T: ActivityTiming = { quietMs: 1000, minWorkMs: 3000, echoMs: 200, settleMs: 500 };

test('scanner finds a bare bell but not the BEL that ends an OSC', () => {
  const s = new SignalScanner();
  assert.deepEqual(s.feed(b('\x1b]0;titulo\x07texto')), []);
  assert.deepEqual(s.feed(b('pronto\x07')), [{ kind: 'bell' }]);
});

test('scanner reads notifications split across chunks', () => {
  const s = new SignalScanner();
  const all = b('\x1b]9;Claude precisa de você\x1b\\');
  const found = [];
  for (const byte of all) found.push(...s.feed(Uint8Array.of(byte)));
  assert.deepEqual(found, [{ kind: 'notify', text: 'Claude precisa de você' }]);
});

test('scanner ignores progress bars and reads OSC 777', () => {
  const s = new SignalScanner();
  assert.deepEqual(s.feed(b('\x1b]9;4;1;50\x07')), []);
  assert.deepEqual(s.feed(b('\x1b]777;notify;Build;terminou\x07')), [{ kind: 'notify', text: 'Build: terminou' }]);
});

test('scanner skips bells inside DCS strings', () => {
  const s = new SignalScanner();
  assert.deepEqual(s.feed(b('\x1bPtmux;\x07\x1b\\ok')), []);
});

test('output means working, silence means idle, long work ends with a stopped event', () => {
  const a = new Activity(0, T);
  a.output(b('x'), 100);
  assert.equal(a.state, 'working');
  for (let t = 200; t <= 4000; t += 200) a.output(b('x'), t);
  assert.equal(a.tick(4500), null, 'still within the quiet window');
  assert.deepEqual(a.tick(5100), { kind: 'stopped' });
  assert.equal(a.state, 'idle');
  assert.equal(a.since, 4000);
});

test('a short burst goes idle without an event', () => {
  const a = new Activity(0, T);
  a.output(b('linha'), 100);
  assert.equal(a.tick(1200), null);
  assert.equal(a.state, 'idle');
});

test('a bell asks for attention once, typing answers it', () => {
  const a = new Activity(0, T);
  a.output(b('pergunta?\x07'), 100);
  assert.equal(a.state, 'waiting');
  assert.equal(a.output(b('\x07'), 150), null, 'no second event while still waiting');
  a.output(b('redesenho'), 300);
  assert.equal(a.state, 'waiting', 'the redraw right after the bell is part of asking');
  a.input(400);
  assert.equal(a.state, 'idle');
});

test('a notification keeps its text', () => {
  const a = new Activity(0, T);
  assert.deepEqual(a.output(b('\x1b]9;Permissão para rodar npm test\x07'), 10), { kind: 'waiting', text: 'Permissão para rodar npm test' });
  assert.equal(a.notice, 'Permissão para rodar npm test');
});

test('echo of your typing and the shell bell on Tab are not activity', () => {
  const a = new Activity(0, T);
  a.input(1000);
  a.output(b('l\x07'), 1050);
  assert.equal(a.state, 'idle');
  a.resized(2000);
  a.output(b('\x1b[2J redraw'), 2100);
  assert.equal(a.state, 'idle');
  a.output(b('resultado'), 2500);
  assert.equal(a.state, 'working');
});

test('last meaningful line skips prompts, borders and blanks', () => {
  assert.equal(lastMeaningfulLine(['npm test', '12 passing', '', '╭────╮', '│ >  │', '╰────╯', '❯ ', '']), '12 passing');
  assert.equal(lastMeaningfulLine(['', '']), '');
  assert.equal(lastMeaningfulLine(['deu ruim', 'logout', '', 'Pane is dead (status 2)']), 'deu ruim', 'bash prints logout on exit');
});

const CLAUDE_MENU = [
  '⏺ Background command completed (exit code 0)',
  '────────────────',
  ' ☐ Teste ',
  '│ Posso criar um arquivo de teste no scratchpad? Nada é executado.',
  '❯ 1. Sim, pode criar',
  '     Simula aprovação.',
  '  2. Não',
  '  3. Type something.',
  '────────────────',
  '  4. Chat about this',
  'Enter to select · ↑/↓ to navigate · Esc to cancel',
];

test('findPrompt sees a Claude menu and picks the question', () => {
  const p = findPrompt(CLAUDE_MENU)!;
  assert.equal(p.question, 'Posso criar um arquivo de teste no scratchpad? Nada é executado.');
  assert.deepEqual(p.options.map((o) => o.label), ['Sim, pode criar', 'Não', 'Type something.', 'Chat about this']);
  assert.equal(p.options[0]!.keys, '\r', 'first option is already selected');
  assert.equal(p.options[1]!.keys, '\x1b[B\r');
  assert.equal(p.options[3]!.keys, '\x1b[B\x1b[B\x1b[B\r');
});

test('findPrompt sees shell confirmations and ignores a normal prompt', () => {
  assert.deepEqual(findPrompt(['Apagar 3 arquivos? [y/N] ']), {
    question: 'Apagar 3 arquivos? [y/N]',
    options: [{ label: 'Sim', keys: 'y\r' }, { label: 'Não', keys: 'n\r' }],
  });
  assert.equal(findPrompt(['❯ oi claude', '⏺ Oi! O que precisa hoje?', '✻ Worked for 1s', '───', '❯ ', '───', '  ⏵⏵ auto mode on']), null);
  assert.equal(findPrompt(['npm test', '12 passing', '~ ❯']), null);
  assert.equal(findPrompt(['Apagar? [y/N] y', 'resp=y', 'Nome do episódio?']), null, 'an answered question above is history');
  assert.equal(findPrompt([...CLAUDE_MENU, 'escolhido: Sim']), null, 'an answered menu above is history');
  const titled = [...CLAUDE_MENU, '─'.repeat(150) + ' Saudação informal ─'];
  assert.equal(findPrompt(titled)?.options.length, 4, 'a border with the conversation title below the footer is not content');
});

test('a question that stays on screen means waiting; it is raised once and ends when it leaves', () => {
  const a = new Activity(0, T);
  a.output(b('menu'), 100);
  assert.equal(a.screen('Posso?', 300), null, 'output still settling');
  assert.equal(a.state, 'working');
  assert.deepEqual(a.screen('Posso?', 700), { kind: 'waiting', text: 'Posso?' });
  assert.equal(a.notice, 'Posso?');
  a.input(800);
  assert.equal(a.state, 'idle');
  assert.equal(a.screen('Posso?', 1100), null, 'same menu after an arrow key: waiting again, no new alert');
  assert.equal(a.state, 'waiting');
  a.screen(null, 1500);
  assert.equal(a.state, 'idle');
});

test('hooks: prompt submitted means working, Stop means your turn, Notification means a question', () => {
  const a = new Activity(0, T);
  a.hook('UserPromptSubmit', '', '', 100);
  assert.equal(a.state, 'working');
  a.output(b('pensando'), 200);
  assert.equal(a.tick(5000), null, 'no guessed "stopped" when hooks report turns');
  assert.deepEqual(a.hook('Stop', '', '', 5100), { kind: 'turn' });
  assert.equal(a.waitReason, 'turn');
  a.output(b('status bar redraw'), 9000);
  assert.equal(a.state, 'waiting', 'redraws do not end your turn');
  assert.equal(a.hook('Notification', 'Claude is waiting for your input', 'idle_prompt', 60000), null);
  a.hook('UserPromptSubmit', '', '', 61000);
  assert.deepEqual(a.hook('Notification', 'Claude needs your permission to use Bash', 'permission_prompt', 62000), {
    kind: 'waiting',
    text: 'Claude needs your permission to use Bash',
  });
  assert.equal(a.waitReason, 'ask');
  assert.equal(a.hook('Stop', '', '', 62100), null, 'the question stays open');
});

test("the bell Claude rings at the end of its turn keeps it your turn, not a question", () => {
  const a = new Activity(0, T);
  a.hook('UserPromptSubmit', '', '', 100);
  a.output(b('pensando'), 200);
  a.hook('Stop', '', '', 5000);
  assert.equal(a.output(b('\x07'), 5001), null);
  assert.equal(a.waitReason, 'turn');
  a.output(b('redraw'), 9000);
  assert.equal(a.state, 'waiting', 'still your turn after the bell');
  a.hook('UserPromptSubmit', '', '', 10000);
  a.hook('Notification', 'Claude needs your permission to use Bash', 'permission_prompt', 11000);
  a.output(b('\x07'), 11001);
  assert.equal(a.notice, 'Claude needs your permission to use Bash', 'the bell keeps the question asked');
});

test('dismiss: not waiting any more, until something new; a dismissed screen question stays dismissed', () => {
  const a = new Activity(0, T);
  a.hook('Stop', '', '', 100);
  assert.equal(a.dismiss(200), true);
  assert.equal(a.state, 'idle');
  assert.equal(a.waitReason, null);
  assert.equal(a.dismiss(300), false, 'nothing to dismiss');
  assert.deepEqual(a.hook('Stop', '', '', 400), { kind: 'turn' }, 'its next turn end counts again');

  const s = new Activity(0, T);
  s.output(b('menu'), 100);
  s.screen('Posso?', 700);
  s.dismiss(800);
  assert.equal(s.screen('Posso?', 2000), null);
  assert.equal(s.state, 'idle', 'the same question on screen does not come back');
  s.screen(null, 3000);
  s.screen('Posso?', 4000);
  assert.equal(s.state, 'waiting', 'once it left the screen, it counts again');
});

test('last line prefers the agent message over its input box and status bar', () => {
  const screen = ['⏺ Rodei os testes: 12 passaram.', '', '✻ Brewed for 3s · done 11:55 PM', '────', '❯ ', '────', '  Opus 5.5 | 58k/1.0M', '  ⏵⏵ auto mode on'];
  assert.equal(lastMeaningfulLine(screen), 'Rodei os testes: 12 passaram.');
});

test('a menu missing mid-redraw does not end waiting; a still screen without it does', () => {
  const a = new Activity(0, T);
  a.output(b('menu'), 100);
  a.screen('Posso?', 700);
  assert.equal(a.state, 'waiting');
  a.resized(800);
  a.output(b('redraw'), 900);
  a.screen(null, 1000);
  assert.equal(a.state, 'waiting', 'screen still moving');
  a.screen(null, 1500);
  assert.equal(a.state, 'idle', 'still for settleMs and the menu is gone');
});

test('escapes that draw nothing are not work (Antigravity resets its modes every 2 s while idle)', () => {
  assert.equal(drawsText(b('\x1b[?2004h\x1b[>4;2m')), false);
  assert.equal(drawsText(b('\x1b[?25l\x1b[3;1H\x1b[0m\r\n')), false);
  assert.equal(drawsText(b('\x1b]0;titulo\x07')), false);
  assert.equal(drawsText(b('\x1b[32m⠋\x1b[0m Pensando')), true);
  const a = new Activity(0, T);
  for (let t = 0; t <= 10_000; t += 2000) a.output(b('\x1b[?2004h\x1b[>4;2m'), t);
  assert.equal(a.state, 'idle');
  a.output(b('Lendo arquivos'), 11_000);
  assert.equal(a.state, 'working');
});

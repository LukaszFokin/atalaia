// Works out what a running session is doing from its raw terminal output, for any program.
// Signals, strongest first:
//   - the program asks for attention: a bell (BEL) or a terminal notification
//     (OSC 9 as iTerm2 uses it, OSC 777 notify, OSC 99);
//   - output keeps coming: it is working;
//   - output stops after a stretch of work: it stopped, probably done or waiting for you.
import { m } from '../../shared/src/i18n/index.ts';

export type ActivityState = 'working' | 'idle' | 'waiting';

export type Signal = { kind: 'bell' } | { kind: 'notify'; text: string };

const ESC = 0x1b;
const BEL = 0x07;
const MAX_OSC = 4096;

/** Finds bells and notification escapes in a byte stream that may be split anywhere. */
export class SignalScanner {
  private mode: 'text' | 'esc' | 'osc' | 'osc-esc' | 'str' | 'str-esc' = 'text';
  private osc: number[] = [];

  feed(bytes: Uint8Array): Signal[] {
    const found: Signal[] = [];
    for (const b of bytes) {
      switch (this.mode) {
        case 'text':
          if (b === ESC) this.mode = 'esc';
          else if (b === BEL) found.push({ kind: 'bell' });
          break;
        case 'esc':
          this.afterEsc(b);
          break;
        case 'osc':
          if (b === BEL) this.endOsc(found);
          else if (b === ESC) this.mode = 'osc-esc';
          else if (this.osc.length < MAX_OSC) this.osc.push(b);
          break;
        case 'osc-esc':
          if (b === 0x5c) this.endOsc(found);
          else this.afterEsc(b); // a stray ESC aborts the OSC and starts a new escape
          break;
        case 'str':
          if (b === ESC) this.mode = 'str-esc';
          break;
        case 'str-esc':
          this.mode = b === 0x5c ? 'text' : b === ESC ? 'str-esc' : 'str';
          break;
      }
    }
    return found;
  }

  private afterEsc(b: number): void {
    this.osc = [];
    if (b === 0x5d) this.mode = 'osc';
    // DCS, APC, PM, SOS: strings that end with ST; their content is not ours to read.
    else if (b === 0x50 || b === 0x5f || b === 0x5e || b === 0x58) this.mode = 'str';
    else if (b === ESC) this.mode = 'esc';
    else this.mode = 'text';
  }

  private endOsc(found: Signal[]): void {
    this.mode = 'text';
    const body = Buffer.from(this.osc).toString('utf8');
    this.osc = [];
    const semi = body.indexOf(';');
    const code = semi === -1 ? body : body.slice(0, semi);
    const rest = semi === -1 ? '' : body.slice(semi + 1);
    if (code === '9') {
      // "9;4;..." is a progress bar (ConEmu, Windows Terminal), not a notification.
      if (/^4;/.test(rest)) return;
      found.push({ kind: 'notify', text: clean(rest) });
    } else if (code === '777') {
      const [kind, title = '', text = ''] = rest.split(';');
      if (kind === 'notify') found.push({ kind: 'notify', text: clean([title, text].filter(Boolean).join(': ')) });
    } else if (code === '99') {
      const sep = rest.indexOf(';');
      found.push({ kind: 'notify', text: clean(sep === -1 ? rest : rest.slice(sep + 1)) });
    }
  }
}

// eslint-disable-next-line no-control-regex
const ESCAPES = /\x1b(?:\[[\x30-\x3f]*[\x20-\x2f]*[\x40-\x7e]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[\x20-\x2f]*[\x30-\x7e])|[\x00-\x1f\x7f]/g;

/** True when output puts characters on the screen, not only escapes (modes, colors, cursor moves). */
export function drawsText(bytes: Uint8Array): boolean {
  return Buffer.from(bytes).toString('latin1').replace(ESCAPES, '').length > 0;
}

function clean(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
}

export interface ActivityTiming {
  /** Silence after which a working session counts as stopped. */
  quietMs: number;
  /** Work must last this long before stopping is worth telling you about. */
  minWorkMs: number;
  /** Output right after your typing or a resize is echo or redraw, not work. */
  echoMs: number;
  /** A question on screen counts once output has been still this long. */
  settleMs: number;
}

export const DEFAULT_TIMING: ActivityTiming = { quietMs: 4000, minWorkMs: 8000, echoMs: 400, settleMs: 1000 };

export type ActivityEvent = { kind: 'waiting'; text: string | null } | { kind: 'stopped' } | { kind: 'turn' };

/** Why a session waits for you: it asked something, or (an agent) it finished its turn. */
export type WaitReason = 'ask' | 'turn';

/** State of one running session. Feed it output, input and clock ticks. */
export class Activity {
  state: ActivityState = 'idle';
  since: number;
  /** What the program said when it asked for attention, if it said anything. */
  notice: string | null = null;
  lastOutputAt = 0;
  /** Any output at all, even what does not count as work (echo, redraws). */
  private lastByteAt = 0;

  private scanner = new SignalScanner();
  /** Why it is waiting: the program signalled, a question is on the screen, or an agent hook said so. */
  private waitSource: 'signal' | 'screen' | 'hook' | 'turn' | null = null;
  /** The program reports through hooks (Claude Code), so its turn ends are known, not guessed. */
  private hooked = false;
  /** The last on-screen question we raised, so redraws of the same menu do not raise it again. */
  private lastPrompt: string | null = null;
  /** An on-screen question you dismissed: it does not count again while it stays on screen. */
  private dismissedPrompt: string | null = null;
  private workStart = 0;
  private mutedUntil = 0;
  private waitingAt = 0;
  private readonly timing: ActivityTiming;

  constructor(now: number, timing: ActivityTiming = DEFAULT_TIMING) {
    this.since = now;
    this.timing = timing;
  }

  /** Returns an event when the program asks for attention. */
  output(bytes: Uint8Array, now: number): ActivityEvent | null {
    const signals = this.scanner.feed(bytes);
    this.lastByteAt = now;
    if (now < this.mutedUntil) return null; // echo of your typing; a bell here is the shell complaining at you
    const signal = signals.at(-1);
    // A hook already said it waits (its turn ended, or it asked): the bell Claude rings with it is the
    // same news, and must not turn "your turn" into "it asks you something".
    if (signal && this.state === 'waiting' && (this.waitSource === 'hook' || this.waitSource === 'turn')) {
      if (signal.kind === 'notify' && signal.text && !this.notice && this.waitSource === 'hook') this.notice = signal.text;
      return null;
    }
    if (signal) {
      const text = signal.kind === 'notify' ? signal.text || null : null;
      const fresh = this.state !== 'waiting';
      this.state = 'waiting';
      this.waitSource = 'signal';
      this.notice = text ?? this.notice;
      this.waitingAt = now;
      if (fresh) this.since = now;
      return fresh ? { kind: 'waiting', text } : null;
    }
    // Escapes alone draw nothing: Antigravity sets its terminal modes again every 2 s while idle.
    if (!drawsText(bytes)) return null;
    // The last redraw after a bell is part of asking; output well after it means it moved on.
    if (this.state === 'waiting' && now - this.waitingAt < 2000) return null;
    // A hook said it waits; status-line redraws do not change that, only you or its next hook do.
    if (this.state === 'waiting' && (this.waitSource === 'hook' || this.waitSource === 'turn')) return null;
    this.lastOutputAt = now;
    if (this.state !== 'working') {
      this.state = 'working';
      this.notice = null;
      this.lastPrompt = null;
      this.dismissedPrompt = null;
      this.since = now;
      this.workStart = now;
    }
    return null;
  }

  get waitReason(): WaitReason | null {
    if (this.state !== 'waiting') return null;
    return this.waitSource === 'turn' ? 'turn' : 'ask';
  }

  /** An agent hook fired (see adapters.ts). */
  hook(event: string, message: string, kind: string, now: number): ActivityEvent | null {
    this.hooked = true;
    if (event === 'UserPromptSubmit') {
      this.state = 'working';
      this.waitSource = null;
      this.notice = null;
      this.lastPrompt = null;
      this.since = now;
      this.workStart = now;
      this.lastOutputAt = now;
      return null;
    }
    if (event === 'Notification') {
      // "idle_prompt" repeats that the turn ended, which Stop already said.
      if (kind === 'idle_prompt') return null;
      if (this.state === 'waiting') {
        if (!this.notice && message) this.notice = message;
        return null;
      }
      this.setWaiting('hook', message || null, now);
      return { kind: 'waiting', text: message || null };
    }
    if (event === 'Stop') {
      if (this.state === 'waiting' && this.waitSource !== 'turn') return null; // a question is still open
      const fresh = !(this.state === 'waiting' && this.waitSource === 'turn');
      this.setWaiting('turn', null, now);
      return fresh ? { kind: 'turn' } : null;
    }
    return null;
  }

  private setWaiting(source: 'hook' | 'turn', notice: string | null, now: number): void {
    this.state = 'waiting';
    this.waitSource = source;
    this.notice = notice;
    this.since = now;
    this.waitingAt = now;
  }

  /**
   * You said it does not need you (the "Dispensar" button): whatever it reported is set aside until
   * it reports something new. A question read from the screen stays set aside while it is on screen.
   */
  dismiss(now: number): boolean {
    if (this.state !== 'waiting') return false;
    if (this.waitSource === 'screen') this.dismissedPrompt = this.notice;
    this.state = 'idle';
    this.waitSource = null;
    this.notice = null;
    this.since = now;
    return true;
  }

  /** You typed something: you have answered whatever it asked. */
  input(now: number): void {
    this.mutedUntil = now + this.timing.echoMs;
    if (this.state === 'waiting') {
      this.state = 'idle';
      this.notice = null;
      this.since = now;
    }
  }

  /**
   * What findPrompt saw on the screen. A question that stays up once output settles means it is
   * waiting for you; the question leaving the screen ends that.
   */
  screen(prompt: string | null, now: number): ActivityEvent | null {
    if (!prompt) {
      // Mid-redraw (after a resize, say) the menu can be briefly missing; only a still screen without it counts.
      if (now - this.lastByteAt < this.timing.settleMs) return null;
      this.dismissedPrompt = null;
      if (this.state === 'waiting' && this.waitSource === 'screen') {
        this.state = 'idle';
        this.notice = null;
        this.since = now;
      }
      return null;
    }
    if (this.state === 'waiting' || now < this.mutedUntil || prompt === this.dismissedPrompt) return null;
    if (this.state === 'working' && now - this.lastOutputAt < this.timing.settleMs) return null;
    this.state = 'waiting';
    this.waitSource = 'screen';
    this.notice = prompt;
    this.since = now;
    this.waitingAt = now;
    const fresh = prompt !== this.lastPrompt;
    this.lastPrompt = prompt;
    return fresh ? { kind: 'waiting', text: prompt } : null;
  }

  /** The terminal was resized: programs redraw, which is not work. */
  resized(now: number): void {
    this.mutedUntil = now + this.timing.echoMs;
  }

  /** Returns an event when a stretch of work has just ended. */
  tick(now: number): ActivityEvent | null {
    if (this.state !== 'working' || now - this.lastOutputAt < this.timing.quietMs) return null;
    this.state = 'idle';
    this.since = this.lastOutputAt;
    // With hooks, Stop tells when a turn ends; a quiet spell is not news.
    if (this.hooked) return null;
    return this.lastOutputAt - this.workStart >= this.timing.minWorkMs ? { kind: 'stopped' } : null;
  }
}

// Claude Code marks messages and tool calls with "⏺" and its working spinner with one of these.
const AGENT_LINE = /^\s*([⏺✻✶✳✢✽])\s+(.+)$/;
// "✻ Brewed for 3s · done 11:55 PM": the end-of-turn summary, not news.
const AGENT_DONE = /^\S+ for \d/;

/** The line worth showing for a screen: the last one with words on it, without box borders. */
export function lastMeaningfulLine(lines: string[]): string {
  // An agent's latest message or action says more than its input box and status bar below it.
  for (let i = lines.length - 1, seen = 0; i >= 0 && seen < 40; i--) {
    if (!(lines[i] ?? '').trim()) continue; // tall terminals have many blank rows; count lines with text
    seen++;
    const m = AGENT_LINE.exec(lines[i] ?? '');
    if (m && !AGENT_DONE.test(m[2]!.trim())) return m[2]!.replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    if (isBorder(lines[i] ?? '')) continue;
    const line = (lines[i] ?? '')
      .replace(/[│┃║╭╮╰╯┌┐└┘├┤─━═╔╗╚╝▌▐█]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (line.length < 2 || /^[>❯$%#›»]\s*$/.test(line)) continue;
    if (/^Pane is dead/.test(line)) continue;
    // A login shell (bash, sh) prints "logout" when the command calls exit; the line before it is the news.
    if (line === 'logout') continue;
    return line.slice(0, 200);
  }
  return '';
}

// Menu footers: "your move" when on the last line; once something prints below, the menu is history.
const MENU_FOOTERS = [/enter to (select|confirm|continue)/i, /esc to (cancel|exit|go back)/i, /press enter to continue/i];
// Inline questions: only on the line the cursor waits on (the last one); above it they are history.
const INLINE_QUESTIONS = [
  /[[(](y\/n|yes\/no|s\/n)[\])]\s*[:?]?\s*$/i,
  /^do you want to (proceed|continue|make this edit|create|run|allow)\b.*\?$/i,
];

/** A border line, even one with a title in it ("──── Saudação informal ─"). */
function isBorder(raw: string): boolean {
  const chars = raw.replace(/\s/g, '');
  if (!chars) return false;
  const box = chars.match(/[─━═╌╍┄┅]/g)?.length ?? 0;
  return box >= 8 && box / chars.length > 0.5;
}

export interface PromptOption {
  label: string;
  /** Keys that pick this option, as typed into the terminal. */
  keys: string;
}

export interface ScreenPrompt {
  question: string;
  options: PromptOption[];
}

const UP = '\x1b[A';
const DOWN = '\x1b[B';

/**
 * Looks at the bottom of the screen for a question or menu waiting on you.
 * Returns the question to show (the nearest line ending in "?") and the choices it offers, or null.
 * Numbered menus are picked with arrow keys and Enter (it works in every arrow menu, numbers do not);
 * [y/N] style questions with the letter and Enter.
 */
export function findPrompt(lines: string[], depth = 14): ScreenPrompt | null {
  const bottom: string[] = [];
  for (let i = lines.length - 1; i >= 0 && bottom.length < depth; i--) {
    const raw = lines[i] ?? '';
    if (isBorder(raw)) continue;
    const line = raw.replace(/[│┃║╭╮╰╯┌┐└┘├┤─━═╔╗╚╝▌▐█☐☒✔]/g, ' ').replace(/\s+/g, ' ').trim();
    if (line) bottom.push(line);
  }
  const marker =
    (bottom[0] && MENU_FOOTERS.some((re) => re.test(bottom[0]!)) ? bottom[0] : undefined) ??
    (bottom[0] && INLINE_QUESTIONS.some((re) => re.test(bottom[0]!)) ? bottom[0] : undefined);
  if (!marker) return null;
  const isOption = (l: string) => /^[>❯›]?\s*\d+\.\s/.test(l);
  const question = (bottom.find((l) => /\?(\s|$)/.test(l) && !isOption(l)) ?? marker).slice(0, 200);

  const top = [...bottom].reverse();
  const numbered = top
    .map((l) => /^([>❯›]\s*)?(\d+)\.\s+(.+)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ label: m[3]!.trim(), selected: !!m[1] }));
  if (numbered.length >= 2) {
    const at = Math.max(0, numbered.findIndex((o) => o.selected));
    const options = numbered.map((o, i) => ({ label: o.label, keys: (i > at ? DOWN : UP).repeat(Math.abs(i - at)) + '\r' }));
    return { question, options };
  }
  const yn = /[[(]([yYsS])\/([nN])[\])]/.exec(marker);
  if (yn) {
    return {
      question,
      options: [
        { label: m.daemon.yes, keys: yn[1]!.toLowerCase() + '\r' },
        { label: m.daemon.no, keys: yn[2]!.toLowerCase() + '\r' },
      ],
    };
  }
  return { question, options: [] };
}

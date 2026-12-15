import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { decodeOctal } from './escape.ts';
import { baseArgs, type TmuxOptions } from './server.ts';

interface Pending {
  resolve: (lines: string[]) => void;
  reject: (err: Error) => void;
}

interface Block {
  num: string;
  ours: boolean;
  lines: string[];
}

/**
 * Line parser for tmux control mode. Kept apart from the process so it can be tested.
 * Emits: 'output' (paneId, bytes), 'reply' (lines, isError, ours), 'exit' (reason).
 */
export class ControlParser extends EventEmitter {
  private rest: Buffer = Buffer.alloc(0);
  private block: Block | null = null;

  push(chunk: Buffer): void {
    let buf = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    let nl: number;
    while ((nl = buf.indexOf(0x0a)) !== -1) {
      this.line(buf.subarray(0, nl));
      buf = buf.subarray(nl + 1);
    }
    this.rest = Buffer.from(buf);
  }

  private line(raw: Buffer): void {
    if (this.block) {
      const text = raw.toString('utf8');
      const m = /^%(end|error) \d+ (\d+) \d+$/.exec(text);
      if (m && m[2] === this.block.num) {
        const b = this.block;
        this.block = null;
        this.emit('reply', b.lines, m[1] === 'error', b.ours);
      } else {
        this.block.lines.push(text);
      }
      return;
    }
    if (raw[0] !== 0x25 /* % */) return;
    const sp = raw.indexOf(0x20);
    const kind = raw.subarray(0, sp === -1 ? raw.length : sp).toString('latin1');
    switch (kind) {
      case '%begin': {
        const [, , num, flags] = raw.toString('latin1').split(' ');
        this.block = { num: num ?? '', ours: (Number(flags) & 1) === 1, lines: [] };
        break;
      }
      case '%output': {
        const sp2 = raw.indexOf(0x20, sp + 1);
        if (sp2 === -1) return;
        const pane = raw.subarray(sp + 1, sp2).toString('latin1');
        this.emit('output', pane, decodeOctal(raw.subarray(sp2 + 1)));
        break;
      }
      case '%extended-output': {
        const sp2 = raw.indexOf(0x20, sp + 1);
        const sep = raw.indexOf(' : ', sp2);
        if (sp2 === -1 || sep === -1) return;
        const pane = raw.subarray(sp + 1, sp2).toString('latin1');
        this.emit('output', pane, decodeOctal(raw.subarray(sep + 3)));
        break;
      }
      case '%exit':
        this.emit('exit', raw.subarray(sp + 1).toString('utf8'));
        break;
      default:
        break;
    }
  }
}

/** One tmux control-mode client attached to one tmux session. */
export class ControlClient extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams;
  private queue: Pending[] = [];
  private closed = false;

  constructor(opts: TmuxOptions, sessionId: string) {
    super();
    this.proc = spawn('tmux', [...baseArgs(opts), '-C', 'attach-session', '-t', '=' + sessionId], { env: opts.env });
    const parser = new ControlParser();
    parser.on('output', (pane: string, bytes: Buffer) => this.emit('output', pane, bytes));
    parser.on('reply', (lines: string[], isError: boolean, ours: boolean) => {
      if (!ours) return;
      const p = this.queue.shift();
      if (!p) return;
      if (isError) p.reject(new Error(lines.join('\n') || 'tmux command failed'));
      else p.resolve(lines);
    });
    parser.on('exit', () => this.close());
    this.proc.stdout.on('data', (c: Buffer) => parser.push(c));
    this.proc.stderr.on('data', () => {});
    this.proc.on('exit', () => this.close());
    this.proc.on('error', () => this.close());
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Run a tmux command through this client. Commands are answered in order. */
  command(cmd: string): Promise<string[]> {
    if (this.closed) return Promise.reject(new Error('control client closed'));
    return new Promise((resolve, reject) => {
      this.queue.push({ resolve, reject });
      this.proc.stdin.write(cmd.replace(/\n/g, ' ') + '\n');
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.queue.splice(0)) p.reject(new Error('control client closed'));
    try {
      this.proc.stdin.end();
    } catch {}
    if (this.proc.exitCode === null) this.proc.kill();
    this.emit('close');
  }
}

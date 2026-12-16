import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Notice } from '../../shared/src/protocol.ts';

// Torre's own sounds, synthesized here so they are recognizable and carry no third-party audio.
// Each is a few short bell-like notes: a sine with a little of its octave and fifth, fast attack,
// exponential decay.

const RATE = 44100;

interface Note {
  hz: number;
  at: number; // seconds from start
  len: number; // seconds
  gain: number;
}

const SOUNDS: Record<Notice['kind'], Note[]> = {
  // Rising two-note chime: "your turn".
  waiting: [
    { hz: 659.25, at: 0, len: 0.45, gain: 0.5 },
    { hz: 987.77, at: 0.14, len: 0.7, gain: 0.5 },
  ],
  // One soft, high note: a new version, nothing urgent.
  update: [{ hz: 1046.5, at: 0, len: 0.5, gain: 0.3 }],
  // Falling, lower pair: something broke.
  failed: [
    { hz: 440, at: 0, len: 0.5, gain: 0.5 },
    { hz: 311.13, at: 0.18, len: 0.8, gain: 0.55 },
  ],
  // Same chime, gentler: an agent finished its turn and it is your move.
  turn: [
    { hz: 659.25, at: 0, len: 0.4, gain: 0.35 },
    { hz: 987.77, at: 0.12, len: 0.55, gain: 0.35 },
  ],
  // One soft, short note: finished.
  done: [{ hz: 783.99, at: 0, len: 0.5, gain: 0.35 }],
  stopped: [{ hz: 783.99, at: 0, len: 0.5, gain: 0.35 }],
  // Two quick, even notes: news from GitHub about a pull request.
  pull: [
    { hz: 880, at: 0, len: 0.3, gain: 0.3 },
    { hz: 880, at: 0.16, len: 0.45, gain: 0.3 },
  ],
};

/** 16-bit mono PCM WAV for a list of notes. */
export function synth(notes: Note[]): Buffer {
  const total = Math.max(...notes.map((n) => n.at + n.len)) + 0.05;
  const count = Math.ceil(total * RATE);
  const mix = new Float64Array(count);
  for (const n of notes) {
    const start = Math.floor(n.at * RATE);
    const len = Math.floor(n.len * RATE);
    for (let i = 0; i < len && start + i < count; i++) {
      const t = i / RATE;
      const attack = Math.min(1, t / 0.006);
      const env = attack * Math.exp((-5 * t) / n.len);
      const w = 2 * Math.PI * n.hz * t;
      mix[start + i]! += n.gain * env * (Math.sin(w) + 0.25 * Math.sin(2 * w) + 0.1 * Math.sin(3 * w)) / 1.35;
    }
  }
  const data = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix[i]!)) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVE', 8);
  head.write('fmt ', 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

/** Writes the sounds into dir (rewritten on every start, so changes here take effect). */
export function writeSounds(dir: string): Record<Notice['kind'], string> {
  mkdirSync(dir, { recursive: true });
  const paths = {} as Record<Notice['kind'], string>;
  for (const [kind, notes] of Object.entries(SOUNDS) as [Notice['kind'], Note[]][]) {
    const path = join(dir, `${kind}.wav`);
    writeFileSync(path, synth(notes));
    paths[kind] = path;
  }
  return paths;
}

let warned = false;

/** Plays a sound file on this Mac with afplay. Failures are reported once and otherwise ignored. */
export function playFile(path: string): void {
  execFile('afplay', [path], { timeout: 10_000 }, (err) => {
    if (err && !warned) {
      warned = true;
      console.error('[atalaia] não consegui tocar o som (afplay):', err.message);
    }
  });
}

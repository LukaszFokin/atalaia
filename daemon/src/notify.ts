import { execFile } from 'node:child_process';
import type { Notice, Settings } from '../../shared/src/protocol.ts';

export type NotifyMode = 'auto' | 'off';
type Show = (n: Notice) => void;

/**
 * Delivers notices. Torre's own sound plays on this Mac for every notice. The visual part goes to
 * an open Torre page that can show system notifications (clicking one opens the session there);
 * with no such page, macOS shows it.
 */
export class Notifier {
  private pages = new Set<Show>();
  private readonly mode: NotifyMode;
  private readonly system: Show;
  private readonly sound: Show | undefined;
  private readonly prefs: (() => Settings) | undefined;

  constructor(mode: NotifyMode, opts: { system?: Show; sound?: Show; prefs?: () => Settings } = {}) {
    this.mode = mode;
    this.system = opts.system ?? showWithOsascript;
    this.sound = opts.sound;
    this.prefs = opts.prefs;
  }

  addPage(show: Show): void {
    this.pages.add(show);
  }

  removePage(show: Show): void {
    this.pages.delete(show);
  }

  notify(n: Notice): void {
    const p = this.prefs?.();
    // Notices you turned off in the settings: neither shown nor heard. A new version always is.
    const wanted = n.kind === 'update' || !p || p.notices[n.kind === 'stopped' ? 'done' : n.kind];
    if (!wanted) return;
    if (!p || p.sound) this.sound?.(n);
    if (this.pages.size) {
      for (const show of this.pages) show(n);
      return;
    }
    if (this.mode !== 'off') this.system(n);
  }
}

let warned = false;

function showWithOsascript(n: Notice): void {
  // Silent: Torre plays its own sound. Text goes in as arguments, never into the script, so nothing in it can run as AppleScript.
  execFile(
    'osascript',
    ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', n.title, n.body || ' '],
    { timeout: 5000 },
    (err) => {
      if (err && !warned) {
        warned = true;
        console.error('[atalaia] aviso do macOS falhou (osascript):', err.message);
      }
    },
  );
}

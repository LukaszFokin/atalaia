// Opening a session's folder, or one of its changed files at a line, in a code editor.
// The editors are found by looking at the apps installed on this Mac, not at the shell's PATH:
// the daemon runs under launchd, without your shell's PATH, and a command such as `cursor` may
// belong to another editor than its name says.

import { spawn } from 'node:child_process';
import { accessSync, constants, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { EditorInfo } from '../../shared/src/protocol.ts';

export interface Editor extends EditorInfo {
  /** The command line program inside the app. */
  cli: string;
  /** How it takes a file and a line: VS Code and its forks want -g, Zed and Sublime take file:line. */
  style: 'vscode' | 'plain';
}

/** Where to look for apps. TORRE_APPS (folders separated by ":") replaces the usual ones, for tests. */
export function appFolders(): string[] {
  const env = process.env.TORRE_APPS;
  if (env) return env.split(':').filter(Boolean);
  return ['/Applications', join(homedir(), 'Applications')];
}

function runnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The editor an app is, if it is one: VS Code and its forks (Cursor, Windsurf…), Zed, Sublime Text. */
export function editorIn(app: string): Editor | null {
  const name = basename(app).replace(/\.app$/, '');
  // VS Code and the editors made from it ship their command in the same place, under one name or more.
  const bin = join(app, 'Contents/Resources/app/bin');
  let names: string[] = [];
  try {
    names = readdirSync(bin);
  } catch {}
  const own = names.filter((n) => !n.includes('tunnel') && runnable(join(bin, n)));
  const pick = own.includes('code') ? 'code' : own[0];
  if (pick) return { name, app, cli: join(bin, pick), style: 'vscode' };
  for (const rel of ['Contents/MacOS/cli', 'Contents/SharedSupport/bin/subl']) {
    if (runnable(join(app, rel))) return { name, app, cli: join(app, rel), style: 'plain' };
  }
  return null;
}

/** The editors installed on this Mac, by name. */
export function findEditors(folders = appFolders()): Editor[] {
  const found = new Map<string, Editor>();
  for (const dir of folders) {
    let apps: string[] = [];
    try {
      apps = readdirSync(dir).filter((n) => n.endsWith('.app'));
    } catch {}
    for (const a of apps) {
      const e = editorIn(join(dir, a));
      if (e && !found.has(e.app)) found.set(e.app, e);
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The editor chosen in Configurações, or the first one installed when none was chosen (or it is gone). */
export function chooseEditor(editors: Editor[], chosen: string): Editor | null {
  return editors.find((e) => e.app === chosen) ?? editors[0] ?? null;
}

/** The arguments that open a folder, and in it a file at a line. */
export function editorArgs(editor: Editor, folder: string, file: string | null, line: number | null): string[] {
  if (!file) return [folder];
  const at = `${file}:${line ?? 1}`;
  return editor.style === 'vscode' ? [folder, '-g', at] : [folder, at];
}

/** Runs the editor's command, without waiting for it. TORRE_OPEN=off: only say what would run (tests). */
export function openInEditor(editor: Editor, args: string[], run = process.env.TORRE_OPEN !== 'off'): Promise<string[]> {
  if (!run) return Promise.resolve([editor.cli, ...args]);
  return new Promise((ok, fail) => {
    const child = spawn(editor.cli, args, { detached: true, stdio: 'ignore' });
    child.once('error', fail);
    child.once('spawn', () => {
      child.unref();
      ok([editor.cli, ...args]);
    });
  });
}

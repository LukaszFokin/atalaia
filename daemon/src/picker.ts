import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { m } from '../../shared/src/i18n/index.ts';

/** Picks a folder; null when you cancel. */
export type FolderPicker = (start: string | null) => Promise<string | null>;

/**
 * The Mac's own "choose folder" dialog, opened by the daemon (a page cannot learn a folder's
 * path from the browser's picker). The start folder goes in as an argument, never into the script.
 */
export const macFolderPicker: FolderPicker = async (start) => {
  const from = start && (await stat(start).catch(() => null))?.isDirectory() ? start : null;
  const script = [
    'on run argv',
    '  activate',
    '  if (count of argv) > 0 then',
    '    set p to choose folder with prompt "Escolha a pasta" default location (POSIX file (item 1 of argv))',
    '  else',
    '    set p to choose folder with prompt "Escolha a pasta"',
    '  end if',
    '  return POSIX path of p',
    'end run',
  ];
  const args = script.flatMap((line) => ['-e', line]).concat(from ? [from] : []);
  return new Promise((resolve, reject) => {
    execFile('osascript', args, { timeout: 10 * 60_000 }, (err, stdout, stderr) => {
      if (err) {
        // -128 is "User canceled".
        if (/-128/.test(String(stderr)) || /-128/.test(err.message)) return resolve(null);
        return reject(new Error(m.daemon.pickerFailed));
      }
      const path = stdout.trim();
      resolve(path.length > 1 ? path.replace(/\/$/, '') : path || null);
    });
  });
};

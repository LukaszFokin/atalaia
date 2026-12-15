// The daemon as a launchd agent: starts when you log in to the Mac and comes back if it stops.
//   node src/service.ts install    write ~/Library/LaunchAgents/local.atalaia.daemon.plist and start it
//   node src/service.ts uninstall  stop it and remove the file
//   node src/service.ts status     say whether it is installed and running
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LABEL = 'local.atalaia.daemon';

const daemonDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const plistPath = join(homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const torreHome = process.env.TORRE_HOME || join(homedir(), '.torre');
const domain = `gui/${userInfo().uid}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function xml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The agent's plist: this node, this checkout, and your PATH (launchd's own has no tmux). */
export function plist(opts: { node: string; daemonDir: string; path: string; logFile: string }): string {
  const env: Record<string, string> = { PATH: opts.path, LANG: process.env.LANG || 'pt_BR.UTF-8' };
  if (process.env.TORRE_HOME) env.TORRE_HOME = process.env.TORRE_HOME;
  if (process.env.TORRE_PORT) env.TORRE_PORT = process.env.TORRE_PORT;
  if (process.env.SHELL) env.SHELL = process.env.SHELL;
  const envXml = Object.entries(env)
    .map(([k, v]) => `      <key>${xml(k)}</key><string>${xml(v)}</string>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(opts.node)}</string>
    <string>${xml(join(opts.daemonDir, 'src', 'index.ts'))}</string>
  </array>
  <key>WorkingDirectory</key><string>${xml(opts.daemonDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${xml(opts.logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(opts.logFile)}</string>
</dict>
</plist>
`;
}

function launchctl(...args: string[]): { ok: boolean; out: string } {
  try {
    return { ok: true, out: execFileSync('launchctl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    return { ok: false, out: `${e.stdout ?? ''}${e.stderr ?? ''}` };
  }
}

function running(): boolean {
  const r = launchctl('print', `${domain}/${LABEL}`);
  return r.ok && /state = running/.test(r.out);
}

async function portBusy(): Promise<boolean> {
  const port = Number(process.env.TORRE_PORT) || 4477;
  const res = await fetch(`http://127.0.0.1:${port}/`).catch(() => null);
  return res !== null;
}

async function main(action: string | undefined): Promise<number> {
  switch (action) {
    case 'install': {
      const installed = launchctl('print', `${domain}/${LABEL}`).ok;
      if (!installed && (await portBusy())) {
        console.error('Já tem um Atalaia rodando nessa porta (provavelmente `npm start` num terminal). Pare ele (Ctrl-C) e tente de novo.');
        return 1;
      }
      mkdirSync(dirname(plistPath), { recursive: true });
      mkdirSync(torreHome, { recursive: true, mode: 0o700 });
      writeFileSync(plistPath, plist({ node: process.execPath, daemonDir, path: process.env.PATH || '/usr/bin:/bin', logFile: join(torreHome, 'daemon.log') }));
      if (installed) {
        launchctl('bootout', `${domain}/${LABEL}`);
        // bootout returns before launchd is done; bootstrapping too soon fails with an I/O error.
        for (let i = 0; i < 50 && launchctl('print', `${domain}/${LABEL}`).ok; i++) await sleep(100);
      }
      let r = launchctl('bootstrap', domain, plistPath);
      for (let i = 0; i < 5 && !r.ok; i++) {
        await sleep(500);
        r = launchctl('bootstrap', domain, plistPath);
      }
      if (!r.ok) {
        console.error(`launchctl recusou: ${r.out.trim()}`);
        return 1;
      }
      console.log(`Atalaia ligado: sobe sozinho quando você entra no Mac. Log em ${join(torreHome, 'daemon.log')}.`);
      return 0;
    }
    case 'uninstall': {
      launchctl('bootout', `${domain}/${LABEL}`);
      if (existsSync(plistPath)) rmSync(plistPath);
      console.log('Atalaia desligado e removido do início do Mac. As sessões no tmux continuam até você encerrar.');
      return 0;
    }
    case 'status': {
      const installed = existsSync(plistPath);
      console.log(installed ? (running() ? 'instalado e rodando' : 'instalado, parado') : 'não instalado');
      return 0;
    }
    default:
      console.error('Use: install | uninstall | status');
      return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv[2]);
}

// Brings this Mac to the latest release (or the one given: `npm run update -- v0.7.0`).
// Only tagged releases, never work in progress. Rebuilds the page, restarts the daemon service if
// it is installed, and rebuilds the app if it is installed. Sessions survive the daemon restart.
// --from-app: run by the app's "Atualizar" button, which shows each line this prints as a step and
// stderr on failure, and reopens itself when this is done (so this neither quits nor reopens it).
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const force = args.includes('--force');
const fromApp = args.includes('--from-app');
const wanted = args.find((a) => /^v\d+\.\d+\.\d+$/.test(a));
// From the app, a command's own output stays out of the steps; what it says on stderr shows on failure.
const run = (cmd: string, a: string[]): void => void execFileSync(cmd, a, { stdio: fromApp ? ['ignore', 'ignore', 'inherit'] : 'inherit' });
const step = (text: string): void => console.log(text);
const git = (...a: string[]): string => execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

if (git('status', '--porcelain', '--untracked-files=no')) fail('Esta pasta tem mudanças locais. Guarde ou descarte (git stash) antes de atualizar.');
step('Buscando as versões no GitHub');
git('fetch', '--quiet', '--tags', '--prune', '--force', 'origin');
const tags = git('tag', '-l', 'v*', '--sort=-v:refname').split('\n').filter(Boolean);
const target = wanted ?? tags[0] ?? fail('Nenhuma release no GitHub ainda.');
if (!tags.includes(target)) fail(`Não existe a release ${target}.`);
let current = '';
try {
  current = git('describe', '--tags', '--exact-match', 'HEAD');
} catch {}
if (current === target && !force) {
  console.log(`Já está na ${target}.`);
  process.exit(0);
}

step(`Trocando ${current || 'esta cópia'} pela ${target}`);
git('-c', 'advice.detachedHead=false', 'checkout', '--quiet', target);
step('Instalando as dependências');
run('npm', ['ci', '--no-audit', '--no-fund']);
step('Montando a página');
run('npm', ['run', 'build']);

const plist = join(homedir(), 'Library', 'LaunchAgents', 'local.atalaia.daemon.plist');
if (existsSync(plist)) {
  step('Reiniciando o serviço (as sessões continuam rodando)');
  run('node', ['daemon/src/service.ts', 'install']);
}
else console.log('O daemon não está instalado como serviço; reinicie o `npm start` se estiver rodando.');

const app = join(homedir(), 'Applications', 'Atalaia.app');
if (existsSync(app)) {
  step('Compilando o app');
  run('sh', ['app/build.sh']);
  if (fromApp) {
    step(`Pronto: ${target}.`);
    process.exit(0);
  }
  let running = false;
  try {
    execFileSync('pgrep', ['-f', 'Atalaia.app/Contents/MacOS/Atalaia'], { stdio: 'ignore' });
    running = true;
  } catch {}
  if (running) {
    execFileSync('osascript', ['-e', 'quit app "Atalaia"'], { stdio: 'ignore' });
    setTimeout(() => run('open', [app]), 1500);
  }
}
console.log(`\nPronto: ${target}.`);

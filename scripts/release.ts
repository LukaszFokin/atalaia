// Publishes a new version: `npm run release -- patch|minor|major` (default: patch).
// Checks everything, bumps package.json, commits and pushes. GitHub then checks it again on a Mac and
// only then creates the tag vX.Y.Z and the release; other Macs get it with `npm run update`.
// What changed comes from CHANGELOG.md's "## Próxima versão" section, which becomes "## X.Y.Z — date":
// the app shows it when it offers the update, and the GitHub release uses it too.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const kind = process.argv[2] ?? 'patch';
if (!['patch', 'minor', 'major'].includes(kind)) {
  console.error('Use: npm run release -- patch | minor | major');
  process.exit(2);
}
const run = (cmd: string, args: string[], quiet = false): string =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit' }) ?? '';
const git = (...args: string[]): string => run('git', args, true).trim();
const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('Faça a release a partir do branch main.');
if (git('status', '--porcelain')) fail('Tem mudança sem commit. Faça commit (ou descarte) antes da release.');
git('fetch', '--quiet', 'origin', 'main');
if (git('rev-list', '--count', 'HEAD..origin/main') !== '0') fail('O main do GitHub tem commits que você não tem. Rode `git pull` antes.');

const NEXT = /^## Próxima versão[ \t]*$/m;
const changelog = readFileSync('CHANGELOG.md', 'utf8');
const next = NEXT.exec(changelog);
const nextBody = next ? changelog.slice(next.index + next[0].length).split(/^## /m)[0]!.trim() : '';
if (!nextBody) fail('Escreva o que mudou em CHANGELOG.md, numa seção "## Próxima versão" no topo. É o que os outros Macs veem antes de atualizar.');

console.log('Conferindo tipos, build e testes…');
run('npm', ['run', 'check']);
run('npm', ['run', 'build']);
run('npm', ['test']);

run('npm', ['version', kind, '--no-git-tag-version'], true);
// The page shows the version, so build again to have this Mac's copy show the new number.
run('npm', ['run', 'build'], true);
const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
const tag = `v${version}`;
const today = new Date().toLocaleDateString('sv-SE');
writeFileSync('CHANGELOG.md', changelog.replace(NEXT, `## ${version} — ${today}`));
git('commit', '--quiet', '-am', `Release ${tag}`);
run('git', ['push', 'origin', 'main']);
console.log(`\n${tag} enviada. O GitHub confere num Mac e, se passar, cria a tag e a release (uns 5 minutos).`);
console.log('Acompanhe em Actions › Release. Depois, nas outras máquinas: npm run update');

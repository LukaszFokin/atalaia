// `npm run open`: asks the running daemon for a one-time login link and opens it in the browser.
// Reads the token from ~/.torre/token (only you can read it); the token itself never leaves this program.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isLoginLink, localRequest, NotAtalaia } from './client.ts';

const home = process.env.TORRE_HOME || join(homedir(), '.torre');
const port = Number(process.env.TORRE_PORT) || 4477;
let token: string;
try {
  token = readFileSync(join(home, 'token'), 'utf8').trim();
} catch {
  console.error(`[atalaia] Não achei ${join(home, 'token')}. O daemon já rodou alguma vez? (npm start)`);
  process.exit(1);
}
const base = `http://127.0.0.1:${port}`;
try {
  const res = await localRequest(base, token, 'POST', '/api/login-link');
  if (!res.ok) throw new Error(`resposta ${res.status}`);
  const { url } = (await res.json()) as { url: unknown };
  if (!isLoginLink(url, base)) throw new NotAtalaia('O daemon devolveu algo que não é um link de login. Nada foi aberto.');
  if (process.argv.includes('--print')) console.log(url);
  else execFileSync('open', [url]);
} catch (err) {
  if (err instanceof NotAtalaia) console.error(`[atalaia] ${err.message}`);
  else console.error(`[atalaia] O daemon não respondeu em 127.0.0.1:${port} (${(err as Error).message}). Ele está rodando? (npm start)`);
  process.exit(1);
}

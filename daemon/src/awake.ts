import { spawn, type ChildProcess } from 'node:child_process';

export type Spawner = (cmd: string, args: string[]) => ChildProcess;

const run: Spawner = (cmd, args) => spawn(cmd, args, { stdio: 'ignore' });

/**
 * Mantém o Mac acordado enquanto o daemon roda, com o caffeinate do macOS.
 * -i: só impede o repouso por inatividade (a tela ainda apaga). -w: o caffeinate sai sozinho
 * se o daemon morrer sem desligá-lo, então nunca fica um processo órfão segurando o Mac.
 */
export class KeepAwake {
  private child: ChildProcess | null = null;
  private readonly spawner: Spawner;

  constructor(spawner: Spawner = run) {
    this.spawner = spawner;
  }

  get on(): boolean {
    return this.child !== null;
  }

  set(on: boolean): void {
    if (on === this.on) return;
    if (!on) return this.stop();
    const child = this.spawner('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)]);
    child.on('error', (err) => {
      console.error('[atalaia] caffeinate não abriu:', err.message);
      if (this.child === child) this.child = null;
    });
    // Se ele sair por conta própria (alguém o matou), a opção volta a ligar na próxima mudança.
    child.on('exit', () => {
      if (this.child === child) this.child = null;
    });
    this.child = child;
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    child?.kill();
  }
}

# Segurança

O daemon dá acesso a um shell na sua máquina. Esta página diz como o Atalaia se protege e quais riscos ficam.

## Proteções

- escuta só em `127.0.0.1`;
- recusa `Host` que não seja o dele (bloqueia DNS rebinding);
- o navegador entra por um link de uso único (código aleatório, vale 10 minutos, usado uma vez). O link vira um cookie de login aleatório (`HttpOnly`, `SameSite=Strict`, 30 dias), guardado no banco só como hash; "Sair deste navegador" apaga ele. O token fixo nunca vai para URL nem para o navegador;
- o token (`~/.torre/token`) só serve para programas locais (`npm run open`, o app) pedirem um link novo, e **nunca trafega**: o daemon primeiro prova que conhece o token (responde um número aleatório do cliente com HMAC), e só então o pedido vai assinado com um número de uso único que só o daemon rodando aceita, uma vez (some quando ele reinicia). Se outro programa ocupar a porta enquanto o daemon está fora do ar, ele não recebe nada que sirva; o app mostra "Outro programa está na porta do Atalaia" e o `npm run open` se recusa. Os dois só abrem links que sejam de login deste daemon. (`Authorization: Bearer <token>` continua aceito para scripts e testes.);
- o app só aceita mensagens da página do próprio daemon (mesmo esquema, host e porta, quadro principal); só a tela de inicialização, que é do próprio app, pode ligar o serviço ou abrir o log. Links externos abrem no navegador; `file:` e outros esquemas são ignorados;
- exige `Origin` própria em WebSocket e em qualquer requisição que muda algo (bloqueia outros sites); `X-Frame-Options: DENY` e CSP sem script inline;
- diff e mídia: só caminhos da lista de mudanças da sessão, sem seguir links simbólicos, tipos de mídia de uma lista fechada (sem SVG/HTML) e servidos com `CSP: sandbox`;
- árvore de arquivos do projeto: lê só dentro da pasta do projeto ou da sessão, uma pasta por vez e como texto. Caminhos com `..` ou absolutos são recusados, nenhum link simbólico é seguido no caminho, e `.git` e `.torre` (onde fica o token) nunca aparecem nem podem ser lidos;
- comandos externos (tmux, git, osascript, afplay) sempre com lista de argumentos, nunca por shell. O git que o Atalaia roda sozinho nas pastas das sessões vai com `core.fsmonitor` desligado e sem conversores de diff, para um repositório não conseguir executar programas por configuração;
- `~/.torre` fica com permissão só sua (`700`) a cada início, e o link de login não vai para o `daemon.log` do serviço.

## Risco conhecido

Aceito de propósito: navegadores não separam cookies por porta, então um outro servidor que você abrir em `127.0.0.1` (qualquer porta) recebe o cookie de login do Atalaia. Na prática são seus próprios servidores de desenvolvimento; a alternativa (um nome próprio como `atalaia.localhost`) não funciona igual em todos os navegadores e no app. "Sair deste navegador" invalida o cookie na hora.

## Revisões

Revisão de segurança feita em 15/12/2026 (daemon, página, app e dependências; `npm audit` sem vulnerabilidades).

## Trocar o token

Apague `~/.torre/token` e reinicie o daemon. Logins de navegador continuam valendo; para derrubar todos, apague também `~/.torre/torre.db` (perde o histórico) ou use "Sair deste navegador" em cada um.

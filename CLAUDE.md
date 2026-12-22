# Atalaia

Ferramenta local para Mac que acompanha e controla sessões de terminal (agentes de IA como o Claude Code, e shells). Antes se chamava Torre: o nome antigo ainda aparece em variáveis (`TORRE_*`), na pasta `~/.torre`, no socket tmux `torre` e nas opções `@torre_*`.

## Partes

- `daemon/`: Node 26, TypeScript rodando direto (type stripping, `erasableSyntaxOnly`, então sem parameter properties nem enums). Roda as sessões no tmux (`tmux -L torre`, modo de controle) e serve a página e a API em `127.0.0.1:4477`. Arquivos principais: `sessions.ts`, `gateway.ts`, `store.ts` (SQLite), `adapters.ts` (hooks e status line que o Claude recebe nas sessões do Atalaia).
- `web/`: React 19 + Vite + xterm.js. O daemon serve `web/dist`, então rode `npm run build` antes de testar a página.
- `shared/src/protocol.ts`: os tipos da API e das mensagens entre daemon e página.
- `app/`: o app nativo (`Atalaia.swift`, um WKWebView) e `build.sh`, que instala em `~/Applications/Atalaia.app`.
- `scripts/`: `release.ts` e `update.ts`.

## Comandos

```bash
npm run check   # tipos do daemon e da página
npm test        # testes do daemon (inclui e2e com tmux) e da página
npm run build   # gera web/dist
```

O e2e leva uns 45 s. Rode com timeout e, se travar, o motivo costuma ser uma sessão que um teste com falha deixou aberta.

Para conferir o Swift sem instalar o app: `swiftc -O -swift-version 5 -o <pasta temporária>/Atalaia app/Atalaia.swift`.

## Testar de verdade, sem mexer no Atalaia em uso

O Atalaia deste Mac está rodando, e esta sessão pode estar dentro dele. Nunca rode `tmux -L torre kill-server`, nunca pare o daemon da porta 4477 e nunca feche o app: isso derruba as sessões do usuário, talvez a sua. Pare só o que você subiu.

Daemon de teste isolado, numa pasta temporária `$T`:

```bash
cd daemon && TORRE_HOME=$T/home TORRE_PORT=4478 TORRE_TMUX_SOCKET=torre-x \
  TORRE_GH=off TORRE_NOTIFY=off TORRE_SOUND=off TORRE_OPEN=off node src/index.ts
```

- Login: `curl -s -H "Authorization: Bearer $(cat $T/home/token)" -X POST http://127.0.0.1:4478/api/login-link` devolve um link de uso único para abrir no navegador.
- Todo POST precisa de `Origin: http://127.0.0.1:4478`.
- `TORRE_GH` aceita o caminho de um `gh` falso, para testar pull requests.
- `CLAUDE_CONFIG_DIR=$T/cc` isola as conversas do Claude que a página Uso lê.
- Um "claude" falso para testar hooks: um script que roda `echo '{"hook_event_name":"Stop","session_id":"<uuid>"}' | node $T/home/claude-hook.mjs`.
- No fim: mate o processo da porta 4478, rode `tmux -L torre-x kill-server` e apague `$T`.

Mudou algo que se vê? Teste na página (navegador embutido) antes de dizer que terminou: abra a tela, clique, confira. Não devolva para o usuário testar.

## Release (só com o "pode publicar" do usuário, a cada vez)

1. Escreva o que mudou em `CHANGELOG.md`, na seção `## Próxima versão` no topo, em português e do ponto de vista de quem usa.
2. `npm run release -- patch` (ou `minor`). Ele confere tudo, sobe a versão, faz o commit e o push.
3. Espere os workflows Release e CI no GitHub (`gh run watch <id> --exit-status`). A tag e a release só aparecem se passarem.
4. Atualize este Mac: `npm run build`, `node daemon/src/service.ts install` (reinicia o daemon; as sessões continuam no tmux) e `sh app/build.sh`. Confira que as sessões continuam em `tmux -L torre list-sessions`.

## Jeito de trabalhar

- Fale com o usuário em português do Brasil.
- Textos da interface curtos e diretos, em `shared/src/i18n/`: escreva em `pt-BR.ts` e a tradução em `en.ts` (o `npm run check` acusa o que faltar). Nada de texto solto no código da página ou do daemon. No app, o texto vai em `tr("...")` e a tradução no dicionário `EN` do `Atalaia.swift`. Código, comentários, commits e PRs em inglês, em prosa normal.
- O design não pode parecer feito por IA: nada de gradiente, emoji decorativo ou visual genérico de template. Siga o que já existe em `web/src/styles.css` (variáveis de cor, temas claro e escuro).
- Commits pequenos, um por funcionalidade, com mensagem que explica o porquê. Faça push no `main` só quando os testes passarem.
- Funcionalidade nova ganha teste: unitário em `daemon/test/` e, quando passa pela API, um caso em `daemon/test/e2e.test.ts`.
- Funcionalidade que aparece para quem usa vai em `docs/recursos.md` (e nos Destaques do `README.md`, se for grande).
- Não leia nem mostre `~/.torre/token`. Não altere `~/.claude/settings.json` do usuário: o que o Atalaia dá ao Claude vai por `--settings` (veja `adapters.ts`).

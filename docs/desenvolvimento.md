# Desenvolvimento

Como rodar o Atalaia a partir do código, testar, publicar versões e o que ainda falta.

Por dentro alguns nomes antigos ficaram, de propósito, para não derrubar sessões abertas: a pasta `~/.torre`, o tmux `-L torre` e as variáveis `TORRE_*`.

## Rodar a partir do código

```bash
npm install
npm run build
npm start
```

O daemon mostra um link de login que vale uma vez, por 10 minutos. Depois de usado, o navegador fica logado por 30 dias e basta `http://127.0.0.1:4477`.

Para entrar de novo (outro navegador, login vencido, depois de "Sair deste navegador"):

```bash
npm run open
```

Isso pede ao daemon um link novo e abre no navegador. `npm run open -- --print` só mostra o link.

App (precisa das ferramentas de linha de comando do Xcode, `xcode-select --install`):

```bash
npm run app
```

Compila e instala `~/Applications/Atalaia.app` e abre. O app guarda o caminho desta pasta e do `node`; se mover a pasta, rode de novo. Ícones: `app/icon.png` (Dock e Finder, 1024×1024 com a margem do macOS) e `app/AtalaiaTemplate.png` / `@2x` (barra de menu, preto em fundo transparente; o macOS pinta conforme o tema). A página usa `web/public/favicon.png`.

Daemon como serviço do macOS (sobe quando você entra no Mac e volta se cair), em vez de `npm start` num terminal:

```bash
npm run service -- install
```

`npm run service -- install` só diz "ligado" depois que o daemon responde; se ele não subir, mostra o motivo, tirado do log. `npm run service -- status` diz se está rodando; `npm run service -- uninstall` tira. O log fica em `~/.torre/daemon.log`. O serviço roda o código desta pasta: depois de atualizar, `npm run service -- install` de novo reinicia. As sessões não caem quando o daemon reinicia.

Desenvolvimento com recarga da interface: `npm run dev` num terminal e `npm run dev:web` em outro, e use o link que o daemon mostra (porta 5173).

## Testes

```bash
npm test
npm run check
```

## Como o código está organizado

- `daemon/`: servidor Node. Fala com um tmux só dele (`tmux -L torre`) em control mode, guarda nada do conteúdo dos terminais em disco.
- `web/`: React + xterm.js.
- `shared/`: tipos das mensagens entre os dois.
- `app/`: o app do Mac em Swift (AppKit + WKWebView), um arquivo só. A janela mostra a mesma página do navegador; os menus chamam `window.atalaia.run(...)` na página.
- `daemon/src/service.ts`: instala o daemon no launchd (`~/Library/LaunchAgents/local.atalaia.daemon.plist`).

## Versões e atualizações

Cada versão é uma release no GitHub (tag `vX.Y.Z`). As outras máquinas só recebem releases, nunca o que está no meio do caminho no `main`.

- **Publicar** (na máquina onde você desenvolve, no `main`, sem mudança pendente): `npm run release` (correção), `npm run release -- minor` (novidade) ou `npm run release -- major`. Confere tipos, build e testes, aumenta a versão e envia o commit. O GitHub roda tudo de novo num Mac, compila o app e só então cria a tag e a release. Antes de publicar, escreva o que mudou no `CHANGELOG.md`, na seção "## Próxima versão" (sem ela a release não sai); o script troca o título pelo número e a data, e essas notas são as da release no GitHub e as que o app mostra antes de atualizar. Se algo falhar lá, não nasce tag, e nenhuma máquina recebe essa versão.
- **Atualizar** (nas outras máquinas): `npm run update`. Baixa a última release, reinstala dependências, refaz o build, reinicia o serviço do daemon (as sessões continuam vivas) e recompila e reabre o app, se estiverem instalados. Para voltar a uma versão: `npm run update -- v0.7.0`.
- **Aviso de versão nova**: o daemon olha as tags do GitHub (com `git fetch`, usando a sua chave, sem pedir senha) 20 segundos depois de subir e a cada 15 minutos. Havendo uma mais nova: chega uma notificação do Mac (uma vez por versão; clicar mostra as notas), o rodapé da barra lateral troca para "vX.Y.Z disponível" sem precisar recarregar a página, e o menu do ícone na barra de menus ganha "Atualizar para a vX.Y.Z…". No app, "Atualizar agora" faz o `npm run update` (no navegador, a página mostra o comando). Clicar na versão, ou Atalaia › Procurar atualizações…, procura na hora.
- A versão aparece no rodapé da barra lateral e em Atalaia › Sobre o Atalaia.

## CI

- A cada push no `main` e em pull request: tipos, build, testes e `npm audit` (falha com vulnerabilidade alta ou crítica), num runner Linux.
- A cada versão nova no `package.json` do `main`: tudo de novo num runner macOS, mais a compilação do app; só então a tag e a release são criadas.
- O Dependabot abre um pull request semanal com as correções e versões menores das dependências (o CI roda nele; se passar, é só aprovar) e mensal das actions. Versões principais (ex.: xterm 5 → 6) ele não propõe: mudam comportamento que o CI não vê, então são atualizadas à mão, olhando o app.

## Variáveis de ambiente

| Variável | Padrão | Para quê |
|---|---|---|
| `TORRE_PORT` | `4477` | porta do daemon |
| `TORRE_HOME` | `~/.torre` | token, config do tmux, banco, worktrees e listas de arquivos do início das sessões |
| `TORRE_TMUX_SOCKET` | `torre` | nome do servidor tmux |
| `TORRE_NOTIFY` | ligado | `off` desliga os avisos do macOS |
| `TORRE_GH` | `gh` | comando do GitHub CLI usado para os pull requests; `off` desliga |
| `TORRE_SOUND` | ligado | `off` desliga os sons do Atalaia |
| `ATALAIA_DEBUG` | desligado | `1` faz o app escrever o que carrega no stderr |

## Pendências

- **Tempo no estado** zera quando o daemon reinicia (o "não visto" e a linha do tempo não).
- **Sessões que terminaram antes de um reinício** somem da lista: o tmux só guarda as vivas. O histórico delas fica no banco, mas ainda não tem tela.
- **Pasta sem git**: "Alterado" não tem diff, só o conteúdo atual (não há cópia do antes). Pasta gigante (mais de 200 mil itens) é olhada em parte e a lista avisa que pode estar incompleta.
- **Branches de worktree** ficam no repositório depois de remover a worktree. Apague com `git branch -d` quando quiser.
- **Mídia em pasta sem git** mostra só o Agora (não há cópia do antes). SVG não abre como imagem (pode carregar script).
- **App sem assinatura da Apple** (assinado só localmente): roda neste Mac; para outro Mac precisaria de conta de desenvolvedor.
- **Ficou para depois:** adaptador próprio do Codex (o CLI não está instalado aqui; as perguntas do Codex na tela já são pegas pelos padrões de "Esperando você") e classificador com IA do estado das sessões (gastaria tokens a cada mudança e nenhum caso real pediu até agora).

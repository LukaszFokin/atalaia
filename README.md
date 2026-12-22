<div align="center">

<img src="docs/assets/logo.png" alt="" width="128" height="128">

# Atalaia

**Uma torre de controle para os seus terminais.**
Veja e comande, num lugar só, os agentes de IA, shells e comandos que rodam no seu Mac.

[![CI](https://github.com/LukaszFokin/atalaia/actions/workflows/ci.yml/badge.svg)](https://github.com/LukaszFokin/atalaia/actions/workflows/ci.yml) ![macOS 14.4+](https://img.shields.io/badge/macOS-14.4%2B-111?logo=apple&logoColor=white) ![Node 26+](https://img.shields.io/badge/Node-26%2B-111?logo=nodedotjs&logoColor=white) ![tmux](https://img.shields.io/badge/tmux-necess%C3%A1rio-111?logo=tmux&logoColor=white)

[Instalar](#instalar) · [Recursos](docs/recursos.md) · [Atalhos](#atalhos) · [Segurança](docs/seguranca.md) · [Desenvolvimento](docs/desenvolvimento.md) · [Novidades](CHANGELOG.md)

</div>

<br>

![Visão geral do Atalaia: abas no topo, sessões que precisam de você primeiro, com resposta rápida, e as demais agrupadas por projeto](docs/assets/overview.png)

## Por que

Com três ou quatro agentes trabalhando ao mesmo tempo, o difícil é saber qual deles está esperando você. O Atalaia roda cada sessão num tmux próprio e mostra o estado de todas numa tela só. Quando uma sessão pergunta algo, termina ou falha, você fica sabendo na hora e responde dali mesmo.

## Destaques

- **Precisa de você.** Sessões esperando resposta, que terminaram ou falharam sobem para o topo, com o que você pediu e o que o agente respondeu. As opções da pergunta viram botões, e dá para responder sem abrir o terminal, até pelo aviso do Mac.
- **Feito para o Claude Code.** O Atalaia sabe quando o Claude está trabalhando, quando pediu permissão e quando é sua vez. Mostra o contexto ocupado, os limites do plano, o que ele tem rodando em segundo plano, retoma a conversa de onde parou e continua sozinho quando o limite de uso renova.
- **Sessões que não caem.** Tudo mora num tmux só do Atalaia. Reiniciar o daemon, atualizar ou fechar o app não derruba nada.
- **Abas e projetos.** Sessões, arquivos e projetos abrem em abas. As sessões ficam agrupadas por projeto, com nome e cor, e você arrasta para reorganizar.
- **Arquivos do projeto.** O painel à direita mostra a árvore de pastas do projeto, com o que a sessão mudou marcado. Clique num arquivo para abrir numa aba, com cores de sintaxe, editar e salvar com ⌘S, ou troque para ver só as alterações.
- **Worktrees e pull requests.** Abra uma sessão isolada num branch novo ou a partir de um PR. O Atalaia acompanha os PRs que as sessões abriram, com review e CI.
- **Arquivos alterados e review.** Veja o que cada sessão mudou desde que começou, com diff, imagens lado a lado, áudio e vídeo. Comente nas linhas como num review do GitHub e mande tudo ao agente de uma vez, ou abra o arquivo no seu editor na linha certa.
- **Terminal de uso diário.** Tela dividida em até 4 painéis, busca, links clicáveis, fila de mensagens para o agente, prompts salvos (⌘P) e atalhos que você muda como quiser.
- **App nativo.** Janela própria, ícone na barra de menu com o número de pendências, avisos do macOS e atualização com um clique.
- **Em português ou inglês.** A página, os avisos e os menus do app seguem o idioma escolhido em Configurações, ou o do Mac.

![Dois terminais lado a lado na mesma aba, um servidor local e testes em watch, com a árvore do projeto à direita](docs/assets/terminals.png)

![Um arquivo aberto numa aba mostrando o que a sessão mudou, com a árvore do projeto marcando os arquivos alterados](docs/assets/files.png)

## Instalar

Você precisa de macOS 14.4 ou mais novo, [Homebrew](https://brew.sh) e acesso a este repositório.

```bash
brew install node tmux
xcode-select --install   # só para o app, se ainda não tiver

git clone git@github.com:LukaszFokin/atalaia.git ~/Documents/atalaia
cd ~/Documents/atalaia
npm run update                # última release, dependências e build
npm run service -- install    # o daemon sobe sozinho quando você entra no Mac
npm run app                   # instala e abre ~/Applications/Atalaia.app
```

Pronto: o app abre já logado. Sem o app, `npm run open` abre a página no navegador (`http://127.0.0.1:4477`).

### Atualizar

Quando sai uma versão nova, o rodapé da barra lateral avisa. No app, clique em **Atualizar agora**. No Terminal, `npm run update`. As sessões continuam rodando durante a atualização. As notas de cada versão estão no [CHANGELOG](CHANGELOG.md).

## Como usar

1. **Nova sessão** (⌘N) abre o lançador: escolha o programa (Claude Code, Codex, shell ou qualquer comando), a pasta e, se quiser, um projeto e uma worktree. A sessão abre numa aba.
2. A **Visão geral** (⌘0) mostra tudo. O que precisa de você fica no topo.
3. Responda pelos botões do card, ou abra a sessão para usar o terminal. No painel à direita ficam os arquivos do projeto, as alterações, a linha do tempo e a fila.
4. **Dispensar** tira do topo um aviso que não precisa de você.

## Atalhos

No app os atalhos usam ⌘. No navegador, onde o ⌘ é do próprio navegador, use ⌥. Todos podem ser trocados em Configurações.

| Atalho | O que faz |
|---|---|
| ⌘N | Nova sessão |
| ⌘T | Shell novo na pasta da sessão aberta |
| ⌘K | Buscar uma sessão |
| ⌘1 … ⌘9 | Ir para a sessão da barra lateral |
| ⌘0 | Visão geral |
| ⌘D / ⌘⇧D | Dividir lado a lado / em cima e embaixo |
| ⌘Enter | Maximizar o painel |
| ⌘W | Fechar o terminal (pergunta antes) ou a aba |
| ⌘⇧[ / ⌘⇧] | Aba anterior / próxima aba |
| ⌘E | Esconder o painel do projeto |
| ⌘F | Buscar no histórico do terminal |
| ⌘B | Esconder a barra lateral |
| ⌥↑ / ⌥↓ | Mover a sessão na lista |
| ⌘/ | Ver todos os atalhos |

## Como funciona

```
 App do Mac (WKWebView)  ─┐
                          ├──  daemon Node (127.0.0.1:4477)  ──  tmux -L torre  ──  suas sessões
 Navegador               ─┘         │
                                    └── hooks e status line do Claude Code, git, gh
```

- **`daemon/`**: Node + TypeScript. Controla o tmux em modo de controle, serve a página e a API e guarda o histórico em SQLite. O conteúdo dos terminais não é gravado em disco.
- **`web/`**: React + xterm.js.
- **`app/`**: o app do Mac em Swift (AppKit + WKWebView), um arquivo só.

O Atalaia só escuta em `127.0.0.1` e entra por link de uso único. Os detalhes estão em [Segurança](docs/seguranca.md).

## Documentação

- [Recursos](docs/recursos.md): tudo o que o Atalaia faz, em detalhe.
- [Segurança](docs/seguranca.md): como ele se protege e os riscos aceitos.
- [Desenvolvimento](docs/desenvolvimento.md): rodar do código, testes, releases, CI e variáveis de ambiente.
- [Novidades](CHANGELOG.md): o que mudou em cada versão.

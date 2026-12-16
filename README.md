# Atalaia

App de Mac (e página no navegador) para ver e controlar várias sessões de terminal (agentes de IA, shells, comandos) rodando na sua máquina.

Estado atual: **etapa 7** (app nativo).

Por dentro alguns nomes antigos ficaram, de propósito, para não derrubar sessões abertas: a pasta `~/.torre`, o tmux `-L torre` e as variáveis `TORRE_*`.

- Cria, lista e encerra sessões; terminal ao vivo no navegador; sessões sobrevivem quando o daemon reinicia (moram num tmux próprio).
- Visão geral com o estado de cada sessão: **Trabalhando** (saída chegando), **Parada** (quieta), **Esperando você** (o programa tocou o sino ou mandou notificação de terminal: OSC 9, 777 ou 99), **Pronta** e **Falhou**.
- "Precisa de você": sessões esperando você, e as que pararam depois de trabalhar, terminaram ou falharam sem você estar olhando. Se o aviso não precisa de você, **Dispensar** tira a sessão dali até ela avisar algo novo; uma pergunta lida da tela não volta enquanto continuar a mesma.
- Sons próprios do Atalaia (gerados por ele, em `~/.torre/sounds`): dois tons subindo pra "esperando você", dois descendo pra "falhou", um curto pra "terminou" ou "parou". Tocam no Mac com `afplay`.
- Sessões `claude` abertas pelo Atalaia rodam com `--settings ~/.torre/claude-settings.json`, que liga hooks do Claude Code (`UserPromptSubmit`, `Notification`, `Stop`) e o sino como reserva. O hook (`~/.torre/claude-hook.mjs`) grava o evento numa opção do painel no tmux e o daemon lê. Assim o Atalaia sabe quando o Claude começou, quando pediu permissão (**Esperando você**) e quando terminou de responder (**Sua vez**). Seu `~/.claude/settings.json` não muda.
- Perguntas na tela: menus (`Enter to select`, `Esc to cancel` na última linha) e confirmações (`[y/N]`, `(s/n)` na linha do cursor) contam como **Esperando você**, para qualquer programa.
- Resposta rápida na visão geral: as opções do menu viram botões (o Atalaia navega com as setas e confirma com Enter, uma tecla por vez); sem opções, uma caixa de texto envia a resposta e Enter. Se a pergunta mudou desde que a página carregou, o Atalaia recusa em vez de digitar na pergunta errada.
- Workspaces: grupos com nome, cor e pasta (ex.: "Fábrica", "Pagamentos"). A barra lateral e a visão geral agrupam as sessões por workspace, com a cor dele. Clicar no nome de um workspace mostra só as sessões dele; "Todas" volta. **⋯** ao lado do nome troca o nome e a cor (8 cores) ou apaga o workspace (as sessões ficam, só sai o grupo).
- Sessão de IA e terminal comum: Claude, Codex e outros agentes têm um ponto de estado com anel; terminal comum tem `›_` e não mostra estado (não "espera você" nem conta no número de pendências). Comando avulso (`npm run build`, por exemplo) tem ponto sem anel e avisa quando termina.
- Nomes: sem nome escolhido, a sessão usa o título da conversa do Claude (o mesmo que o Claude põe na aba do terminal e na lista de conversas), ou o nome do programa, ou o da pasta. Duplo clique na barra lateral, ou clique no nome no topo, renomeia (Enter salva, Esc cancela); apagar o nome volta ao automático. Ao lado do nome, o seletor de workspace move a sessão para outro workspace ou para nenhum.
- **Pull requests**: "Pull requests", no topo da barra lateral, junta os PRs abertos por você a partir dos branches em que as suas sessões estiveram, agrupados em Aguardando review, Mudanças pedidas, Aprovado e Rascunho. Cada um mostra o repositório, o branch, para quem a review foi pedida, os checks (verde passando, amarelo rodando, vermelho falhando) e a sessão que o abriu (clique abre a sessão; clique no título abre no GitHub). Os mesmos PRs aparecem embaixo da sessão na barra lateral, e o número ao lado de "Pull requests" conta os que esperam review. Como funciona: o Claude Code trabalha com `cd`, worktrees e conversas em segundo plano, então a pasta do terminal diz pouco. O Atalaia lê o arquivo de cada conversa do Claude que rodou na sessão (`~/.claude/projects/…/<id>.jsonl`, só o que foi acrescentado desde a última vez, e só três campos): os registros `pr-link`, que o Claude grava para cada PR que abre ou liga à conversa, e a pasta e o branch de cada passo. Os ids das conversas ficam numa opção da sessão no tmux, então sobrevivem a um reinício do daemon. Para sessões sem Claude, vale o branch da pasta do terminal. A cada 2 minutos, ou quando aparece um PR ou branch novo, roda `gh pr list --repo <dono/repo> --author @me --state open` em cada repositório envolvido; um PR fica com a sessão que o ligou, ou com a mais nova que esteve no branch dele. Usa o seu `gh` já logado (`brew install gh && gh auth login`); sem ele, a página diz o que fazer. Sem pedido de review obrigatório no repositório, o GitHub não diz nada, e o PR conta como aguardando review.
- Fila de mensagens: na sessão de um agente, o botão **Fila** guarda mensagens para mandar quando ele terminar de responder ("quando terminar, roda os testes"). Vai uma por vez, cada uma quando o turno anterior acaba; se o agente está livre, a primeira vai na hora. Dá para tirar uma da fila antes de ela ir, e cada envio fica na linha do tempo. A fila sobrevive a reinícios.
- Sessão a partir de um PR ou branch: no lançador, com "Isolar em worktree", aparecem os seus PRs abertos daquele repositório e os branches (os do origin também). Escolher um abre a worktree nesse branch, baixando do origin (ou do próprio PR, quando vem de um fork). Na página de Pull requests, "Sessão nova" faz o mesmo com o Claude já aberto lá. Se o branch já estiver aberto em outra pasta, a sessão começa nela.
- Avisos dos pull requests: quando um PR de uma sessão é aprovado, pedem mudanças nele ou o CI falha, chega um aviso (no app, com os botões "Abrir sessão" e "Ver no GitHub"), e fica marcado na linha do tempo da sessão. Dá para desligar em Configurações → Avisos.
- Uso: a página **Uso** soma os tokens que o Claude Code gastou nos últimos 30 dias, lidos das conversas dele neste Mac (`~/.claude/projects`), com um valor estimado pelo preço da API: hoje, 7 e 30 dias, um gráfico por dia e listas por sessão, workspace, modelo e pasta (as conversas fora do Atalaia também). Cada sessão do Claude mostra o seu valor no topo. No plano do Claude você não paga por token; o valor serve para ver o tamanho do trabalho. Se o Claude Code avisar que chegou no limite de uso, o aviso aparece ali.
- Links de arquivo: no terminal, caminhos de arquivos que existem viram links, como os endereços da web. Um clique abre o arquivo no app padrão do Mac e a pasta no Finder; programas e scripts só aparecem selecionados no Finder. Funciona com espaços e acentos no nome, com caminhos que quebram de linha e com nomes relativos à pasta da sessão.
- Plano e contexto: nos planos Pro e Max, a página **Uso** mostra quanto da janela de 5 horas e da semana você já usou e quando cada uma renova; a barra lateral mostra o resumo ao lado de "Uso". No Enterprise com cota em dólares por mês, o Claude não informa a cota: diga qual é em Configurações › Plano (valor e dia em que renova), e o Atalaia compara com o custo estimado das conversas deste Mac. Cada Mac tem o seu plano. No topo de cada sessão do Claude aparece quanto do contexto já está ocupado. Esses dados vêm da linha de status do Claude Code: nas sessões que o Atalaia abre, ela passa por um script do Atalaia (`~/.torre/claude-status.mjs`) que anota os números e roda a sua própria linha de status, que continua igual.
- Responder pelo aviso (no app): quando uma sessão pergunta algo com opções, o aviso do Mac traz as opções como botões; quando um agente termina de responder ou pergunta sem opções, o aviso tem **Responder**, para digitar a resposta ali mesmo. A resposta vai direto para a sessão, sem abrir a janela; se a pergunta já mudou, chega um aviso dizendo que não deu.
- Configurações: botão na barra lateral, ⌥, no navegador ou ⌘, no app (menu Atalaia → Configurações…). Tema (escuro, claro ou igual ao Mac), fonte, tamanho, espaço entre linhas, cursor e histórico do terminal, quais avisos aparecem e o som, manter o Mac acordado (desligado por padrão; ligado, o Atalaia roda o `caffeinate -i` enquanto está no ar, então o Mac não dorme por inatividade com agentes trabalhando, mas a tela ainda apaga), e os atalhos: clique num atalho e aperte a combinação nova (⌫ deixa sem atalho). Tudo fica no daemon (`~/.torre/settings.json`), então o app e os navegadores usam as mesmas configurações e mudam juntos; os menus do app mostram os seus atalhos.
- Retomar: quando o Claude de uma sessão termina (você saiu, ou ele fechou), aparece **Retomar** na sessão e na visão geral. Ele abre o Claude de novo na mesma sessão, com o mesmo comando, e na mesma conversa (`claude --resume <id>`), de onde parou: nome, workspace, lugar na lista e linha do tempo continuam. O Atalaia guarda o id da conversa da sessão (vindo do `claude agents` ou dos hooks) numa opção do tmux, então funciona também depois de reiniciar o daemon.
- Recuperar uma sessão removida: a visão geral lista em **Anteriores** as últimas que você removeu (com o nome que tinham), e o ⌘K acha todas elas abaixo das abertas. **Recuperar** (ou Enter no ⌘K) abre uma sessão nova na mesma pasta, com o mesmo comando, workspace e worktree; se tinha uma conversa do Claude, ela volta de onde parou (`claude --resume <id>`). Shells sem conversa e sessões cuja pasta sumiu não aparecem.
- Em execução: embaixo de uma sessão do Claude aparece o que ele tem rodando agora: subagentes (com o tipo, ex.: Explore, e se estão em segundo plano) e comandos que ele deixou em segundo plano (servidor, testes em watch…), cada um com há quanto tempo roda. Some sozinho quando termina. Vem dos arquivos do próprio Claude Code: a conversa (`~/.claude/projects/…/<id>.jsonl`, onde ele registra cada comando em segundo plano e o aviso de quando acaba) e `<id>/subagents/agent-*.meta.json`, marcado como terminado quando o subagente acaba. Só conta o que começou depois que aquele claude abriu: uma conversa retomada depois de um travamento não mostra o que já não roda.
- Ordem das sessões: arraste uma sessão na barra lateral para mudar de lugar (uma linha azul mostra onde vai cair); soltar em outro workspace, ou em "Sem workspace", muda o workspace dela. Com a sessão em foco, ⌥↑ e ⌥↓ fazem o mesmo pelo teclado. A ordem fica salva no daemon (vale no app, no navegador e no menu da barra de menus) e a visão geral segue a mesma ordem; sessões novas entram no fim.
- Barra lateral com largura ajustável: arraste a borda direita (de 200 a 560 px); duplo clique volta ao normal; com a borda em foco, ← e → mudam de 20 em 20. A largura fica salva.
- Conversas em segundo plano do Claude: quando você aperta ← numa conversa vazia (ou `/bg`) e começa outra, a anterior continua rodando. O Atalaia lê `claude agents --json` a cada 3 segundos e mostra essas conversas embaixo da sessão do Claude na mesma pasta, com o estado de cada uma (Trabalhando, Esperando, Pronta, Falhou).
- Lançador: programa (atalhos Claude Code, Codex, Shell), pasta (digitada, das recentes, ou pelo botão "Escolher…", que abre o seletor de pastas do Mac), workspace (ou um novo na hora), nome, primeira mensagem (Claude e Codex recebem como argumento) e resumo do que vai rodar.
- Modelo: com Claude Code ou Codex, escolha o modelo (atalhos Fable, Opus, Sonnet e Haiku para o Claude, ou qualquer nome no campo), que vai como `--model`. "Padrão do shell" não passa nada, e vale o que o agente já usa. "Tornar favorito" guarda o modelo de cada agente para as próximas sessões. Um `--model` escrito no comando vale mais. Retomar a conversa usa o mesmo modelo.
- Worktree: em pasta dentro de um repositório git, "Isolar em worktree" cria uma cópia de trabalho em `~/.torre/worktrees/`, num branch novo (`torre/<nome>-xxxx` ou o que você escrever), a partir do branch atual, e abre a sessão na mesma subpasta. Seu checkout não muda. Ao remover a sessão, você escolhe apagar ou manter a pasta; se tiver mudança não commitada, o git não deixa apagar e o Atalaia avisa onde ficou. O branch fica.
- Histórico em SQLite (`~/.torre/torre.db`, só seu usuário lê): sessões, workspaces, "não visto" (sobrevive a reinício) e a linha do tempo de cada sessão: iniciada, trabalhando, esperou você (com a pergunta), terminou de responder, você respondeu (com a opção), terminou (com o código). O conteúdo do terminal não é guardado.
- Arquivos alterados: botão "Arquivos" na sessão lista o que mudou desde que ela começou (Novo, Alterado, Removido, Renomeado, com +/− linhas ou tamanho), atualizando sozinho. Clicar mostra o diff por cima do terminal (Esc volta).
  - Em repositório git: compara com o commit do início da sessão, então o que o agente commitou também aparece. Arquivos que já estavam alterados antes de a sessão começar ficam num grupo à parte, a não ser que a sessão mexa neles de novo.
  - Em pasta sem git: no início o Atalaia guarda a lista de arquivos da pasta (`~/.torre/baselines/<sessão>.gz`, só nomes, apagada junto com a sessão) e depois compara com ela e com a data de modificação. Sem versão anterior, um arquivo alterado mostra o conteúdo atual em vez de diff. Mudanças feitas por outros programas na mesma pasta também aparecem.
  - Só arquivos da lista podem ser abertos por aí. Ignora `.git`, `node_modules`, `__pycache__`, `.venv`, `.DS_Store`.
  - Imagem, áudio e vídeo (png, jpg, gif, webp, mp3, wav, m4a, mp4, mov, webm…) abrem como mídia em vez de diff. Imagem alterada num repositório git aparece lado a lado, Antes e Agora. Vídeo e áudio dá pra pular para qualquer ponto.
- Terminal de uso diário:
  - **Shell na hora** (⌥T ou o botão "Shell"): abre na pasta onde a sessão aberta está agora (segue o `cd`), no mesmo workspace. O nome do shell acompanha a pasta, como aba de terminal. `exit` (ou Ctrl-D) fecha o shell e tira ele da lista; shell em worktree fica, pra você decidir o que fazer com a pasta.
  - **Tela dividida**: até 4 terminais. ⌥D divide o painel em foco lado a lado e ⌥⇧D em cima e embaixo, cada um com um shell novo na mesma pasta (botões ao lado de "Dividir" fazem o mesmo). ⇧ + clique numa sessão da barra lateral abre ela ao lado. ⌥[ e ⌥] trocam de painel; **⌃⌘ + setas** vão pro painel daquele lado. **⌘Enter** maximiza o painel em foco (os outros continuam abertos atrás, sem mudar de tamanho) e de novo volta à divisão; o botão ⤢ no topo do painel faz o mesmo. Dividir, fechar ou trocar de painel também volta à divisão. O ✕ no topo do painel tira ele da tela (a sessão continua rodando). Para reorganizar, arraste um painel pela barra de título: solto no meio de outro, os dois trocam de lugar; perto de uma borda, ele vai para aquele lado do outro (a área azul mostra onde). O painel com borda azul tem o teclado, e a barra de cima (Arquivos, Linha do tempo, Encerrar) é dele. A divisão fica salva.
  - **⌥W fecha o terminal, mas pergunta antes**: Enter encerra a sessão (finaliza o que roda nela; pasta de worktree fica), "Só tirar da tela" deixa ela rodando na barra lateral, Esc cancela.
  - **⌥1 a ⌥9** vão pras sessões da barra lateral, na ordem; ⌥0 volta pra visão geral; ⌥N abre o lançador. No lançador, **⌘Enter** inicia a sessão de qualquer campo, inclusive da primeira mensagem (onde Enter quebra a linha).
  - **⌘K busca uma sessão**: digite partes do nome, da pasta, do comando, do branch, do workspace ou do número do PR (sem ligar para maiúscula ou acento), inclusive entre as sessões removidas, em "Anteriores"; ↑↓ escolhem, Enter abre, ⇧Enter abre ao lado, Esc fecha.
  - **⇧⌘K** limpa a tela e o histórico do terminal (o Atalaia manda Ctrl-L pro programa e apaga o histórico no tmux). **⌘F** busca no histórico (Enter vai pros mais antigos, Shift-Enter pros mais novos, Esc fecha).
  - Copiar a seleção com ⌘C e colar com ⌘V.
  - Links abrem com um clique: endereços `http(s)://` no texto e os links que o programa marca (o Claude marca os dele). No app abrem no seu navegador.
  - **⇧Enter** manda uma quebra de linha (Ctrl-J), que o Claude Code entende como "nova linha" em vez de enviar.
  - **⌘B** (⌥B no navegador) esconde a barra lateral; fica uma faixa estreita com um ponto por sessão.
  - ⌥/ ou "Atalhos" mostra a lista. No navegador ⌘T, ⌘W e ⌘1–9 são do navegador e a página não consegue pegar, por isso lá os atalhos usam ⌥ (Option). No app eles usam ⌘ (e ⌥ continua valendo).
- **App Atalaia** (`~/Applications/Atalaia.app`): janela própria, já logada, com menus Sessão, Editar, Ir e Ver (⌘T shell novo, ⌘D dividir lado a lado, ⌘⇧D dividir em cima e embaixo, ⌘W fechar o terminal (pergunta antes), ⌘N lançador, ⌘1–9 sessões, ⌘0 visão geral, ⌘[ ⌘] e ⌃⌘ + setas painéis, ⌘Enter maximizar, ⌘K buscar sessão, ⇧⌘K limpar, ⌘F buscar, ⌘B barra lateral, ⌘/ atalhos, ⌘R recarregar). Fechar a janela não fecha o app: ele fica na barra de menu.
  - Ícone na barra de menu (a torre) com quantas sessões precisam de você; o menu lista as sessões por grupo e clicar numa abre ela na janela. O mesmo número aparece no ícone do Dock.
  - Avisos nativos do macOS em nome do Atalaia, com o ícone dele (clicar abre a sessão). Se os avisos do Atalaia estiverem desligados nos Ajustes do Mac, eles vêm pelo `osascript`, com o ícone do Editor de Scripts; o botão amarelo "Ligar avisos do Mac", no topo da visão geral, abre o lugar onde ligar.
  - Atualização: quando sai uma release nova, o rodapé da barra lateral mostra "vX.Y.Z disponível". Clicar mostra o que mudou (do `CHANGELOG.md`) e "Atualizar agora" roda o `npm run update` mostrando cada passo; no fim o app abre de novo sozinho. As sessões continuam rodando.
  - Se o daemon não estiver rodando, o app liga ele sozinho ao abrir: instala ou reinicia o serviço (abaixo), mostrando cada passo na tela (`node daemon/src/service.ts start`), e entra quando ele responde. Se der errado, a tela mostra o erro e o fim do `daemon.log` (por exemplo, "tmux não está instalado"), com "Tentar de novo" e "Abrir o log".
  - "Abrir ao entrar no Mac" no menu Atalaia.
- Avisos: quando algo acontece numa sessão que você não está vendo. Se a página tiver permissão de notificação ("Avisar pelo navegador"), o aviso vem por ela e clicar abre a sessão. Sem página com permissão, o macOS mostra o aviso (`osascript`).

## Requisitos

- macOS com Node 26 ou mais novo (`brew install node`)
- tmux (`brew install tmux`)
- Para o app: ferramentas de linha de comando do Xcode (`xcode-select --install`)

## Instalar em outro Mac

```bash
brew install node tmux
xcode-select --install   # se ainda não tiver; só para o app
git clone git@github.com:LukaszFokin/atalaia.git ~/Documents/atalaia
cd ~/Documents/atalaia
npm run update
npm run service -- install
npm run app
```

Sem o tmux o daemon não sobe (o app e o `service -- install` avisam). `npm run update` põe a pasta na última release, instala as dependências e faz o build. Depois disso, o daemon sobe sozinho quando você entra no Mac e o app fica em `~/Applications`.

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

## Rodar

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

## Como funciona

- `daemon/`: servidor Node. Fala com um tmux só dele (`tmux -L torre`) em control mode, guarda nada do conteúdo dos terminais em disco.
- `web/`: React + xterm.js.
- `shared/`: tipos das mensagens entre os dois.
- `app/`: o app do Mac em Swift (AppKit + WKWebView), um arquivo só. A janela mostra a mesma página do navegador; os menus chamam `window.atalaia.run(...)` na página.
- `daemon/src/service.ts`: instala o daemon no launchd (`~/Library/LaunchAgents/local.atalaia.daemon.plist`).

## Segurança

O daemon dá acesso a um shell na sua máquina, então:

- escuta só em `127.0.0.1`;
- recusa `Host` que não seja o dele (bloqueia DNS rebinding);
- o navegador entra por um link de uso único (código aleatório, vale 10 minutos, usado uma vez). O link vira um cookie de login aleatório (`HttpOnly`, `SameSite=Strict`, 30 dias), guardado no banco só como hash; "Sair deste navegador" apaga ele. O token fixo nunca vai para URL nem para o navegador;
- o token (`~/.torre/token`) só serve para programas locais (`npm run open`, o app) pedirem um link novo, e **nunca trafega**: o daemon primeiro prova que conhece o token (responde um número aleatório do cliente com HMAC), e só então o pedido vai assinado com um número de uso único que só o daemon rodando aceita, uma vez (some quando ele reinicia). Se outro programa ocupar a porta enquanto o daemon está fora do ar, ele não recebe nada que sirva; o app mostra "Outro programa está na porta do Atalaia" e o `npm run open` se recusa. Os dois só abrem links que sejam de login deste daemon. (`Authorization: Bearer <token>` continua aceito para scripts e testes.);
- o app só aceita mensagens da página do próprio daemon (mesmo esquema, host e porta, quadro principal); só a tela de inicialização, que é do próprio app, pode ligar o serviço ou abrir o log. Links externos abrem no navegador; `file:` e outros esquemas são ignorados;
- exige `Origin` própria em WebSocket e em qualquer requisição que muda algo (bloqueia outros sites); `X-Frame-Options: DENY` e CSP sem script inline;
- arquivos e mídia: só caminhos da lista de mudanças da sessão, sem seguir links simbólicos, tipos de mídia de uma lista fechada (sem SVG/HTML) e servidos com `CSP: sandbox`;
- comandos externos (tmux, git, osascript, afplay) sempre com lista de argumentos, nunca por shell. O git que o Atalaia roda sozinho nas pastas das sessões vai com `core.fsmonitor` desligado e sem conversores de diff, para um repositório não conseguir executar programas por configuração;
- `~/.torre` fica com permissão só sua (`700`) a cada início, e o link de login não vai para o `daemon.log` do serviço.

Risco conhecido e aceito: navegadores não separam cookies por porta, então um outro servidor que você abrir em `127.0.0.1` (qualquer porta) recebe o cookie de login do Atalaia. Na prática são seus próprios servidores de desenvolvimento; a alternativa (um nome próprio como `atalaia.localhost`) não funciona igual em todos os navegadores e no app. "Sair deste navegador" invalida o cookie na hora.

Revisão de segurança feita em 15/12/2026 (daemon, página, app e dependências; `npm audit` sem vulnerabilidades).

Para trocar o token: apague `~/.torre/token` e reinicie. Logins de navegador continuam valendo; para derrubar todos, apague também `~/.torre/torre.db` (perde o histórico) ou use "Sair deste navegador" em cada um.

## Pendências

- **Tempo no estado** zera quando o daemon reinicia (o "não visto" e a linha do tempo não).
- **Sessões que terminaram antes de um reinício** somem da lista: o tmux só guarda as vivas. O histórico delas fica no banco, mas ainda não tem tela.
- **Pasta sem git**: "Alterado" não tem diff, só o conteúdo atual (não há cópia do antes). Pasta gigante (mais de 200 mil itens) é olhada em parte e a lista avisa que pode estar incompleta.
- **Branches de worktree** ficam no repositório depois de remover a worktree. Apague com `git branch -d` quando quiser.
- **Mídia em pasta sem git** mostra só o Agora (não há cópia do antes). SVG não abre como imagem (pode carregar script).
- **App sem assinatura da Apple** (assinado só localmente): roda neste Mac; para outro Mac precisaria de conta de desenvolvedor.
- **Ficou para depois:** adaptador próprio do Codex (o CLI não está instalado aqui; as perguntas do Codex na tela já são pegas pelos padrões de "Esperando você") e classificador com IA do estado das sessões (gastaria tokens a cada mudança e nenhum caso real pediu até agora).

## Variáveis

| Variável | Padrão | Para quê |
|---|---|---|
| `TORRE_PORT` | `4477` | porta do daemon |
| `TORRE_HOME` | `~/.torre` | token, config do tmux, banco, worktrees e listas de arquivos do início das sessões |
| `TORRE_TMUX_SOCKET` | `torre` | nome do servidor tmux |
| `TORRE_NOTIFY` | ligado | `off` desliga os avisos do macOS |
| `TORRE_GH` | `gh` | comando do GitHub CLI usado para os pull requests; `off` desliga |
| `TORRE_SOUND` | ligado | `off` desliga os sons do Atalaia |
| `ATALAIA_DEBUG` | desligado | `1` faz o app escrever o que carrega no stderr |

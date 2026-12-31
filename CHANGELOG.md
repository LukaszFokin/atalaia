# Novidades do Atalaia

O que muda em cada versão. O app mostra a parte nova antes de atualizar.
Para a próxima release, escreva embaixo de "Próxima versão"; o `npm run release` põe o número e a data.

## 0.16.6 — 2026-12-31

- **Atalaia muito mais leve**: o daemon chegava a ocupar 8 GB de memória ao ler o uso do Claude, e o Mac ia para o swap. Agora fica em torno de 100 a 200 MB. A tela Uso mostra os mesmos números de antes.

## 0.16.5 — 2026-12-30

- **Sair do ⌘Enter também fica no fim da conversa**: voltar à divisão não pula mais para o começo, no Antigravity e em outros agentes que redesenham a conversa inteira. Se você rolar para cima, o terminal não puxa de volta.

## 0.16.4 — 2026-12-30

- **⌘Enter não pula mais para o começo da conversa**: ao maximizar um painel com o Claude (ou voltar à divisão), o terminal continua no fim, onde você estava.

## 0.16.3 — 2026-12-29

- **Tela dividida sem limite**: uma aba aceita quantos terminais você quiser, não mais só 4. Vale para dividir, para arrastar uma sessão da barra lateral e para juntar duas abas.

## 0.16.2 — 2026-12-23

- **Atalaia em inglês**: em Ajustes, escolha entre português e inglês. A página, os avisos do daemon, a linha do tempo, os menus do app e as notificações seguem o idioma escolhido.
- **Fim da sessão sempre na linha do tempo**: quando uma sessão termina, isso aparece na linha do tempo na hora.
- **Menos trabalho em segundo plano**: o Atalaia só investiga o processo do terminal quando ele pode esconder um agente.

## 0.16.1 — 2026-12-21

- **Sessões voltam depois de reiniciar o Mac**: as que estavam abertas reabrem sozinhas quando o Atalaia sobe, com o mesmo nome, projeto e lugar na lista. As do Claude voltam na conversa em que estavam; as que já tinham terminado vão para Anteriores.

## 0.16.0 — 2026-12-18

- **Contexto, custo e plano à vista**: uma linha embaixo dos terminais mostra quanto do contexto do Claude está ocupado, o custo estimado da sessão e o uso do plano. Na tela dividida, cada terminal tem a sua barrinha de contexto. Quando o Claude bate o limite, a linha vira o aviso com o botão para continuar.
- **⌘[ volta e ⌘] avança** para onde você estava: aba e terminal. Trocar de painel passa para ⌥⌘[ e ⌥⌘].
- **Antigravity parado não aparece mais como trabalhando.**

## 0.15.0 — 2026-12-17

- **Arquivos com cores e edição**: o arquivo aberto numa aba ganha cores pela linguagem e pode ser editado ali. ⌘S salva; se um agente mudou o arquivo enquanto você editava, o Atalaia avisa em vez de sobrescrever.

## 0.14.0 — 2026-12-17

- **Terminais divididos por igual, com divisor de arrastar**: três lado a lado ficam com um terço cada. Arraste a linha entre dois terminais para mudar o tamanho; duplo clique volta ao igual.
- **O terminal em uso se destaca**: na tela dividida, os outros ficam esmaecidos.
- **⌃⌘ + setas sem bipe** no app ao trocar de terminal.
- **Logos dos agentes**: sessões do Claude, Codex, Antigravity e Gemini mostram o logo de cada um, com o estado num pontinho no canto.
- **Antigravity**: o `agy` (Antigravity CLI) é reconhecido como agente e tem atalho no lançador.

## 0.13.0 — 2026-12-17

- **Juntar abas numa tela só**: arraste uma aba de sessão até o terminal de outra (segurar sobre a aba de destino abre ela). Perto de uma borda, os terminais entram daquele lado, até 4 na tela.
- **Reordenar abas mais fácil**: arrastar uma aba mostra uma linha azul onde ela vai cair, e o arraste pega também em cima do nome da aba.

## 0.12.0 — 2026-12-17

- **"Escolher…" abre na hora**: no app, o painel de pastas aparece sobre a janela, sem esperar. O campo Pasta também sugere as subpastas enquanto você digita, e Tab completa como no shell.
- **Arraste uma sessão da barra lateral para um terminal**: perto de uma borda, ela abre ao lado, dividindo a tela; no meio, toma o lugar dele. Solta sobre outra página, a sessão abre.
- **Agente rodando num terminal comum vira sessão de agente** também quando foi instalado pelo npm (Codex, Gemini, Claude pelo npx). Antes só o `claude` instalado direto era reconhecido.
- **Projeto novo sem criar sessão**: o + ao lado de "Projetos", na barra lateral, pede só a pasta e o nome.
- **Clique direito numa sessão da barra lateral** move ela para outro projeto.
- **Atalhos novos**: ⌘\\ esconde e mostra a barra lateral (⌘B continua); ⌘⇧N começa uma sessão na hora, com o último programa escolhido no lançador; no app, ⌘⇧+ e ⌘⇧- mudam o zoom de tudo e ⌘⇧0 volta a 100%.
- A última linha do terminal não fica mais cortada embaixo da janela quando a fonte demora a carregar.
- **Tema escuro mais fosco**: fundo grafite em vez de quase preto, texto menos branco e cores menos saturadas. O terminal ganhou uma paleta própria, mais suave, no lugar do branco puro e do vermelho e verde fortes. O tema claro não muda.

## 0.11.0 — 2026-12-17

- **Interface nova, com abas**: sessões, arquivos, projetos, a visão geral, Pull requests, Uso e o lançador abrem em abas no topo. Dividir a tela (⌘D) mantém o shell novo na mesma aba. Arraste as abas para mudar de lugar, feche com o ✕ ou o clique do meio, e renomeie uma sessão com duplo clique na aba. ⌘⇧[ e ⌘⇧] trocam de aba; ⌘W fecha a aba quando ela não é de terminal. As sessões que estavam na tela viram uma aba.
- **Mais espaço para o terminal**: o topo virou uma linha só, com as abas e ícones pequenos (dividir, abrir no editor e **⋯**). Estado, programa, contexto, pasta, renomear, mudar de projeto e encerrar ficam no **⋯**. Os terminais vão até a borda.
- **Workspaces agora se chamam projetos**: clicar no nome de um projeto, na barra lateral, abre ele numa aba com as sessões dele, e o **+** ao lado abre o lançador já nesse projeto. Nada muda nos seus projetos.
- **Arquivos do projeto**: o painel à direita mostra a árvore de pastas do projeto, com o que a sessão mudou marcado (A, M, D). Clique num arquivo para ler numa aba e troque entre **Arquivo** e **Alterações**. O mesmo painel tem as alterações, a linha do tempo e a Fila. ⌘E esconde e mostra o painel.
- Com a barra lateral escondida (⌘B), a faixa estreita ganhou ícones e um botão para Uso.

## 0.10.1 — 2026-12-17

- Na visão geral, clicar em qualquer parte da linha de uma sessão, ou do cartão em "Precisa de você", abre a sessão. Antes só o botão Abrir fazia isso. Os botões e a caixa de resposta continuam fazendo o que já faziam.

## 0.10.0 — 2026-12-16

- **⌘K mostra quem precisa de você**: as sessões esperando você, que terminaram ou falharam aparecem com o aviso colorido e há quanto tempo. Com a busca vazia, elas vêm primeiro, então ⌘K e Enter levam direto à mais urgente.
- **Abrir no editor**: o botão Editor, na sessão, abre a pasta dela no seu editor de código. No diff, Abrir no editor vai direto à primeira mudança, e clicar no número de uma linha abre nela. Escolha o editor em Configurações › Mac (VS Code, Cursor, Zed, Sublime Text e outros que estiverem instalados).
- **Enquanto você estava fora**: o card de uma sessão do Claude em "Precisa de você" mostra o que você pediu e o que ele respondeu, quantos arquivos alterou e os PRs dela, para decidir sem abrir o terminal.
- **Review das mudanças**: no diff de uma sessão de agente, clique no + de uma linha para comentar (⇧ clique estende o trecho). Os comentários ficam pendentes, como num review do GitHub, e **Enviar review** manda todos ao agente numa mensagem só, com o arquivo, a linha e um comentário geral. Se ele estiver ocupado, a mensagem espera na Fila.
- **Prompts salvos**: guarde as mensagens que você manda sempre em Configurações › Prompts. ⌘P (⌥P no navegador) mostra a lista na sessão: Enter insere no terminal para você ajustar, ⇧Enter põe na Fila. Na Fila eles viram botões.
- **Continuar depois do limite**: quando o Claude para no limite de uso, a sessão mostra quando ele renova, e um minuto depois o Atalaia manda "continue" sozinho. "Não continuar" cancela naquela sessão; em Configurações › Plano dá para desligar.
- A linha do tempo mostrava duas vezes o texto de alguns acontecimentos (PR aprovado, conversa retomada, limite de uso).

## 0.9.7 — 2026-12-16

- **⌘K busca uma sessão**: digite partes do nome, da pasta, do comando, do branch, do workspace ou do número do PR, sem ligar para maiúscula ou acento. ↑↓ escolhem, Enter abre, ⇧Enter abre ao lado.
- Limpar a tela e o histórico do terminal passa de ⌘K para **⇧⌘K**. Se você tinha trocado esse atalho, o seu continua valendo.
- **⌘Enter em Nova sessão** inicia a sessão de qualquer campo, inclusive da primeira mensagem, onde Enter quebra a linha.
- **Recuperar uma sessão removida**: a visão geral mostra em **Anteriores** as últimas sessões que você removeu, e o ⌘K acha todas elas. Recuperar abre de novo na mesma pasta, com o mesmo comando e workspace, e a conversa do Claude volta de onde parou.

## 0.9.6 — 2026-12-16

- Escolha o modelo em **Nova sessão**: com Claude Code ou Codex aparece o campo Modelo (Fable, Opus, Sonnet, Haiku ou qualquer nome). "Padrão do shell" usa o que o agente já usa. **Tornar favorito** guarda o modelo de cada agente, e ele já vem escolhido nas próximas sessões. Retomar a conversa mantém o mesmo modelo.
- Tirar uma sessão de um workspace arrastando: agora dá para soltar em qualquer lugar do espaço vazio da barra lateral, abaixo das listas. Antes só valia soltar em cima da lista "Sem workspace".

## 0.9.5 — 2026-12-16

- Botão **Dispensar** nos cards de "Precisa de você": tira a sessão dali quando o aviso não precisa de você, até ela avisar algo novo.
- Quando o Claude terminava de responder, a sessão às vezes aparecia como "Esperando você" (como se tivesse perguntado algo) em vez de "Sua vez".

## 0.9.4 — 2026-12-16

- Edição de texto como no resto do Mac: ⌘⌫ apaga a linha digitada, ⌥⌫ a palavra anterior, ⌘← ⌘→ vão ao começo e ao fim da linha e ⌥← ⌥→ pulam palavras (fn⌘⌫ e fn⌥⌫ apagam para a frente).
- Atualizar pelo app: a tela com os passos fica aberta até o fim, e o app fecha e abre uma vez só. Antes ela sumia logo no começo, e o app parecia fechar, abrir e fechar de novo.
- Os botões da janela de atualização voltaram ao normal: "Atualizar agora" estava com o texto cinza sobre o azul e os dois botões estavam pequenos.

## 0.9.3 — 2026-12-16

- Ícones de prompt e ferramentas (pasta, branch, linguagem: os das Nerd Fonts) aparecem no terminal quando há uma Nerd Font instalada no Mac, como a MesloLGS NF, mesmo com outra fonte escolhida. A MesloLGS NF também entrou na lista de fontes.

## 0.9.2 — 2026-12-16

- Caminhos de arquivo no terminal viram links: clique para abrir no app do Mac (pastas no Finder; programas e scripts só aparecem selecionados no Finder, não rodam). Vale para caminhos com espaço e acento, mesmo quando quebram de linha, e para nomes relativos à pasta da sessão (src/app.ts, narracao.wav).
- Uma sessão recém-criada podia sumir da lista por um instante, se a checagem do tmux acontecesse no mesmo momento.

## 0.9.1 — 2026-12-16

- Plano e contexto: limites de 5 horas e da semana com a hora em que renovam (Pro e Max), cota mensal do Enterprise em Configurações › Plano, resumo na barra lateral e o contexto ocupado no topo de cada sessão do Claude. Sua linha de status do Claude continua a mesma.

## 0.9.0 — 2026-12-15

- Ícone do app maior: ocupa o quadrado inteiro no Dock e no ⌘Tab, sem a moldura cinza que o macOS punha em volta.
- Fila de mensagens: "quando terminar, manda isso". Cada mensagem vai ao agente quando ele termina de responder, uma por vez.
- Sessão nova a partir de um PR ou branch: o lançador mostra seus PRs abertos e os branches do repositório; "Sessão nova" na página de PRs abre o Claude numa worktree do branch.
- Avisos dos pull requests: aprovado, pediram mudanças ou o CI falhou, com "Abrir sessão" e "Ver no GitHub" no aviso do app.
- Uso: página com os tokens e o custo estimado (preço da API) das conversas do Claude nos últimos 30 dias, por dia, sessão, workspace, modelo e pasta; cada sessão mostra o seu no topo.
- Responder pelo aviso do Mac (no app): as opções da pergunta viram botões no aviso, e quando o agente espera você dá para digitar a resposta ali mesmo, sem abrir a janela.
- Configurações: tema claro, escuro ou igual ao Mac; fonte, tamanho e cursor do terminal; quais avisos aparecem e o som; e atalhos que você muda como quiser. Valem no app e no navegador ao mesmo tempo.
- Retomar: uma sessão em que o Claude terminou ganha o botão Retomar, que abre o Claude de novo ali mesmo, na mesma conversa (claude --resume), com o mesmo comando.

## 0.8.4 — 2026-12-15

- Em execução: embaixo de cada sessão do Claude, na barra lateral, aparecem os subagentes e os comandos em segundo plano que ele tem rodando agora, com o tipo do agente ou o comando e há quanto tempo; somem quando terminam.
- Arrastar para organizar: na barra lateral, arraste uma sessão para mudar a ordem ou o workspace dela (⌥↑ e ⌥↓ fazem o mesmo pelo teclado); a ordem fica salva e a visão geral segue igual. Na tela dividida, arraste um terminal pela barra de título: no meio de outro, trocam de lugar; perto de uma borda, vai para aquele lado.

## 0.8.3 — 2026-12-15

- Versão nova: o Atalaia agora procura a cada 15 minutos (antes, a cada 6 horas) e avisa de três jeitos: uma notificação do Mac, uma vez por versão (clicar mostra o que mudou); o rodapé da barra lateral, que muda sozinho, sem recarregar; e o menu do ícone na barra de menus, com "Atualizar para a vX.Y.Z…". No menu Atalaia, "Procurar atualizações…" procura na hora.
- Pull requests: um mesmo repositório escrito com maiúsculas diferentes não é mais consultado duas vezes, e um PR não aparece em dobro.

## 0.8.2 — 2026-12-15

- Pull requests: agora aparecem os PRs que o Claude da sessão abriu, mesmo trabalhando em outra pasta, numa worktree ou numa conversa em segundo plano. O Atalaia lê os links que o próprio Claude Code registra na conversa, e eles continuam ligados à sessão depois de um reinício.

## 0.8.1 — 2026-12-15

- **Pull requests**: uma página junta os PRs abertos pelas suas sessões, separados em aguardando review, mudanças pedidas, aprovados e rascunhos, com os checks e a sessão de onde cada um veio. Eles também aparecem embaixo da sessão na barra lateral. Usa o seu `gh`.
- A barra lateral muda de largura: arraste a borda; duplo clique volta ao normal.
- Menu da barra de cima: terminal comum aparece como "Terminal", sem estado, e não conta como pendência.

## 0.8.0 — 2026-12-15

### Barra lateral
- Sessões agrupadas por workspace, cada um com a sua cor. **⋯** no workspace troca o nome e a cor.
- Sessão de IA (Claude, Codex…) e terminal comum agora têm marcas diferentes. Terminal comum não mostra estado.
- Duplo clique numa sessão renomeia ali mesmo. Sem nome, ela usa o título da conversa do Claude.
- Conversas que você mandou para o fundo no Claude (← numa conversa vazia) aparecem embaixo da sessão, com o estado de cada uma.
- **⌘B** esconde e mostra a barra lateral; escondida, fica uma faixa com as sessões.

### Visão geral
- Sessões agrupadas por workspace, com a cor de cada um.

### Terminal
- Links abrem com um clique, inclusive os que o Claude mostra.
- **⇧Enter** pula linha no Claude em vez de mandar a mensagem.

### App
- Avisa quando sai versão nova, mostra o que mudou e atualiza com um clique. Depois abre de novo sozinho.
- Os avisos do Mac saem com o ícone do Atalaia. Se estiverem desligados nos Ajustes, um botão mostra onde ligar.

## 0.7.2 — 2026-12-14
- O app liga o serviço sozinho quando abre e mostra cada passo. Se der erro, mostra o erro.
- Aviso claro quando falta o tmux.

## 0.7.1 — 2026-12-14
- A página mostra a versão certa depois de uma release.

## 0.7.0 — 2026-12-13
- Releases conferidas num Mac antes de sair; `npm run update` só pega versões conferidas.

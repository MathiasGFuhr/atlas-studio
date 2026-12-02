# Atlas Studio — Visual Renaissance · Etapa 3: Shell, navegação e Home

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Worktree `C:\Projetos\AtlasStudio-wt-renaissance`
Base: `integ/beta-unified` @ `6585cf6` + Etapas 1–2. **Primeira etapa que muda telas do produto.**

## 1. O que mudou (e qual problema da Etapa 1 resolve)

| # | Mudança | Arquivos | Problema |
|---|---|---|---|
| 1 | **"Nova produção" no menu Novo**, em primeiro e destacada (ícone dourado + "Clipe com IA a partir de uma música"). Abre o assistente sobre o Hub via `#/musica/clipe-ia?nova=1`; Esc fecha e limpa a URL. | `shared/createMenu.ts` (+ teste), `shared/workspaceCapabilities.ts` (+ teste), `components/NewMenuButton.tsx`, `pages/AiStudioPage.tsx` | N1 |
| 2 | **Menu de conta** no avatar: nome e função, Configurações, "Rever o tour do Atlas", "Sair da conta…" com confirmação (`AtlasDialog`). Antes o avatar pulava direto para Configurações. | `components/AccountMenu.tsx` (novo), `components/TopBar.tsx` | N3 |
| 3 | Barra superior: ordem ferramentas → **Novo** → conta. Sem canal, o centro mostra um convite discreto ("Adicionar o canal do artista") em vez do botão "Criar canal". | `components/TopBar.tsx`, `components/HeaderChannelSwitcher.tsx` | N6 |
| 4 | **Lateral com hierarquia**: "Produzir" (Início + **Clipe com IA** com luz dourada), "Estúdio" (Editor, Cortes, Lipsync, Flow, Prompts, Capas, Shorts, Ideias), "Operação". Sem a seta em cada item. | `components/AppSidebar.tsx` | N2 |
| 5 | **Logotipo legível**: marca + "Atlas" em Instrument Serif + "STUDIO" em kicker dourado; sai o lockup com "Central de Produção Musical" em ~6 px. | `components/AppSidebar.tsx` | I6 |
| 6 | **Fundo Atlas Noir na lateral** (noite + feixe dourado baixo + filete dourado à direita) no lugar da foto de estúdio que tirava o contraste de "Canais/Configurações". | `components/AppSidebar.tsx` | I3 |
| 7 | **1366×768 cabe**: itens de 40 px (antes 48); em janelas com até 860 px de altura, itens de 36 px, primeira seção sem rótulo e rodapé em uma linha (Configurações + ícone da IA). Toda a navegação fica visível sem rolar. | `components/AppSidebar.tsx` | R2 |
| 8 | **Rodapé sem engenharia**: a faixa "Atualização · Verificar" do cartão da IA só aparece quando há algo a fazer (nova versão, baixando, pronta, falha, verificando). A verificação manual segue em Configurações. | `components/AtlasAiStatusCard.tsx` | U4 |
| 9 | **Escala em telas grandes**: `webContents.setZoomFactor` pelo processo principal conforme a largura em DIP — 1,25× a partir de 2400, 1,5× a partir de 2880, 1,75× a partir de 3400. Um 4K com escala de 200 % (1920 DIP) continua 1×. A largura efetiva nunca fica abaixo de 1920 px CSS (testado). CSS `zoom` foi descartado: medido no Electron 37, ele multiplica `vh` (100vh → 1,75× a janela) e estouraria modais. | `shared/layoutScale.ts` (+ teste), `main/index.ts` | R1 |
| 10 | **Home com um único foco**: o "palco" (noite + luz dourada, saudação em serifada, "Toda música merece um filme.") com a produção em destaque — em andamento → precisa de você → pausada → rascunho — com status, progresso e "Abrir produção"; sem produção, convite "Sua primeira produção". Sai a imagem da estátua. A faixa de KPIs some quando está toda vazia (conta nova). Fusos horários vão para o fim da coluna direita. | `components/home/HomeStage.tsx` (novo), `lib/homeFeatured.ts` (+ 5 testes), `pages/HomePage.tsx` | H5, E5, U3, I3 |
| 11 | **Hub e workspace sem falso vazio**: falha na primeira leitura do Hub vira `AtlasErrorState` ("Não foi possível carregar as produções", mensagem limpa, "Tentar de novo", detalhes recolhidos) em vez de Hub zerado; falha num refresh continua como aviso. Carregando = esqueleto com frase. Workspace: erro com "Tentar de novo" + "Voltar", ou "Produção não encontrada" quando de fato não existe. | `pages/AiStudioPage.tsx` | E1, E3 |

Ver errata da Etapa 1 (seção 5.8 de `etapa-1/AUDITORIA_VISUAL.md`): E1 era mais grave do que o registrado; N5 foi descartado.

## 2. Ponto de merge com o trabalho do Codex

`pages/AiStudioPage.tsx` é o único arquivo desta etapa que o Codex também está editando (ele tem +164/−35 sem commit na `wt-unified`,
concentrados em polling e coalescência de eventos). Minhas mudanças ficaram em quatro blocos: imports; estado `loadError` + leitura de
`?nova=1` no topo do componente; os `catch` de `loadHub`/`loadRun`; e os blocos de renderização de Hub, carregando e "não encontrada".
Ao integrar, manter a lógica de polling dele e reaplicar esses quatro blocos. Os demais arquivos desta etapa não aparecem no trabalho
dele.

## 3. Capturas (depois)

**82 capturas** (42 combinações cena × resolução) em `docs/visual-renaissance/etapa-3/capturas/{hd,fhd,qhd,uhd}/` + `manifest.json`,
com a escala do app reproduzida (`capture.cjs --app-zoom`).
Comparar com as mesmas cenas em `etapa-1/capturas/` (antes).

| Cena | O que observar |
|---|---|
| `02-home-dashboard` (4 resoluções) | palco com produção em destaque; KPIs; relógios no fim; lateral nova |
| `03-menu-novo` · `13-novo-menu-nova-producao` | "Nova produção" primeiro → assistente abre direto |
| `03-menu-conta` | menu de conta |
| `03-sidebar-recolhida` · `03-tooltip-sidebar` | lateral recolhida com o logotipo novo |
| `10-hub-*` · `11-hub-vazio` · `11-hub-carregando` · `11-hub-erro` | Hub, esqueleto e erro com "Tentar de novo" |
| `12-nova-producao-1-musica` (4 resoluções) | assistente sob a escala nova |
| `20-ws-visao-geral` · `24-ws-storyboard` (4 resoluções) | workspace (interior ainda não migrado) sob a escala nova |
| `29-ws-carregando` · `29-ws-erro-carregar` | estados do workspace |
| `40-musica-projetos` · `42-editor-projetos` · `50-configuracoes` | outras áreas com a lateral nova |

## 4. Verificação

- `npm run build` (typecheck `node` + `web` + extensão, build Vite de renderer, main e preload): **verde**.
- Vitest `src/renderer` + `src/shared`: **115 arquivos, 823 testes, 0 falhas** — inclui 10 novos (`layoutScale` 4, `homeFeatured` 5,
  `createMenu` +1) e os testes do menu atualizados para "Nova produção".
- ESLint nos 20 arquivos alterados/criados: limpo. (`npx eslint src/renderer/pages` acusa 2 erros de `rules-of-hooks` em
  `MusicEditorPage.tsx`, arquivo não tocado; já existem na base.)
- Conferido no navegador e nas capturas: Novo → Nova produção abre o assistente e Esc limpa `?nova=1`; erro do Hub e do workspace
  com "Tentar de novo"; navegação inteira visível em 1366×768; escala em 2560/3840.
- Medido no Electron 37: CSS `zoom: 1.75` em `html` faz `100vh` = 3780 px numa janela de 2160 → descartado em favor de `setZoomFactor`.
- Não verificado: a janela real do Electron com login (o mock reproduz o renderer, não o processo principal). A escala do processo
  principal foi reproduzida no capturador com as mesmas faixas.

## 5. Fora do escopo desta etapa (próximas)

- Interior do Hub e dos módulos do workspace (telemetria técnica H1, erros crus nos cartões H2, estado contraditório H3, números
  que brigam H4) — dependem dos arquivos que o Codex está reescrevendo; melhor fazer depois do commit dele.
- Aposentar `--color-warning` em favor de `caution` nas telas migradas.
- Configurações (H7), biblioteca do artista (H9), etapa 3 do assistente (H10).
- Inter local (aguarda autorização de download).

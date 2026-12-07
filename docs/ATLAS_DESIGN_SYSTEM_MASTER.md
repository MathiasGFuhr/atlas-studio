# Atlas Studio — Design System Master & Primeira Entrega Visual

> **Ambiente:** `ATLAS STUDIO — DESIGN LAB`  
> **Worktree isolada:** `D:\Projetos\AtlasStudio-Design`  
> **Branch:** `design/atlas-premium` (ramificada do commit estável `2e973c0`)  
> **Dados, cache e evidências isolados:** `D:\Projetos\AtlasStudio-Design-Data`  
> **Estado:** Primeira Entrega Visual pronta para revisão e aprovação antes da expansão para os demais módulos.

---

## 1. Isolamento Obrigatório e Preservação de Integridade

Esta frente foi conduzida em isolamento total em relação ao ambiente de desenvolvimento ativo (`D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`, vistoria P06 e arquivos WIP de RunPod), ao piloto e ao Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`):

- **Zero alteração** no diretório `D:\Projetos\AtlasStudio-dev`, nos arquivos RunPod WIP, no banco do piloto ou no Beta Unificado.
- **Zero `git push`**, merge ou promoção ao Beta.
- **Zero geração paga ou chamada externa** (Google Flow, ComfyUI, RunPod, APIs externas bloqueadas no ambiente isolado; `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, `ATLAS_DISABLE_BOOT_QUEUE_RESTORE=1`, `ATLAS_DESIGN_LAB=1`).
- **Zero dependência npm nova instalada** (`package.json` e `package-lock.json` intocados; `node_modules` em paridade exata via junction local).
- **Identidade visual de ambiente isolado:** implementado `environmentKind: 'design_lab'` em `src/shared/runtimeEnvironment.ts` exibindo o selo arquitetônico `ATLAS STUDIO — DESIGN LAB` na barra superior e `Design Lab` no rodapé da barra lateral — estritamente desabilitado quando `isPackaged === true`.
- **Preservação absoluta de regras de negócio:** nenhum contrato IPC, esquema SQLite, algoritmo de análise musical, lógica de sincronismo, regra de persistência da timeline, gate de aprovação ou abertura cinematográfica *“A Primeira Nota”* (`src/renderer/components/cinematic/cinematic.css`) foi alterado.

### Notas de Transparência Operacional (Ferramentas Auxiliares)
- **Referência `williandesigner.com`:** o subagente de navegador retornou `BLOCKED` localmente por ausência de Chrome com `DevToolsActivePort` aberto; a referência de direção criativa foi estudada via pesquisa web e combinada com referências de software de estúdio (Linear, DaVinci Resolve, Frame.io, Final Cut Pro, Ableton Live, Figma, Adobe Premiere Pro) e as diretrizes das skills **Impeccable** e **Taste Skill**.
- **Mídia de fixture isolada:** o gerador de imagens externo retornou HTTP `503` (sem capacidade momentânea); os quadros 16:9 e o filmstrip usados nas fixtures do Design Lab foram extraídos localmente com `ffmpeg-static` a partir do ativo cinematográfico real do próprio repositório (`src/renderer/assets/intro/a-primeira-nota.mp4` e `sala-de-estreia.jpg`) para `D:\Projetos\AtlasStudio-Design-Data\fixtures\media\`, claramente identificados como fixtures isoladas.

---

## 2. Auditoria Visual Completa (Antes)

### 2.1 Inventário do Frontend
- **275 arquivos** em `src/renderer/`, cobrindo **26 páginas/módulos**: Login, Home, Projetos, Detalhe de Projeto, Canais/Artistas, Identidade do Artista (CharacterSheets/BandSheets), Calendário do Canal, Agenda, Vídeos Publicados, Prompts, Google Flow, LipSync/ComfyUI, Clipe com IA (Hub + Workspace com 8 módulos internos: Visão Geral, Análise Musical, Direção Criativa + Mapa de Cobertura P05 + Bíblia Visual P06, Referências, Storyboard, Produção de Mídia, Edição, Exportação), Músicas/Faixas, Editor Musical, Capas, Shorts Projects, Shorts Studio, Projetos do Editor, Editor de Vídeo NLE, Ideias, Tarefas, Chat da Equipe, Financeiro, Chat IA Dock e Configurações.
- **3 kits paralelos de primitivos UI competindo entre si:**
  - `components/Button.tsx` (19 usos) + `Card.tsx` (15 usos)
  - `aiStudio/studio/studioDesign.tsx` (`StudioButton`: 370 usos, `StudioPanel`: 56 usos)
  - `components/atlas/` (`AtlasButton`: 67 usos, `AtlasPanel`: 21 usos)

### 2.2 Métricas Estáticas Iniciais (`2e973c0`)
Auditoria executada com `impeccable detect --json src/renderer/` e varredura estática (`D:\Projetos\AtlasStudio-Design-Data\audit\baseline-detect.json`):

| Indicador Auditado | Baseline (`2e973c0`) | Diagnóstico |
|---|---:|---|
| Apontamentos totais `impeccable detect` | **1.625** | 1.588 `design-system-font-size`, 32 `design-system-color`, 4 `bounce-easing`, 1 `codex-grid-background` |
| Microtextos `< 12px` (`text-[8px..11px]`) | **1.528** | Fadiga visual em sessões longas e escalas DPI 125%/150% do Windows |
| Cores `#hex` literais em `.tsx` | **287** | Divergência cromática por tela, incluindo roxo/marrom fora da identidade |
| Usos de `backdrop-blur` | **51** | Ruído visual e custo de composição em painéis fixos |
| Animações `animate-pulse` / `animate-bounce` | **38 / 3** | Distração periférica em indicadores parados ou secundários |
| Contraste baixo (`text-muted-2` em `bg-elevated`/`bg-hover`) | **67** | Abaixo de 4.5:1 WCAG AA antes da calibração de tokens |

### 2.3 Diagnóstico de Usuário Profissional (Evidências `audit/before/`)
1. **Colisões de Chrome Global:** o botão flutuante verde do Chat (`ChatDock` FAB) e o selo fixo `AppVersionBadge` (`fixed right-20 bottom-3`) sobrepunham conteúdo real na Home (`Atividade recente`), no Clipe com IA e no Editor (`Enquadramento → Preencher`, `Atalhos rápidos`).
2. **Barra Lateral e Barra Superior Infladas:** `AppSidebar` (`252px`) permanecia aberta dentro do Editor de Vídeo (`/editor/:id`), esmagando o Monitor de Programa para ~480px; todos os 14 itens estavam encerrados em caixas `32×32px` com borda e nuvem radial dourada decorativa; `TopBar` (`68px`) exibia um botão `+ Novo` verde sólido competindo com o CTA principal de cada tela.
3. **Tela Inicial (Home):** `HomeStage` exibia um cartão escuro vazio dentro de outro cartão escuro sem nenhum quadro visual da produção ativa; `HomeCalendarCard`, `HomeQuickActions` e `HomeMarketsCard` aplicavam fotos escuras desfocadas atrás de grades de UI; `home-greeting` em serifado itálico se repetia em todos os widgets; `Ver todas` quebrava em duas linhas ao lado de um `+ Nova` verde concorrente.
4. **Hub e Workspace de Produção com IA:** 4 faixas empilhadas no topo antes dos projetos; bug de dois-pontos duplicados (`Disco D::`); cards poluídos por micro-pills de `10px` e múltiplos botões verdes `Abrir produção`; cabeçalho do `StudioWorkspaceShell` quebrando em duas linhas (~216px de chrome somado à TopBar).
5. **Direção Criativa e Bíblia Visual:** estado de trava repetido 4–5 vezes na mesma dobra; propostas de conceito como cards cinzas genéricos com `line-clamp-3` cortando a tese criativa; **Paleta cromática exibindo apenas códigos `#HEX` em texto cinza sem nenhuma amostra visual de cor**, aninhada em 3 caixas com borda.
6. **Editor de Vídeo NLE:** cabeçalhos de trilha (`160px`) truncavam nomes para 2–3 letras (`V..`, `FX · ...`); trilha `A1` (áudio/waveform) empurrada para fora da dobra; clipes em roxo (`#604777`) e marrom lamacento (`#705936`) desconectados da identidade Atlas Noir; `EditorLibraryBar` truncava `Transiçõ...`; `PreviewPlayer` mantinha selo preto `PROGRAMA` dentro do quadro; `PropertiesPanel` usava sliders nativos crus; `AiDirectorLibraryPanel` truncava `Anthr...` e `No co...`.

---

## 3. Direção Artística Autoral: *Atlas Noir — Cinema Workbench*

A identidade do Atlas Studio parte da referência aprovada de **“A Primeira Nota”** e da **Sala de Estreia**, evoluindo para um **estúdio desktop de direção e montagem audiovisual** adequado a 8+ horas de trabalho contínuo:

- **Hierarquia silenciosa:** uma única ação primária esmeralda (`#35bf9b`) por tela; controles auxiliares usam superfícies elevadas neutras com filete de `1px`.
- **Protagonismo do conteúdo artístico:** quadros 16:9 sem cards aninhados, tratamentos cinematográficos numerados em algarismos romanos (`Tratamento I · II · III`), lookbook editorial da Bíblia Visual com swatches cromáticos reais e Monitor de Programa sobre matte profundo (`#06090d`).
- **Precisão arquitetônica:** separadores de `1px`, tipografia tabular em timecodes/métricas/hex, ausência total de fotos desfocadas sob formulários, ausência de glassmorphism indiscriminado, ausência de roxo/neon e ausência de easing elástico (`bounce`).
- **Dualidade tipográfica controlada:** `Instrument Serif` reservada exclusivamente para títulos editoriais protagonistas (saudação da Home, título de página do Hub, manchete de status, títulos de tratamentos e capítulos da Bíblia Visual); `Inter` limpa e precisa para toda a camada operacional e widgets.

---

## 4. Design System Centralizado (`src/renderer/styles/globals.css` + Primitivos)

### 4.1 Paleta Semântica Calibrada (WCAG AA+)

| Camada / Função | Token CSS | Hex | Uso |
|---|---|---:|---|
| Matte de Cinema / Monitor | `--color-night` | `#06090d` | Fundo do Monitor de Programa, canvas da Timeline, palco 16:9 |
| Superfície Base | `--color-bg` | `#0b0f14` | Fundo principal da janela |
| Navegação / Chrome | `--color-sidebar` / `--color-topbar` | `#0e131a` | Barra lateral, TopBar, cabeçalhos de painel do Editor |
| Superfície de Painel | `--color-card` | `#121922` | Painéis de trabalho e cartões editoriais |
| Superfície Elevada | `--color-elevated` | `#18212c` | Botões secundários, tabs ativas, popovers |
| Campo / Recesso | `--color-input` | `#0d131b` | Inputs, selects, trilhas de progresso |
| Interação Hover | `--color-hover` | `#1f2a37` | Realce sutil em listas e botões |
| Texto Primário / Marfim | `--color-text` / `--color-ivory` | `#eef3f7` / `#f6ebd4` | Corpo e títulos cinematográficos (> 14:1 sobre `#0b0f14`) |
| Texto Secundário / Metadado | `--color-muted` / `--color-muted-2` | `#9eb0c0` / `#7b8e9f` | Descrições e legendas calibradas para WCAG AA |
| Acento Operacional | `--color-accent` | `#35bf9b` | Ação primária única, foco, indicador ativo, playhead, waveform |
| Acento Autoral (Marca) | `--color-gold` | `#d8b46e` | Filetes de palco, kickers autorais, selo Design Lab, faixa de texto |
| Atenção / Alerta (Cobre) | `--color-caution` | `#eb8b4f` | Separado semanticamente do ouro da marca |
| Perigo | `--color-danger` | `#e05252` | Erros bloqueantes e ações destrutivas |
| Trilha NLE — Vídeo | `--color-track-video` / `-surface` | `#4b89bf` / `#172838` | Aço cinematográfico (clipe e acento lateral de 3px) |
| Trilha NLE — Áudio | `--color-track-audio` / `-surface` | `#35bf9b` / `#112a24` | Esmeralda Atlas + waveform simétrica com linha 0dB |
| Trilha NLE — Texto | `--color-track-text` / `-surface` | `#d8b46e` / `#292215` | Ouro autoral para títulos e legendas |
| Trilha NLE — Efeitos (FX) | `--color-track-fx` / `-surface` | `#eb8b4f` / `#2c1e16` | Cobre quente (substituindo o roxo `#604777`) |

### 4.2 Tipografia, Espaçamento, Raios e Motion
- **Piso tipográfico operacional:** `12px` (`text-xs` / `--text-caption`) em toda navegação, cards, badges e formulários (únicas exceções técnicas compactas em micro-contadores de rail ou timecodes densos de régua).
- **Raios arquitetônicos consistentes:** `6px` (`rounded-md`) para controles densos do Editor e badges, `8px` (`rounded-lg`) para botões, inputs e linhas de navegação, `12px` (`rounded-xl`) para painéis principais.
- **Controles NLE centralizados em `globals.css`:** `.atlas-slider` (slider de precisão para zoom e inspetor), `.atlas-splitter-v` / `.atlas-splitter-h` (divisores de `1px` visível com área de toque confortável), `.atlas-workbench-panel`.
- **Motion Design:** curvas exponenciais limpas (`--ease-out-quint: cubic-bezier(0.22, 1, 0.36, 1)`), zero `bounce`/`overshoot`, remoção de `animate-pulse` decorativo e respeito estrito a `@media (prefers-reduced-motion: reduce)` (incluindo `.atlas-progress-indeterminate`).
- **Alinhamento de Primitivos:** `studioDesign.tsx`, `AtlasButton.tsx`, `AtlasPanel.tsx`, `AtlasStatus.tsx`, `Button.tsx`, `Card.tsx` e `Input.tsx` unificados sob os mesmos tokens de cor, altura, foco, borda e contraste.

---

## 5. Primeira Entrega Visual — 4 Áreas Representativas Redesenhadas

### Área 1 — Shell, Navegação e Tela Inicial
- **`AppSidebar` (`src/renderer/components/AppSidebar.tsx`):** largura enxuta (`228px` expandida / `56px` recolhida), **auto-recolhimento automático ao entrar no Editor (`/editor/:id`)** restaurando o estado anterior ao sair, ícones limpos sem caixas `32×32`, remoção da nuvem radial dourada e incorporação do selo de build (`data-testid="app-build-badge"`) no rodapé sem sobrepor conteúdo.
- **`TopBar` / `GlobalSearch` / `HeaderChannelSwitcher` / `NewMenuButton` / `ChatDock`:** altura refinada para `52px`, seletor de canal compacto sem blur excessivo, botão `+ Novo` rebaixado para secundário, gatilho do Assistente Atlas integrado na TopBar (e no cabeçalho do Editor) eliminando o FAB verde flutuante que colidia com listas e inspetores.
- **`HomeStage` & Widgets (`src/renderer/components/home/*`):** palco redesenhado como **Cinema Screening Stage** com coluna editorial + quadro 16:9 real da produção em andamento (sem card-dentro-de-card); faixa de telemetria limpa de 4 colunas; remoção completa das fotos desfocadas em `HomeCalendarCard`, `HomeQuickActions` e `HomeMarketsCard` (com fallback tipográfico ISO `DE`/`US`/`BR` quando offline); correção do cabeçalho de `HomeTasksCard`.

### Área 2 — Página de Produção com IA
- **`StudioHubView` (`src/renderer/components/aiStudio/studio/StudioHubView.tsx`):** colapso das 4 faixas de topo em 2 linhas arquitetônicas (cabeçalho editorial + barra unificada de abas, busca, filtros e alternância), `GPU RunPod` sob demanda, correção do bug `Disco D::`, cards 16:9 acessíveis por teclado com `Abrir produção` secundário para preservar `+ Nova produção` como único CTA esmeralda.
- **`StudioWorkspaceShell` & `StudioOverviewModule`:** cabeçalho de produção em linha única no desktop (`lg:flex-nowrap`) sem quebra dupla, navegação limpa dos 8 módulos (`40px`), deck de situação com prévia 16:9 real da produção, barra de especificações dividida por hairlines e matriz limpa das 11 frentes sem ícones pulsantes.

### Área 3 — Direção Criativa e Bíblia Visual
- **`StudioCreativeDirectionModule`:** eliminação da repetição quádrupla de badges de trava; propostas redesenhadas como **Tratamentos de Direção (`Tratamento I · II · III`)** em `Instrument Serif`, sinopse legível sem corte prematuro e ficha técnica estruturada; **Bíblia Visual** redesenhada como **Lookbook numerado (`01–10`)** sem aninhamento de 3 caixas e com **extração automática de amostras cromáticas visuais (`#HEX` swatches)** em *Paleta cromática* e *Figurinos*.
- **`StudioVisualBiblePanel` (Dossiê P06):** barra unificada do grafo de 5 níveis, abas em linha (substituindo pílulas neon), **galeria com miniaturas reais das pranchas inspecionadas pela visão multimodal** e chips de cor automáticos em `wardrobeSpecs`.

### Área 4 — Editor de Vídeo NLE Profissional
- **`EditorPage` + `PreviewPlayer` + `EditorLibraryBar`:** cabeçalho de estúdio enxuto (`46px`), splitters hairline `.atlas-splitter-v/.atlas-splitter-h`, clamp responsivo automático preservando o Monitor de Programa (que saltou de ~480px para ~750px em 1440×900 com a sidebar recolhida automaticamente), remoção do selo `PROGRAMA` dentro do quadro de vídeo, trilho lateral de `68px` eliminando o corte de `Transições`, Transport Deck de precisão com timecode SMPTE tabular e `aria-label` completos.
- **`Timeline` + `TimelineClipView`:** `TIMELINE_HEADER_WIDTH` ampliado para `224px` + remoção do botão de lixeira estático (exibido no hover), régua temporal de `34px` sem sobreposição entre timecodes e bandeiras de seção, acentos laterais de `3px` e superfícies NLE Atlas Noir (aço azul para Vídeo, esmeralda para Áudio com linha central 0dB, ouro para Texto, cobre para Efeitos — zero roxo), e ajuste de altura padrão trazendo a faixa `A1` e sua waveform para cima da dobra.
- **`MediaPanel` + `PropertiesPanel` + `AiDirectorLibraryPanel`:** remoção do badge verde `Na timeline` sobre miniaturas (substituído por filete inferior esmeralda de `2px` + tag discreta `Em uso`), botão `Sincronizar todos` secundário, sliders `.atlas-slider` no inspetor, e cartões 2×2 de provedores de IA sem truncamento (`Claude`, `Codex`, `Antigravity`, `Local`, `Anthropic`, `OpenAI`, `Google`, `No computador` 100% legíveis).

### 5.1 Evidências Comparativas Antes × Depois
Capturadas no Chromium real do Electron (`1440×900`, mais verificação responsiva `1366×768`), com zero erros de runtime React/JS:

| Tela | Antes (`1440×900`) | Depois (`1440×900`) | Responsivo (`1366×768`) |
|---|---|---|---|
| 01. Home & Navegação | `D:\Projetos\AtlasStudio-Design-Data\audit\before\01-home-navegacao.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after\01-home-navegacao.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after-1366\01-home-navegacao.png` |
| 02. Hub Clipe com IA | `D:\Projetos\AtlasStudio-Design-Data\audit\before\02-clipe-ia-hub.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after\02-clipe-ia-hub.png` | — |
| 03. Workspace — Visão Geral | `D:\Projetos\AtlasStudio-Design-Data\audit\before\03-producao-visao-geral.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after\03-producao-visao-geral.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after-1366\03-producao-visao-geral.png` |
| 04. Direção Criativa | `D:\Projetos\AtlasStudio-Design-Data\audit\before\04-direcao-criativa.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after\04-direcao-criativa.png` | — |
| 05. Bíblia Visual (Paleta) | `D:\Projetos\AtlasStudio-Design-Data\audit\before\05-biblia-visual-paleta.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after\05-biblia-visual-paleta.png` | — |
| 06. Editor NLE Principal | `D:\Projetos\AtlasStudio-Design-Data\audit\before\06-editor-principal.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after\06-editor-principal.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after-1366\06-editor-principal.png` |
| 07. Editor — Diretor IA | `D:\Projetos\AtlasStudio-Design-Data\audit\before\07-editor-diretor-ia.png` | `D:\Projetos\AtlasStudio-Design-Data\audit\after\07-editor-diretor-ia.png` | — |

---

## 6. Limitações Estruturais Documentadas Separadamente

1. **Testes acoplados a rótulos exatos de UI:** `studioDomain.test.ts` valida literalmente as strings `"Projetos finalizados"` e `"Identidade do artista"` em `StudioHubView.tsx`; ambos os rótulos foram integralmente preservados para manter 100% dos testes passando sem alterar asserções de domínio.
2. **Convivência temporária de 3 kits de primitivos:** `components/Button.tsx`, `AtlasButton.tsx` e `StudioButton` seguem existindo em paralelo para preservar compatibilidade com os 22 módulos ainda fora desta primeira entrega; todos já compartilham a mesma paleta, raios e estados via `globals.css`. A consolidação em um único kit é prevista para a Fase 4 pós-aprovação.
3. **Bandeiras remotas em `HomeMarketsCard`:** o domínio `flagcdn.com` é bloqueado em ambientes offline/isolados; foi implementado fallback tipográfico limpo por código ISO (`DE`, `US`, `BR`) sem quebrar o carregamento online normal.
4. **Duração / ordem de trilhas no Editor:** a ordem, persistência e operações da timeline (`timelineOps.ts`) foram mantidas 100% intactas; melhorias futuras como altura ajustável por trilha individual ou marcador de waveform em vídeo dependem de extensão dedicada fora desta entrega visual.
5. **Pendências de configuração do Impeccable (`DESIGN.md` vs tokens novos):** os novos tokens de trilhas NLE e escala `12px` ainda refletem apontamentos informativos frente ao `DESIGN.md` legado até a aprovação desta direção e posterior atualização do `DESIGN.md` canônico.

---

## 7. Roadmap de Expansão Completa (Após Aprovação da Primeira Entrega)

Não expandir antes da aprovação visual das 4 áreas representativas:

- **Fase 2 — Identidade, Referências & Pré-Produção:**
  - `LoginPage`, `ChannelsPage`, `ArtistIdentityPage` (CharacterSheets / BandSheets), `StudioMusicAnalysisModule`, `StudioCoverageMapPanel` (P05), `StudioReferencesModule`, `StudioStoryboardModule`.
- **Fase 3 — Produção de Mídia, Provedores & Pós-Produção:**
  - `StudioMediaProductionModule`, `StudioEditingModule`, `StudioExportModule`, `FlowPromptsPage`, `LipSyncRefsPage`, `ComfyQueueDock`, `ShortsProjectsPage`, `ShortsStudioPage`, `EditorProjectsPage`, `ExportModal`, `RunpodGpuSelectionPanel`.
- **Fase 4 — Operação, Configurações & Consolidação de Primitivos:**
  - `ProjectsPage`, `ProjectDetailPage`, `MusicPage`, `MusicEditorPage`, `MusicCoversPage`, `PromptsPage`, `ChannelCalendarPage`, `ChannelAgendaPage`, `ChannelPublishedVideosPage`, `IdeasPage`, `TasksPage`, `TeamChatPage`, `FinanceiroPage`, `SettingsPage`, `ChatPage` e unificação final de `Button`/`AtlasButton`/`StudioButton` + atualização do `DESIGN.md` raiz.

---

## 8. Estratégia de Integração Futura com `codex/desenvolvimento-local`

1. Aguardar conclusão e estabilização da frente **Real Production Lab (P06 + RunPod)** em `D:\Projetos\AtlasStudio-dev`.
2. Como os commits em `design/atlas-premium` tocam apenas a camada visual (`globals.css`, primitivos UI, componentes de layout e `runtimeEnvironment.ts`), executar rebase/merge controlado em worktree de integração limpa:
   - `git fetch` da base atualizada de `codex/desenvolvimento-local`.
   - Resolver conflitos pontuais apenas em arquivos JSX de UI (nunca alterando lógica de domínio, IPC ou RunPod).
3. Rodar o portão obrigatório completo: `node scripts/build-ai-studio-mcp.mjs` → `npm.cmd run typecheck` → `npm.cmd test -- --maxWorkers=2` → `npm.cmd run build` → `node scripts/check-build-freshness.mjs` → `boot-check.mjs`.

---

## 9. Como Abrir e Avaliar o *Atlas Studio — Design Lab*

Foram disponibilizados dois atalhos independentes na Área de Trabalho e scripts em `D:\Projetos\AtlasStudio-Design\scripts\`:

1. **`Atlas Studio — Design Lab (Vitrine).lnk`** (`scripts/launch-design-lab-showcase.vbs`):
   - Abre imediatamente uma janela desktop Electron (`1440×900`, 100% offline e isolada) carregada com fixtures cinematográficas para navegar livremente por **Início**, **Clipe com IA**, **Produção (Visão Geral, Direção Criativa, Bíblia Visual)** e **Editor de Vídeo** sem precisar criar conta ou tocar em dados reais.
2. **`Atlas Studio — Design Lab.lnk`** (`scripts/launch-design-lab.vbs`):
   - Abre o **aplicativo Electron completo compilado** do Design Lab com perfil, banco SQLite, workspace e cache próprios em `D:\Projetos\AtlasStudio-Design-Data\`, selo `ATLAS STUDIO — DESIGN LAB` e todas as ferramentas pagas/filas automáticas bloqueadas.

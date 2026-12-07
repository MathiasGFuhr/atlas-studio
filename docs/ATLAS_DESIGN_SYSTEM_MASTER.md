# Atlas Studio — Design System Master & Reformulação Visual Completa

> **Registro histórico.** A identidade em vigor é a Luz ambiente: ver [DESIGN.md](../DESIGN.md) e [plano mestre](PARTITURA_PLANO_MESTRE.md).

> **Ambiente:** `ATLAS STUDIO — DESIGN LAB`  
> **Worktree isolada:** `D:\Projetos\AtlasStudio-Design`  
> **Branch:** `design/atlas-premium` (ramificada do commit estável `2e973c0`)  
> **Dados, cache e evidências isolados:** `D:\Projetos\AtlasStudio-Design-Data`  
> **Estado:** Reformulação visual completa de todos os módulos implementada, auditada visualmente em Electron Chromium (22 telas em `1440×900` + 3 telas em `1366×768`) e validada tecnicamente em ambiente 100% isolado.

---

## 1. Isolamento Obrigatório e Preservação de Integridade

Toda a reformulação foi executada em isolamento total em relação ao ambiente de desenvolvimento ativo (`D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`, vistoria funcional P06 e arquivos RunPod WIP), ao banco do piloto e ao Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`):

- **Zero alteração** em `D:\Projetos\AtlasStudio-dev`, nos arquivos RunPod WIP, no banco do piloto ou no Beta Unificado.
- **Zero `git push`**, merge ou promoção ao Beta.
- **Zero geração paga ou chamada externa** (Google Flow, ComfyUI, RunPod, APIs externas bloqueadas no ambiente isolado; `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, `ATLAS_DISABLE_BOOT_QUEUE_RESTORE=1`, `ATLAS_DESIGN_LAB=1`).
- **Zero dependência npm nova instalada** (`package.json` e `package-lock.json` intocados; `node_modules` em paridade via junction local).
- **Identidade visual de ambiente isolado:** `environmentKind: 'design_lab'` em `src/shared/runtimeEnvironment.ts` exibe o selo arquitetônico `ATLAS STUDIO — DESIGN LAB` na barra superior e `Design Lab` no rodapé da barra lateral — estritamente desabilitado quando `isPackaged === true`.
- **Preservação absoluta de regras de negócio:** nenhum contrato IPC (`src/preload`), esquema/migração SQLite (`src/main/db`), algoritmo de análise musical, lógica de sincronismo, persistência da timeline (`timelineOps.ts`), gate de aprovação ou abertura cinematográfica protegida *“A Primeira Nota”* (`src/renderer/components/cinematic/*`) foi alterado.

---

## 2. Auditoria Visual e Transformação Mensurável (Antes × Depois)

### 2.1 Escopo Total Coberto
- **175+ arquivos redesenhados** cobrindo **100% dos 26 módulos/páginas ativos** e todos os seus painéis, modais, barras de ferramentas, inspetores, filas e cartões auxiliares.
- **0 defeitos não-informativos** (`high`, `medium`, `low`) no `impeccable detect` em todos os 209 arquivos `.tsx` ativos do renderer.

### 2.2 Evolução das Métricas Estáticas (`2e973c0` → `design/atlas-premium`)

| Indicador Auditado (arquivos ativos `src/renderer/`) | Baseline (`2e973c0`) | Final (`design/atlas-premium`) | Redução |
|---|---:|---:|---:|
| Apontamentos `impeccable detect` (ativos) | **1.625** | **307** (100% `advisory`, **0** `high`/`medium`/`low`) | **−81,1%** |
| Microtextos `< 12px` (`text-[8px..11px]`) | **1.528** | **209** (apenas régua NLE/badges técnicos compactos) | **−86,3%** |
| Cores `#hex` literais em `.tsx` | **287** | **69** (apenas seletores de cor/paletas de dados) | **−76,0%** |
| Usos de `backdrop-blur` | **51** | **6** (apenas scrims de modal/lightbox de mídia) | **−88,2%** |
| Animações `animate-pulse` | **38** | **17** (apenas skeletons de carregamento e pontos ao vivo) | **−55,3%** |
| Animações `bounce` / `codex-grid-background` | **4 / 1** | **1 / 0** | **−80,0%** |

---

## 3. Direção Artística Autoral: *Atlas Noir — Cinema Workbench*

A identidade do Atlas Studio nasce da referência aprovada de **“A Primeira Nota”** e da **Sala de Estreia**, evoluindo para um **estúdio desktop de direção e montagem audiovisual** projetado para jornadas longas (8+ horas), combinando o rigor funcional de Linear, DaVinci Resolve, Frame.io, Final Cut Pro, Ableton Live, Figma e Premiere Pro com voz editorial exclusiva:

- **Hierarquia silenciosa:** uma única ação primária esmeralda (`#35bf9b`) por tela; ações em cartões repetidos (`Abrir produção`, `Calendário`, `Substituir prancha`) utilizam superfície elevada com borda de `1px`.
- **Protagonismo do conteúdo artístico:** quadros 16:9 limpos sem cards aninhados, tratamentos cinematográficos numerados em algarismos romanos (`Tratamento I · II · III`), lookbook editorial da Bíblia Visual com swatches cromáticos `#HEX` reais e Monitor de Programa sobre matte profundo (`#06090d`).
- **Tipografia editorial + técnica:** `Instrument Serif` em Title Case para títulos de página, tratamentos e capítulos da Bíblia Visual (eliminando títulos gritados em `CAIXA ALTA`); `Inter` para toda a operação; `JetBrains Mono` + `tabular-nums` para timecodes, BPM, contadores, custos (`US$`, `R$`) e códigos `#HEX`.
- **Respeito estrito a desempenho e acessibilidade:** contraste WCAG AA+, piso tipográfico operacional `12px`, zero glassmorphism em painéis fixos, zero roxo/neon genérico de IA, curvas limpas `--ease-out-quint` e redução automática sob `prefers-reduced-motion: reduce`.

---

## 4. Design System Centralizado (`DESIGN.md` + `src/renderer/styles/globals.css`)

O arquivo normativo [DESIGN.md](../DESIGN.md) e os tokens em `src/renderer/styles/globals.css` governam todos os 3 kits de primitivos unificados (`components/*`, `components/atlas/*` e `aiStudio/studio/studioDesign.tsx`):

| Camada / Função | Token CSS | Hex | Uso |
|---|---|---:|---|
| Matte de Cinema / Monitor | `--color-night` / `cinema-stage` | `#06090d` | Monitor de Programa, canvas da Timeline, palcos 16:9 |
| Superfície Base | `--color-bg` | `#0b0f14` | Canvas principal da janela |
| Navegação / Chrome | `--color-sidebar` / `--color-topbar` | `#0e131a` | Barra lateral, TopBar, cabeçalhos de painel NLE |
| Superfície de Painel | `--color-card` | `#121922` | Painéis de trabalho e cartões editoriais |
| Superfície Elevada | `--color-elevated` | `#18212c` | Botões secundários, tabs ativas, popovers |
| Campo / Recesso | `--color-input` | `#0d131b` | Inputs, selects, trilhas de progresso |
| Interação Hover | `--color-hover` | `#1f2a37` | Realce sutil em listas e botões |
| Texto Primário / Marfim | `--color-text` / `--color-ivory` | `#eef3f7` / `#f6ebd4` | Corpo e títulos editoriais (> 14:1 sobre `#0b0f14`) |
| Texto Secundário / Metadado | `--color-muted` / `--color-muted-2` | `#9eb0c0` / `#7b8e9f` | Descrições e metadados calibrados WCAG AA |
| Acento Operacional | `--color-accent` | `#35bf9b` | Ação primária única, foco, indicador ativo, playhead, waveform |
| Acento Autoral (Marca) | `--color-gold` | `#d8b46e` | Filetes de palco, kickers autorais, selo Design Lab, faixa de texto |
| Atenção / Alerta (Cobre) | `--color-caution` | `#eb8b4f` | Separado semanticamente do ouro da marca |
| Perigo | `--color-danger` | `#e06c75` | Erros bloqueantes e ações destrutivas |
| Trilha NLE — Vídeo | `--color-track-video` / `-surface` | `#4b89bf` / `#172838` | Aço cinematográfico (acento lateral 3px + corpo limpo) |
| Trilha NLE — Áudio | `--color-track-audio` / `-surface` | `#35bf9b` / `#112a24` | Esmeralda Atlas + waveform simétrica com linha 0dB |
| Trilha NLE — Texto | `--color-track-text` / `-surface` | `#d8b46e` / `#292215` | Ouro autoral para títulos e legendas |
| Trilha NLE — Efeitos (FX) | `--color-track-fx` / `-surface` | `#eb8b4f` / `#2c1e16` | Cobre quente (substituindo o roxo legado `#604777`) |

---

## 5. Cobertura Completa dos Módulos Redesenhados

| Fase | Commit | Módulos e Componentes Cobertos |
|---|---|---|
| **Fundação & Entrega Inicial** | `511cfb0`..`a77170e` | `globals.css`, `studioDesign.tsx`, `Atlas*`, `Button`, `Card`, `Input`, `runtimeEnvironment.ts`; `AppSidebar`, `TopBar`, `GlobalSearch`, `NewMenuButton`, `ChatDock`, `HomePage` & `Home*`; `StudioHubView`, `StudioWorkspaceShell`, `StudioOverviewModule`, `StudioCreativeDirectionModule`, `StudioVisualBiblePanel`; `EditorPage`, `PreviewPlayer`, `EditorLibraryBar`, `Timeline`, `TimelineClipView`, `MediaPanel`, `PropertiesPanel`, `AiDirectorLibraryPanel`. |
| **Fase A — Entrada, Modais & Primitivos** | `926da1a` | `LoginPage`, `Modal`, `Select`, `Textarea`, `StatusBadge`, `PageHeader`, `PageShell`, `Toast`, `EmptyState`, `AtlasAiStatusCard`, `ProjectEditorModal`, `ChannelFormModal`, `BackgroundProcessesPanel`, `NotificationBell`, `UserMenu`, `SidebarUpdateCard`, `AppVersionBadge`, `ErrorBoundary`. |
| **Fase B — Pipeline Clipe com IA** | `f940a22` | `StudioMusicAnalysisModule`, `StudioCoverageMapPanel` (P05), `StudioReferencesModule`, `StudioStoryboardModule`, `StudioMediaProductionModule`, `StudioEditingModule`, `StudioExportModule`, `StudioCostTelemetryPanel`, `StudioExecutionModeSelector`, `StudioOccurrencesDrawer`, `StudioNewProductionModal`, `ManualSheetCropModal`, `AiStudioMediaPreview` + auxiliares. |
| **Fase C — Artistas, Pranchas & Calendário** | `a09f64d` | `ChannelsPage`, `ArtistIdentityPage` (CharacterSheet / BandSheet / Banda / Equipamentos), `ChannelCalendarPage`, `ChannelAgendaPage`, `ChannelPublishedVideosPage`. |
| **Fase D1 — Flow, LipSync, Música, Prompts & Shorts** | `f95835c` | **Flow Studio** (23 componentes: `FlowPromptsPage`, `ProjectCard`, `FlowWorkspace`, `SceneCard`, `BatchQueueDrawer`, `MediaLightbox`, etc.), **LipSync / ComfyUI** (6 arquivos: `LipSyncRefsPage`, `ComfyQueueDock`, `ComfyRunpodBar`, modais de cena/instrumento), **Música / Cortes / Capas / Waveform** (8 arquivos: `MusicPage`, `MusicEditorPage`, `MusicCoversPage`, `AudioWaveformPlayer`, etc.), `QuickPromptLibrary`, **Shorts Studio** (8 arquivos: `ShortsProjectsPage`, `ShortsStudioPage`, `ShortsProjectCard`, `ShortsTimeline`, `ShortsPreview`, etc.). |
| **Fase D2 — Galeria & Painéis Auxiliares do Editor** | `eba2da7` | `EditorProjectsPage` + 13 painéis auxiliares (`ExportModal`, `EditorExportTopBar`, `WatermarkConfigModal`, `ShortSelectionBar`, `EffectsLibraryPanel`, `TransitionsLibraryPanel`, `TextLibraryPanel`, `AnimationsLibraryPanel`, `CaptionsLibraryPanel`, `CapCutAnimationPicker`, `CinematicExpansionPanel`, `MotionTitleInspector`, `CreativeRuntimeActiveBadge`). |
| **Fase E — Projetos, Operação, Chat, Financeiro & Configurações** | `a78fa16` | `ProjectsPage`, `ProjectDetailPage`, `IdeasPage`, `TasksPage`, `TeamChatPage`, `TeamChatIncoming`, `ChatPage`, `ChatAgentBar`, `FinanceiroPage`, `FinanceLedgerPanels`, `RevenueGoalPlanner`, `MoneyField`, `SettingsPage`, `ComfySettingsCard`, `RunpodGpuSelectionPanel`, `ClaudeSettingsCard`, `MusicPublicationCard`, `TitleScore`, `HeaderChannelSwitcher`, `ProductTour`, `QualityScore`, `QuickPromptAntigravityAudit`, `SavedPromptPicker`. |
| **Fase F — QA Visual Completo, Polimento & Docs** | Final | Correções cirúrgicas oriundas da inspeção visual das 25 capturas reais: `AppSidebar` (`IA do Atlas` íntegro em `1366×768`), `EditorPage` (truncamento limpo do título no cabeçalho NLE), `ArtistIdentityPage` (empilhamento limpo dos cabeçalhos das pranchas CharacterSheet/BandSheet sem compressão nem concorrência de CTA), `ChannelsPage` (hierarquia de botão único primário), `RunpodGpuSelectionPanel` (`12px` floor), `ClaudeSettingsCard` (null-safety), `DESIGN.md` e documentação mestre atualizados. |

---

## 6. QA Visual Completo em Electron Chromium (25 Capturas Verificadas)

Todas as 22 telas principais em `1440×900` (`D:\Projetos\AtlasStudio-Design-Data\audit\full-system\`) e 3 telas críticas em `1366×768` (`D:\Projetos\AtlasStudio-Design-Data\audit\full-system-1366\`) foram capturadas no Chromium real do Electron e inspecionadas visualmente uma a uma:

- **Entrada & Navegação:** `01-login.png`, `02-home-navegacao.png` (`1440×900` + `1366×768`)
- **Clipe com IA (8 frentes):** `03-clipe-ia-hub.png`, `04-producao-visao-geral.png`, `05-analise-musical.png`, `06-direcao-criativa.png`, `07-biblia-visual-paleta.png`, `08-referencias-visuais.png`, `09-storyboard.png`, `10-producao-midia.png`
- **Artistas, Identidade & Estúdios de Mídia:** `11-canais-artistas.png`, `12-identidade-artista.png`, `13-flow-studio.png`, `14-lipsync-comfy.png`, `15-biblioteca-prompts.png`, `16-shorts-studio.png`
- **Editor de Vídeo NLE:** `17-editor-projetos.png`, `18-editor-principal.png` (`1440×900` + `1366×768`), `19-editor-diretor-ia.png`
- **Operação & Sistema:** `20-tarefas.png`, `21-financeiro.png` (`1440×900` + `1366×768`), `22-configuracoes.png`

---

## 7. Limitações Estruturais Documentadas Separadamente

1. **Testes acoplados a rótulos exatos de UI:** `studioDomain.test.ts` e suítes do renderer validam rótulos literais (`"Projetos finalizados"`, `"Identidade do artista"`, etc.); todos os rótulos contratuais e `data-testid` foram integralmente preservados.
2. **Arquivos legados não-roteados preservados intactos:** módulos históricos fora do roteamento ativo (`FlowVideoTab.tsx`, `AiStudioProjectHub.tsx`, `AiStudioDirectionTab.tsx`, `AiStudioReferencesTab.tsx`, `AiStudioScenesJobsTab.tsx`, `AiStudioDeliverySettingsTab.tsx`, `WelcomeSplash.tsx`, `WelcomePremiereV2.tsx`) e a abertura protegida `src/renderer/components/cinematic/*` não foram alterados para evitar qualquer regressão fora de escopo.
3. **Bandeiras remotas em `HomeMarketsCard`:** domínios externos (`flagcdn.com`) são bloqueados em perfis offline; há fallback tipográfico ISO (`DE`, `US`, `BR`) limpo sem quebrar o carregamento online.
4. **Operações da timeline NLE:** `timelineOps.ts`, persistência v71, restauro da montagem original da IA e reexportação foram preservados sem alteração de contrato; evoluções funcionais como altura variável individual por trilha ficam fora do escopo de design.

---

## 8. Estratégia de Integração Futura com `codex/desenvolvimento-local`

1. Aguardar conclusão e estabilização da frente **Real Production Lab (P06 + RunPod)** em `D:\Projetos\AtlasStudio-dev`.
2. Como os commits em `design/atlas-premium` tocam exclusivamente a camada visual (`globals.css`, primitivos UI, páginas/componentes do renderer, `DESIGN.md` e `runtimeEnvironment.ts`), executar rebase/merge controlado em worktree de integração limpa:
   - `git fetch` da base atualizada de `codex/desenvolvimento-local`.
   - Resolver conflitos pontuais apenas em arquivos JSX de UI (preservando integralmente qualquer nova lógica de domínio, IPC ou RunPod).
3. Executar o portão completo obrigatório: `node scripts/build-ai-studio-mcp.mjs` → `npm.cmd run typecheck` → `npm.cmd test -- --maxWorkers=2` → `npm.cmd run build` → `node scripts/check-build-freshness.mjs` → `boot-check.mjs`.

---

## 9. Como Abrir e Avaliar o *Atlas Studio — Design Lab*

Dois atalhos independentes na Área de Trabalho e scripts em `D:\Projetos\AtlasStudio-Design\scripts\`:

1. **`Atlas Studio — Design Lab (Vitrine).lnk`** (`scripts/launch-design-lab-showcase.vbs`):
   - Abre imediatamente uma janela desktop Electron (`1440×900`, 100% offline e isolada) carregada com fixtures cinematográficas para navegar livremente por **todos os módulos redesenhados** (Início, Clipe com IA, Direção Criativa, Bíblia Visual, Referências, Storyboard, Produção de Mídia, Canais, Identidade do Artista, Flow, LipSync, Prompts, Shorts, Editor NLE, Tarefas, Financeiro e Configurações) sem tocar em dados reais.
2. **`Atlas Studio — Design Lab.lnk`** (`scripts/launch-design-lab.vbs`):
   - Abre o **aplicativo Electron completo compilado** do Design Lab com perfil, banco SQLite, workspace e cache próprios em `D:\Projetos\AtlasStudio-Design-Data\`, selo `ATLAS STUDIO — DESIGN LAB` e todas as ferramentas pagas/filas automáticas bloqueadas.

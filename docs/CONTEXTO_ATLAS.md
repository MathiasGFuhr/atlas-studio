# CONTEXTO_ATLAS — índice por funcionalidade

> **Objetivo:** reduzir o tempo e os tokens gastos redescobrindo a arquitetura. Cada seção aponta os caminhos reais do código para um fluxo. **Quando uma descrição antiga divergir do código, o código prevalece.**
>
> Verificado em 13/12/2026 contra raiz `D:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`, HEAD `8ba5586`. Seções marcadas com ⚠ ainda precisam de verificação em profundidade.

## 0. Ponto de partida rápido

- **Instruções de trabalho:** `AGENTS.md` (autoridade) e `QWEN.md` (complemento). Ordem de validação canônica está no `AGENTS.md`.
- **Estado histórico:** `ATLAS-STATUS.md` (seções datadas ≠ estado atual) e `docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md` (v1.9 · 27/11/2026 — confirmar vigência antes de assumir).
- **Design:** `DESIGN.md`, `PRODUCT.md`, `docs/PARTITURA_PLANO_MESTRE.md`.
- **Programa de evolução (vigente):** `docs/PLANO_MESTRE_EVOLUCAO_ATLAS.md` (fases 00–08, consolidado em 13/12/2026). Checkpoint físico do estado atual: `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md`. Memória de desenvolvimento: `docs/DEV_MEMORY.md`.

## 1. Pontos de entrada e esqueleto

| Camada | Arquivo | Papel |
|---|---|---|
| Main process | `src/main/index.ts` → `src/main/boot.ts` | Bootstrap Electron: init DB, registro de handlers IPC, serviços de agente (Codex/Claude/Antigravity), ChatService, broker central MCP, AsyncJobManager, ComfyLipsync, filas Flow |
| Preload | `src/preload/index.ts` | Bridge `contextIsolation`; expõe `window.atlas` (tipo `AtlasApi`) |
| Renderer | `src/renderer/App.tsx` | `HashRouter` com páginas lazy-loadadas (`pageLoaders` / `shellLoaders`), `ActiveProjectProvider` (`src/renderer/hooks/useActiveProject.tsx`) e `ActiveProjectsBar` (`src/renderer/components/ActiveProjectsBar.tsx`) sincronizando o projeto ativo único entre Editor, Cortes, LipSync, Flow (`flowPromptSource.ts` por `projectId`) e Capas |
| Canais IPC (legado/geral) | `src/shared/types.ts` (const `IPC`, linha ~795) | Nomes de canal string-based: `projects:*`, `channels:*`, `tasks:*`, `videos:*`, `quickPrompts:*`, `lipSyncRefs:*`, `comfy:*`, `prompts:*`, `antigravity:*`, `claude:*`, `music:*`, `shorts:*`, `settings:*`, `workspace:*`, `account:*`, `teamChat:*`, `codex:*`, `agents:*`, `chat:*`, `dialog:*`, `system:*`, `editor:*`, `flowStudio:*` |
| Handlers IPC | `src/main/ipc/handlers.ts` (geral), `aiStudioHandlers.ts`, `flowStudioHandlers.ts`, `editorHandlers.ts`, `creativeRuntimeHandlers.ts` | Registro idempotente (`*HandlersRegistered`) |
| Banco SQLite | `src/main/db/database.ts`, `migrations.ts`, `seed.ts`, `backup.ts` | Migrações aditivas em `src/main/db/migrations.ts` (todas as `CREATE TABLE`); `backup.ts` + teste |
| Caminhos | `src/main/paths.ts` | `getDatabasePath()` = `<userData>/atlas-studio.db`; workspace em `<userData>/workspace` |
| API renderer | `src/renderer/lib/api.ts` | `getAtlasApi()` → `window.atlas` ou `mocks/mockApi.ts` fora do Electron |

Stack: Electron 45 (Node 24 embutido) + React 19 + Vite 7 + Vitest 3 + sql.js (WASM) + Zod 4. Vite alias: `@shared` → `src/shared` (`vite.config.ts`, `vitest.config.ts`).

### Desempenho da thread principal (15/12/2026)

- **Persistência do sql.js:** `src/main/db/database.ts`. `flushDatabasePersist()` é síncrono (export + gravação + fsync + rename, bloqueia a interface). Use-o só em encerramento ou antes de efeito externo irreversível. `requestDatabasePersistSoon()` grava de forma assíncrona, com os exports espaçados por 10× o custo do último (teto de 1 s). O group commit de `withSerializedDbMutation` (`src/main/services/aiStudio/dbMutationSerializer.ts`) e o broker MCP no modo `electron_main` usam esse caminho. `{ flush: 'immediate' }` e o broker avulso (CLI) continuam síncronos.
- **Diagnóstico:** `src/main/services/diagnostics/mainThreadResponsiveness.ts`, instalado no início de `runBootAtlasApp`, mede todos os `ipcMain.handle`. Ele grava no log diário (`<userData>/logs/atlas-AAAA-MM-DD.log`) os eventos `ipc.slow_handler` (bloqueio síncrono ≥ 150 ms ou resposta ≥ 3 s), `main.event_loop_stall` (pausa ≥ 250 ms, com os canais em execução) e `ipc.latency_report` (ranking ao fechar o app).
- **Renderer do AI Studio:** `mergeWorkspaceSnapshotPreservingUnchanged` (`studioDomain.ts`) mantém o snapshot anterior quando o polling de 6 s ou um evento não traz mudança. Os relógios de 1 s ficam em componentes próprios (`LiveElapsedClock.tsx` e `ReferenceBatchElapsedLabel`), para não redesenhar os módulos inteiros.

## 2. Editor e timeline

- **UI:** `src/renderer/components/editor/Timeline.tsx` (+ `TimelineClipView.tsx`, `PreviewPlayer.tsx`, `ExportModal.tsx`, painéis de biblioteca em `src/renderer/components/editor/*`).
- **Lógica pura compartilhada:** `src/shared/editor/timelineOps.ts`, `types.ts`, `effectsCatalog.ts`, `musicVideoFinishingPass.ts` (cada um com `.test.ts` ao lado — este é o melhor lugar para regras de timeline testáveis).
- **Persistência:** tabela `editor_projects` (colunas `timeline_json`, `ai_original_timeline_json`, `timeline_version`, `last_export_path`) em `src/main/repositories/editorRepository.ts` — commit otimista via `timeline_version`; `computeEditorTimelineHash` no topo do arquivo.
- **IPC:** canais `editor:*` (`src/shared/types.ts` linha ~1084), handlers em `src/main/ipc/editorHandlers.ts` (`registerEditorHandlers`): `create/update/remove`, `restoreAiOriginal`, `upgradeFramesToVideos`, `runAiDirector`, sessões do diretor criativo (`*DirectorSession`), `export*`.
- **Diretor IA do editor:** `src/main/services/editor/EditorAiDirectorService.ts`; sessão MCP em `src/main/services/editor/editorMcpSession.ts`.
- **Chat agêntico do AI Director (8B + Unificação):** envio por `editor:startChatTurn` (ack imediato) + eventos `editor:chatTurnEvent` + `editor:cancelChatTurn`/`getActiveChatTurn`; gerenciador `src/main/services/editor/EditorChatTurnManager.ts`, contratos puros `src/shared/editor/editorChatTurn.ts` e contexto sob demanda `src/shared/editor/agenticChatContext.ts` (`chat_light`/`music`/`edit`/`visual_flow`/`review`); rota leve `conversation_light` sem MCP para conversa simples e fluxo agêntico unificado (`runUnifiedAgenticChatTurn`) com ferramentas MCP sob demanda, `consultationTurn` estrutural e limites anti-loop no broker (`maxToolCalls`/`maxConsecutiveIdenticalCalls`); streaming do Claude via `onTextDelta` em `ClaudeService.runAuthorizedPrompt` e suporte conversacional MCP em `AntigravityService.runAgenticChatTurn`; latência no log `editor.chat_turn.latency`. UI em `src/renderer/components/editor/AiDirectorLibraryPanel.tsx` (aberto pela ferramenta "Editar IA" do `MediaPanel.tsx`). Na rota `flow_visual` (`ChatFlowVisualGenerator.ts`), respeita permissões (`creativeFreedom`), modelos reais e `flowModality` da produção: opera em `planOnly` (manual, 0 créditos) por padrão e dispara automaticamente quando autorizado no painel `CinematicExpansionPanel.tsx` (mantendo `expansion_request_flow_broll` travada no MCP pelo `CostPolicyGate`).
- **Vínculo Editor ↔ Clipe com IA ↔ Google Flow:** `src/main/services/aiStudio/productionDossier.ts` é a fonte única da produção de origem (vínculo explícito → `editorProjectId` → mais recente da mesma música; nunca por nome), dos conceitos/ideias criativas (`ai_studio_concepts`), das referências visuais da Bíblia (`ai_studio_reference_graphs`), do projeto do Flow (bindings → grafo → cost ledger) e das imagens de cena (`refId` `frame:<cena>`). Alimenta o prompt do chat (resumo + conceito aprovado + status ao vivo da sessão de expansão em todo turno agêntico; todas as ideias, referências visuais, cenas, prompts e direção visual no escopo `visual_flow`, mantido em follow-ups de status como `"nao ta gerando nada"`), `get_production_context_manifest`, `get_storyboard_and_assets`, `create_contact_sheet { storyboardFrames: true | productionReferences: true }` e `expansion_plan_cinematic_brolls`, em que `proposals[].requiredReferenceIds` define o quadro inicial (cláusulas negativas como `"no vocal lip-sync"` não disparam bloqueio falso em `validateAndEnrichExpansionPrompt`). O link colado no chat salva o vínculo quando ainda não existe um. Na primeira geração autorizada, uma produção sem vínculo pode criar um projeto no Flow. A fila confirma o ID pelo job ou pela lista atual de projetos e salva o vínculo para os frames, vídeos e lotes seguintes. Se o primeiro envio ficar incerto, a fila reconcilia o projeto pendente antes de pedir qualquer nova criação. O planejamento não gera nada: o disparo pago segue bloqueado na sessão do editor. O botão ao lado do chat aciona `prepare_broll` com o contexto da produção e uma sessão MCP limitada a leitura e `expansion_plan_cinematic_brolls`. Em "Revisar plano antes" (`assisted`), o plano fica disponível no botão "Gerar N B-rolls". O clique (`generate_broll`) envia a sessão indicada pela fila nativa sem passar pelo modelo e adiciona os vídeos prontos às mídias do projeto. Em "Aplicar direto", o botão "Criar B-rolls" e os pedidos de criação (`wantsFlowGeneration`) enviam ao Flow o plano salvo no turno e inserem os vídeos prontos na timeline. Lotes com mais de 8 cenas sem quantidade especificada ficam aguardando o botão de geração. O botão "Acompanhar Flow" abre o progresso da sessão. Na fila global (`FlowExpansionQueueBridge`), a expansão usa chave isolada (`buildExpansionQueueRunKey`) e prioridade `manual` por padrão para não ficar retida atrás de lotes de imagens de outras produções, expondo `queueWaitReasons` em `expansion_get_session_status`. Teste: `productionDossier.integration.test.ts`.
- **Mapa musical e revisão do B-roll:** `editorMusicalMap.ts` lê o áudio master na janela em que está na timeline, alinha a letra com a posição do clipe e reaproveita as marcações de seção. A mesma análise orienta o chat e o planejador MCP. Se faltarem marcações, o contexto apresenta as seções como estimadas. No Electron, `FlowBrollArtisticReview.ts` avalia quadros do take com referências aprovadas e quadros vizinhos, depois da verificação técnica. Usa o provedor do controle visual da produção ou o diretor selecionado no Editor. Reprovações concretas alimentam o replanejamento. Uma avaliação inconclusiva pausa a cena com o vídeo baixado preservado para reavaliação pela mesma fila.
- **Fila do Flow e nomes MCP:** expansões do editor entram no `FlowDispatchGovernor` com chave própria (`buildExpansionQueueRunKey`, `exp:<run>`), então pausar a produção no Clipe com IA não trava a cena pedida no editor, nem o contrário. O `agy` descarta em silêncio ferramentas cujo nome completo (`mcp_<plugin>_<servidor>_<ferramenta>`) passa de 64 caracteres: mantenha curtos `AGY_MCP_PLUGIN_NAME` e o `serverName` da sessão.
- **Edição do clipe inteiro em etapas:** pedido de clipe inteiro em modo de execução (provedor de IA, fora do modo assistido) sai do turno único em `executeChatTurnRoute` e vai para `src/main/services/editor/stagedEditRunner.ts`: planejamento em leitura → uma sessão nova do provedor por trecho (24 chamadas cada, até 2 sessões quando necessário) → revisão renderizada da montagem. A edição só conclui quando os recibos `render_timeline_proxy` e `inspect_render` cobrem a revisão atual com áudio onde aplicável. Uma segunda passagem inspeciona as janelas faltantes em leitura. A evidência da revisão segue disponível ao retomar uma sessão pausada. Regras puras e instruções em `src/shared/editor/stagedEdit.ts`; progresso em `%userData%/editor-staged-edits/<projeto>.json` (`StagedEditJobStore.ts`). Falha ou cancelamento pausa; "continue a edição" retoma, inclusive após reiniciar. `expansion_control_session` fica negada nessas sessões porque `resume` dispara gerações no Flow. Testes: `stagedEdit.test.ts` e `stagedEdit.integration.test.ts`.
- **Como verificar:** `npm.cmd test -- --maxWorkers=2` cobre `timelineOps.test.ts`, `musicVideoFinishingPass.test.ts`, `migrations.test.ts`; UI exige smoke `boot-check.mjs` (ver AGENTS.md).

## 3. Chat com IA (Atlas Chat / agentes)

- **UI:** `src/renderer/components/chat/` (`ChatDock.tsx`, `ChatAgentBar.tsx`, `ChatActionCards.tsx`); shell lazy em `App.tsx`.
- **Serviço:** `src/main/services/chat/ChatService.ts` (classe em linha 167; `sendMessage`, `confirmActions`, `resolveClientContext`); contexto de workspace em `chat/workspaceBriefing.ts`; anexos em `chat/attachments.ts`.
- **Provedores de modelo:** `src/main/services/agents/` — `AgentModelProvider.ts`, `AgentModelCatalog.ts`, `CodexModelProvider.ts`, `ClaudeModelProvider.ts`, `AntigravityModelProvider.ts`, descoberta em `agentModelDiscovery.test.ts`.
- **Persistência:** tabelas `chat_conversations`, `chat_messages`, `chat_action_logs` (migração ~linha 1390 de `src/main/db/migrations.ts`); repositório `src/main/repositories/chatRepository.ts`.
- **IPC:** canais `chat:*` e `agents:*` em `src/shared/types.ts`; handlers em `src/main/ipc/handlers.ts`.
- **Como verificar:** testes em `src/main/services/agents/*.test.ts`; ações do chat passam por `src/main/services/actions/AtlasActionRegistry.ts` (com teste próprio).

## 4. Referências visuais do projeto (AI Studio)

- **UI:** `src/renderer/components/aiStudio/` — `AiStudioReferencesTab.tsx`, `ReferenceApprovalModal.tsx`, `ManualSheetCropModal.tsx`, `studio/StudioReferencesModule.tsx`; página `src/renderer/pages/AiStudioPage.tsx`; workspace em `studio/StudioWorkspaceShell.tsx`.
- **Serviços:** `src/main/services/aiStudio/` — `ReferenceBatchService.ts` (lotes de referência, guards de perspectiva em linha ~176), `FlowReferenceGenerationService.ts`, `ReferenceVisualQcService.ts`, `ArtistSheetInterpreterService.ts`, `ArtistSheetVisionService.ts`, `AiStudioVisualBibleP06Engine.ts`.
- **Persistência:** tabelas `ai_studio_reference_graphs`, `ai_studio_reference_batches`, `ai_studio_generation_reference_audits`, `ai_studio_visual_bibles`, `artist_profiles` — todas em `src/main/db/migrations.ts`; acesso via `src/main/repositories/aiStudioRepository.ts` (objeto `aiStudioRepository`, linha ~134).
- **Contratos Zod:** `src/shared/aiStudio/contracts.ts` (schemas de tool do broker e IPC).
- **Hierarquia de referências:** `src/shared/aiStudio/flowIngredientHierarchy.ts` (código é autoridade sobre documentos antigos).
- **Como verificar:** `src/main/services/aiStudio/aiStudioReferenceBatchEtapa4C.test.ts`, `aiStudioReferenceHierarchy.test.ts`, `artistIdentityEtapa4A.test.ts`.

## 5. Geração de cenas e B-roll no Google Flow

- **UI:** `src/renderer/components/flow/` (`FlowComposer.tsx`, `BatchEditor.tsx`, `FlowApprovedImagesBrowserModal.tsx`), `src/renderer/pages/FlowWorkspacePage.tsx`, `FlowPromptsPage.tsx`, `studio/StudioUnifiedBrollBatchPanel.tsx`, `StudioMediaProductionModule.tsx`.
- **Serviço central:** `src/main/services/aiStudio/FlowSceneAndBrollService.ts` (classe linha 659; timeouts de poll em linhas 262–283).
- **Provedor HTTP e compatibilidade FlowPilot:** `src/main/services/flow/video/FlowPilotHttpProvider.ts` conversa com o sidecar FlowPilot em `http://127.0.0.1:47820` (`DEFAULT_FLOWPILOT_HTTP_URL`, linha 103; `/health` linha 883; `POST /jobs` erro linha 1739; token em `resolveFlowPilotToken`). Hook ESM versionado em `flowCompatRegistry.ts` / `flowPilotSelectorCompatHooks.ts` (`selector-v7`, hook `6.13.0`, 21 regras: abre aba `Projects` na home nova do Flow dez/2026, dispensa walkthrough `Skip` e garante composer clássico via Settings fail-closed); desempacotado em `asarUnpack` (`package.json`) e resolvido fora de `app.asar` por `FlowPilotServiceManager.ts`. Modos **Automático** e **Manual (`00_Flow`)** coexistem no Clipe com IA (`automaticFlowGenerationEnabled = true` em `src/shared/aiStudio/types.ts`); catálogo fallback em `src/shared/flowVideo.ts` inclui `Nano Banana 3`, `Nano Banana 2.1`, `Nano Banana 2 Lite`, `Omni 1.2 Flash` e `Veo 3.1 - Lite`.
- **Governança:** `src/main/services/flow/FlowDispatchGovernor.ts` (fila/governor compartilhado), `flowPilotIdleGate.ts` (espera piloto ocioso; auto-teste cacheado), `flowErrorTaxonomy.ts` (classificação de erros + backoff), `flowGenerationRequestLimit.ts` (limite de submissões), `flowInstanceIsolation.ts` (bloqueia 47820/47821 em testes), `FlowBridgeServer.ts` (porta 47821).
- **Capacidade viva do lote de frames/B-roll:** `SceneFrameBatchService.runMultiQueueCoordinator` relê `getProviderCapabilitiesSnapshot` durante o lote (`refreshProviderConcurrency`: 60 s conectado, 10 s quando a sondagem inicial falhou; configurável por `providerCapacityRefreshIntervalMs`). Antes, um lote iniciado com o FlowPilot ainda subindo ficava preso em 1 raia até o fim. Teste: `imageGenerationConcurrencyOptimization.test.ts` ("relê a capacidade").
- **Extensão Chrome:** `extensions/atlas-flow-lipsync/` (service worker + sidepanel; bundle via `npm run extension:build` → `scripts/build-flow-extension.mjs`).
- **Persistência:** tabelas `flow_video_batches`, `flow_video_scenes`, `flow_video_jobs`, `flow_video_assets`, `flow_images_meta`, `flow_ref_tags`, `flow_lipsync_scenes` (`migrations.ts` ~linhas 1582–1700); repositórios `src/main/repositories/flowVideoRepository.ts`, `flowImagesRegistry.ts`, `flowStudioRepository.ts`.
- **IPC:** canais `flowStudio:*` (`src/shared/types.ts`); handlers `src/main/ipc/flowStudioHandlers.ts`.
- **Como verificar:** `flowCompat/flowReliabilityHardening.test.ts`, `flowPilotConcurrencyPatch.test.ts`, `flowGenerationRequestLimit.test.ts`, `ComfyClient.test.ts`. Antes de tocar o piloto real: `http://127.0.0.1:47820/health` e `%LOCALAPPDATA%\FlowPilot\jobs` (regra do AGENTS.md).

## 6. LipSync no ComfyUI/RunPod

- **UI:** `src/renderer/pages/LipSyncRefsPage.tsx`, `src/renderer/components/lipsync/ComfyQueueDock.tsx`, `src/renderer/hooks/useComfyQueue.ts`, `studio/StudioManualFlowComfyPanel.tsx`, `StudioComfyTargetPicker.tsx`.
- **Execução:** `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` (classe linha 636; retry RunPod em `RUNPOD_TRANSIENT_RETRY_DELAYS_MS` linha 453; pod temporário com `TEMP_POD_MAX_LIFETIME_MINUTES = 180`).
- **RunPod:** `src/main/services/aiStudio/RunpodPilotWatchdog.ts`, `RunpodTempPodRegistry.ts`, `RunpodProductionBindingStore.ts`, `RunpodGpuTelemetryStore.ts`, `Ltx23PodProvisioningService.ts`; `src/main/services/comfy/` (`ComfyClient.ts`, `comfyStore.ts`, `runpod/comfyPodInventory.ts`, `ltx25AutoProvisioner.ts`).
- **Coordenação de filas:** `ComfyMultiProjectQueueCoordinator.ts`, `ComfySceneBatchDispatcher.ts`, `PersistentProductionQueueStore.ts` (filas `flow_image` / `flow_video` / `comfy_lipsync` — ver QWEN.md §3).
- **QC Python:** `resources/lipsync-qc/` (`atlas_lipsync_qc.py`, `calibrate.py`); ambiente de modelos em `resources/ltx-environment/`.
- **Persistência:** tabelas `lipsync_refs`, `comfy_batches`, `comfy_jobs`, `ai_studio_comfy_scene_batches`, `ai_studio_runpod_temp_pods`, `ai_studio_runpod_production_bindings`, `runpod_gpu_metrics` (`migrations.ts` ~linhas 531–612, 2386–2573); `src/main/repositories/lipSyncRefRepository.ts`.
- **IPC:** canais `comfy:*` (bloco extenso em `src/shared/types.ts`, inclui start/stop de pods RunPod e preparação de testes controlados).
- **Como verificar:** `ComfyClient.test.ts`, `comfyPodInventory.test.ts`, `ltx25AutoProvisioner.test.ts`, `comfySceneConcurrency.test.ts`, `runpodMultiGpuPerProduction.test.ts`.

## 7. Orquestrador de produção e broker MCP (transversal)

- **Máquina de estados:** `src/main/services/aiStudio/AiStudioProductionOrchestrator.ts` (classe linha 474; `production_state` em `ai_studio_runs`; constantes de retomada autônoma linhas 443–446; `OWN_COMFY_URL_SCENE_CONCURRENCY = 1` linha 293).
- **Jobs assíncronos:** `AiStudioAsyncJobManager.ts` (política de checkpoint com teste próprio), `AiStudioSpecialistOrchestrator.ts`, `AtlasToolsExecutor.ts`.
- **Broker MCP central:** `src/main/services/aiStudio/mcp/atlasCentralBroker.ts` (trava de dono do DB em `getDbOwnerLockPath`; `startElectronInProcessCentralBroker`; `forwardRpcToCentralBroker`); bundle gerado por `node scripts/build-ai-studio-mcp.mjs` — **obrigatório antes dos testes de concorrência**.
- **Portão do QC musical:** `auditMusicAnalysisQuality` (`src/shared/aiStudio/musicQualityControl.ts`) separa `passed` (tudo alinhado) de `blocking` (`isMusicQcBlocking`). Só bloqueia com timestamps/cortes inválidos (`MUSIC_QC_BLOCKING_ISSUE_CODES`) ou cobertura da letra < 30% (`MUSIC_QC_MIN_LYRICS_COVERAGE_TO_PROCEED`, letra provavelmente errada). Reconhece coros/ad-libs de borda entre parênteses (`preferRawMixFirst`, reanalisados no mix original em `MusicAnalysisPipelineService.ts` cache `2.1.0`) e versos colados após o fim físico do áudio (`< 0,85s`), evitando alertas falsos; `cutPlanner.ts` exige energia DSP ambígua substancial (`>= 3s` e `>= 22%`) para pedir revisão em trechos instrumentais. Gate em `AiStudioProductionOrchestrator` (`music_qc_failed`) e reaproveitamento em `readCompletedMusicAnalysis`. Testes: `musicAnalysisEngine.test.ts` e `p03SyncClassificationAndCuts.test.ts`.
- **Revisão da estrutura da música:** a análise aguarda a confirmação em `StudioMusicAnalysisModule.tsx` antes de gerar propostas em qualquer modo. O usuário escolhe Canto, Instrumental, Plateia ou Banda + instrumental por trecho. A revisão é persistida por produção e vinculada à versão dos cortes em `musicStructureReview.ts`. Os tempos, legendas e áudio master seguem disponíveis para a montagem. As escolhas orientam o conceito, o Mapa de Cobertura e o storyboard. O Mapa de Cobertura confere se cada escolha aparece no intervalo confirmado.
- **Fase de storyboard:** `AiStudioStoryboardService.ts` + `src/shared/aiStudio/storyboardEngine.ts`; colunas `storyboard_phase`, `storyboard_phase_json` em `ai_studio_runs`.
- **Motor criativo aberto:** `src/main/services/creativeEngine/OpenCreativeEngineOrchestrator.ts`, `MontageLabService.ts`, `src/main/services/creativeEngine/CinematicExpansionOrchestrator.ts` (importado em `boot.ts`).
- **Tabelas de produção:** `ai_studio_runs`, `ai_studio_concepts`, `ai_studio_scenes`, `ai_studio_scene_assets`, `ai_studio_approvals`, `ai_studio_idempotency`, `ai_studio_cost_ledger`, `ai_studio_production_queues` (`migrations.ts` ~linhas 1824–2450).

## 8. Comandos de verificação

Ordem canônica (detalhes e smoke no `AGENTS.md` / `QWEN.md`):

1. `npm.cmd run typecheck` — 0 erros (`tsc` em `tsconfig.node.json`, `tsconfig.web.json` e `extensions/atlas-flow-lipsync/tsconfig.json`).
2. `node scripts/build-ai-studio-mcp.mjs` — bundle do broker antes dos testes de concorrência.
3. `npm.cmd test -- --maxWorkers=2` — Vitest (`vitest.config.ts`: `src/**/*.test.ts`, setup `isolatedProfile.setup.ts` + `automaticFlowMode.setup.ts`, timeout 20 s).
4. `npm.cmd run build` → `node scripts/check-build-freshness.mjs` (`"fresh": true`).
5. Smoke: `scripts/cinematic/preview/boot-check.mjs` (bloco PowerShell no AGENTS.md).

## 9. Lacunas de verificação ⚠

Itens ainda não confirmados linha a linha neste checkout — verificar no código antes de depender deles:

- **Canais IPC do AI Studio:** `src/main/ipc/aiStudioHandlers.ts` registra handlers (função `registerAiStudioHandlers`, linha 259), mas o mapa de nomes de canais usado por ele **não foi localizado** (`QWEN.md` fala em 23 canais Zod — confirmar onde esse mapa vive).
- **Migração v71** (montagem original da IA no editor): o mecanismo de versionamento em `migrations.ts` não foi auditado; confirmar número real da migração antes de citar.
- **`ManualFlowKitService.ts` / `ManualFlowFolderWatcher.ts`** (fluxo manual do Flow): existência confirmada, fluxo interno não rastreado.
- **`OpenCreativeEngineOrchestrator` e `CinematicExpansionOrchestrator`:** relação entre os dois motores criativos e com o `EditorAiDirectorService` não documentada aqui.
- **`flowStudioRepository.ts` vs `flowVideoRepository.ts`:** separação de responsabilidade entre eles não rastreada.
- **Documentos `docs/` antigos** (auditorias 02–03/12, `IMAGES_FIRST_*`): históricos; tratar como hipótese, nunca como estado atual.
- **`extensions/atlas-flow-lipsync`**: apenas mapeado por estrutura; contrato sidepanel↔main não verificado.
# 02 — Registro Mestre de Defeitos (Defect Register — Fechamento Final)

**Atualizado em:** 2026-12-05 · **Baseline inicial:** `f1fdce6` → **Candidato validado:** `9e0d0c3` (`codex/desenvolvimento-local` e `integ/beta-unified`)  
**Resumo consolidado:** **26/26** grupos de defeitos (`14 P0 · 33 P1 · 15 P2 · 4 P3` mapeados em `ATLAS-QA-001`..`ATLAS-QA-026`) **corrigidos, cobertos por testes permanentes de regressão e validados em passada única** (`274/274` arquivos ativos, `1.840/1.840` testes aprovados, `0` falhas, `typecheck` 0 erros, `lint` 0 erros).

| ID | Prioridade | Onda | Estado Final | Commit | Teste de Regressão Permanente |
|---|---|---|---|---|---|
| `ATLAS-QA-001` | P0 | A | `RESOLVED` | `1348237` | `src/main/securityAndFoundationWaveA.test.ts` |
| `ATLAS-QA-002` | P0 | A | `RESOLVED` | `1348237` | `src/main/securityAndFoundationWaveA.test.ts` |
| `ATLAS-QA-003` | P0 | A | `RESOLVED` | `1348237` | `src/main/securityAndFoundationWaveA.test.ts`, `ipcRegistrationAudit.test.ts` |
| `ATLAS-QA-004` | P1 | A+F | `RESOLVED` | `1348237`, `127cb6e` | `MotionAndFfmpegEngine.test.ts` (3/3 consecutivos sem `catch {}`), `McpAndAssetBridge.test.ts` |
| `ATLAS-QA-005` | P1 | A | `RESOLVED` | `1348237` | `src/main/securityAndFoundationWaveA.test.ts`, `hubDiagnosticsStorageAndAutonomy.test.ts` |
| `ATLAS-QA-006` | P1 | A | `RESOLVED` | `1348237` | `npm.cmd run lint` (0 erros), `npm.cmd run build` + `check-build-freshness.mjs` |
| `ATLAS-QA-007` | P0 | B-C | `RESOLVED` | `d8a3378` | `autonomyAndBarrierWaveBC.test.ts`, `imagesFirstVideosSecond.acceptance.test.ts` (14/14) |
| `ATLAS-QA-008` | P0 | B-C | `RESOLVED` | `d8a3378` | `autonomyAndBarrierWaveBC.test.ts` |
| `ATLAS-QA-009` | P1 | B-C | `RESOLVED` | `d8a3378` | `autonomyAndBarrierWaveBC.test.ts`, `autonomousRecoveryDefinitive.test.ts` (20/20) |
| `ATLAS-QA-010` | P1 | B-C | `RESOLVED` | `d8a3378` | `autonomyAndBarrierWaveBC.test.ts`, `runpodBootAndFinalizeProtection.test.ts` (6/6) |
| `ATLAS-QA-011` | P1 | B-C | `RESOLVED` | `d8a3378` | `autonomyAndBarrierWaveBC.test.ts`, `photographicRealismPolicy.test.ts` |
| `ATLAS-QA-012` | P2 | B-C | `RESOLVED` | `d8a3378` | `imagesFirstVideosSecond.acceptance.test.ts`, `impeccable detect --changed` |
| `ATLAS-QA-013` | P0 | D-E | `RESOLVED` | `573b3c6` | `flowAndRunpodWaveDE.test.ts`, `runpodIntelligentGpuSelection.test.ts` (13/13) |
| `ATLAS-QA-014` | P0 | D-E | `RESOLVED` | `573b3c6` | `flowAndRunpodWaveDE.test.ts`, `runpodBootAndFinalizeProtection.test.ts` |
| `ATLAS-QA-015` | P0 | B-C+Reg | `RESOLVED` | `d8a3378`, `9e0d0c3` | `aiStudioUncappedConsumption.test.ts`, `autonomyAndBarrierWaveBC.test.ts` |
| `ATLAS-QA-016` | P1 | D-E | `RESOLVED` | `573b3c6` | `flowAndRunpodWaveDE.test.ts`, `FlowPilotHttpProvider.test.ts`, `FlowVideoQueueService.test.ts` |
| `ATLAS-QA-017` | P1 | D-E | `RESOLVED` | `573b3c6` | `flowAndRunpodWaveDE.test.ts`, `ComfyClient.test.ts` |
| `ATLAS-QA-018` | P0 | F | `RESOLVED` | `127cb6e` | `aiDirectorAndStockWaveF.test.ts`, `OpenCreativeEngineOrchestrator.test.ts` |
| `ATLAS-QA-019` | P0 | F+Reg | `RESOLVED` | `127cb6e`, `9e0d0c3` | `aiDirectorAndStockWaveF.test.ts`, `AntigravityService.test.ts`, `EditorAiDirectorService.test.ts` |
| `ATLAS-QA-020` | P1 | F | `RESOLVED` | `127cb6e` | `aiDirectorAndStockWaveF.test.ts`, `autonomousCinematicBrollExpansion.test.ts` (40/40) |
| `ATLAS-QA-021` | P1 | F | `RESOLVED` | `127cb6e` | `aiDirectorAndStockWaveF.test.ts`, `stockAndResearch.test.ts`, `stockMediaIntegrations.test.ts` |
| `ATLAS-QA-022` | P2 | F | `RESOLVED` | `127cb6e` | `aiDirectorAndStockWaveF.test.ts` |
| `ATLAS-QA-023` | P0 | G-H | `RESOLVED` | `f046e4b` | `src/main/editorShortsRuntimeWaveGH.test.ts`, `ShortsProjectService.test.ts`, L3 real Shorts MP4 |
| `ATLAS-QA-024` | P1 | G-H | `RESOLVED` | `f046e4b` | `src/main/editorShortsRuntimeWaveGH.test.ts`, `CreativeRuntimeService.test.ts`, `CreativeToolkitService.test.ts` |
| `ATLAS-QA-025` | P1 | G-H | `RESOLVED` | `f046e4b` | `src/main/editorShortsRuntimeWaveGH.test.ts`, `timelineOps.test.ts` (33/33), `exportPlan.test.ts` (12/12) |
| `ATLAS-QA-026` | P1/P2 | G-H | `RESOLVED` | `f046e4b` | `src/main/editorShortsRuntimeWaveGH.test.ts` (com `initDatabase()` completo v75) |

---

## Detalhamento das Correções e Evidências por Onda

### Onda A (`1348237`) — Fundação, Segurança P0/P1, Persistência, ESLint e Teardown Windows
- **`ATLAS-QA-001` [P0]:** `CreativeSandboxService.runSandboxedJsGenerator` blindado para passar apenas primitivas JSON serializadas ao contexto `node:vm` com `codeGeneration: { strings: false, wasm: false }` — bloqueando escape via `Object['const'+'ructor']('return process')()`.
- **`ATLAS-QA-002` [P0]:** `settingsRepository.ts` bloqueia leitura das 8 chaves privadas `comfy*` em `get()` e grava apenas o patch público alterado em `update()` (preservando blobs DPAPI/cofre sem re-serialização destrutiva); `logger.ts` aplica redação de credenciais (Bearer/Basic/API keys/querystrings/env) **antes** do truncamento de 400 chars; `codex/transport.ts` redige `mcp_servers.*.env=` nos logs.
- **`ATLAS-QA-003` [P0]:** `motionTitleExportRenderer.ts` refatorado para `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true` com `win.webContents.ipc` isolado, preload mínimo e FFmpeg gerenciado/encerrado no Main em `finally`, escapando `</` em scripts inline.
- **`ATLAS-QA-004` [P1]:** `MotionCompositionEngine.ts` envia `Browser.close` via CDP, aguarda encerramento real com fallback `taskkill /PID /T /F`, passa `--disable-crash-reporter --no-crash-upload --disable-breakpad` para evitar `chrome_crashpad_handler` órfão, rejeita Promises CDP pendentes em `ws.close` e limpa `.chrome-ephemeral` de forma assíncrona com retentativas limitadas (e diferimento seguro com warning se o Windows AV ainda segurar handle). `MotionAndFfmpegEngine.test.ts` teve o `catch {}` mascarador removido e passou `3/3` execuções consecutivas.
- **`ATLAS-QA-005` [P1]:** Corrigida verificação invertida de disco (`D:` saudável, `E:` desencorajado) em `storageManagementService.ts`; `deleteRun` protege `D:\Projetos\*`, `D:\AtlasStudio-CreativeRuntime`, `D:\Canais Youtube`, `D:\AtlasBackups`; `FlowPilotServiceManager.ts` bloqueia metacaracteres `cmd.exe` e limita recursão; `FlowBridgeServer.ts` usa `crypto.timingSafeEqual` e `flowIngest.ts` restringe origens válidas; `comfy/index.ts` bloqueia metadados SSRF e valida origem antes de enviar auth salva; `handlers.ts`/`profilePhoto.ts` expandem bloqueio de extensões perigosas e caminhos UNC; `CreativeCodeLabRunner.ts` sanitiza `recipeId` e escape de aspas no `drawtext`; `McpFlowProvider.ts` bloqueia comandos shell arbitrários e grava downloads atomicamente; `index.ts`/`AppUpdateService.ts` adicionam guarda `will-navigate` e limpeza de timers no shutdown.
- **`ATLAS-QA-006` [P1]:** Corrigidos todos os **8 erros ESLint** (incluindo bug real de regex Python `r"\\[[^\\]]+\\]"` em `transcribeLocal.ts:327`); retry `EPERM`/`EBUSY` no rename atômico em `database.ts`; backup único pré-lote e transação SQL por migração em `migrations.ts`; `package.json` `"build"` executa `build-ai-studio-mcp.mjs` antes de `vite build && write-build-info.mjs`; `launch-beta-pilot.ps1` prefere `D:\Projetos\AtlasStudio-Piloto\user-data`; escritas atômicas em `ideaStore.ts`, `AgentModelCache.ts`, `editorMedia.ts`; removido `fix-imports.mjs` obsoleto.

### Ondas B e C (`d8a3378`, alinhamento `9e0d0c3`) — Autonomia, Barreira Images-First, Watchdog e Realismo
- **`ATLAS-QA-007` [P0]:** Fechados bypasses da barreira Images-First (fail-closed em exceções do `ComfyMultiProjectQueueCoordinator`, `phaseState === null`, enforcement em `AtlasToolsExecutor` e `Orchestrator.enqueueGeneration`, `allScenes` em `autonomous_bounded`, `isImageFileDecodable` em `submitBrollVideoAsync` e `storyboardPhaseMachine`, bloqueio de `videoDispatchAllowed` em `completed`).
- **`ATLAS-QA-008` [P0]:** `FlowGlobalQueueWatchdogService` trata `uncertain_needs_reconciliation` fail-closed mesmo com `providerJobId === null`; higiene de runs concluídos inclui `'paused'`; watchdog periódico de 120s conectado com `FlowPilotHttpProvider` somente leitura no `AiStudioProductionOrchestrator`.
- **`ATLAS-QA-009` [P1]:** Guardas contra reativação em `paused`/`cancelled`/`completed`/`exported`/`reopened_by_user`; limpeza de `autonomousAdvanceTimers`; invocação de `onPerformancesFinished` em erro do coordenador (sem stall silencioso); liberação de reservas locais sem `providerJobId` em `finalizeRun`.
- **`ATLAS-QA-010` [P1]:** Precedência de `ATLAS_ALLOW_BOOT_QUEUE_RESTORE=1` corrigida em `flowInstanceIsolation.ts`; startup `getFlowAccountCapabilities` e hooks de boot protegidos pelo perfil de isolamento.
- **`ATLAS-QA-011` [P1]:** Corrigida colisão da preposição portuguesa `"no "` com a negação inglesa `"no "` em `photographicRealismPolicy.ts`.
- **`ATLAS-QA-012` [P2]:** Separados schemas `singer_solo` vs `singer_with_band` em `ReferenceVisualQcService.ts` e corrigidos rótulos/estados enganosos em `StudioUnifiedBrollBatchPanel.tsx`.
- **`ATLAS-QA-015` [P0]:** Removido `expectedFreeOnly = false` hardcoded; modalidade autoritativa `run.productionConfig.flowModality === 'free_only'` agora impõe bloqueio estrito contra fallback pago silencioso (`FREE_MODALITY_BECAME_PAID`), preservando execução direta quando o usuário seleciona `auto`/`allow_paid` (`9e0d0c3`).

### Ondas D e E (`573b3c6`) — Google Flow/FlowPilot e ComfyUI/RunPod/LTX-2.3
- **`ATLAS-QA-013` [P0]:** Bloqueada promoção de candidato `COMMUNITY` para Prioridade 2 com Network Volume (que exige `SECURE` e podia ultrapassar \$1,11/h); desativada apropriação de volumes genéricos do usuário e de Pods manuais RUNNING; revalidação de preço força `cloud: 'SECURE'` quando há Network Volume.
- **`ATLAS-QA-014` [P0]:** `recoverOrphanTemporaryPods('boot')` respeita `FORBID_ALL_PAID_TOOLS`/`ATLAS_ISOLATED_TEST_INSTANCE` e ignora `bindingStore` residual no boot para encerrar Pods temporários órfãos; preservada compatibilidade legada via `resolveProductionLtxPreset`; guarda `FORBID_ALL_PAID_TOOLS` antes de `createNetworkVolume`/`startPod`/`queuePrompt`.
- **`ATLAS-QA-016` [P1]:** Deadlines de 120s/180s, erro explícito em download sem assets, arquivo `.part` único com limpeza e retry Windows em `FlowPilotHttpProvider.ts`; separação de erros incertos pós-submissão (`isUncertainPostSubmitError`) fail-closed em `FlowVideoQueueService.ts`.
- **`ATLAS-QA-017` [P1]:** `hasUnknownHourlyPrice` em `RunpodMultiGpuPanelSummary` e UI exibindo `"tarifa pendente"` em vez de `"US$ 0.00/h"`; timeouts finitos (`60s/180s/300s`) e retry Windows em `ComfyClient.ts`; abort/pause/90min deadline e detecção de desaparecimento de `/queue` no polling ComfyUI; checagem de disco/SHA-256 escopada em `Ltx23PodProvisioningService.ts`.

### Onda F (`127cb6e`, alinhamento `9e0d0c3`) — AI Director, Editor MCP, Standalone, Stock e Tipografia
- **`ATLAS-QA-018` [P0]:** Eliminado fallback silencioso para heurísticas locais em `OpenCreativeEngineOrchestrator` e `EditorAiDirectorService` (`failClosedOnAiProviderError: true` para sessões com Claude/Codex/Antigravity); em modo explícito de contingência, expõe `aiProviderFallbackUsed: true`, `aiProviderError` e `operationalStage: 'completed_with_warnings'`.
- **`ATLAS-QA-019` [P0]:** `atlasCentralBroker.ts` contabiliza `result.isError === true` como `status: 'error'` com resumo real e aplica `BrokerSessionToolPolicy` (filtrando `tools/list` e rejeitando `tools/call` não autorizados para `creativeFreedom` e modo `assisted`); `editorMcpSession.ts` gera nome de servidor único para Antigravity; `CreativeRuntimeMcpExtension.ts` usa `ownerUserId` autenticado e pasta sob `userData` (nunca `process.cwd()`); `EditorAiDirectorService` recarrega mutações MCP da timeline, omite falso aviso MCP em Claude HTTP API, remove nome hardcoded de artista e evita assets órfãos em modo `assisted`; `AntigravityService` suporta `enforceTimeout: true` preservando modo ilimitado para etapas longas do AI Studio.
- **`ATLAS-QA-020` [P1]:** `get_timeline`, `timeline_apply_patch` e `timeline_validate` suportam projetos standalone do Editor (`music_project_id = null`); `FlowSceneAndBrollService` aceita `allowStandaloneWithoutGraph` para `NARRATIVE_BROLL` sem exigir grafo prévio (mantendo proteção total em cenas vocais/identidade); `resumeSession` usa `userData`; botões de início de expansão planejada expostos em `AiDirectorLibraryPanel` e `CinematicExpansionPanel`.
- **`ATLAS-QA-021` [P1]:** `StockFootageEngineService` sonda dimensões reais de imagens (`probeImageFileDimensions`) sem chamar `probeVideo` (evitando exclusão por `Duration: N/A`), sonda mídia real de `personal_library`, envia `orientation` dinâmica ao Pexels (`portrait`/`square`/`landscape`), grava downloads/ledger atomicamente e contabiliza `validatedCount`, `importedCount` e `usedInTimelineCount`.
- **`ATLAS-QA-022` [P2]:** `add_opening_title` preserva templates de texto válidos não-motion (`title-quote`, etc.); R3 respeita `clip.locked`; até 4 `directorCustomCompositions` são renderizadas.

### Ondas G e H (`f046e4b`) — Shorts, Creative Runtime, Editor Manual, Desempenho e Configurações
- **`ATLAS-QA-023` [P0]:** Removida degradação silenciosa em `ffmpegVideo.ts` (não remove legendas nem enquadramento/logo silenciosamente em erro); `IPC.shorts.export` bloqueia sobrescrita do vídeo original; `ShortsAdjustModal` aplica debounce de 250ms; `shortsThumbnail.ts` limpa pôsteres obsoletos e aplica cooldown de 60s contra tempestades de FFmpeg.
- **`ATLAS-QA-024` [P1]:** `CreativeRuntimeService` não reporta mais aproximações OpenCV/U2Net como `productionReady` para RIFE/Real-ESRGAN/SAM2 e remove caminhos hardcoded `C:\Projetos\AtlasStudio-*-PoC`; `CreativeToolkitService` consulta o estado real do runtime para `three-js`, `blender` e stack Python isolada.
- **`ATLAS-QA-025` [P1]:** `useEditorHistory` + `EditorPage` usam `rebase()` preservando pilha Undo em atualizações externas; `timelineOps.ts` e `Timeline.tsx` impõem `clip.locked` em todas as mutações; `PreviewPlayer` preserva o último frame no fim da timeline; `MediaPanel` faz lazy-load das miniaturas; `exportPlan.ts` + `editorExport.ts` resolvem fonte TrueType local Windows (`segoeui.ttf`/`arial.ttf`) para `drawtext`.
- **`ATLAS-QA-026` [P1/P2]:** `editorHandlers.ts` elimina scan O(N×M) em `IPC.editor.list` pré-carregando runs uma única vez; `channelRepository.remove` desvincula `editor_projects.channel_id` e remove `artist_profiles` órfãos; `SettingsPage` salva apenas diff sujo com estado `saving`, validação de workspace e tratamento `try/catch`; `AiDirectorLibraryPanel` corrige teardown cíclico do `setInterval` de polling; logs correlacionados adicionados ao `OpenCreativeEngineOrchestrator`.

---

## Defeitos Conhecidos Remanescentes
- **Nenhum defeito P0 ou P1 aberto no escopo local validado.**
- **Pendências externas / escopo planejado (documentadas honestamente na Matriz QA-01..QA-48):**
  - `Release Studio`: classificado como `PLANEJADO (NÃO FUNCIONAL — Etapa 1 documental apenas, 0 runtime)` (`QA-39`).
  - `L5` (gerações reais externas Google Flow / ComfyUI / RunPod) e `L6` (aceite artístico humano): não executados por exigirem autorização expressa de custo e revisão humana.
  - `98` warnings pré-existentes de `@typescript-eslint/no-unused-vars` (P3 cosmético, `0` erros ESLint).

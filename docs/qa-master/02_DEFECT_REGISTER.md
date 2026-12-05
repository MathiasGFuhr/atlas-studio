# 02 — Registro Mestre de Defeitos (Defect Register)

**Atualizado em:** 2026-12-04 · **Build base:** `f1fdce6` (`codex/desenvolvimento-local`)  
**Total inicial auditado:** **14 P0** · **33 P1** · **15 P2** · **4 P3** (consolidados em 26 grupos de correção rastreáveis abaixo).

---

## Onda A — Fundação, Segurança, Persistência, Build e Teardown Windows

```text
ID: ATLAS-QA-001
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: CreativeSandboxService — sandbox JS (node:vm)
Producao/perfil: Global (Creative Runtime / Code Lab)
Build/commit: f1fdce6
Passos e resultado observado: runSandboxedJsGenerator injeta construtores do host realm (Object, Array, Math, JSON, PARAMS) em vm.createContext; Object['const'+'ructor']('return process')() escapa da denylist regex e do codeGeneration:{strings:false} do contexto guest.
Resultado esperado: Execução JS criativa totalmente isolada sem acesso a construtores/objetos do host realm; qualquer tentativa de Function/process escape falha com EvalError/erro bloqueado.
Evidencia inicial: src/main/services/creativeRuntime/CreativeSandboxService.ts:258-274
Causa raiz: Comprovada — passagem direta de referências do host realm para sandboxGlobal.
Correcao: Pendente (Onda A)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: RCE no processo Main a partir de código gerado por IA.
Commit: Pendente
Pendencia e proximo passo: Isolar contexto V8 com primitivas JSON apenas e criar teste de regressão de escape.
```

```text
ID: ATLAS-QA-002
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: settingsRepository + logger + codex/transport — sigilo e integridade de credenciais
Producao/perfil: Global (Configurações, RunPod, ComfyUI, HF, S3, Codex MCP)
Build/commit: f1fdce6
Passos e resultado observado: (1) settingsRepository.PRIVATE_SECRET_KEYS omite as 8 chaves comfy* (comfyRunpodApiKey*, comfyHttpAuth*, comfyHfToken*, comfyRunpodS3Creds*), expondo-as via IPC.settings.get ao renderer e regravando-as com JSON.stringify em qualquer settingsRepository.update(); (2) logger.ts:45 trunca strings >400 chars ANTES de aplicar regexes de redação (vazando ATLAS_BROKER_TOKEN/Bearer/chaves); (3) codex/transport.ts:169 loga args com -c mcp_servers.*.env contendo ATLAS_BROKER_TOKEN.
Resultado esperado: Zero exposição de credenciais ao renderer, zero corrupção em settingsRepository.update(), redação de segredos aplicada antes do truncamento sem apagar mensagens normais, args sensíveis redigidos no transport.
Evidencia inicial: src/main/repositories/settingsRepository.ts:24-31,100-115,190-237; src/main/services/logging/logger.ts:44-50; src/main/services/codex/transport.ts:169
Causa raiz: Comprovada — lista PRIVATE_SECRET_KEYS incompleta + update() regravando todas as chaves da tabela + ordem truncamento→redação em logger.ts.
Correcao: Pendente (Onda A)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Exposição de segredos e corrupção de tokens RunPod/ComfyUI/HF.
Commit: Pendente
Pendencia e proximo passo: Corrigir settingsRepository, logger e codex/transport com testes de regressão.
```

```text
ID: ATLAS-QA-003
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: motionTitleExportRenderer — BrowserWindow worker de títulos animados
Producao/perfil: Editor / Exportação com AtlasMotion
Build/commit: f1fdce6
Passos e resultado observado: Cria BrowserWindow oculta com nodeIntegration:true, contextIsolation:false, sandbox:false; executa spawn(ffmpeg) dentro do renderer sem registrar no silentProcessManager nem matar o processo FFmpeg no timeout/erro; escapedPayloadPath não escapa </script>.
Resultado esperado: BrowserWindow com contextIsolation:true, nodeIntegration:false, sandbox:true, preload restrito, FFmpeg gerenciado e encerrado no Main em finally, dados seguros contra </script>.
Evidencia inicial: src/main/services/editor/motionTitleExportRenderer.ts:113,222-227,457-467,524-526
Causa raiz: Comprovada — execução privilegiada no renderer em vez de IPC para o Main.
Correcao: Pendente (Onda A)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: RCE trivial em caso de XSS no worker + processo FFmpeg órfão consumindo CPU/travando arquivos.
Commit: Pendente
Pendencia e proximo passo: Refatorar worker para preload sandboxed + encode FFmpeg no processo Main.
```

```text
ID: ATLAS-QA-004
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: MotionCompositionEngine + MotionAndFfmpegEngine.test.ts — Teardown Windows EPERM e vazamento Chromium
Producao/perfil: Creative Runtime / Windows
Build/commit: f1fdce6
Passos e resultado observado: MotionCompositionEngine.ts:394-406 chama chromeProc.kill() assíncrono sem Browser.close nem esperar término da árvore de processos filhos antes de fs.rmSync(chromeProfileDir); connectCdpWebSocket não rejeita Promises pendentes em ws.close; MotionAndFfmpegEngine.test.ts:24-28 mascara EPERM com catch {}.
Resultado esperado: Encerramento determinístico da árvore Chromium (Browser.close + wait exit + taskkill /T /F) antes de remover .chrome-ephemeral; teste sem catch {} silencioso passando 3/3 vezes no Windows.
Evidencia inicial: src/main/services/creativeRuntime/MotionCompositionEngine.ts:35-81,197-198,393-406; MotionAndFfmpegEngine.test.ts:21-30
Causa raiz: Comprovada — teardown assíncrono não aguardado no Windows deixando handles abertos em .chrome-ephemeral.
Correcao: Pendente (Onda A)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Vazamento de processos Chromium e falha EPERM recorrente (QA-48).
Commit: Pendente
Pendencia e proximo passo: Corrigir teardown em MotionCompositionEngine e remover catch {} em MotionAndFfmpegEngine.test.ts.
```

```text
ID: ATLAS-QA-005
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Segurança IPC, SSRF, Processos, Caminhos D: e Hardening
Producao/perfil: Global (Main / IPC / FlowPilot / FlowBridge / ComfyClient / CodeLab / Updates)
Build/commit: f1fdce6
Passos e resultado observado: (a) storageManagementService.ts:137 desencoraja disco D: (invertido após migração para SSD D:); (b) AiStudioProductionOrchestrator.ts:9489 deleteRun não protege D:\Projetos\*; (c) FlowPilotServiceManager.ts:69-88 interpola caminhos em cmd.exe /c (injeção &,|,%,^) e tryAcquireStartLock tem recursão infinita; (d) FlowBridgeServer.ts:231 não usa timingSafeEqual e /api/ingest-4k faz unlinkSync em caminho arbitrário; (e) ComfyClient.ts:273 envia Authorization salva para baseUrl arbitrário em testConnection (SSRF/leak); (f) handlers.ts openPath omite .lnk/.url/.jar/.py/.iso/.vhd e UNC, e readImageDataUrl lê UNC/qualquer pasta; (g) CreativeCodeLabRunner.ts:398 path traversal em recipeId + escape ' quebrado em drawtext; (h) McpFlowProvider aceita mcpCommand irrestrito via IPC; (i) AppUpdateService timers sem cleanup em before-quit; (j) mainWindow sem guarda will-navigate.
Resultado esperado: Todos os vetores fechados com validação explícita e testes unitários de segurança.
Evidencia inicial: Ver Auditoria Onda A Seções 2.1 e 3.3.
Causa raiz: Comprovada em cada arquivo citado.
Correcao: Pendente (Onda A)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Alta segurança (SSRF, RCE, exclusão arbitrária, falso alerta de disco D:).
Commit: Pendente
Pendencia e proximo passo: Aplicar pacote de hardening Onda A com suíte de testes de segurança.
```

```text
ID: ATLAS-QA-006
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Persistência SQLite, Atomicidade em Disco, ESLint (8 erros) e Build/Freshness/Launcher
Producao/perfil: Dev e Beta Unificado
Build/commit: f1fdce6
Passos e resultado observado: (a) npm.cmd run lint falha com 8 erros (incluindo bug real de regex Python r"\[[^\]]+\]" em transcribeLocal.ts:327); (b) package.json:22 build não roda build-ai-studio-mcp.mjs antes de write-build-info.mjs; (c) database.ts:484 cai para writeFileSync in-place sem retry no renameSync; (d) migrations.ts:415 roda steps sem transação SQL e faz backup repetido a cada step no loop; (e) escritas diretas não atômicas em StockFootageEngineService, McpFlowProvider, EditorAiDirectorService, ideaStore, AgentModelCache, editorMedia; (f) launch-beta-pilot.ps1:22 hardcoda C:\Projetos\AtlasStudio-Piloto\user-data; (g) fix-imports.mjs obsoleto na raiz.
Resultado esperado: Lint 0 erros, regex Whisper corrigida, SQLite com retry no rename + transação por migração + 1 backup pré-lote, escritas críticas atômicas, build alinhado ao freshness e launcher usando caminho físico D:.
Evidencia inicial: Baseline lint exit 1; database.ts:484; migrations.ts:415; package.json:22; launch-beta-pilot.ps1:22
Causa raiz: Comprovada.
Correcao: Pendente (Onda A)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Integridade do SQLite, confiabilidade de builds e transcrição Whisper.
Commit: Pendente
Pendencia e proximo passo: Corrigir e validar na Onda A.
```

---

## Ondas B e C — Autonomia Operacional, Filas, Isolamento de Boot, Barreira Images First e Realismo

```text
ID: ATLAS-QA-007
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: Barreira Images First, Videos Second (5 bypasses + duplo fail-open RunPod)
Producao/perfil: Pipeline de Produção Storyboard (Flow + ComfyUI/RunPod)
Build/commit: f1fdce6
Passos e resultado observado: (1) AtlasToolsExecutor flow_generate_broll e comfy_generate_lipsync não validam barreira; (2) Orchestrator.enqueueGeneration não valida barreira; (3) ComfyMultiProjectQueueCoordinator.ts:1137-1144 faz fail-open (return true) no catch de canProvisionForRun e Orchestrator:522-534,3350 faz fail-open se fase retornar null; (4) SceneFrameBatchService.ts:1365 scope='broll_only' ignora imagens de performance pendentes; (5) FlowSceneAndBrollService.submitBrollVideoAsync checa apenas existsSync sem isImageFileDecodable; (6) storyboardPhaseMachine.ts:736 não passa isImageDecodable para videos.*.prepared e linha 822 omite !completed.
Resultado esperado: Barreira fail-closed em 100% dos pontos de despacho e provisionamento, verificando existência + decodificação real + aprovação de todas as imagens obrigatórias da produção.
Evidencia inicial: Ver Auditoria Onda B/C P0-2 e P2-5.
Causa raiz: Comprovada.
Correcao: Pendente (Onda B/C)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Quebra de regra inegociável + contratação prematura de GPU paga.
Commit: Pendente
Pendencia e proximo passo: Fechar todos os 5 bypasses e fail-opens com testes de regressão.
```

```text
ID: ATLAS-QA-008
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: Watchdog global Flow, fila manual persistida e anti-duplicidade sem providerJobId
Producao/perfil: Autonomia Operacional (Onda B)
Build/commit: f1fdce6
Passos e resultado observado: (1) restorePersistedQueuesOnBoot passa provider:null ao watchdog (pula inspeção remota) e nenhum setInterval agenda watchdog periódico; (2) watchdogReport.rehydratableQueueItems é descartado no boot e enqueueGeneration(lipsync_video) grava comfy_lipsync sem payload.scenes (preso eternamente em queued); (3) FlowGlobalQueueWatchdogService.ts:420 só trava reenvio incerto quando ledger.providerJobId é não-nulo — timeout antes do jobId permite duplicata paga.
Resultado esperado: Watchdog periódico real com provider quando autorizado, fail-closed para ledger incerto mesmo sem providerJobId até reconciliação remota, fila persistida consistente sem itens zumbis.
Evidencia inicial: aiStudioHandlers.ts:1180; Orchestrator:7093-7114,9929-9937; FlowGlobalQueueWatchdogService.ts:242-279,420-459
Causa raiz: Comprovada.
Correcao: Pendente (Onda B)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Duplicação paga de jobs Flow e paradas permanentes após reinício.
Commit: Pendente
Pendencia e proximo passo: Corrigir watchdog, guarda anti-duplicidade e re-hidratação na Onda B.
```

```text
ID: ATLAS-QA-009
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Transições de pausa/cancelamento/finalização/reopen e stalls silenciosos 100% IA
Producao/perfil: Orquestração autônoma (Onda B)
Build/commit: f1fdce6
Passos e resultado observado: (1) advanceAutonomousPipeline:8386-8392 usa && em vez de ||, permitindo que reopenRun (reopened_by_user) dispare gerações pagas automaticamente; (2) pauseRun/finalizeRun não limpam autonomousAdvanceTimers e finalizeRun não libera reservas ledger reserved sem provider_job_id; (3) ComfyMultiProjectQueueCoordinator:1380-1397 não chama onPerformancesFinished no catch (stall silencioso); (4) scheduleAutonomousAdvanceAt:8329 descarta agendamento urgente se houver timer longo; (5) autonomousPerfRecoveryRounds incrementa antes da execução.
Resultado esperado: Pausas, cancelamentos, finalizações e reaberturas 100% respeitados; falhas transitórias retomam automaticamente sem stall silencioso.
Evidencia inicial: Orchestrator:2105,8329,8386-8392,8704-8711,9206-9391; ComfyMultiProjectQueueCoordinator.ts:739,1380-1397
Causa raiz: Comprovada.
Correcao: Pendente (Onda B)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Reativação indevida paga ou parada silenciosa de produção 100% IA.
Commit: Pendente
Pendencia e proximo passo: Corrigir máquina de transições e timers na Onda B.
```

```text
ID: ATLAS-QA-010
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Isolamento de boot (flowInstanceIsolation.ts, aiStudioHandlers.ts, boot.ts)
Producao/perfil: Instâncias isoladas / smoke / FORBID_ALL_PAID_TOOLS
Build/commit: f1fdce6
Passos e resultado observado: (1) flowInstanceIsolation.ts:85-92 sobrescreve allowBootQueueAutoRestore para false mesmo com ATLAS_ALLOW_BOOT_QUEUE_RESTORE=1 em tempWorkspace; (2) forbidPaidTools pula higiene local gratuita no boot; (3) getFlowAccountCapabilities(startup) em clone isolado pode acionar FlowPilotServiceManager.ensureStarted() mutando o FlowPilot vivo; (4) boot.ts:168-177 chama recoverActive* e recoverOrphanTemporaryPods fora da guarda de isolamento.
Resultado esperado: Isolamento hermético de instâncias de teste/clones, precedência correta de flags e higiene local preservada quando seguro.
Evidencia inicial: flowInstanceIsolation.ts:59-97; aiStudioHandlers.ts:1169-1188; boot.ts:168-177
Causa raiz: Comprovada.
Correcao: Pendente (Onda B)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Interferência de testes/clones no FlowPilot/RunPod real.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda B com testes em runpodBootAndFinalizeProtection.test.ts.
```

```text
ID: ATLAS-QA-011
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Política de Realismo Fotográfico (photographicRealismPolicy.ts)
Producao/perfil: Planejamento, Prompts e QC (Onda C)
Build/commit: f1fdce6
Passos e resultado observado: Regex \bno\s+[^.;!\n]+ trata a preposição portuguesa "no" ("no inverno com neve", "no palco com fumaça de palco", "no estúdio com partículas") como negação inglesa "no", truncando detecção de fenômenos justificados e pulando sanitização de clichês.
Resultado esperado: Diferenciar negação inglesa real ("no haze", "no dust", "no fog", "no artificial...") da preposição portuguesa "no <substantivo>".
Evidencia inicial: src/shared/aiStudio/photographicRealismPolicy.ts:106,122-125,326,364
Causa raiz: Comprovada.
Correcao: Pendente (Onda C)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Quebra da política de realismo em prompts/contextos em português.
Commit: Pendente
Pendencia e proximo passo: Corrigir regex e adicionar testes bilíngues PT/EN na Onda C.
```

```text
ID: ATLAS-QA-012
Prioridade: P2
Estado: reproduzido
Modulo/fluxo: Contadores honestos da UI + Colisão de schema QC concorrente
Producao/perfil: Painel de Produção / ReferenceVisualQcService (Ondas B/C)
Build/commit: f1fdce6
Passos e resultado observado: (1) StudioUnifiedBrollBatchPanel.tsx:610 exibe "Em andamento." mesmo quando pausado/parado, :95-96 conta pending como aprovado, :138 conta queued como submitted, :634-651 exibe alerta vermelho em auto-correção normal; (2) snapshot.queueStatus agrega contadores globais entre produções; (3) ReferenceVisualQcService.ts:895-901 grava schemas singer_solo e singer_with_band no mesmo arquivo JSON concorrentemente.
Resultado esperado: Contadores escopados por run, rótulos fiéis ao estado real e arquivos de schema separados por categoria.
Evidencia inicial: StudioUnifiedBrollBatchPanel.tsx:95-96,138,610,634-651; ReferenceVisualQcService.ts:895-901
Causa raiz: Comprovada.
Correcao: Pendente (Ondas B/C)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Painel enganoso e race condition de QC em concorrência.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda B/C.
```

---

## Ondas D e E — Google Flow / FlowPilot & ComfyUI / RunPod / LTX-2.3 Storage

```text
ID: ATLAS-QA-013
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: RunPod — Bypass do teto de US$ 1,11/h ao montar Network Volume com candidato COMMUNITY
Producao/perfil: ComfyUI / RunPod (Onda E)
Build/commit: f1fdce6
Passos e resultado observado: runpodGpuSelection.ts:2070-2073 promove tier2CommunityCandidates com networkVolumeId e cloud:'COMMUNITY'; ComfyLipsyncExecutionService.ts:3148 revalida preço COMMUNITY mas linha 3328-3330 cria o Pod em cloud:'SECURE' sem revalidar securePrice; se createPod devolver cost:null, guarda pós-criação (3436) é ignorada.
Resultado esperado: Network Volume SEMPRE exige cloud:'SECURE' validado contra o teto ANTES de createPod; nunca promover COMMUNITY para SECURE sem preço SECURE confirmado <= teto; fail-closed se custo for desconhecido/acima do teto.
Evidencia inicial: runpodGpuSelection.ts:1949-2073; ComfyLipsyncExecutionService.ts:3148-3153,3328-3330,3366,3434-3456
Causa raiz: Comprovada.
Correcao: Pendente (Onda E)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Contratação de GPU acima do teto autorizado de US$ 1,11/h.
Commit: Pendente
Pendencia e proximo passo: Corrigir planejamento + pré-validação + guarda pós-criação na Onda E.
```

```text
ID: ATLAS-QA-014
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: RunPod — recoverOrphanTemporaryPods('boot') bloqueado pelo próprio crash E sem guarda de isolamento
Producao/perfil: Boot / RunPod (Onda E)
Build/commit: f1fdce6
Passos e resultado observado: (1) No boot após crash, bindingStore.listBusyPodIds() contém o Pod do crash anterior e impede recoverOrphanTemporaryPods('boot') de encerrá-lo (fica faturando até 180 min); (2) boot.ts:177 chama recoverOrphanTemporaryPods sem checar isolamento/FORBID_ALL_PAID_TOOLS, permitindo clone de teste derrubar Pod real.
Resultado esperado: No boot, considerar apenas Pods em uso ativo na memória do processo atual (ou reconciliar antes); nunca chamar API RunPod a partir de instâncias isoladas ou com FORBID_ALL_PAID_TOOLS=1.
Evidencia inicial: boot.ts:177,187-189; ComfyLipsyncExecutionService.ts:656-671; RunpodTempPodRegistry.ts:271-273
Causa raiz: Comprovada.
Correcao: Pendente (Onda E)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Faturação órfã após crash ou terminação indevida de Pod de produção.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda E com testes de regressão.
```

```text
ID: ATLAS-QA-015
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: Google Flow — expectedFreeOnly hardcoded como false ignorando flowModality:'free_only'
Producao/perfil: Referências, Frames e B-rolls no Flow (Onda D)
Build/commit: f1fdce6
Passos e resultado observado: FlowReferenceGenerationService.ts:1413, FlowSceneAndBrollService.ts:2283,4556,4724, Orchestrator:7311 e AtlasToolsExecutor:3464,3576,3633 fixam expectedFreeOnly=false, permitindo fallback pago silencioso mesmo quando o usuário selecionou flowModality='free_only'.
Resultado esperado: Respeitar flowModality='free_only' do run/request em 100% dos despachos Flow, bloqueando qualquer fallback pago silencioso.
Evidencia inicial: Ver Auditoria Onda D P0-7.
Causa raiz: Comprovada.
Correcao: Pendente (Onda D)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Consumo não autorizado de créditos Flow em produções free_only.
Commit: Pendente
Pendencia e proximo passo: Propagar flowModality/expectedFreeOnly corretamente na Onda D.
```

```text
ID: ATLAS-QA-016
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: FlowPilotHttpProvider & FlowVideoQueueService — hangs de download e duplicidade em timeout de submit
Producao/perfil: Google Flow (Onda D)
Build/commit: f1fdce6
Passos e resultado observado: (1) downloadExistingMedia (FlowPilotHttpProvider.ts:996-1031) usa timeoutMs:0 em loop infinito e copyFileSync não atômico; (2) downloadAsset (:1882-1929) sem AbortSignal/timeout, .part compartilhado sem cleanup em erro e renameSync sem retry Windows; (3) FlowVideoQueueService (:190,1660-1704,1834-1879) retenta timeout de POST /jobs com nova idempotencyKey sem reconciliar, criando jobs e projetos remotos duplicados.
Resultado esperado: Deadlines reais, downloads atômicos/limpos com retry EBUSY, e reconciliação fail-closed em timeout de submit.
Evidencia inicial: FlowPilotHttpProvider.ts:996-1031,1882-1929; FlowVideoQueueService.ts:190,1660-1704,1781,1834-1879
Causa raiz: Comprovada.
Correcao: Pendente (Onda D)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Hangs indefinidos e duplicidade de jobs/projetos no Flow.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda D.
```

```text
ID: ATLAS-QA-017
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: RunPod / ComfyUI / LTX-2.3 — apropriação de recursos, legado ltx-2.5, integridade/timeouts e UI US$ 0.00/h
Producao/perfil: ComfyUI / RunPod (Onda E)
Build/commit: f1fdce6
Passos e resultado observado: (1) runpodGpuSelection.ts:1478,2281 apropria Pods manuais de terceiros (userRunningFallbackPods) e volumes não-Atlas (fallbackUserStorage); (2) ComfyLipsyncExecutionService.ts:1610 quebra produções legadas ltx-2.5 ao usar assertSupportedLtxPreset; (3) FORBID_ALL_PAID_TOOLS não bloqueia startPod, createNetworkVolume nem queuePrompt; (4) Ltx23PodProvisioningService:880,1055,1253,1404 tem fail-open de integridade/espaço, loop infinito se bootstrap travar e re-hash de 100% do volume; (5) Polling ComfyUI (4106-4156) e ComfyClient (12-15) têm timeouts 0/infinitos sem checar cancelamento/pausa/queue; (6) RunpodGpuSelectionPanel:297,387,494 exibe "US$ 0.00/h" quando há GPU ativa com tarifa pendente.
Resultado esperado: Zero apropriação, legado ltx-2.5 preservado, FORBID_ALL_PAID_TOOLS integral, verificação fail-closed + timeouts reais + UI honesta.
Evidencia inicial: Ver Auditoria Onda E P1-9..P1-14 e P2-8..P2-9.
Causa raiz: Comprovada.
Correcao: Pendente (Onda E)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Gastos indevidos, apropriação de recursos e telemetria enganosa.
Commit: Pendente
Pendencia e proximo passo: Corrigir todos os itens na Onda E com testes.
```

---

## Onda F — AI Director, Editor com IA, Expansão Cinematográfica e Stock

```text
ID: ATLAS-QA-018
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: OpenCreativeEngineOrchestrator & EditorAiDirectorService — fallback silencioso para motor local
Producao/perfil: Editor com IA (Onda F)
Build/commit: f1fdce6
Passos e resultado observado: directProduction() descarta falha de Claude/Codex/Antigravity (void aiOutcome), compila via motor local, mas marca providerUsed = input.provider e status = 'completed', exibindo sucesso do provedor na UI.
Resultado esperado: Quando o provedor selecionado (Claude/Codex/Antigravity) falha, não mentir sucesso nem trocar silenciosamente para motor local — falhar explícito com erro acionável (ou só executar modo Local quando escolhido explicitamente pelo usuário).
Evidencia inicial: OpenCreativeEngineOrchestrator.ts:1525-1663,2164,2179; EditorAiDirectorService.ts:1118-1124
Causa raiz: Comprovada.
Correcao: Pendente (Onda F)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Resultado enganoso (usuário crê que Claude/Codex/Antigravity editou).
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda F com teste de regressão de falha do provedor.
```

```text
ID: ATLAS-QA-019
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: Contrato MCP do Editor — enforcement creativeFreedom, preservação de mutações MCP, Broker isError e Antigravity/Claude API
Producao/perfil: Editor com IA / MCP (Onda F)
Build/commit: f1fdce6
Passos e resultado observado: (1) Sessão MCP expõe ferramentas pagas sem validar creativeFreedom e fixa ownerUserId:'local_default' em expansion_request_flow_broll; (2) EditorAiDirectorService.ts:1105 sobrescreve mutações feitas via MCP pela timeline carregada antes da sessão; (3) atlasCentralBroker.ts:395 ignora rpcRes.result.isError (contabiliza 100% dos erros de tool como ok); (4) Claude API alega MCP ativo sem anexar MCP; (5) Antigravity usa nome global fixo 'atlas_editor' (corrida) e ignora timeoutMs (fixa 0).
Resultado esperado: Enforcement real de permissões no MCP, mutações MCP preservadas/recarregadas antes de mesclar, erros isError contabilizados corretamente, Claude API honesto, Antigravity sem colisão de nome e respeitando timeout.
Evidencia inicial: Ver Auditoria Onda F P0-F2, P0-F3 e P1-F6.
Causa raiz: Comprovada.
Correcao: Pendente (Onda F)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Bypass de permissões financeiras e perda de edições feitas via MCP.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda F com testes de integração MCP.
```

```text
ID: ATLAS-QA-020
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Projetos avulsos (standalone), modo assisted e resumeSession
Producao/perfil: Editor com IA / Expansão Cinematográfica (Onda F)
Build/commit: f1fdce6
Passos e resultado observado: (1) Projetos avulsos (music_project_id=null) falham em Flow Image Expansion (VISUAL_DEPENDENCY_GRAPH_MISSING) e em MCP get_timeline / timeline_apply_patch (EDITOR_PROJECT_NOT_FOUND / PROJECT_NOT_FOUND); (2) Modo assisted trava em phase_a_planning sem botão para disparar expansão; (3) resumeSession sem outputDir grava fora do workspace (parent de process.cwd()); (4) EditorAiDirectorService.ts:861 hardcoda filename de artista específico.
Resultado esperado: Projetos avulsos 100% funcionais em MCP e expansão; modo assisted acionável; resumeSession dentro de userData/workspace; sem filename de artista hardcoded.
Evidencia inicial: Ver Auditoria Onda F P1-F4, P1-F5 e P1-F7.
Causa raiz: Comprovada.
Correcao: Pendente (Onda F)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Quebra de QA-28 e escrita fora do workspace.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda F com testes standalone.
```

```text
ID: ATLAS-QA-021
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: StockFootageEngineService — acervo pessoal, imagens stock, Pexels aspect e contadores reais
Producao/perfil: Editor com IA / Stock (Onda F)
Build/commit: f1fdce6
Passos e resultado observado: (1) Acervo pessoal fabrica 1920x1080/8s sem FFprobe; (2) Imagens stock falham em probeVideo (Duration:N/A -> duration:0) e são deletadas; (3) Pexels hardcoda orientation=landscape; (4) Resumo e UI não distinguem validado/importado/usado na timeline final.
Resultado esperado: Probe real para vídeos e validação real para imagens (sem apagar imagens válidas), orientação Pexels dinâmica e contadores verdadeiros (encontrado/selecionado/baixado/validado/importado/usado).
Evidencia inicial: Ver Auditoria Onda F P1-F8.
Causa raiz: Comprovada.
Correcao: Pendente (Onda F)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Falha em QA-30 e estatísticas enganosas.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda F com testes de imagem/vídeo/acervo pessoal.
```

```text
ID: ATLAS-QA-022
Prioridade: P2
Estado: reproduzido
Modulo/fluxo: Tipografia, Composições 2-4, Trava manual em R3, Assets órfãos e recordAiAssembledTimeline
Producao/perfil: Editor com IA (Onda F)
Build/commit: f1fdce6
Passos e resultado observado: (1) add_opening_title sobrescreve templates válidos não-motion; (2) apenas 1ª composição customizada é renderizada; (3) remediação R3 ignora clip.locked; (4) modo assisted persiste assets órfãos antes de aplicar; (5) EditorAiDirectorService grava via updateProject marcando has_manual_edits=true.
Resultado esperado: Preservar templates válidos, renderizar múltiplas composições autorizadas, respeitar clip.locked, manter restauração IA intacta.
Evidencia inicial: Ver Auditoria Onda F P2-F9.
Causa raiz: Comprovada.
Correcao: Pendente (Onda F)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Fidelidade artística e proteção de edições manuais.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda F.
```

---

## Ondas G e H — Creative Runtime, Editor Manual, Shorts, Configurações, Artistas e Desempenho

```text
ID: ATLAS-QA-023
Prioridade: P0
Estado: reproduzido
Modulo/fluxo: Shorts — degradação silenciosa no export FFmpeg + proteção do arquivo original + tempestade de FFmpeg nos sliders
Producao/perfil: Shorts Studio (Onda G/H)
Build/commit: f1fdce6
Passos e resultado observado: (1) ffmpegVideo.ts:186-196 engole erros e re-exporta silenciosamente sem legendas ou sem filterComplex (enquadramento/logo); (2) IPC.shorts.export não impede sobrescrever job.sourcePath no Save Dialog; (3) ShortsAdjustModal dispara updateClip+FFmpeg sem debounce a cada movimento de slider e useShortsGeneration chama ensureShortsClipPosters a cada 2,5s.
Resultado esperado: Export falhar explicitamente ou avisar qualquer limitação; bloqueio absoluto contra sobrescrever vídeo fonte; debounce nos sliders e posters sem loop de FFmpeg.
Evidencia inicial: ffmpegVideo.ts:186-196; handlers.ts:1163-1172,1224-1295; ShortsAdjustModal.tsx:197-216; useShortsGeneration.tsx:138-156
Causa raiz: Comprovada.
Correcao: Pendente (Onda G)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Corrupção potencial de vídeo fonte e entrega silenciosa de Short quebrado.
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda G com teste de regressão.
```

```text
ID: ATLAS-QA-024
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Creative Runtime — honestidade de capacidades (OpenCV vs modelos neurais) + caminhos C:\Projetos + contradição Toolkit
Producao/perfil: Creative Runtime (Onda G)
Build/commit: f1fdce6
Passos e resultado observado: (1) CreativeRuntimeService declara RIFE, Real-ESRGAN e SAM2 como installed/ready/productionReady usando aproximações OpenCV DISOpticalFlow / Lanczos4 / u2netp.onnx; (2) CreativeToolkitService contradiz CreativeRuntimeService declarando three-js e opencv/librosa como installed:false; (3) caminhos hardcoded C:\Projetos\AtlasStudio-*-PoC em CreativeRuntimeService, CreativeToolkitService e TypographyAndResourcesService.
Resultado esperado: Distinguir claramente aproximação local OpenCV/U2Net vs modelo neural real; Toolkit sincronizado com CreativeRuntimeService; caminhos dinâmicos sem hardcode C:\Projetos.
Evidencia inicial: Ver Auditoria Onda G P1-G3.
Causa raiz: Comprovada.
Correcao: Pendente (Onda G)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Diagnóstico falso de capacidades neurais (regra explícita G1).
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda G com testes.
```

```text
ID: ATLAS-QA-025
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Editor Manual — preservação de Undo/Redo, respeito a clip.locked, Preview fim da timeline, MediaPanel lazy load e drawtext fontfile
Producao/perfil: Editor Manual (Onda G)
Build/commit: f1fdce6
Passos e resultado observado: (1) EditorPage.tsx:497,505 chama reset() em onProjectChanged destruindo pilha Undo/Redo; (2) Timeline.tsx e timelineOps.ts ignoram clip.locked em move/trim/split/delete/update/text; (3) PreviewPlayer.tsx:287 mostra preto no tempo exato final; (4) MediaPanel carrega sprite sheets de vídeo eager; (5) exportPlan.ts:422 drawtext omite fontfile e estilos.
Resultado esperado: Undo/Redo preservado sob eventos externos, clip.locked respeitado em todas as ops manuais, preview estável no último frame, lazy load de thumbs de vídeo e drawtext legível no Windows.
Evidencia inicial: Ver Auditoria Onda G P1-G4 e P2-G7.
Causa raiz: Comprovada.
Correcao: Pendente (Onda G)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Perda de trabalho no editor e violação de travas manuais (QA-35/QA-36).
Commit: Pendente
Pendencia e proximo passo: Corrigir na Onda G com testes unitários de timelineOps e UI.
```

```text
ID: ATLAS-QA-026
Prioridade: P1
Estado: reproduzido
Modulo/fluxo: Performance, Configurações, Artistas, Temporários e Observabilidade (Ondas G/H)
Producao/perfil: Global (Editor list, Channels, Settings, Temp cleanup, Telemetria)
Build/commit: f1fdce6
Passos e resultado observado: (1) IPC.editor.list faz N+1 + aiStudioRepository.listAllRuns() por projeto; (2) channelRepository.remove deixa artist_profiles órfãos; (3) SettingsPage envia snapshot inteiro sem validação de path nem estado saving; (4) AiDirectorLibraryPanel:422 recria setInterval a cada resposta; (5) wave.pcm sem cleanup em finally e acúmulo de temporários; (6) OpenCreativeEngineOrchestrator com 0 logs estruturados correlacionados.
Resultado esperado: Listagem O(N) sem carregar todos os runs por projeto, exclusão limpa de artista/canal, salvamento seguro em SettingsPage, polling estável, limpeza de temporários e telemetria correlacionada.
Evidencia inicial: Ver Auditoria Ondas G/H P1-H2, P1-H4, P2-G8, P2-H5, P2-H6.
Causa raiz: Comprovada.
Correcao: Pendente (Ondas G/H)
Teste de regressao: Pendente
Evidencia apos correcao: Pendente
Impacto em seguranca, custo e dados: Lentidão progressiva, órfãos no SQLite e observabilidade cega.
Commit: Pendente
Pendencia e proximo passo: Corrigir nas Ondas G/H.
```

# ATLAS STUDIO — MASTER QA DE AUTONOMIA OPERACIONAL (`ATLAS_MASTER_QA_AUTONOMIA.md`)

Protocolo oficial de garantia de qualidade, invariantes operacionais, testes automatizados e portões de validação da execução autônoma do **Atlas AI Studio**, incorporando integralmente a arquitetura **IMAGES FIRST, VIDEOS SECOND** (*Primeiro todas as imagens, depois todos os vídeos*), a recuperação autônoma resiliente, o governador global do Google Flow e a proteção financeira de GPUs RunPod.

---

## 1. Invariantes Invioláveis da Autonomia

1. **Separação Estrita de Fases por Produção (Nunca Global):**
   - **Fase 1 — Referências e Planejamento** (`references_and_planning`): análise musical, alinhamento da letra, direção criativa (ponto de aprovação artística do usuário), Bíblia Visual, referências, storyboard e prompts.
   - **Fase 2 — Geração Integral das Imagens** (`images_generation`): gera, baixa, avalia (QC progressivo), corrige e persiste todos os frames obrigatórios. **Proibido** disparar novas animações no Google Flow, novos vídeos no ComfyUI ou contratar GPUs RunPod durante esta fase.
   - **Fase 3 — Barreira de Conclusão das Imagens** (`images_barrier_check`): condição persistente em SQLite (`v75`: colunas `storyboard_phase` e `storyboard_phase_json` em `ai_studio_runs`) avaliada **individualmente por produção** (Produção A com 100% das imagens libera vídeos sem aguardar Produção B).
   - **Fase 4 — Geração Integral dos Vídeos** (`videos_generation`): após liberação automática zero-clique da barreira, **Google Flow** (B-rolls/I2V/T2V) e **ComfyUI / RunPod** (performances vocais/instrumentais/LipSync, preservando LTX-2.3/2.5 selecionados) executam em paralelo.
   - **Fase 5 — Montagem e Finalização** (`assembly_and_finalization`): recuperação/download, QC, montagem progressiva da timeline, Editor com IA e **Expansão Cinematográfica autorizada** (ciclo próprio — jamais bloqueada pela barreira inicial do storyboard já concluído).
2. **Critérios Obrigatórios da Barreira de Imagens (`storyboardPhaseMachine.ts` + `imageDecodability.ts`):**
   - Cobertura integral de todas as cenas obrigatórias (jamais contagem simples de arquivos em disco).
   - Cada cena obrigatória precisa possuir:
     1. Asset `frame_image` persistido com `approvalStatus = 'approved'` e `version >= 1`;
     2. Arquivo físico existente em disco com `fileSize > 0`;
     3. **Imagem efetivamente decodificável** (`isImageFileDecodable`: valida assinatura mágica, cabeçalho/dimensões reais, framing completo de chunks/segmentos, marcador de fim de arquivo e, em PNG, descompressão real do fluxo `IDAT` via `zlib.inflateSync` — rejeitando buffers zerados, páginas HTML/JSON salvas como `.png`, PNGs truncados sem `IEND` ou com `IDAT` corrompido, JPEGs sem `SOF`/`EOI` e WebPs truncados, mesmo se `lockedByHuman = true`);
     4. Elegibilidade LTX / referências válidas (`evaluateSceneFrameLtx25Eligibility`);
     5. QC aprovado (diferenciando reprovação artística de falha técnica do avaliador — falha do avaliador jamais dispara nova geração paga automática);
     6. Ausência de pendências impeditivas em voo (submissão, download, QC ou reconciliação de imagem).
   - **Isenções Reais (sem exigências artificiais):** Text-to-Video autorizado, mídia existente aprovada em disco e cenas legadas que já possuam vídeo definitivo aprovado.
3. **Preparo Paralelo sem GPU:**
   - Durante a Fase 2, o Atlas pode executar localmente recorte WAV (`bindLtxSceneInputs`), validação de prompts LTX (`resolveLtxDispatchPrompt`), análise de áudio e preparo de metadados — **sem despacho remoto e sem contratar GPU ociosa**.
4. **Prioridade Global Justa no Google Flow (Zero Cancelamento de Jobs Saudáveis):**
   - `FlowDispatchGovernor` registra a fase de cada produção (`registerRunPhase`), protege janelas de reabastecimento de imagens (`imageRefillGraceMs = 2500ms`) contra captura da raia exclusiva `"video"` por Veo Lower Priority, preserva prioridade absoluta de gerações manuais e aplica anti-starvation garantido (`videoAfterImages` / `videoMaxHoldMs`).
   - O hook versionado do FlowPilot (**`FLOWPILOT_COMPAT_HOOK_VERSION = 6.7.0`**, `imagesFirstQueuePriority: true`) aplica a mesma prioridade justa na fila interna (`__atlasPump`) respeitando `__atlasExclusiveMaxBypass`.
   - Jobs remotos saudáveis em andamento **jamais são cancelados** para abrir vaga.
5. **Trava RunPod em 3 Camadas:**
   - Camada 1 (`AiStudioProductionOrchestrator.advanceAutonomousPipeline` + remoção de disparos prematuros em `frame_batch_progress`).
   - Camada 2 (`AiStudioProductionOrchestrator.enqueueAllPerformances` com guarda `IMAGES_BARRIER_NOT_SATISFIED` antes e dentro da região single-flight).
   - Camada 3 (`ComfyMultiProjectQueueCoordinator` via `canProvisionForRun` + `triggerDrain()` na liberação da barreira).
6. **Preservação Estrita de Pausas, Cancelamentos e Limites Financeiros:**
   - Pausas solicitadas pelo usuário (`paused_by_user` / `pauseReason = 'user'`), cancelamentos explícitos e travas financeiras nunca são removidos automaticamente no boot ou em reconciliações.
   - Em contrapartida, reinicializações técnicas (`restart_interrupted` / `provider_unavailable`) classificam todas as produções na fase real e retomam automaticamente produções autorizadas sem exigir novo clique em Retomar.

---

## 2. Blindagem contra Condições de Corrida, Chamadas Duplicadas e Reinicializações

| Superfície Crítica | Proteção Obrigatória | Verificação |
|---|---|---|
| `SceneFrameBatchService.startBatch` / `resumeBatch` | Mutex `runsBeingLaunched` por `runId` + `activeRunners` impede duplicação de executores sob duplo clique ou boot concorrente | `aiStudioSceneFrameBatch.test.ts` · Cenário N |
| `SceneFrameBatchService.submitVideoScene` | Reavaliação síncrona de `isImageBarrierSatisfiedNow()` antes E após adquirir lease no `FlowDispatchGovernor` (zero TOCTOU) | Cenários A, B, M |
| `AiStudioProductionOrchestrator.enqueueAllPerformances` | Verificação da barreira fora E dentro de `runSingleFlightOperation` (rejeita com `IMAGES_BARRIER_NOT_SATISFIED` sob chamadas paralelas) | Cenários H, N |
| `AiStudioProductionOrchestrator.advanceAutonomousPipeline` | `autonomousAdvanceInFlight` + latch coalescido `autonomousAdvancePendingTrigger` (gatilhos críticos como `image_barrier_satisfied` nunca se perdem se chegarem em voo) | Cenário N |
| `AiStudioProductionOrchestrator.restorePersistedQueuesOnBoot` | Single-flight `bootRestoreInFlight` + classificação e persistência `v75` de **todas** as produções (ativas, pausadas e concluídas) sem remover pausas manuais | Cenários D, E, N |
| `Ltx23PodProvisioningService` (`buildLtx23ExecDownloadCommand`) | Comando base64 de provisionamento `< 4096 bytes` (limite canônico PTY Linux `N_TTY_BUF_SIZE`) com sintaxe `bash -n` válida, trava atômica em volume compartilhado e validação de integridade | `aiStudioAutonomousOrder.test.ts` · `runpodMultiGpuPerProduction.test.ts` |

---

## 3. Matriz de Suítes Automatizadas Obrigatórias (Testes Simulados com SQLite e Disco Reais)

> **Distinção metodológica:** Estes testes exercitam SQLite real, migrações reais (`v1..v75`) e arquivos físicos reais em disco, porém com provedores externos (FlowPilot / RunPod) simulados de forma determinística (**0 créditos Flow e 0 USD RunPod consumidos**).

1. `src/shared/aiStudio/storyboardPhaseMachine.test.ts` — máquina de 5 fases, barreira de 6 critérios, isenções T2V/mídia existente/legado.
2. `src/main/services/aiStudio/imageDecodability.test.ts` — validação real de decodificação PNG/JPEG/WebP/GIF/BMP vs zeros, HTML 502, truncamento, IDAT corrompido e invalidação de cache em disco.
3. `src/main/services/aiStudio/imagesFirstVideosSecond.acceptance.test.ts` — **Cenários A–N** (produção completa de 33 cenas `20 ComfyUI + 13 Flow` em `maxConcurrency = 3`, reprovação/autocorreção, multiprojeto independente, reinícios nas Fases 2 e 4, legado parcialmente animado, Veo Lower Priority lento, bloqueio de GPU prematura, preparo local sem GPU, falha técnica de avaliador vs reprovação artística, falha irrecuperável sem loop infinito, T2V + mídia existente, decodificação real corrompida, corridas/duplicações/boot single-flight).
4. `src/main/services/flow/FlowDispatchGovernor.test.ts` & `src/main/services/aiStudio/flowCompat/flowPilotConcurrencyPatch.test.ts` — prioridade justa de imagens, `imageRefillGraceMs`, prioridade manual, anti-starvation e `__atlasPump`.
5. `src/main/services/aiStudio/flowGlobalQueueDefinitive.test.ts` — 30 cenários de fila global Google Flow e watchdog.
6. `src/main/services/aiStudio/autonomousRecoveryDefinitive.test.ts` — 20 cenários de recuperação autônoma (incluindo rotação de estratégias em *O Muro Caiu*).
7. `src/main/services/aiStudio/aiStudioSceneFrameBatch.test.ts` & `src/main/services/aiStudio/aiStudioAutonomousOrder.test.ts` — ordem autônoma, caps, `execPod < 4096 bytes` e não-intercalação.
8. `src/main/services/aiStudio/runpodBootAndFinalizeProtection.test.ts`, `runpodStorageReuseAndTelemetry.test.ts`, `runpodMultiGpuPerProduction.test.ts` — proteção de boot/finalização, reaproveitamento de volume, telemetria e Multi-GPU.
9. `src/main/db/migrations.test.ts` — integridade da cadeia completa de migrações SQLite incluindo `v75`.
10. Suíte integral de regressão: `npm.cmd test -- --maxWorkers=2`.

---

## 4. Portão de Validação Operacional Real (Sem Gasto Externo)

Antes de liberar qualquer atualização para o **Beta Unificado** (`D:\Projetos\AtlasStudio-wt-unified`), confirmar **em ambiente real local** com `0` gastos externos:

1. **FlowPilot + Hook Ativo (`6.7.0`):**
   - Confirmar `activeJobs: []` e `queuedCount: 0` em `GET http://127.0.0.1:47820/health` e `%LOCALAPPDATA%\FlowPilot\jobs` antes de reiniciar.
   - Reiniciar controladamente via `FlowPilotServiceManager` (ou comando equivalente com `--import=.../flowpilot-selector-compat-register.mjs`).
   - Confirmar em `GET http://127.0.0.1:47820/health`: `ok: true`, `atlasCompat.hookVersion === "6.7.0"`, `atlasCompat.healthy === true`, `atlasCompat.unmatchedRules === []`, `atlasConcurrency.imagesFirstQueuePriority === true`, `atlasConcurrency.gatePatched === true`.
2. **Backup e Migração SQLite `v75` no Banco Operacional (`D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db`):**
   - Confirmar backup consistente pré-`v75` preservado (`PRAGMA integrity_check = ok`).
   - Executar abertura segura do Beta Unificado (`ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`) para aplicar `v75` e `restorePersistedQueuesOnBoot`.
   - Verificar `PRAGMA integrity_check = ok`, versão `75` em `schema_migrations`, contagens preservadas (runs, cenas, assets, lotes), pausas manuais intactas (`paused_by_user`), e todas as produções classificadas em `storyboard_phase` + `storyboard_phase_json`.
3. **Decodificação Real dos Assets Operacionais:**
   - Executar auditoria real com `isImageFileDecodable` sobre todos os `frame_image` aprovados presentes no banco operacional, confirmando integridade real em disco.
4. **Builds Frescos e Smoke Isolado em Dev e Beta Unificado (Caminhos Físicos `D:`):**
   - `npm.cmd run typecheck` (`0` erros).
   - `node scripts/build-ai-studio-mcp.mjs`.
   - `npm.cmd run build` (com `cwd` físico em `D:\Projetos\AtlasStudio-dev` e `D:\Projetos\AtlasStudio-wt-unified`).
   - `node scripts/check-build-freshness.mjs` → `"fresh": true`.
   - `boot-check.mjs` em perfil descartável → `usableMs` numérico, tela inicial de login operacional, `errors: []`.
   - `Dev` (`codex/desenvolvimento-local`) e `Beta Unificado` (`integ/beta-unified`) sincronizados localmente, sem `git push`.

---

## 5. Validação Externa Real (Somente com Autorização Expressa do Usuário)

A validação de ponta a ponta com consumo real de recursos externos (Google Flow em produção real + provisionamento real de GPU RunPod na transição Fase 3 → Fase 4) **não deve ser disparada automaticamente durante ciclos de QA**. Ela ocorre exclusivamente na próxima produção real expressamente autorizada pelo usuário, verificando:
- 100% das imagens da produção aprovadas e decodificáveis antes do 1º job de vídeo Flow ou da contratação do 1º Pod RunPod;
- Transição automática zero-clique para execução paralela Flow (B-rolls) + ComfyUI/RunPod (performances);
- Priorização efetiva de imagens de produções concorrentes durante vídeos Veo Lower Priority sem cancelar jobs saudáveis.

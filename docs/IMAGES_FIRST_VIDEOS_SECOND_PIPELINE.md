# ATLAS STUDIO — Reestruturação do Pipeline do Storyboard: **Imagens Primeiro, Vídeos Depois**

> **Data:** 4 de dezembro de 2026  
> **Repositório canônico (Dev):** `D:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`)  
> **Beta Unificado:** `D:\Projetos\AtlasStudio-wt-unified` (`integ/beta-unified`)  
> **Escopo:** Separação persistente por produção entre Geração Integral de Imagens e Geração Integral de Vídeos (Google Flow + ComfyUI/RunPod), priorização global justa de imagens no Flow, provisionamento inteligente de GPU no RunPod, retomada automática após reinicialização e painel simplificado em 2 fases.

---

## 1. Diagnóstico Forense: Causas Raiz da Intercalação e do Provisionamento Prematuro

A investigação forense somente leitura nos bancos SQLite operacionais (`D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db` e `D:\AtlasStudio-CreativeRuntime\validation-runs\aqui-estou-senhor-e2e-real\user-data\atlas-studio.db`), nos 120 recibos mais recentes do FlowPilot (`%LOCALAPPDATA%\FlowPilot\jobs\`) e no código-fonte comprovou que a intercalação entre imagens e vídeos e a contratação prematura de GPUs RunPod **não** eram falhas isoladas do FlowPilot, mas resultado de **cinco mecanismos acoplados no back-end do Atlas Studio**:

1. **Liberação imediata cena-a-cena no `SceneFrameBatchService` (sem barreira da produção):**  
   - `markBrollReadyIfEligible()` mudava `item.videoStatus = 'ready_to_generate'` no exato instante em que um *único* frame B-roll passava no QC, sem verificar se as demais imagens obrigatórias da produção já estavam concluídas.
2. **Guarda de Lower Priority quebrada com `maxConcurrency > 1` (`SceneFrameBatchService.ts`):**  
   - `FlowPilotServiceManager.ts` e `flowPilotConcurrencyPatch.ts` operam por padrão com `ATLAS_FLOWPILOT_MAX_CONCURRENCY = 3`.
   - A guarda que retinha vídeos Veo Lower Priority enquanto existiam imagens pendentes era aplicada **apenas quando `runtime.providerMaxConcurrency === 1`**, sendo completamente ignorada em produção (`maxConcurrency = 3`).
   - Com `providerMaxConcurrency > 1`, o loop principal de `runMultiQueueCoordinator()` despachava **vídeo ANTES de imagem**, concedendo até `maxConcurrency - 1` slots ao Veo enquanto frames ainda estavam pendentes.
   - Mesmo com `maxConcurrency === 1`, o contador `imagesDispatchedSinceVideo >= 8` intercalava deliberadamente vídeos no meio da fase de imagens.
3. **Gargalo da raia exclusiva `"video"` no FlowPilot + lacuna de reposição no `FlowDispatchGovernor`:**  
   - Em `flowPilotConcurrencyPatch.ts`, jobs `type === "video"` mapeiam para a raia exclusiva `"video"` (`__atlasExclusiveLane`). Quando um Veo Lower Priority assume essa raia, `exclusiveRunning = true` bloqueia **todas** as raias de imagem de **todas** as produções até o término do vídeo (2 a 30+ minutos).
   - No `FlowDispatchGovernor.ts`, `videoMayGo()` verificava apenas `waiters` no instante exato da chamada, ignorando o intervalo natural de `50–1500 ms` entre o término de uma imagem (download + QC) e o enfileiramento da próxima imagem da mesma produção — permitindo que vídeos lentos entrassem na raia exclusiva entre imagens consecutivas.
   - Em `__atlasPump()` do `flowPilotConcurrencyPatch.ts`, quando a fila estava vazia e chegavam um vídeo exclusivo e imagens não-exclusivas juntos, o vídeo exclusivo podia ser selecionado primeiro por ordem FIFO.
4. **Provisionamento prematuro de GPUs no RunPod (`AiStudioProductionOrchestrator.ts`):**  
   - O callback `onBatchUpdated` disparava `advanceAutonomousPipeline('frame_batch_progress')` a cada 60 segundos durante a fase de imagens.
   - `allPerformanceFramesReady` e `partialPerformanceFramesReadyWhileFlowIdle` chamavam `enqueueAllPerformances()` (contratando Pod pago no RunPod) mesmo enquanto imagens B-roll ou outras imagens obrigatórias de performance ainda estavam sendo geradas, reprovadas ou em recuperação.
5. **Origem dos disparos (Orquestrador vs UI):**  
   - Confirmado que todos os disparos automáticos partiam do **back-end** (`AiStudioProductionOrchestrator` + `SceneFrameBatchService` com `autoChainBrollVideos: true`), e não da interface. Na UI, `StudioUnifiedBrollBatchPanel.tsx` exibia 5 cards de fila com rótulos enganosos (`"Enviando"`, `"intercalando c/ Imagens"` e menção legada `"LTX-2.5"`) mesmo quando vídeos aguardavam dependências.

---

## 2. Evidências Forenses nas Produções Reais (7 Produções + 120 Recibos FlowPilot)

| Produção (DB real, somente leitura) | Cenas | Evidência Cronológica Real | Impacto Medido |
|---|---|---|---|
| **Aqui Estou, Senhor** (`2750ef1a`, 4 dez 2026) | 43 (26 Vocal + 17 B-roll) | `22:23:33 F(s1)` → `22:24:41 F(s2)` → `22:25:51 F(s3)` → **`22:27:01 V(s1)`** (Veo Lower Priority, 113 s, com apenas **3/43** frames!) → `22:28:45 F(s4)` → `22:37:51 V(s3)` (com apenas **2/43** frames aprovados) | `F(s4)` aguardou **44 s** atrás do próprio vídeo; fila de imagens travada cedo |
| **Hoje Tem Louvor, Hoje Tem** (`95a11129`, 3–4 dez 2026) | 33 (20 Vocal + 13 B-roll) | Com apenas **7/33** frames aprovados, `B02` foi despachado ao Veo Lower Priority (`20:02:24` / `20:03:12 V(s3)`) | 26 imagens ainda faltavam quando vídeos Veo começaram |
| **O Primeiro Choro do Rei** (`d35c4f03`) | 29 (17 Vocal + 12 B-roll) | `V(s1)` disparou às `17:55:31` (2 min 30 s após `F(s1)`) | **90/93 (96,8%)** frames gerados *após* o 1º vídeo; **25 transições F↔V↔C** |
| **Belém foi só o começo** (`78467090`) | 23 (14 Vocal + 9 B-roll) | `V(s1)` disparou às `00:34:55` | **28/31 (90,3%)** frames após 1º vídeo; **17 transições**; esperas de **60–89 s** atrás dos próprios vídeos |
| **A Morte Perdeu o Trono** (`3a60c4f7`) | 27 | `V(s1)` disparou antes da conclusão das imagens | **32/43 (74,4%)** frames após 1º vídeo; **17 transições** |
| **Festa no Céu** (`b2b1e057`) | 26 | `V(s2)` disparou antes das demais imagens | **26/32 (81,3%)** frames após 1º vídeo; 1 frame gerado após início do ComfyUI |
| **O Muro Caiu** (`5cfeef8a`) | 22 | `V(s7)` disparou cedo; ComfyUI iniciado antes de concluir todos os frames | **57/74 (77,0%)** frames após 1º vídeo; 2 frames após início do ComfyUI |
| **Contenção multiprojeto (4 dez 20:32–21:13 UTC)** | Flow `6c2d7159` × `df02b4c3` | 10 vídeos Veo sequenciais no projeto `6c2d7159` | Imagens de *Aqui Estou, Senhor* (`df02b4c3`) aguardaram **178 s, 33 s, 81 s, 74 s, 27 s, 22 s, 44 s, 86 s, 92 s** na fila |

---

## 3. Comparativo: Arquitetura Antiga vs Nova Arquitetura

| Dimensão | Arquitetura Antiga | Nova Arquitetura (**Imagens Primeiro, Vídeos Depois**) |
|---|---|---|
| **Ordem dentro da produção** | Intercalada (vídeo B-roll disparado logo após 1 frame aprovado; ComfyUI disparado com frames parciais) | **5 fases persistentes por produção**: Planejamento → Imagens Integrais → Barreira Verificável → Vídeos em Paralelo (Flow + ComfyUI) → Montagem/Expansão/Finalização |
| **Barreira de conclusão das imagens** | Inexistente (guarda só funcionava com `maxConcurrency === 1`) | Persistida no SQLite (`v75`) e validada em 6 critérios físicos e de QC sobre 100% das cenas obrigatórias |
| **Escopo da barreira** | — | **Por produção (nunca global)**: Produção A (33/33 imagens) gera vídeos enquanto Produção B (12/30) gera somente imagens |
| **Transição Imagens → Vídeos** | Implícita / ad-hoc | **Automática (zero cliques)** via `onImageBarrierSatisfied` → libera Flow B-roll + ComfyUI/RunPod simultaneamente |
| **Prioridade global no Google Flow** | Sem conhecimento de fase por produção; janela de reposição vulnerável a Veo Lower Priority | `FlowDispatchGovernor` com `registerRunPhase()`, `imageRefillGraceMs`, `kindRank`, prioridade manual, anti-starvation garantido + `__atlasPump` priorizando imagens |
| **Provisionamento RunPod / ComfyUI** | Pod contratado por polling de 60 s ou frames parciais | **3 camadas de proteção**: Orquestrador (`advanceAutonomousPipeline`), `enqueueAllPerformances` (`IMAGES_BARRIER_NOT_SATISFIED`) e `ComfyMultiProjectQueueCoordinator.canProvisionForRun` |
| **Preparação local durante imagens** | Parcial | Recorte local de WAV (`bindLtxSceneInputs`), validação de prompt LTX e metadados executados localmente sem GPU durante a Fase de Imagens |
| **Acompanhamento na UI** | 5 cards técnicos com rótulo falso `"Enviando"` / `"intercalando c/ Imagens"` | Painel claro em **2 fases** (`FASE 1 — IMAGENS` → `FASE 2 — VÍDEOS` com linhas separadas Google Flow e ComfyUI) + detalhes técnicos recolhidos |

---

## 4. Máquina de Estados Persistente por Produção e Migração SQLite v75

Implementada em [`src/shared/aiStudio/storyboardPhaseMachine.ts`](file:///d:/Projetos/AtlasStudio-dev/src/shared/aiStudio/storyboardPhaseMachine.ts) e persistida via migração aditiva **v75** (`ai-studio-storyboard-phase-state`, `backup: true`) em [`src/main/db/migrations.ts`](file:///d:/Projetos/AtlasStudio-dev/src/main/db/migrations.ts) (colunas `storyboard_phase` e `storyboard_phase_json` em `ai_studio_runs`, com leitura/gravação segura em [`src/main/repositories/aiStudioRepository.ts`](file:///d:/Projetos/AtlasStudio-dev/src/main/repositories/aiStudioRepository.ts)):

```mermaid
flowchart LR
  P1["FASE 1: references_and_planning"] --> P2["FASE 2: images_generation (0 novos vídeos, 0 GPUs)"]
  P2 --> P3["FASE 3: images_barrier_check (6 critérios verificáveis)"]
  P3 -->|"Pendente / Em correção / Bloqueada"| P2
  P3 -->|"100% obrigatórias aprovadas (automático)"| P4["FASE 4: videos_generation (Google Flow + ComfyUI em paralelo)"]
  P4 -->|"100% vídeos aprovados"| P5["FASE 5: assembly_and_finalization (Editor IA + Expansão Cinematográfica)"]
```

- `videoDispatchAllowed`: `true` **somente** quando `barrier.satisfied && !pausedByUser && !cancelledByUser`.
- `runpodProvisioningAllowed`: `true` **somente** quando `barrier.satisfied && !pausedByUser && !cancelledByUser && videos.comfy.total > videos.comfy.approved`.
- `localParallelPrepAllowed`: `true` durante a Fase 2 para recortes WAV locais, validação de prompts LTX, workflows e metadados (sem despacho remoto nem contratação de GPU).
- `cinematicExpansionAllowed`: `true` na Fase 5 — a Expansão Cinematográfica do Editor possui ciclo próprio após o storyboard e **nunca** é bloqueada pela barreira inicial já concluída.

---

## 5. Condições Verificáveis da Barreira de Conclusão das Imagens

`evaluateProductionImageBarrier()` avalia **todas as cenas do storyboard** (jamais uma contagem simples de arquivos em disco):

1. **Classificação real de dependência (`classifySceneImageRequirements`):**
   - `mandatory_initial_frame`: exige frame inicial obrigatório.
   - `authorized_text_to_video`: cena B-roll com Text-to-Video explicitamente autorizado (`generationMode: 'text_to_video'` / `textToVideoAuthorized: true`) — **isenta** de imagem artificial.
   - `existing_approved_media`: cena configurada com mídia existente já aprovada em disco — **isenta** de imagem artificial.
   - `legacy_already_has_approved_video`: cena legada que já possui vídeo aprovado válido em disco sem frame salvo — **preservada** sem criar exigência artificial retroativa.
2. **6 critérios obrigatórios para cada cena `mandatory_initial_frame`:**
   - Frame inicial disponível (`assetRole === 'frame_image'`).
   - Arquivo físico existente em disco e válido (`size > 0`).
   - Referências e elegibilidade válidas (`evaluateSceneFrameLtx25Eligibility(asset).allowed`, `artistDecharacterized !== true`, `blocksLtx25 !== true`).
   - Controle de qualidade aprovado (`approvalStatus === 'approved'`; quando há relatório QC explícito, exige `classifySceneFrameQcState(asset).state === 'approved'`, rejeitando `rejected`, `inconclusive` e `evaluator_technical_error`).
   - Versão selecionada e persistida (`id` válido e `version >= 1`).
   - Ausência de pendências impeditivas em qualquer outra cena obrigatória.
3. **Particionamento mutuamente exclusivo para UI/Telemetria:**
   - `imagesApprovedCount + imagesGeneratingCount + imagesEvaluatingCount + imagesCorrectingCount + imagesWaitingGenerationCount + imagesBlockedUnrecoverableCount === requiredImageScenesCount`.

---

## 6. Preparação Paralela Local Durante a Fase de Imagens

Durante a Fase 2 (`images_generation`), o `SceneFrameBatchService` invoca `preparePerformanceSceneLocally` no `AiStudioProductionOrchestrator` assim que cada frame de performance (vocal/instrumental) passa no QC:

- Executa localmente `bindLtxSceneInputs()` (recorte de WAV exato por `genStartSec`/`genEndSec`/`syncOffsetSec` e verificação de vínculo frame+áudio) e `resolveLtxDispatchPrompt()` (validação do prompt LTX especializado).
- Atualiza `item.ltxPrepStatus = 'ready'` com nota factual (`"Frame aprovado · WAV local Xs pronto · prompt LTX validado localmente (aguardando Fase de Vídeos)"`).
- **Zero** chamadas remotas ao ComfyUI e **zero** criação/cotação paga de Pods no RunPod.

---

## 7. Estratégia de Prioridade Global das Imagens no Google Flow

Reaproveitando integralmente o [`FlowDispatchGovernor`](file:///d:/Projetos/AtlasStudio-dev/src/main/services/flow/FlowDispatchGovernor.ts) e o agendador de raias em [`flowPilotConcurrencyPatch.ts`](file:///d:/Projetos/AtlasStudio-dev/src/main/services/aiStudio/flowCompat/flowPilotConcurrencyPatch.ts) (sem criar fila paralela duplicada):

- **Registro de fase por produção:** `SceneFrameBatchService` chama `governor.registerRunPhase(runId, 'images', pendingImagesCount)` durante a Fase 2, transita para `'videos'` assim que a barreira fecha e chama `governor.unregisterRunPhase(runId)` ao pausar, cancelar ou encerrar.
- **Janela de reposição de imagens (`imageRefillGraceMs`, padrão 2.500 ms):** se outra produção ativa (não pausada e não isolada) está na Fase 2 com imagens pendentes, vídeos batch (incluindo Veo Lower Priority) aguardam enquanto há imagens em voo ou dentro da breve janela após a última imagem — evitando que um vídeo Veo lento ocupe a raia exclusiva do FlowPilot durante o intervalo de 50–1500 ms entre imagens consecutivas.
- **Hierarquia justa em `pickNext()`:**
  1. Prioridade **manual** (`priority === 'manual'`, imagem ou vídeo) sempre em primeiro lugar.
  2. **Imagens** de produções em Fase 2 (`kindRank = 0`) à frente de vídeos batch (`kindRank = 1`).
  3. **Anti-starvation garantido:** quando um vídeo atinge `imagesSinceLastVideo >= videoAfterImages` ou `waitedMs >= videoMaxHoldMs`, recebe `kindRank = -1` e avança sem inanição.
  4. **Zero cancelamento de jobs saudáveis:** a prioridade atua exclusivamente no despacho de novos trabalhos; vídeos remotos já iniciados jamais são cancelados.
- **Priorização na fila do FlowPilot (`__atlasPump`):** quando a fila tem imagens não-exclusivas em raias livres e um vídeo exclusivo (`lane === "video"`), prioriza as imagens até o limite justo `__atlasExclusiveMaxBypass`, mantendo zero sobreposição com a raia exclusiva e zero inanição.

---

## 8. Estratégia Inteligente de Provisionamento RunPod / ComfyUI

Implementada em **3 camadas independentes de defesa**:

1. **Orquestrador autônomo (`AiStudioProductionOrchestrator.advanceAutonomousPipeline`):** removido o gatilho prematuro de 60 s (`frame_batch_progress`) e o despacho por `allPerformanceFramesReady` / `partialPerformanceFramesReadyWhileFlowIdle`. Enquanto `!phaseState.barrier.satisfied`, nenhuma performance é enviada ao ComfyUI/RunPod. Quando a barreira fecha (`onImageBarrierSatisfied`), o orquestrador dispara `enqueueAllPerformances()` automaticamente em paralelo aos B-rolls do Google Flow.
2. **Guarda explícita em `enqueueAllPerformances()`:** em produções `autonomous_bounded` sem override manual (`allowBeforeImageBarrier`), recusa com `IMAGES_BARRIER_NOT_SATISFIED` caso a barreira de imagens não esteja concluída.
3. **Guarda de provisionamento no `ComfyMultiProjectQueueCoordinator` (`canProvisionForRun`):** antes de selecionar qualquer item autônomo em `listEligibleQueuedItems()`, revalida a barreira daquela produção específica — retendo itens de produções em Fase 2 sem cancelar a fila nem bloquear outras produções já elegíveis, e liberando imediatamente via `triggerDrain()` assim que a barreira fecha.

Preservadas integralmente: seleção de **LTX-2.3 HQ-A (1600×896)**, **LTX-2.3 Original (1280×704)**, abertura de legados **LTX-2.5**, teto absoluto de **US$ 1,11/h**, arquitetura **Multi-GPU por produção**, reaproveitamento de Network Volume/modelos e proteção contra Pods órfãos/manuais.

---

## 9. Compatibilidade com Produções Legadas Parcialmente Animadas

- Cenas legadas que já possuem vídeo aprovado em disco (mesmo sem frame inicial salvo) são classificadas como `legacy_already_has_approved_video` e preservadas intactas sem gerar imagens retroativas.
- Jobs remotos de vídeo já ativos no FlowPilot ao retomar uma produção legada continuam sendo monitorados pelo Watchdog e baixados ao concluir — **nunca** são cancelados nem duplicados.
- A barreira bloqueia exclusivamente **novos** despachos de vídeo e **novos** provisionamentos de GPU até que as imagens obrigatórias restantes daquela produção sejam concluídas.

---

## 10. Controle de Qualidade Progressivo e Recuperação Inteligente

- O QC visual das imagens executa em paralelo conforme cada frame chega em disco (sem esperar o fim do lote de geração).
- Mantém os 5 estados canônicos de QC (`approved`, `rejected`, `inconclusive`, `evaluator_technical_error`, `not_evaluated`): falhas técnicas do avaliador jamais disparam regeneração paga.
- Em modo autônomo, reprovações artísticas aplicam estratégias contextuais de correção com limite de rodadas (`AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS`), preservando a recuperação de casos legados como *"O Muro Caiu"* (`V04`).
- Esgotadas todas as estratégias (`strategies_exhausted` ou erro estrutural irrecuperável), `barrier.hasUnrecoverableBlocker` torna-se `true`, `barrier.blockedSceneDetails` lista explicitamente a cena bloqueada e o motivo, as demais imagens elegíveis são concluídas normalmente e o pipeline encerra em `needs_attention` sem loop infinito, sem vídeos indevidos e sem contratar GPU.

---

## 11. Painel Simplificado em 2 Fases na Interface

Refatorado [`src/renderer/components/aiStudio/studio/StudioUnifiedBrollBatchPanel.tsx`](file:///d:/Projetos/AtlasStudio-dev/src/renderer/components/aiStudio/studio/StudioUnifiedBrollBatchPanel.tsx) e conectado a `snapshot.storyboardPhaseState` + `snapshot.comfySceneBatch` em [`StudioStoryboardModule.tsx`](file:///d:/Projetos/AtlasStudio-dev/src/renderer/components/aiStudio/studio/StudioStoryboardModule.tsx) e [`StudioMediaProductionModule.tsx`](file:///d:/Projetos/AtlasStudio-dev/src/renderer/components/aiStudio/studio/StudioMediaProductionModule.tsx):

- **FASE 1 — IMAGENS:** exibe `Imagens necessárias`, `Geradas`, `Aprovadas`, `Em avaliação`, `Em correção` e `Aguardando geração`; ao concluir, exibe `"Concluída: N/N."`. Alerta explícito em caso de cena bloqueada na barreira.
- **FASE 2 — VÍDEOS:** antes da barreira exibe `"Aguardando conclusão das imagens."` (jamais `"Gerando vídeo"` ou `"Enviando"` para itens preparados); após a liberação exibe `"Em andamento."` / `"Concluída."` com linhas separadas e honestas para **Google Flow** e **ComfyUI** (`preparados`, `enviados`, `em geração`, `baixados`, `aprovados`, `pausados/atenção`).
- **Conformidade visual (`DESIGN.md` + `Impeccable`):** piso tipográfico mínimo `12px` (`text-xs`), contraste WCAG AA sem `text-muted-2` sobre superfícies elevadas, `tabular-nums` em todos os contadores/tempos/créditos, foco esmeralda único na fase ativa, Watchdog e Reconciliação recolhidos em `<details>`. Auditoria `impeccable detect --changed`: **0 anti-patterns**.

---

## 12. Resultados dos Testes de Aceitação (Cenários A–L) e Regressão

> **Transparência metodológica:** Todos os testes abaixo foram executados localmente com bancos SQLite isolados, arquivos reais em disco (PNG/WAV/MP4) e provedores externos (Google Flow / RunPod) **mockados** — **0 créditos Flow consumidos e 0 GPUs RunPod contratadas**. Estes testes validam determinismo arquitetural, persistência e transições; a validação de rede/provedor externo permanece separada.

| Cenário | Descrição | Resultado | Evidência Principal |
|---|---|---|---|
| **A** | Nova produção com 33 cenas (20 ComfyUI + 13 Flow, `maxConcurrency=3`) | **APROVADO** | `33/33` imagens aprovadas ANTES do 1º vídeo (`firstVideoIdx > lastImgApprovedIdx` e `comfyEnqueueIdx > lastImgApprovedIdx`), `0` vídeos/GPUs prematuros, transição automática para Flow + ComfyUI |
| **B** | Imagem reprovada na Fase 2 (`V02` reprova v1, aprova v2) | **APROVADO** | `B01` aprovado antes não disparou vídeo enquanto `V02` estava reprovada; após correção automática de `V02`, vídeo liberou automaticamente |
| **C** | Multiprojeto simultâneo (Produção A em vídeos + Produção B em imagens) | **APROVADO** | Barreira isolada por produção (`A.satisfied=true`, `B.satisfied=false`); A gerou vídeo sem aguardar B; ambas concluíram sem starvation |
| **D** | Reinício durante Fase de Imagens (`restorePersistedQueuesOnBoot`) | **APROVADO** | `V01` preservada (0 duplicações), apenas `B02` gerada, depois vídeo liberado automaticamente |
| **E** | Reinício durante Fase de Vídeos (`restorePersistedQueuesOnBoot`) | **APROVADO** | Barreira mantida satisfeita, `0` imagens regeneradas, `B01` preservado, apenas `B02` concluído |
| **F** | Produção legada parcialmente animada | **APROVADO** | Vídeo legado `B01` preservado sem imagem retroativa; `V02` gerou imagem antes do novo vídeo `B03` |
| **G** | Vídeo Veo Lower Priority demorado não bloqueia tarefas elegíveis | **APROVADO** | Produção paralela concluiu imagem + QC + preparo local enquanto vídeo lento permaneceu íntegro sem cancelamento |
| **H** | RunPod: 0 provisionamentos prematuros (3 camadas) | **APROVADO** | `enqueueAllPerformances` bloqueou com `IMAGES_BARRIER_NOT_SATISFIED`; `ComfyMultiProjectQueueCoordinator` reteve produção bloqueada enquanto provisionou produção pronta; liberou automaticamente via `triggerDrain()` preservando `ltx-2.3-hq-a` |
| **I** | Pausa e cancelamento manual respeitados | **APROVADO** | `restorePersistedQueuesOnBoot` ignorou ambas (`skippedUserPausedRuns`), `0` imagens/vídeos/GPUs |
| **J** | Expansão Cinematográfica do Editor desbloqueada após storyboard | **APROVADO** | Fase 5 retorna `cinematicExpansionAllowed === true` |
| **K** | Falha irrecuperável sem loop infinito nem gastos | **APROVADO** | `B02` concluiu imagem; `V01` listada em `blockedSceneDetails`; `0` vídeos, `0` GPUs, `needs_attention` determinístico |
| **L** | Text-to-Video autorizado e mídia existente aprovada | **APROVADO** | `requiredImageScenesCount === 1`, `exemptScenesCount === 2`, `0` imagens artificiais, T2V enviado sem `sourceImagePath` |

### Consolidação da Validação em `D:\Projetos\AtlasStudio-dev` (4 dez 2026)

- **Suíte de Aceitação (`imagesFirstVideosSecond.acceptance.test.ts`):** **12/12 cenários (A–L) aprovados** (`36,6 s`, 0 créditos Flow, 0 GPUs RunPod).
- **Regressão consolidada (13 suítes do pipeline):** **190/191 testes aprovados** — **100% aprovados** em todas as 12 suítes do escopo (`storyboardPhaseMachine.test.ts` 9/9, `migrations.test.ts` 24/24, `FlowDispatchGovernor.test.ts` 17/17, `flowPilotConcurrencyPatch.test.ts` 11/11, `aiStudioSceneFrameBatch.test.ts` 14/14, `flowGlobalQueueDefinitive.test.ts` 30/30, `remoteFlowReconciliation.test.ts`, `autonomousRecoveryDefinitive.test.ts` 20/20, `runpodMultiGpuPerProduction.test.ts`, `runpodBootAndFinalizeProtection.test.ts` 6/6, `multiProjectFactory.test.ts` 6/6, `imagesFirstVideosSecond.acceptance.test.ts` 12/12). O único teste falho isolado em Dev (`aiStudioAutonomousOrder.test.ts:2323`, `launchCmd.length = 4926 >= 4096`) decorre de edição não commitada de outro agente em `Ltx23PodProvisioningService.ts` (timestamp `20:37:22`, fora do nosso escopo e não tocada).
- **`npm.cmd run typecheck`:** **0 erros** (`tsconfig.node.json`, `tsconfig.web.json`, `extensions/atlas-flow-lipsync/tsconfig.json`).
- **`impeccable detect --changed`:** **0 anti-patterns** (0 advisories em `StudioUnifiedBrollBatchPanel.tsx`).
- **Build + Freshness (caminho físico `D:\Projetos\AtlasStudio-dev`):** `node scripts/build-ai-studio-mcp.mjs` OK + `npm.cmd run build` OK + `node scripts/check-build-freshness.mjs` → **`"fresh": true`** (`dec67c1`, `2026-12-04T23:43:54Z`).
- **Smoke isolado (`boot-check.mjs`, porta `19496`, perfil descartável):** **`usableMs: 6012`**, tela inicial de login funcional, **`errors: []`**.
- **Backup consistente pré-v75 do Piloto:** `D:\Projetos\AtlasStudio-Backups\images-first-v75-20261204\atlas-studio.db` (`27.504.640 bytes`, `PRAGMA integrity_check = ok`, schema `v74`, 5 produções / 127 cenas / 357 assets intactos; banco Piloto não modificado).

---

## 13. Limitações Remanescentes e Observações Operacionais

1. **Exclusividade física de vídeo no FlowPilot (`lane = "video"`):** o navegador do FlowPilot ainda serializa vídeos exclusivos em relação às abas de imagem quando o vídeo efetivamente entra em execução no Chromium. A nova arquitetura mitiga severamente esse gargalo ao: (a) eliminar 100% da intercalação intra-produção; (b) priorizar imagens de produções em Fase 2 tanto no `FlowDispatchGovernor` (com janela `imageRefillGraceMs`) quanto no `__atlasPump` do FlowPilot; (c) preservar downloads em pool paralelo independente.
2. **Ativação dos novos hooks FlowPilot:** o hook atualizado em `flowPilotConcurrencyPatch.ts` passa a vigorar no FlowPilot após reinicialização controlada do serviço local (somente quando `GET http://127.0.0.1:47820/health` e `%LOCALAPPDATA%\FlowPilot\jobs` confirmarem ausência de gerações ativas ou incertas).
3. **Modo manual/assistido preservado:** o usuário em modo manual/assistido continua podendo disparar cenas individuais ou acionar explicitamente `allowBeforeImageBarrier: true` sem ser impedido pela barreira do modo autônomo.

---

## 14. Evidência de Ausência de Disparos Prematuros e Retomada Automática

- **Zero disparos prematuros (Cenários A, B, F, H, K):** em todos os testes com `maxConcurrency = 3` (incluindo o storyboard completo de 33 cenas com 20 performances + 13 B-rolls intercalados), `videoDispatchedWhileImagesIncomplete === false` e `gpuDispatchedWhileImagesIncomplete === false`, com prova de índice cronológico absoluto (`firstVideoSubmitIdx > lastImgApprovedIdx` e `comfyEnqueueIdx > lastImgApprovedIdx`).
- **Retomada automática após reinício (Cenários D, E, I):** `restorePersistedQueuesOnBoot()` reconstrói e persiste `storyboardPhaseState` a partir do SQLite e dos arquivos em disco, retoma automaticamente produções interrompidas na fase exata (Fase 2 sem duplicar aprovadas; Fase 4 sem regredir para imagens) e respeita estritamente `paused_by_user` e `cancelled_by_user`.

---

## 15. Arquivos Alterados e Commits Locais (`D:\Projetos\AtlasStudio-dev`)

| Commit | Etapa | Arquivos |
|---|---|---|
| `ac9f771` | **Etapa B** — Máquina de Fases + Barreira + Migração v75 | `src/shared/aiStudio/storyboardPhaseMachine.ts`, `src/shared/aiStudio/storyboardPhaseMachine.test.ts`, `src/shared/aiStudio/types.ts`, `src/shared/aiStudio/ipcTypes.ts`, `src/main/db/migrations.ts`, `src/main/repositories/aiStudioRepository.ts` |
| `eb9cce5` | **Etapa C** — Barreira de Imagens no `SceneFrameBatchService` | `src/main/services/aiStudio/SceneFrameBatchService.ts`, `src/main/services/aiStudio/aiStudioSceneFrameBatch.test.ts` |
| `015de11` | **Etapa D** — Prioridade Global de Imagens no Flow | `src/main/services/flow/FlowDispatchGovernor.ts`, `src/main/services/flow/FlowDispatchGovernor.test.ts`, `src/main/services/aiStudio/SceneFrameBatchService.ts`, `src/main/services/aiStudio/flowCompat/flowPilotConcurrencyPatch.ts`, `src/main/services/aiStudio/flowCompat/flowPilotConcurrencyPatch.test.ts` |
| `780fd2b` | **Etapas E–F** — Orquestrador, RunPod/ComfyUI e Boot Recovery | `src/shared/aiStudio/storyboardPhaseMachine.ts`, `src/main/services/aiStudio/SceneFrameBatchService.ts`, `src/main/services/aiStudio/ComfyMultiProjectQueueCoordinator.ts`, `src/main/services/aiStudio/AiStudioProductionOrchestrator.ts`, `src/main/services/aiStudio/aiStudioAutonomousOrder.test.ts`, `src/main/services/aiStudio/autonomousRecoveryDefinitive.test.ts` |
| `3e5a1e5` | **Etapa G** — Painel Simplificado em 2 Fases na UI | `src/renderer/components/aiStudio/studio/StudioUnifiedBrollBatchPanel.tsx`, `src/renderer/components/aiStudio/studio/StudioStoryboardModule.tsx`, `src/renderer/components/aiStudio/studio/StudioMediaProductionModule.tsx` |
| `dec67c1` | **Etapa H** — Suíte de Aceitação Cenários A–L | `src/main/services/aiStudio/imagesFirstVideosSecond.acceptance.test.ts` |

---

## 16. Procedimento de Rollback Seguro

1. **Banco de Dados (v75 é 100% aditiva e compatível):** as colunas `storyboard_phase` e `storyboard_phase_json` em `ai_studio_runs` aceitam `NULL` e não alteram nem removem nenhum dado existente. Além disso, a migração v75 executa com `backup: true`, criando backup automático antes da aplicação. Caso seja necessário restaurar o estado exato pré-v75, basta restaurar a cópia íntegra de `atlas-studio.db` feita antes do upgrade com o aplicativo fechado.
2. **Código-fonte (reversão atômica local, sem `git push`):**
   ```powershell
   Set-Location "D:\Projetos\AtlasStudio-dev"
   git revert --no-commit dec67c1 3e5a1e5 780fd2b 015de11 eb9cce5 ac9f771
   git commit -m "revert(ai-studio): reverte pipeline Imagens Primeiro, Videos Depois"
   node scripts/build-ai-studio-mcp.mjs
   npm.cmd run build
   ```
3. **Preservação de produções em andamento:** nenhum asset, cena, recibo FlowPilot, histórico de custos ou timeline do editor é descartado em caso de rollback.

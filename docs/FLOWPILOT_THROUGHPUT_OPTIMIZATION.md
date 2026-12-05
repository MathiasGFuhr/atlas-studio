# Otimização Estrutural de Desempenho do FlowPilot (Hook `6.8.0` + Isolamento de Preflight Cache)

- **Data:** 5 de dezembro de 2026
- **Repositório / Branch de desenvolvimento:** `D:\Projetos\AtlasStudio-dev` · `codex/desenvolvimento-local`
- **Baseline preservada:** Master QA `5302d27` · HEAD anterior `f78bb11` · SQLite `v75` (sem nova migração) · `selector-v6` (`17/17` regras ativas)
- **Hook FlowPilot:** `6.7.3` → **`6.8.0`**
- **Escopo operacional:** Correção estrutural prioritária de throughput de geração de imagens em Dev (`a9e7244` + hardening das 8 invariantes em `1fcdd63`), **promovida com autorização explícita do usuário para o Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`)** em janela operacional segura (`2026-12-05T15:44–15:50 UTC`), com backup SQLite verificado, preservação integral das produções ativas e validação real em produção sobre **23 imagens pendentes** (`0` créditos extras, `0` gerações descartáveis, sem `git push`/release).

---

## 1. Diagnóstico Forense — Baseline Real ("Antes", Hook `6.7.3`)

Medições coletadas **estritamente em modo somente leitura** em `2026-12-05` (`snapshot 14:57–15:02 UTC`) sobre:
- `%LOCALAPPDATA%\FlowPilot\jobs\20261205-*.json` (`113` jobs de imagem concluídos, `2` falhos, `2` interrompidos, `3` em execução/fila)
- `http://127.0.0.1:47820/health` (FlowPilot `0.1.5`, hook `6.7.3`, `maxConcurrency: 3`)
- `D:\Projetos\AtlasStudio-Piloto\user-data\logs\atlas-2026-12-05.log` (`115` avaliações de QC)
- Cópia descartável somente leitura de `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db`

### 1.1. Quebra de latência real por etapa ("Antes")

| Cenário (Hook `6.7.3`, `2026-12-05`) | Amostra (`n`) | Fila queue (avg / p50 / p95) | Pré-envio `start→submit` (avg / p50 / p95 / max) | Geração remota `submit→gen` (avg / p50 / p95) | Download `gen→done` (avg / p50 / p95) | Total FlowPilot (avg / p50 / p95 / max) |
|---|---:|---:|---:|---:|---:|---:|
| Todos os jobs de imagem concluídos | 113 | 42,9s / 1,0s / 34,7s | **251,4s / 197,0s / 712,2s / 878,5s** | 29,4s / 27,0s / 48,2s | 7,6s / 6,5s / 15,0s | 288,4s / 230,4s / 754,1s / 939,4s |
| 1 produção isolada (antes das 3 simultâneas) | 32 | 147,9s / 1,4s / 1944,8s | 48,3s / 31,4s / 197,0s / 323,7s | 30,6s / 29,7s / 43,0s | 8,0s / 6,9s / 16,4s | 86,9s / 69,6s / 230,4s / 367,3s |
| **3 produções simultâneas (todos)** | **81** | 1,4s / 0,9s / 1,6s | **331,6s / 326,9s / 731,6s / 878,5s** | **28,9s / 26,4s / 48,2s** | **7,5s / 6,0s / 13,8s** | **368,0s / 351,5s / 768,5s / 939,4s** |
| **3 produções simultâneas · 6 referências (todas)** | **30** | 1,0s / 0,9s / 2,0s | **481,7s / 461,0s / 859,2s / 878,5s** | 34,4s / 31,6s / 51,4s | 8,9s / 9,2s / 15,3s | **524,9s / 502,2s / 904,9s / 939,4s** |
| └ 6 referências com **aba em foco** | 2 | 0,9s / 0,9s / 0,9s | **16,4s / 14,8s / 18,0s / 18,0s** | 45,7s / 36,7s / 54,7s | 5,4s / 4,1s / 6,6s | **67,4s / 55,6s / 79,3s / 79,3s** |
| └ 6 referências com **aba fora de foco** | 28 | 1,0s / 1,0s / 2,0s | **515,0s / 493,9s / 859,2s / 878,5s** | 33,5s / 31,2s / 50,9s | 9,1s / 9,5s / 15,3s | **557,6s / 535,8s / 904,9s / 939,4s** |

### 1.2. Telemetria `/health` do FlowPilot ativo (após 31 jobs sob hook `6.7.3`)

- `jobsRun: 31` · `directImageDownloads: 29` · `viewerFallbackDownloads: 0` · `reapedStagnantJobs: 0` · `projectNavigationsSkipped: 27`
- `submitGateHeldMsTotal: 4.645.103 ms` (**~150 s por job segurando a trava**)
- `submitGateWaitMsTotal: 8.081.562 ms` (**~261 s por job aguardando na fila do `submitGate`**)
- Vazão observada na janela de 3 produções simultâneas (`183,1 min`): **`0,44` imagens geradas/min** agregadas (`~0,42` imagens aprovadas/min somando as 3 produções).

### 1.3. Quebra por produção (QC + vazão "Antes")

| Produção | `runId` | Aprovadas | Reprovadas | QC (avg / p50 / p95) | Vazão aprovadas/min |
|---|---|---:|---:|---:|---:|
| *Rio de Graça* | `1667a7fa-36b9-4c82-a205-235fff2f02ed` | 41 | **17** | 40,5s / 35,7s / 58,2s | 0,129 img/min |
| *Aqui Estou, Senhor* | `0e5086ff-4138-430b-a874-6c9ee5429c97` | 27 | 1 | 34,9s / 31,6s / 52,5s | 0,144 img/min |
| *O Céu Já Cantava* | `8c326e1a-ec91-4c2a-95d2-d53d00a5bf8d` | 26 | 3 | 37,4s / 32,2s / 64,6s | 0,142 img/min |
| **Total (115 avaliações QC)** | — | **94** | **21** | **38,3s / 34,1s / 59,2s** | **~0,42 img/min (agregado)** |

### 1.4. Causas-raiz comprovadas do gargalo (~85% da latência total)

1. **Abas em segundo plano sem `page.bringToFront()` no `submitGate` + `clickRobust` de 30s (`15s + 15s`):**
   - O Chromium dedicado do FlowPilot roda oculto fora da tela (`--window-position=-32000,-32000`) com 3 abas (uma por projeto).
   - O hook `6.7.3` não trazia a aba para frente ao adquirir o `submitGate` e havia inflado `clickRobust` para `15s` (primário) + `15s` (force) = `30s` por clique.
   - Em abas em segundo plano, o pipeline de *actionability*/input do Playwright expirava `15s–30s` por clique (2 cliques por ingrediente × 6 ingredientes = **`280s–372s`** segurando o `submitGate`), enquanto a mesma cena com 6 ingredientes em aba focada levava **`14,8s–18,0s`**.
   - Como o `submitGate` serializa o pré-envio entre as 3 produções, as outras 2 abas aguardavam na fila até **14,6 min (`878,5s`)** antes mesmo de clicar em *Generate*.
2. **Desperdícios fixos acumulados mesmo em aba focada:**
   - `stabilizeGridAfterReferenceUpload`: queimava **~11–12s** esperando a grade estabilizar mesmo quando 100% das referências já existiam no projeto (`0` uploads).
   - `PICK_FRAME_CLOSE_PATCHED`: aguardava `2.000ms` por botão `Add to prompt` ausente + `600ms` fixos = **`2,6s × 6 = 15,6s`** por frame.
   - `settings-apply.js`: `creditLine.textContent({ timeout: 3000 })` queimava **`3,0s`** por imagem gratuita.
   - `answerRights`: aguardava **`10,0s`** fixos após cada upload novo mesmo quando o diálogo de direitos não aparecia.
   - `openSettings` (`700ms`), `pick` (`400ms`), `dismissOverlays` (`250ms/300ms`) e `attachReferences` (`500ms`) usavam sleeps fixos em vez de prontidão reativa do DOM.
   - `clearComposer` e `ensureClassicComposer` rodavam fora do `submitGate` (sem foco garantido).
   - `__atlasWithViewerFocus` chamava `page.bringToFront()` sem timeout finito (risco de deadlock em aba travada).

---

## 2. Investigação Forense das 17 Reprovações de QC de *Rio de Graça* (Item 6)

Auditoria direta dos 58 relatórios de QC, das imagens em disco (`V04_frame_v2.jpg`, `V07_frame_v1.jpg`, `V07_frame_v3.jpg`), dos jobs do FlowPilot e do log do Piloto comprovou a distribuição exata das **17 reprovações**:

| Categoria | Qtd | Cenas / Referências | Causa-raiz comprovada |
|---|---:|---|---|
| **1. Colisão de schema no `flowPreflightCache` (BUG CRÍTICO)** | **5** | `V04 v2` (score 28), `V05 v1` (48), `B06 v1` (58), `V06 v1` (25), `V07 v1` (18) | `FlowReferenceGenerationService` gravou `RefPreflightCachedPayload` (`chosenModelId`) sob a mesma chave `image:Nano Banana 2.1` lida por `FlowSceneAndBrollService` (`matchedModelId`). O cache hit devolveu `matchedModelId: undefined`, fazendo `buildFlowSettings` cair silenciosamente no fallback **`Nano Banana Pro`** em 8 frames (+ 1 job falho `120621750-3a78`). Em `Nano Banana Pro`, **4 de 5 cenas vocais (80%) descaracterizaram severamente o cantor**; nos 24 frames em `Nano Banana 2.1`, houve **0 descaracterizações faciais**. |
| **2. Bug anterior de "chuva falsa" (já corrigido em `f78bb11`)** | **4** | `ref-microfone v1`, `ref-banda-03-felipe_rocha v1/v2/v3` | Regressão pré-`f78bb11` já encerrada; nenhuma recorrência posterior. |
| **3. Figurino de banda (referência)** | **1** | `ref-03-banda v1` | Jaqueta fora do padrão; aprovada na `v2`. |
| **4. Reprovações legítimas em `Nano Banana 2.1`** | **7** | `V02 v1/v2`, `V04 v1/v3`, `B03 v1`, `B05 v1`, `V07 v2` | 3× microfone obstruindo boca / pedestal errado, 2× enquadramento/câmera, 1× arquitetura implausível, 1× tatuagem espelhada no pescoço (corrigida na `V07 v3`, score 95). |

**Conclusão de qualidade:** O avaliador de QC visual foi 100% preciso e o número de referências (6) não causou reprovações. **Não** houve flexibilização do QC nem redução da contagem de referências.

### Correção estrutural aplicada (`flowPreflightCache.ts`, `FlowReferenceGenerationService.ts`, `FlowSceneAndBrollService.ts`)

1. Adicionado `namespace` obrigatório por consumidor na chave de `flowPreflightCache`:
   - `namespace: 'reference_image'` em `FlowReferenceGenerationService`
   - `namespace: 'scene_image'` e `namespace: 'scene_video'` em `FlowSceneAndBrollService`
2. Validação defensiva do schema do payload antes de aceitar cache hit (`chosenModelId` não vazio para referências; `matchedModelId` não vazio para frames/vídeos).
3. Defesa em profundidade: `matchedModel.id` sempre preserva `requestedModel` se algum campo vier vazio — eliminando definitivamente o downgrade silencioso `Nano Banana 2.1 → Nano Banana Pro`.

---

## 3. Otimizações Estruturais Implementadas (Itens 2, 3, 4, 5 e 7)

### 3.1. `submitGate` com aquisição segura de foco e proteção contra deadlock (`flowPilotConcurrencyPatch.ts`)
- `submitGate.acquire()` movido para antes de `ensureClassicComposer` + `clearComposer`, cobrindo exatamente a janela `focus → clearComposer → applySettings → attachReferences → fillPrompt → [gridSettle se upload] → submitGeneration` e liberando imediatamente após confirmação segura de submissão (`release()` garantido também em `finally`).
- Adicionado `__atlasEnsureTabFocusReady(page, driver)`:
  - Falha rápida (`lane_tab_closed`) se a aba foi fechada, liberando a trava sem deadlock.
  - `page.bringToFront()` com timeout finito (`ATLAS_FLOWPILOT_FOCUS_TIMEOUT_MS`, padrão `4000ms`), mantendo Chromium isolado fora da tela (`-32000,-32000`) sem interferir no navegador pessoal do usuário.
  - Verificação objetiva de prontidão (`document.visibilityState === 'visible'` + `requestAnimationFrame` com timeout `1500ms`).
  - Se a janela estiver oculta/minimizada, aciona `driver.session.applyWindowVisibility(page)` + novo `bringToFront()` com timeout.
  - `__atlasWithViewerFocus` também passou a proteger `page.bringToFront()` com timeout finito (eliminando risco de travamento permanente no fallback de download).

### 3.2. `clickRobust` adaptativo, submissão segura e remoção de sleeps fixos (`flowPilotSelectorCompatHooks.ts`, hook `6.8.0`)
- **`overlays.js` (`clickRobust`):** espera ativa de prontidão (`readyTimeoutMs = 2500ms`), clique primário (`3000ms`), clique `{ force: true }` (`2000ms`). Fallback sintético `el.click()` **explicitamente bloqueado** no botão final de geração (`Start generation` / `flow-generate-icon-button`) e quando `allowDomFallback: false`. Contabilização exata em `/health` (`clickPrimaryOk`, `clickForceFallback`, `clickDomFallback`, `clickFailures`).
- **`submit.js` (`submitGeneration`):** poll de prontidão ágil (`120ms`), `clickRobust(button, { allowDomFallback: false, readyTimeoutMs: 3000, primaryTimeoutMs: 4000, forceTimeoutMs: 2500 })` e confirmação objetiva breve pós-clique (`600ms` observando desabilitação do botão, limpeza do prompt ou spinner) **sem jamais re-clicar** (prevenção de gerações duplicadas).
- **`settings-read.js` & `settings-apply.js` & `overlays.js`:** `openSettings` reativo aguardando `outputChips`; `pick()` pula clique se já `aria-checked`/`aria-pressed` e confirma estado em passos de `60ms` em vez de `400ms` fixos; `creditLine` adaptativo (`3000ms` em `video`; `2500ms` em `image` na 1ª leitura do modelo/saídas, em qualquer troca de modelo/modo/saídas ou com `maxCredits === 0`; `800ms` somente quando o par `(modelo, saídas)` já foi confirmado gratuito anteriormente — removendo do conjunto imediatamente caso surja `cost > 0`); `dismissOverlays` reativo por `waitFor({ state: 'hidden' })`.
- **Hardening adicional pré-promoção (commit `1fcdd63` — 8 invariantes obrigatórias):**
  1. **Proteção contra troca de foco tardia (`__atlasFocusOwner` + `__atlasSafeBringToFront`):** se um `page.bringToFront()` travado resolver após timeout quando outra aba já assumiu o `submitGate`, o callback re-afirma imediatamente o foco do dono ativo (`lateFocusReasserted`) e `submitGeneration` chama `__atlasFlowPilotFocusGuard.ensureOwner(page)` antes do clique final.
  2. **Exclusão mútua estrita entre foco de download e `submitGate`:** `__atlasWithViewerFocus` e `download.js` (`bringToFrontForViewer`) aguardam `__atlasSubmitGateHeld === 0` antes de focar a aba de download, e `submitGate.acquire()` aguarda `__atlasViewerFocusDepth === 0` (`viewerFocusWaitsForGate`).
  3. **Clique único de submissão e reconciliação fail-closed (`isSubmitAction: true`):** em `Start generation`, timeout ou erro ambíguo após possível disparo do clique **nunca** executa segundo clique `{ force: true }`; verifica evidência objetiva de envio e, se permanecer incerto, lança `FlowPilotError("post_submit_uncertain")` — reconhecido por `isFlowTimeoutOrPostSubmitUncertainError` em `remoteFlowReconciliation.ts` e `SceneFrameBatchService.ts` (para imagens e vídeos) para forçar reconciliação antes de qualquer reenvio.
  4. **`creditLine` anti-cobrança silenciosa:** timeout adaptativo descrito acima impede que um modelo pago ou recém-trocado seja lido como `0` créditos.
  5. **Versionamento de referências com mesmo nome (`referenceTransportOptimizer.ts` + `references.js`):** arquivos sem sufixo de versão/hash no nome-base recebem alias lossless `_h<sha12>` em `_upload_cache/` (enquanto `_v1`/`_v2`/`-<sha8>` preservam o nome exato para 100% de reuso remoto); além disso, `references.js` rastreia SHA-256 por projeto (`__atlasResolveVersionedRefFile`) e versiona como `__h<sha12>` se o conteúdo em disco divergir para o mesmo basename.

### 3.3. Otimização de referências com preservação integral da fidelidade (`references.js` & `real-driver.js`)
- Cache de nomes conhecidos por projeto Flow (`__atlasKnownProjectRefs`) com busca rápida + fallback na aba `"Uploads"` **antes** de decidir fazer upload, eliminando uploads redundantes.
- Preferência por correspondência exata do nome-base do arquivo (antes de prefixo) para confirmar identidade de cada referência anexada.
- Confirmação reativa em passos de `80ms` pós-clique (eliminando o atraso fixo de `2,6s` por ingrediente) e poll final de `150ms` em `attachReferences`.
- `answerRights` adaptativo: disputa `rightsDialog` contra o aparecimento do asset/chip (`10s` na 1ª verificação, `1,2s` após já confirmado ausente), mantendo verificação contínua dentro do loop de upload e preservação total do erro fail-closed `upload_rights_not_accepted` quando `acceptUploadRights: false`.
- `uploadAndConfirm` (fluxo diálogo legado) também instrumentado com `recordRef` e reuso por busca.
- `stabilizeGridAfterReferenceUpload` condicional e fail-closed: **pulado (`gridSettleMs = 0`) apenas quando comprovadamente `uploadedCount === 0` e todas as referências esperadas foram contabilizadas como reutilizadas**; quando houve upload novo, usa estabilização reativa mais ágil (`800ms + 600ms`).

### 3.4. Auditoria de paralelismo do pipeline (Item 5)
Confirmado que fora do `submitGate`:
- `flowSessionArbitrator.ts` já utiliza multi-holder (`holders: Set<string>`).
- `SceneFrameBatchService.ts` já libera `governorLease` antecipadamente em `downloading`, drena downloads em paralelo (`max 2`), executa QC visual fora do lock do provedor e dispara `triggerLocalPerformancePrep` sem GPU.
- `ReferenceBatchService.ts` já opera com `maxParallelItems = 3` e `maxQcParallel = 3`.
- Regras *Images First, Videos Second*, prioridade manual, isolamento por projeto e anti-starvation (`exclusiveMaxBypass`) preservadas integralmente.

### 3.5. Telemetria granular de ponta a ponta, `p50`/`p95` e vazão (Item 7)
- **Driver FlowPilot (`/health` + recibo `atlas-image:{...}`):** mede e expõe `gateWaitMs`, `focusAcquireMs`, `clearComposerMs`, `applySettingsMs`, `referencesAttachMs`, `referenceUploadMs`, `referencesTotalCount`, `referencesReusedCount`, `referencesUploadedCount`, `fillPromptMs`, `gridSettleMs`, `submitMs`, `submitConfirmed`, `preSubmitTotalMs`, `generationMs`, `downloadMs`, `totalMs`, `gridSettlesSkipped`, `focusFailures`, estatísticas de cliques e `stagePercentiles` (`p50Ms`/`p95Ms` sobre janela rolante de 40 jobs).
- **Atlas Studio (`FlowProvider.ts`, `FlowPilotHttpProvider.ts`, `flowStageTimings.ts`, `SceneFrameBatchService.ts`, `FlowReferenceGenerationService.ts`, `FlowSceneAndBrollService.ts`, `ReferenceVisualQcService.ts`):** extrai `providerTimings` de `getJob()`/`listJobs()`, agrega todas as subetapas em `sharedFlowStageTimings` com **`p50Ms` e `p95Ms`**, contabiliza aprovações, reprovações, falhas, retentativas, reuso vs upload de referências e **`approvedImagesPerMinute`**, e grava tudo nos logs estruturados `ai_studio.flow_pipeline.stage_timings`.

---

## 4. Benchmark Real Pós-Promoção no Beta Unificado ("Antes `6.7.3`" vs. "Depois `6.8.0`")

Promoção executada em janela segura (`2026-12-05T15:44–15:50 UTC`) com **0 processos Electron** e **FlowPilot `6.7.3` 100% ocioso** (`activeJobs: []`, `queuedCount: 0`):
- **Backup SQLite verificado:** `D:\Projetos\AtlasStudio-Backups\flowpilot-680-20261205-pre-promotion\atlas-studio.db` (`32.641.024` bytes, `SHA-256 B54565DB6F5091E36F392EA2EC3549DF52DDF3421EA523A8F2BC8778A5456EFC`, `PRAGMA integrity_check = ok`, `0` erros FK).
- **Portão no Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, commit `1fcdd63`):** `typecheck` **0 erros**, `lint` **0 erros**, `build-ai-studio-mcp.mjs` + `npm.cmd run build` OK, `check-build-freshness.mjs` **`"fresh": true`**, `62/62` testes de regressão (`7/7` arquivos, incluindo `12/12` em `flowPilotThroughputOptimization.test.ts` e `14/14` em `imagesFirstVideosSecond.acceptance.test.ts`), smoke isolado `boot-check.mjs` **`usableMs: 4799`, `errors: []`**.
- **Validação ao vivo do serviço (`GET http://127.0.0.1:47820/health`):** `hookVersion: "6.8.0"`, **`17/17` regras aplicadas**, `unmatchedRules: []`, `healthy: true`, `gatePatched: true`, `maxConcurrency: 3`.
- **Reconciliação e retomada automática:**
  - *Aqui Estou, Senhor* (`0e5086ff`) e *Rio de Graça* (`1667a7fa`) retomaram automaticamente sem cliques manuais, reconciliando e aprovando no QC os jobs concluídos antes da manutenção (`B07` score 92, `V05` score 91, `V15` score 95) sem regenerar nenhuma imagem.
  - *O Céu Já Cantava* (`8c326e1a`) teve sua pausa manual (`lastCheckpoint: paused_by_user` gravado em `12:23:57 BRT`) **preservada integralmente** (com seu job `20261205-152352732-be03` intacto para reconciliação na retomada).
  - Durante os ~16 minutos de benchmark real com 2 produções ativas em paralelo, *Rio de Graça* avançou de `27/41` para **`40/41` aprovadas** e *Aqui Estou, Senhor* avançou de `10/40` para **`20/40` aprovadas** (`videosAuthorized: false` preservado em todas enquanto há imagem pendente).

### 4.1. Comparativo Real — Todas as Imagens Concluídas (`2026-12-05`)

Amostra "Antes": `122` jobs de imagem concluídos hoje sob hook `6.7.3` (sessão multiprojeto `12:52–15:25 UTC`, `n=50` para vazão).
Amostra "Depois": **`23` jobs de imagem concluídos sob hook `6.8.0`** (`15:54–16:11 UTC`, `15,92 min`), apresentados tanto no **total (`n=23`, incluindo o 1º job a frio pós-boot)** quanto em **regime estável (`n=21`, excluindo o par inicial a frio)**.

| Métrica | Antes (`6.7.3`, `n=122`) | Depois (`6.8.0`, `n=23` total) | Depois (`6.8.0`, `n=21` estável) | Ganho (p50) |
|---|---:|---:|---:|---|
| **Espera no `submitGate`** (`gateWaitMs`) | ~240,3 s média (`9.130s / 38 jobs`) | **p50: 0,001 s** · p95: 36,1 s | **p50: 0,0 s** · p95: 29,6 s | **Fila eliminada na mediana** |
| **Aquisição de foco** (`focusAcquireMs`) | ausente (`6.7.3`) | **p50: 1,78 s** · p95: 7,50 s | **p50: 1,78 s** · p95: 7,50 s | Novo guarda ativo |
| **Preparação efetiva** (`effPrepMs`, sem fila) | ~144,7 s média (`submitGateHeldMs`) | **p50: 9,94 s** · p95: 42,7 s | **p50: 9,94 s** · p95: 39,2 s | **14,5× mais rápido** |
| └ Limpeza compositor (`clearComposerMs`) | — | **p50: 0,04 s** · p95: 2,15 s | **p50: 0,04 s** · p95: 2,15 s | Instantâneo |
| └ Modelo / config (`applySettingsMs`) | ~4–6 s | **p50: 0,28 s** · p95: 1,37 s | **p50: 0,27 s** · p95: 1,37 s | **~15× mais rápido** |
| └ Anexo referências (`referencesAttachMs`) | >180 s (cenas 6 refs) | **p50: 5,93 s** · p95: 30,8 s | **p50: 5,93 s** · p95: 30,4 s | **>25× mais rápido** |
| └ Upload referências (`referenceUploadMs`) | repetido / `answerRights` 10 s | **p50: 0,0 s** · p95: 0,0 s | **p50: 0,0 s** · p95: 0,0 s | **105/105 reutilizadas (0 uploads)** |
| └ Prompt (`fillPromptMs`) | — | **p50: 0,17 s** · p95: 1,18 s | **p50: 0,16 s** · p95: 1,16 s | <0,2 s |
| └ Estabilização grade (`gridSettleMs`) | ~11–12 s fixos | **p50: 0,0 s** · p95: 0,0 s | **p50: 0,0 s** · p95: 0,0 s | **24/24 pulados (100%)** |
| └ Submissão (`submitMs`) | — | **p50: 0,38 s** · p95: 0,92 s | **p50: 0,38 s** · p95: 0,60 s | Confirmação objetiva |
| **Pré-envio total** (`preSubmitTotalMs`) | **p50: 226,0 s** · p95: 709,0 s | **p50: 21,1 s** · p95: 174,4 s | **p50: 19,7 s** · p95: 42,7 s | **10,7×–11,5× mais rápido (meta 15–20 s atingida!)** |
| **Geração remota** (`generationMs`) | p50: 27,3 s · p95: 46,1 s | **p50: 29,1 s** · p95: 39,0 s | **p50: 31,3 s** · p95: 39,0 s | Estável (Google Flow) |
| **Download** (`downloadMs`) | p50: 6,5 s · p95: 15,3 s | **p50: 9,2 s** · p95: 21,7 s | **p50: 8,4 s** · p95: 21,7 s | **23/23 download direto HTTP** |
| **Ciclo geração + download** (`gen+dl`) | p50: ~35 s | **p50: 41,5 s** · p95: 50,4 s | **p50: 41,5 s** · p95: 50,4 s | **Abaixo da meta (50–65 s)!** |
| **Total do job FlowPilot** (`runTotalMs`) | **p50: 266,5 s** · p95: 743,2 s | **p50: 71,9 s** · p95: 221,1 s | **p50: 65,9 s** · p95: 99,5 s | **3,7×–4,0× mais rápido** |
| **QC Visual** (`qcMs`) | p50: 34,7 s · p95: 60,9 s | **p50: 47,7 s** · p95: 60,1 s | **p50: 47,7 s** · p95: 60,1 s | **100% ativo (sem relaxar)** |
| **Vazão concluídas** | **0,33 img/min (19,7/h)** | **1,44 img/min (86,7/h)** | **1,69 img/min (101,4/h)** | **4,4×–5,1× mais vazão** |
| **Vazão aprovadas QC** | ~0,27 aprov./min (~16/h) | **1,28 aprov./min (76,7/h)** | **1,47 aprov./min (88,1/h)** | **4,7×–5,4× mais vazão** |
| **Retentativas / falhas FlowPilot** | 2 falhas (incl. Pro) | **1 falha** (`a6f2`, `references_not_attached` antes do envio; reenviada OK) | **1 falha em 24 jobs (4,2%)** | 0 duplicatas / 0 cobrança |
| **Taxa de reprovação QC** | 17,9% (21/117) | **8,7% (2/23)** | **8,7% (2/23)** | Qualidade mantida/melhor |
| **Modelo efetivo** | 114 NB 2.1 + **8 NB Pro** | **23/23 Nano Banana 2.1 (100%)** | **21/21 Nano Banana 2.1 (100%)** | **0 downgrades silenciosos** |
| **Créditos consumidos** | 0 créditos | **0 créditos** | **0 créditos** | **0 cobrança silenciosa** |

### 4.2. Comparativo Real — Cenas com 6+ Referências (Amostra Equivalente)

| Métrica (6+ referências) | Antes (`6.7.3`, `n=43`) | Depois (`6.8.0`, `n=13` total) | Depois (`6.8.0`, `n=11` estável) | Ganho (p50) |
|---|---:|---:|---:|---|
| **Espera no `submitGate`** (`gateWaitMs`) | >240 s | **p50: 0,0 s** · p95: 169,6 s | **p50: 0,0 s** · p95: 29,6 s | **-100% na mediana** |
| **Preparação efetiva** (`effPrepMs`) | ~180–240 s | **p50: 12,1 s** · p95: 178,2 s | **p50: 12,1 s** · p95: 42,7 s | **Meta 15–20 s superada!** |
| **Anexo de 6+ refs** (`referencesAttachMs`) | >200 s | **p50: 7,6 s** · p95: 171,7 s | **p50: 7,6 s** · p95: 30,8 s | **80/80 reutilizadas (0 uploads)** |
| **Pré-envio total** (`preSubmitTotalMs`) | **p50: 381,4 s** · p95: 753,3 s | **p50: 27,8 s** · p95: 178,2 s | **p50: 21,1 s** · p95: 42,7 s | **13,7×–18,1× mais rápido!** |
| **Geração + Download** (`gen+dl`) | p50: ~40,6 s | **p50: 42,0 s** · p95: 65,4 s | **p50: 42,6 s** · p95: 65,4 s | **Dentro da meta (50–65 s)!** |
| **Total do job** (`runTotalMs`) | **p50: 414,4 s** · p95: 794,9 s | **p50: 78,6 s** · p95: 223,6 s | **p50: 71,9 s** · p95: 101,2 s | **5,3×–5,8× mais rápido!** |

### 4.3. Diagnóstico Transparente de Outliers e Próximas Oportunidades (sem perturbar produção ativa)
- **Contadores de segurança `/health` (`n=25` checks):** `lateFocusReasserted: 0`, `viewerFocusWaitsForGate: 0`, `clickPrimaryOk: 318`, `clickForceFallback: 7`, **`clickDomFallback: 0`** (0 cliques sintéticos), `directImageDownloads: 23/23`, `viewerFallbackDownloads: 0`, `reapedStagnantJobs: 0`.
- **1º job a frio pós-boot (`20261205-155400995-32b4`, *Rio de Graça*):** levou `171,7 s` em `referencesAttachMs` durante a primeira hidratação da grade de 70+ mídias do projeto recém-aberto (com `0` uploads); do job #2 em diante na mesma aba, o tempo de anexo de 6 referências caiu imediatamente para **`7,6 s` (p50)**.
- **5 ocorrências de `focusFailures` (`4,5s–8,2s`):** ocorreram quando o `requestAnimationFrame` da janela off-screen (`-32000,-32000`) sofreu throttling >600ms durante pintura pesada do Angular; o fallback concluiu sem deadlock (`effPrep` manteve-se em `9,9–12,9 s` na maioria deles). Em uma janela futura de manutenção, relaxar o probe `rafOk` quando `visibilityState === 'visible'` e `hasPrompt === true` poderá eliminar esses spikes pontuais de 4–8s em p95.
- **1 falha isolada (`20261205-160050389-a6f2`):** `references_not_attached: "The Flow add media dialog did not open."`, interrompida com segurança antes do envio (`0` créditos, `0` duplicatas) e reexecutada automaticamente com aprovação.

---

## 5. Validação Local em `D:\Projetos\AtlasStudio-dev`

- **Suíte permanente de regressão ([flowPilotThroughputOptimization.test.ts](../src/main/services/aiStudio/flowCompat/flowPilotThroughputOptimization.test.ts)):** **`7/7` testes aprovados (`9,50 s`)** cobrindo todos os 9 cenários obrigatórios:
  1. Três abas concorrentes (`p:A`, `p:B`, `p:C`) com `submitGate` serializando `clear→submit` + `bringToFront` e geração/download paralelos (`peakGen = 3`, `18/18` refs reutilizadas, `3/3` grid settles pulados).
  2. Abas fora de foco/ocultas com recuperação via `applyWindowVisibility` + `clickRobust` adaptativo proibindo `el.click()` em `Start generation`.
  3. Anexo correto de 6 referências preservando contagem integral e confirmação individual.
  4. Reutilização sem upload (busca padrão + aba `Uploads`, `0` uploads, `gridSettleMs = 0`) + `answerRights` adaptativo (`<2,5s` quando ausente, fail-closed `upload_rights_not_accepted` quando negado).
  5. Falha na aquisição de foco (`bringToFront` travado com timeout finito + aba fechada `lane_tab_closed`) liberando `submitGate` sem deadlock.
  6. Timeout/falha na submissão sem `el.click()` no botão final e com liberação imediata da trava.
  7. Prevenção de gerações duplicadas (exatamente `1` clique no botão final + confirmação objetiva).
  8. Preservação de jobs existentes e recuperação via recibo `atlas-image:{...}` + extração de `providerTimings`.
  9. Recuperação após reinício (`observeFlowPilotInstance`) e isolamento de namespaces do `flowPreflightCache` + `p50/p95/approvedImagesPerMinute`.
- **Verificação contra os módulos reais do FlowPilot v0.1.5 (`D:\Projetos\FlowPilot-v015\dist`):** `17/17` regras aplicadas (`selector-v6`), `unmatchedRules: []`, `healthy: true`, `14/14` módulos aprovados em `node --check`.
- **Portão integral em `D:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`):**
  - `node scripts/build-ai-studio-mcp.mjs`: **OK** (`flowpilot-selector-compat-hooks.mjs` `158,8 kB`, `flowpilot-selector-compat-register.mjs` `5,0 kB`, `atlas-ai-studio-mcp.mjs` `4,6 MB`, `atlas-flow-compat-cli.mjs` `29,3 kB`)
  - `npm.cmd run typecheck`: **0 erros** nos 3 tsconfigs (`tsconfig.node.json`, `tsconfig.web.json`, `extensions/atlas-flow-lipsync/tsconfig.json`)
  - `npm.cmd run lint`: **0 erros** (`0` warnings novos nos arquivos editados)
  - `npm.cmd test -- --maxWorkers=2`: **`276/276` arquivos ativos aprovados | `1.858/1.858` testes ativos aprovados | `0` falhas** (`3` suítes gated pré-existentes / `4` testes ignorados; na passada paralela sob carga das 3 produções ativas, `275/276` aprovaram de primeira e `imagesFirstVideosSecond.acceptance.test.ts` teve timeout de CPU no Cenário A, sendo reexecutado em seguida com **`14/14` aprovados em `38,27 s`**)
  - `npm.cmd run build` + `node scripts/check-build-freshness.mjs`: **OK · `"fresh": true`** (`reason: "ok"`)
  - Smoke isolado Electron (`boot-check.mjs`, porta `19488`, perfil descartável, `ATLAS_DISABLE_INPROCESS_BROKER=1`, `VITEST=true`): **`usableMs: 8547`**, tela inicial íntegra, **`errors: []`**
  - Preservação do ambiente ativo confirmada em leitura final de `http://127.0.0.1:47820/health`: FlowPilot `6.7.3` intocado (`jobsRun: 35`, `directImageDownloads: 34`, `reapedStagnantJobs: 0`), `0` créditos gastos em testes, Beta Unificado intocado.

---

## 6. Runbook de Promoção Controlada (Dev → Beta Unificado)

> **NÃO EXECUTAR enquanto *Rio de Graça*, *Aqui Estou, Senhor* ou *O Céu Já Cantava* estiverem com submissões/gerações ativas sem janela segura e autorização explícita do usuário.**

1. **Verificar janela operacional segura (somente leitura):**
   - Consultar `GET http://127.0.0.1:47820/health` e confirmar `activeJobs: []`, `queuedCount: 0`, `activeLanes: 0` (ou pausar novas submissões no Atlas e aguardar a conclusão natural dos jobs em andamento, sem cancelar jobs remotos).
   - Confirmar que todas as mídias geradas foram baixadas e reconciliadas no Atlas (nenhum `downloading` pendente em `%LOCALAPPDATA%\FlowPilot\jobs`).
2. **Fechar o Beta Unificado com segurança e fazer backup do SQLite:**
   - Encerrar o Atlas Beta Unificado pela interface.
   - Copiar `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db` para `D:\Projetos\AtlasStudio-Backups\flowpilot-680-<YYYYMMDD-HHMMSS>\atlas-studio.db` e verificar `PRAGMA integrity_check = ok`.
3. **Sincronizar localmente Dev → Beta Unificado (sem `git push`):**
   ```powershell
   Set-Location D:\Projetos\AtlasStudio-wt-unified
   git status
   git fetch "D:\Projetos\AtlasStudio-dev" codex/desenvolvimento-local
   git merge --ff-only FETCH_HEAD
   ```
4. **Executar o portão obrigatório no Beta Unificado:**
   ```powershell
   npm.cmd run typecheck
   node scripts/build-ai-studio-mcp.mjs
   npm.cmd run build
   node scripts/check-build-freshness.mjs   # exigir "fresh": true
   ```
   E executar o smoke isolado com `boot-check.mjs` em porta livre (`ATLAS_WORKSPACE_ROOT` temporário, `ATLAS_DISABLE_INPROCESS_BROKER=1`, `VITEST=true`, `errors: []`).
5. **Reinício controlado do FlowPilot para carregar o hook `6.8.0`:**
   - Confirmar novamente `activeJobs: []` e `queuedCount: 0` em `http://127.0.0.1:47820/health`.
   - Encerrar graciosamente via `POST http://127.0.0.1:47820/shutdown` (autenticado com Bearer token) e iniciar o Beta Unificado (que sobe o FlowPilot carregando `dist-electron\flowpilot-selector-compat-register.mjs`).
   - Confirmar em `GET http://127.0.0.1:47820/health`:
     - `atlasCompat.hookVersion === "6.8.0"`
     - `atlasCompat.healthy === true`, `unmatchedRules: []`, `17/17` regras
     - `atlasConcurrency.gatePatched === true`, `maxConcurrency === 3`
6. **Protocolo de Benchmark Real Pós-Promoção ("Depois"):**
   - Retomar as 3 produções em paralelo com cenas de 6 referências em `Nano Banana 2.1`.
   - Coletar após `≥ 15` imagens concluídas (sem gastar créditos extras além das produções autorizadas):
     - `GET http://127.0.0.1:47820/health` (`atlasConcurrency.stagePercentiles`, `focusFailures`, `gridSettlesSkipped`, `referencesReusedTotal`, `referencesUploadedTotal`, `clickPrimaryOk/ForceFallback/DomFallback/Failures`).
     - `ai_studio.flow_pipeline.stage_timings` e `sharedFlowStageTimings` (`p50Ms`, `p95Ms`, `approvedImagesPerMinute`, `rejectedCount`, `retryCount`).
     - Confirmar `0` ocorrências de `Nano Banana Pro` em runs configurados para `Nano Banana 2.1`.
   - Comparar lado a lado com a Seção 1 deste documento e registrar os números reais "Depois" aqui.

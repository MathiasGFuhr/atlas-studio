# Otimização Estrutural de Desempenho do FlowPilot (Hook `6.8.0` + Isolamento de Preflight Cache)

- **Data:** 5 de dezembro de 2026
- **Repositório / Branch de desenvolvimento:** `D:\Projetos\AtlasStudio-dev` · `codex/desenvolvimento-local`
- **Baseline preservada:** Master QA `5302d27` · HEAD anterior `f78bb11` · SQLite `v75` (sem nova migração) · `selector-v6` (`17/17` regras ativas)
- **Hook FlowPilot:** `6.7.3` → **`6.8.0`**
- **Escopo operacional:** Correção estrutural prioritária de throughput de geração de imagens em Dev, **sem** interromper as 3 produções ativas no Beta Unificado (*Rio de Graça*, *Aqui Estou, Senhor* e *O Céu Já Cantava*), **sem** reiniciar o FlowPilot ativo (`PID 20452`, porta `47820`), **sem** gastar créditos adicionais em testes e **sem** `git push`/release.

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
- **`settings-read.js` & `settings-apply.js` & `overlays.js`:** `openSettings` reativo aguardando `outputChips`; `pick()` pula clique se já `aria-checked`/`aria-pressed` e confirma estado em passos de `60ms` em vez de `400ms` fixos; `creditLine` reduzido de `3000ms` para `300ms` apenas em `image` (`video` mantém `3000ms` fail-closed); `dismissOverlays` reativo por `waitFor({ state: 'hidden' })`.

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

## 4. Metas Operacionais vs. Evidências Comprovadas (Fronteira Honesta)

| Indicador | Baseline real "Antes" (`6.7.3`, 3 runs, 6 refs) | Meta operacional inicial (a comprovar ao vivo após promoção) | Status de comprovação |
|---|---:|---:|---|
| Pré-envio (`start→submit`, 6 refs, 3 runs) | avg `481,7s` · p50 `461,0s` · p95 `859,2s` | **15–20 s** em condições saudáveis | **Não comprovado ao vivo ainda** (validado em simulação determinística; requer benchmark real pós-promoção) |
| Ciclo geração + download (sem fila e sem QC) | avg `43,2s` · p50 `40,7s` · p95 `66,8s` | **50–65 s** (incluindo pré-envio otimizado + geração + download) | **Não comprovado ao vivo ainda** (requer benchmark real pós-promoção) |
| Downgrade silencioso `Nano Banana 2.1 → Pro` | 8 frames + 1 job falho (`5` reprovações QC) | **0 ocorrências** | **Corrigido e coberto por teste permanente de regressão** |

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

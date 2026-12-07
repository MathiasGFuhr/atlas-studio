# 05 — Métricas, Baselines Reais e Contabilidade de Custos

## 1. Contabilidade de custos do piloto `pilot-2026-12-06`

| Categoria | Gasto confirmado | Estimativa em voo | Reserva ativa | Desconhecido / pendente reconciliação | Limite autorizado |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Google Flow (créditos)** | `0` *(7 imagens P06 acumuladas: 3× `v1 Nano Banana Pro` + 3× `v2 Nano Banana 2.1` + 1× `v3 Caio` edição localizada `Nano Banana 2.1`, todas com `maxCredits: 0`, `7/7` linhas ledger `actual_credits = 0`; saldo global na `v3`: `24.500 → 24.500`, `delta = 0`, após variação externa prévia `-550` de outra aplicação)* | `0` | `0` | `0` | `Nano Banana 2.1 exclusivamente a 0 créditos (1/5 usada nesta consolidação; 4 preservadas para Stage Master + Onda 2 após aprovação humana)` |
| **RunPod GPU (USD)** | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `não definido (preencher antes de P10)` |
| **Stock pago (USD)** | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00 (apenas fontes gratuitas licenciadas)` |
| **Anthropic / API paga externa (USD)** | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00` | `US$ 0,00 (somente CLI autenticado autorizado)` |
| **IA CLI autenticada (Claude Pro)** | `0 turnos faturados (1 tentativa canário recusada por cota semanal)` | `0` | `0` | `0` | `canário sintético mínimo autorizado em P01` |
| **IA CLI autenticada (Codex / ChatGPT)** | `2 canários sintéticos P01 + 1 análise musical real P02 + 1 direção criativa real P04 (2 turnos) + 1 Mapa Inteligente de Cobertura P05 (1 turno) + 1 prova cega multimodal P06 (2 imgs, 39,66 s) + 1 Bíblia Visual multimodal P06 (7 pranchas, 1 turno, 373,64 s) + 7 inspeções de QC visual multimodal P06 (3× Onda 1 v1 + 3× Onda 1 v2 + 1× Caio V3 Smart QC 6 níveis 66,07 s) de "Seu Filho Vai Voltar" em assinatura ChatGPT existente (US$ 0,00 API paga; 0 áudio bruto/pesquisa web enviados)` | `0` | `0` | `0` | `autorizado explicitamente em P01, P02, P04, P05 e P06` |

> **Confirmado até P06 (Consolidação Onda 1 — Caio Look V3):** zero chamadas a APIs pagas (`ANTHROPIC_API_KEY` e `OPENAI_API_KEY` removidos), **`0` créditos Google Flow consumidos** nas `7` imagens reais acumuladas (`3× v1 Pro + 3× v2 NB 2.1 + 1× v3 Caio NB 2.1`, todas `maxCredits: 0`, `7/7` linhas ledger `actual_credits = 0`, delta `0` em todos os jobs), **`US$ 0,00` RunPod**, **`US$ 0,00` Stock pago**, zero pesquisa web externa, zero áudio bruto enviado e `0` first-frames P08/vídeos gerados.

---

## 2. Baselines reais do ambiente coletados em P00 (`2026-12-06 14:45–14:52 BRT`)

### 2.1 Hardware & SO do host
- **SO:** Windows 11 Pro (`10.0.26200`)
- **CPU:** Intel Core i5-7500 (4 núcleos / 4 threads)
- **RAM:** 15,96 GB total (6,45 GB livres no momento do inventário com Beta + FlowPilot rodando)
- **Disco:** `C:` 87,68 GB livres · `D:` 201,26 GB livres
- **Ferramentas:** `node v24.19.0`, `npm 11.17.0`, `git 2.55.0.windows.5`, `python 3.12.10`, `claude 2.1.335` (Pro logado), `codex 0.166.0`, `agy 1.5.25`

### 2.2 Baseline operacional FlowPilot `0.1.5` (`http://127.0.0.1:47820/health`, somente leitura)
- **PID ativo:** `3388` (iniciado `2026-12-06 13:43:24 BRT`), `healthy: true`, `hookVersion: "6.8.0"`, `selector-v6`, `17/17` regras
- **Concorrência:** `maxConcurrency: 3`
- **Amostra acumulada na sessão:** `jobsRun: 58`, `completedJobs: 52`, `failedJobs: 5`
- **Latência pré-submissão (`preSubmitTotalMs`):** `p50 = 7,46s`
- **Otimizações ativas observadas:** `referencesReusedTotal: 93`, `gridSettlesSkipped: 35`

### 2.3 Baseline operacional RunPod / ComfyUI (histórico recente no Beta, somente leitura)
- **Pod A *Rio de Graça* (`hy9t69wzlewvex`, 05/12, `RTX PRO 4500 Blackwell` @ US\$ 0,72/h, `EU-RO-1`, vol `c05obl06ss`):** `provisioning_sec = 102,9s`, `download_sec = 0`, `19/20` cenas concluídas (`estimated_usd = US$ 0,6072`).
- **Pod *Deus Não Lembra Mais* (`09skhipgnke9mv`, 06/12):** `14/22` cenas aprovadas, `stopVerified: true`, `US$ 0,6308`.
- **Pod *Deus Não Lembra Mais* (`3f7rweg3dorgn5`, 06/12, em andamento no snapshot `17:50 UTC`):** `RTX PRO 4500 Blackwell` @ US\$ 0,72/h, `EU-RO-1`, atingiu `comfy_port_8188_authenticated` → `inspecting_ltx_pod` em ~77s.

### 2.4 Estado das produções existentes no Beta Unificado (`atlas-studio.db v75`, snapshot somente leitura `17:50 UTC`)
- **3 ativas (intocadas):**
  1. *Deus Não Lembra Mais* (`runId: 16fe37f4-3bec-409f-a396-6f02c7902a37`, `videos_generation`, `37/37` imagens = 22 `vocal_lipsync` + 15 `broll`, Pod `3f7rweg3dorgn5` saudável + Flow B-roll `B12` concluído / `B13` em fila)
  2. *O Céu Já Cantava* (`runId: 8c326e1a-ec91-4c2a-95d2-d53d00a5bf8d`, `images_generation`, `24/36` imagens = 22 vocal + 14 broll)
  3. *Rio de Graça* (`runId: 175c6295-22be-4530-a5ba-bab3e1b96234`, gerando referência `ref-plano-geral-palco`)
- **1 pausada pelo usuário:** *Rio de Graça* (`1667a7fa-36b9-4c82-a205-235fff2f02ed`, `41/41` imagens, `18/21` comfy, `16/20` flow)
- **6 concluídas/finalizadas manualmente:** *Aqui Estou, Senhor* (`0e5086ff`), *O Primeiro Choro do Rei* (`d35c4f03`), *Belém foi só o começo* (`78467090`), *Festa no Céu* (`b2b1e057`), *A Morte Perdeu o Trono* (`3a60c4f7`), *O Muro Caiu* (`5cfeef8a`).
- **Pendências históricas de reconciliação no ledger do Beta (somente observadas, não alteradas):** 12 entradas `uncertain_needs_reconciliation` em produções anteriores (`16fe37f4`, `1667a7fa`, `b2b1e057`, `78467090`) e 1 reserva legada `70103e23` de 04/12 (*O Muro Caiu*, US\$ 0,25).

### 2.5 Tempos medidos em P00 (Dev `D:\Projetos\AtlasStudio-dev`)
- Build bundle MCP standalone (`scripts/build-ai-studio-mcp.mjs`): `1,0s`–`1,6s`
- Canário real MCP Stdio → Broker IPC (`p00-mcp-transport-canary`): `3,94s`
- Renderização real Chromium headless loopback WebM VP9 alpha (`MotionAndFfmpegEngine.test.ts`): `11,10s`
- Suíte de segurança P00 + 8 suítes afetadas (59 testes, `--maxWorkers=1`): `63,07s`

### 2.6 Tempos e métricas medidas em P01 (Dev `D:\Projetos\AtlasStudio-dev`, commits `0581f0f` + `ef2a11b`)
- `npm.cmd run typecheck` (`node`, `web`, `extension`): **0 erros**
- `npx.cmd eslint` (29 arquivos P01 + complementação): **0 erros** (`16` warnings pré-existentes)
- `impeccable.cmd detect --changed`: **0 anti-patterns**
- Testes focados P01 (`p01ProductionDirectorAndCuts.test.ts`, 7 testes): `0,94s` (**7/7 aprovados**)
- Bateria completa P01 + regressão (12 suítes, `--maxWorkers=1`): **77/77 testes aprovados (12/12 suítes)**
- Build completo (`build-ai-studio-mcp.mjs` + `npm.cmd run build` + `check-build-freshness.mjs`): **`fresh: true`**
- Smoke isolado Electron (`boot-check.mjs`, porta `19492`, perfil descartável): **`usableMs = 5.561 ms`**, **`errors = []`**
- Canário real **Codex CLI + MCP** (`p01CodexMcpCanary.test.ts`, `codex 0.166.0`, `gpt-6.2-sol`, esforço `low`): **`12,08 s`**, **10/10 critérios PASS (`E3`)**, `discover_tools` (`81 ms`) + `list_artists` (`9 ms`), `0` segredos vazados, `0` resíduos temp
- Canário real **Claude Pro CLI + MCP** (`p01ClaudeMcpCanary.test.ts`, `claude 2.1.335`, `--model opus --effort low`): falha externa por cota semanal devolvida em **`6,64 s`**, `0` fallback, `0` resíduos temp
- Inspeção visual UI (Vite web-preview + Chromium headless `1440×940`, 5 telas): **`consoleErrors = []`**
- Validação pós-criação da produção real `"Seu Filho Vai Voltar"` (`runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `2026-12-06 18:50:16 BRT`): **15/15 critérios PASS** (`evidence/p01-real-production-validation.json`), `PRAGMA integrity_check = ok`, `0` violações FK, `0` créditos Flow, `US$ 0,00` RunPod/API/Stock, `0` dados reais enviados externamente.

### 2.7 Tempos, recursos e comparativo Antes × Depois medidos em P02 (`Seu Filho Vai Voltar`, `00abc62`)
- **Host durante baseline frio:** Intel Core i5-7500 (`4` cores), `16.338 MB` RAM total, `5.779 MB → 5.315 MB` RAM livre (**delta `464 MB`**), RSS Node `263 MB`, heap `22 MB`, Python 3.12.10 (`faster_whisper` CPU `int8`, sem `demucs`, sem GPU CUDA).
- **Baseline frio pré-P02 (`p02-baseline-measurement.json`):** `84.597 ms` total (`masterInspectMs: 334`, `wavDecodeMs: 167`, `sourceSeparationMs: 330`, `acousticEngineMs: 3.147`, `whisperTotalMs: 77.734` = **`91,9%`** do pipeline local, alinhamento/QC `~80 ms`, `36/36` linhas = `100%`, confiança média `96,8%`, QC `100/100`, `7` falsos `BASS_SOLO`, `0` interpretação IA).
- **Interpretação real Codex `gpt-6.2-sol` (`01_Audio/music-interpretation-ai.json`):** `260.336 ms` frio (herdou `xhigh` global antes de `BUG-P02-05`; corrigido para `'medium'` padrão em futuras execuções frias), `36.341` chars JSON válidos no 1º turno, **`1 ms`** em cache versionado.
- **Pós-P02 em cache (`p02-codex-real-analysis.json`):** `acousticEngineAfterFixMs: 2.148 ms` (**`-31,7%`**, **`0` falsos `BASS_SOLO`**), `warmAcousticAndCachePipelineMs: 2.784 ms` (**`29,0×` mais rápido** via cache `T09`), `codexLookupOrWarmMs: 2 ms` / `interpretationCacheHitMs: 1 ms`, **`totalWarmRunMs: 4.998 ms` (`5,0 s`)**.
- **Validação técnica P02 (`00abc62` + `9a5febb`):** `typecheck` **0 erros**, `eslint` (14 arquivos) **0 erros**, `impeccable detect --changed` **0 anti-patterns**, Vitest (6 suítes, `--maxWorkers=1`) **51/51 testes únicos aprovados**, build completo **`fresh: true`**.
- **Validação operacional final no aplicativo vivo (`PID 16304`, build `9a5febb`, `2026-12-06 19:54:18 BRT`):** execução nativa pela UI em **`2.561 ms`** (`pcmDecodeMs: 119`, `sourceSeparationMs: 388`, `acousticEngineMs: 1.811`, **`transcriptionMs: 0`**, `alignmentAndQcMs: 73`) com **`pipelineCacheHit: true`** + **`interpretationCacheHit: true`**, `0` novas chamadas Codex, artefato `xhigh` original preservado intacto em disco, SQLite persistido (`36` versos + `20` cortes preliminares + `music_analysis_completed`, `0` conceitos/mídias, `US$ 0,00`). Recibo: `evidence/p02-operational-validation.json`.

### 2.8 Tempos e métricas medidas em P03 (`Seu Filho Vai Voltar`, `58f2718`)
- **Auditoria temporal real (`ATLAS_RUN_P03_REAL_AUDIT=1`, `evidence/p03-temporal-audit.json`):** **`2.821 ms`** totais (`inspectMs: 245`, `acousticMs: 2.488`, `alignMs: 80`, `planMs: 3`), **`whisperReRun: false`**, **`codexReCalled: false`**, artefato `xhigh` intacto (`SHA-256 55b506cf...67d15dc8`).
- **Resultado temporal P03:** **`31` intervalos preliminares** (`coverageGapSec: 0`, `0` sobreposições, `0` contradições internas): `14` `lead_vocal` (`165,18 s`), `3` `spoken` (`41,36 s`), `8` `transition` (`32,58 s`), `6` `instrumental` (`44,84 s`, incluindo interlúdio `189,66–210,34 s`), `5` marcados `needsHumanReview: true`, `maxInjectedDurationSecObserved: 22 s` (`529 frames`, `8n+1 = true`, `100% <= 24 s` teto `LTX-2.3 HQ-A`).
- **Validação técnica P03 (`58f2718`):** `typecheck` **0 erros**, `eslint` (16 arquivos) **0 erros**, `impeccable detect --changed` **0 anti-patterns**, `p03SyncClassificationAndCuts.test.ts` com auditoria real **6/6 PASS** (`2,87 s`), bateria de regressão (6 suítes, `--maxWorkers=2`) **6/6 suítes / 54 testes aprovados** (`12,84 s`), build completo (`build-ai-studio-mcp.mjs` + `npm run build` + `check-build-freshness.mjs`) **`fresh: true`**.
- **Validação operacional final no aplicativo vivo (`PID 9356`, build `6bfd3be`, `2026-12-06 20:38:15 BRT`):** reanálise nativa pela UI concluída em **`2.640 ms` (`2,64 s`)** com **`pipelineCacheHit: true`**, **`transcriptionMs: 0`**, **`interpretationCacheHit: true`**, `0` novas chamadas Codex, artefato original `xhigh` (`SHA-256 55b506cf...67d15dc8`) e áudio master (`SHA-256 699a6ed8...f85ea`) intactos byte a byte, **`31` intervalos preliminares** (`14` canto, `3` fala, `8` transição, `6` instrumental, `5` `requiresReview: true`, `0` gaps/overlaps/contradições) persistidos no SQLite (`PRAGMA integrity_check = ok`, `0` FK, `music_analysis_completed`, `0` downstream/gastos). Recibo: `evidence/p03-operational-validation.json`.

### 2.9 Tempos e métricas medidas em P04 (`Seu Filho Vai Voltar`, `c85b41b`)
- **Geração real de direção criativa via Codex `gpt-6.2-sol` (`ATLAS_RUN_P04_REAL_CONCEPTS=1`, `effort: 'medium'`, `--sandbox read-only --ephemeral --ignore-user-config`):**
  - **Execução fria total (2 turnos Codex):** **`411.045 ms` (`6m51s`)** = Turno 1 geração (`205,6 s`) + Turno 2 reformulação devolvida ao próprio Codex após `instrumentalLineupAudit` detectar nomes abreviados dos músicos (`205,4 s`); `0` pesquisa web externa (`~100 s` economizados).
  - **Recarga via cache versionado em disco (`03_Direcao/creative-concepts-ai.json`, `cacheKey: fde0151fb0963debff9b2f35`):** **`78 ms`** (`cacheHit: true`, `0` nova chamada Codex).
  - **Contexto integral entregue:** `47.208` chars (`wasContextTruncated: false`, `promptSha256: ab6f4912...4bac0`), `2.045` chars de letra oficial, `36/36` versos alinhados, `23` seções P02, `31` intervalos P03 (`3` Spoken Word, `5` `requiresReview: true`), `bpmAssessment`, identidade permanente de Daniel de Jesus + `5` músicos oficiais; `rawAudioSent: false`, `imagesSent: false`, `webResearchExecuted: false`, `presetBlueprintImposed: false`.
  - **Resposta autoral bruta:** `41.910` chars JSON válidos (`rawResponseSha256: 3528ffd9...f57e3efe`), **`semanticScore: 1,0`** e **`0` colisões** em todos os 3 slots (`missingEligibleBandMembers: []`), **`0` reescritas manuais do Atlas**. Recibo: `evidence/p04-codex-creative-concepts.json`.
- **Validação técnica P04 (`c85b41b`):** `npm.cmd run typecheck` **0 erros**, `npx.cmd eslint` (9 arquivos P04) **0 erros**, `impeccable.cmd detect --changed` **0 anti-patterns**, `p04CreativeDirectionAuthorial.test.ts` (real + cache hit) **4/4 PASS** (`413,44 s`), regressão proporcional Vitest (4 suítes: `p04CreativeDirectionAuthorial`, `p01ProductionDirectorAndCuts`, `creativeConceptsRecovery`, `aiStudioMusicAnalysisPipeline`) **4/4 suítes / 27 testes aprovados**, build completo (`npm.cmd run build` + `check-build-freshness.mjs`) **`fresh: true`**.
- **Otimização identificada (`OPT-P04-01`):** orientar explicitamente a citação pelo nome completo dos músicos cadastrados no prompt inicial reduzirá execuções frias futuras de `~411 s` (2 turnos) para `~205 s` (1 turno).

### 2.10 Tempos, métricas e economia técnica comparável medidos em P05 (`Seu Filho Vai Voltar` · `"A Cadeira à Mesa"`, `f4375e6`)
- **Encerramento operacional P04 ao vivo (`evidence/p04-operational-validation.json`):** build `88a5eb8` confirmado, cache hit de conceitos (`ai_studio.creative_concepts.cache_hit`, `cacheKey: fde0151fb0963debff9b2f35`) em `00:34:17.564Z`, `3` conceitos persistidos no SQLite sem reescrita, `0` Bíblia Visual/cenas/custos após correção `BUG-P04-10`.
- **Geração real do Mapa Inteligente de Cobertura P05 via Codex `gpt-6.2-sol` (`ATLAS_RUN_P05_REAL_COVERAGE=1`, `effort: 'medium'`, `--sandbox read-only --ephemeral --ignore-user-config`):**
  - **Execução fria real (1 turno único aprovado de primeira — 0 erros, 0 warnings, 0 reparos):** **`459.095 ms` (`7m39s`)** · resposta bruta `73.738` chars JSON (`rawResponseSha256: c8b76e47...2a4432`), prompt integral `47.437` chars (`wasContextTruncated: false`, `promptSha256: 0e40707b...8f91afe`).
  - **Recarga via cache versionado em disco (`03_Direcao/coverage-map-ai.json`, `cacheKey: 078f2e9e0f05f13ab745bc8b`):** **`11 ms`** (`cacheHit: true`, `0` nova chamada Codex).
  - **Comparativo técnico Antes (`CONF-P05-QUOTA-01` 100% ComfyUI simulado no mesmo backbone HQ-A) × Depois (Mapa Inteligente P05):**
    - Jobs ComfyUI: `31 → 13` (**`-18` jobs redundantes / `-58,1%`**) — `9` canto + `3` fala + `1` instrumental condicional (`Caio Moreira` / `ED-06`).
    - Imagens iniciais P08: `31 → 13` (**`-18` imagens / `-58,1%`**).
    - Segundos brutos de geração (`floor(gen)+1`): `326 s → 129 s` (**`-197 s` / `-60,4%`**).
    - Frames previstos (`24*D+1`, `8n+1`): `7.855 → 3.109` (**`-4.746` frames / `-60,4%`**).
    - Reservas para o Editor com IA (P11/P12): `0 → 22` (`21` `editorial_deferred` obrigatórias + `1` `flexible` alternativa) em `37` faixas contíguas (`0,00–283,96 s`, `0,00 s` lacuna, `0,00 s` sobreposição conflitante).
    - *Aviso honesto:* economia medida exclusivamente em jobs/segundos/frames de geração; **não constitui custo financeiro comprovado em USD ou créditos Flow** (validado apenas em P08–P10).
- **Validação técnica P05 (`f4375e6`):** `npm.cmd run typecheck` **0 erros**, `npx.cmd eslint` (7 arquivos P05) **0 erros**, `impeccable.cmd detect --changed` **0 anti-patterns** (0 avisos em `StudioCoverageMapPanel.tsx`), `p05CoverageMapAndQuota.test.ts` real **5/5 PASS**, regressão proporcional Vitest (**7/7 suítes**, `39` testes aprovados + `2` env-gated), build completo (`npm.cmd run build` + `check-build-freshness.mjs`) **`fresh: true`**. Recibo: `evidence/p05-codex-coverage-map.json`.
- **Ajuste artístico localizado `v2` (Opção C do proprietário via `AiStudioProductionOrchestrator.updateCoverageMap`, `0` nova chamada Codex, `187 ms`, `US$ 0,00`):**
  - Adições: `PERF-05B` (`92,20–98,96 s`, `syncOffset 0,55 s`, `8 s / 193 f`) + `PERF-08A` (`162,94–169,20 s`, `syncOffset 0,65 s`, `8 s / 193 f`) + `ED-07B` (`98,96–102,24 s`); ajustes em `ED-07` (`78,28–92,20 s`) e `ED-14` (`169,20–183,80 s`).
  - **Totais finais `v2`:** **`15` jobs ComfyUI** (`11` canto, `3` fala, `1` instrumental condicional) · **`15` imagens iniciais P08** · **`145 s` brutos** (`-181 s` / **`-55,5%`** vs baseline `326 s`) · **`3.495` frames** (`-4.360` frames / **`-55,5%`** vs baseline `7.855`) · **`22` reservas obrigatórias + `1` flexível (`23` total)** · **`40` faixas** (`0,00–283,96 s`, `0,00 s` lacuna, `0,00 s` conflito). Recibo: `evidence/p05-v2-option-c-localized-adjustment.json` (`v1` recuperável em `03_Direcao/coverage-map-v1.json` + `versionHistory[0]`).

### 2.11 Tempos, visão multimodal real e métricas medidas em P06 (`Seu Filho Vai Voltar` · `"A Cadeira à Mesa"`)
- **Prova cega controlada de visão pura no Codex `gpt-6.2-sol` (`-i <CharacterSheet> -i <BandSheet>`, zero dicas textuais, `effort: 'low'`):** **`39.664 ms` (`39,66 s`)**, confirmando 28 painéis + `"PERFILA TORSO"`, Daniel sem camisa, olhos verde-acinzentados, cruz esquerda do pescoço, tatuagens nos dois antebraços + `"Faith"` no direito e detalhes de pixels dos 5 músicos. Recibo: `evidence/p06-codex-vision-proof.json`.
- **Geração real da Bíblia Visual P06 via fluxo nativo `AiStudioProductionOrchestrator.runArtDirection()` (`effort: 'medium'`, **7 pranchas canônicas via `-i`**):**
  - **Execução fria (1 turno único — antes eram 4 chamadas sequenciais; `0` reparos, `0` reescritas):** **`373.644 ms` (`6m13s`)** · prompt integral **`30.891` chars** (`wasContextTruncated: false`, `promptSha256: dd14d0e5...4a620e7`) · resposta bruta **`63.783` chars** (`rawResponseSha256: eb828eae...ac526f`).
  - **Recarga via cache versionado em disco (`04_Referencias/visual-bible-ai.json`, `cacheKey: 1f56001ca034f781eed5f378`):** **`151 ms`** (`cacheHit: true`, `0` nova chamada Codex).
  - **Grafo 5 Níveis resultante:** `7` Permanentes (de `27` arquivos intocados) + **`6` Indispensáveis novas** (DAG ativo de `13` nós) + `1` Opcional (`ref-p06-banda-ensemble`) + `4` Editor P11/P12 não bloqueantes (`casa`, `pais`, `celular`, `plateia-contracampo`) + `15` first-frames separados para P08.
  - **Custo confirmado:** **`US$ 0,00`** (`0` créditos Flow · `0` imagens geradas · estimativa unitária de créditos mantida honestamente `null` até leitura ao vivo do FlowPilot mediante autorização).
- **Validação técnica P06:** `npm.cmd run typecheck` **0 erros**, `npx.cmd eslint` (11 arquivos P06) **0 erros**, `impeccable.cmd detect --changed` **0 anti-patterns** (`0` avisos em `StudioVisualBiblePanel.tsx`), `p06VisualBibleAndMultimodal.test.ts` **3/3 PASS**, `aiStudioArtDirectionEtapa4B.test.ts` **3/3 PASS**, `npm.cmd run build` + `check-build-freshness.mjs` **`fresh: true`**. Recibo: `evidence/p06-codex-visual-bible.json`.

### 2.12 Telemetria Real da Onda 1 no Google Flow (`Nano Banana Pro`, `0` créditos) + QC Multimodal Codex (`evidence/p06-flow-refs-execution.json`)
- **Projeto isolado no Google Flow:** `Atlas DEV PILOTO — Seu Filho Vai Voltar` (`c92e176f-721e-42db-a167-9149196ae152`).
- **`ref-p06-teatro-frontal` (`20261207-125459536-53ce`):** fila `57,04 s` (atrás de vídeo externo `maxConcurrency: 1`) · prep/novo projeto/submissão `6,52 s` · geração Flow **`19,59 s`** · download FlowPilot `6,28 s` · detecção+download+persistência Atlas **`2,61 s`** (`detectLag 2.431 ms`, `download 148 ms`, `save 14 ms`, `persist 11 ms`) · QC Codex (`1` img) **`38,34 s`** (`68/100`, `rejected`) · **`0` créditos**.
- **`ref-p06-daniel-look` (`20261207-130028356-8d96`):** prep Atlas `19 ms` · submit HTTP `48 ms` · fila `86,80 s` · upload `837 KB` + submissão FlowPilot `25,21 s` · geração Flow **`18,84 s`** · download FlowPilot `6,07 s` · detecção+download+persistência Atlas **`0,76 s`** (`detectLag 683 ms`, `download 46 ms`, `save 9 ms`, `persist 17 ms`) · QC Codex (`2` imgs) **`40,70 s`** (`71/100`, identidade `90/100`, `rejected`) · **`0` créditos**.
- **`ref-p06-caio-look` (`20261207-130326959-b759`):** prep Atlas `4 ms` · submit HTTP `30 ms` · fila `48,69 s` · upload `2,59 MB` + submissão FlowPilot `27,12 s` · geração Flow **`19,83 s`** · download direto FlowPilot **`0,71 s`** · detecção+download+persistência Atlas **`0,87 s`** (`detectLag 813 ms`, `download 29 ms`, `save 14 ms`, `persist 13 ms`) · QC Codex (`2` imgs) **`46,33 s`** (`83/100`, `rejected`) · **`0` créditos**.
- **Totais Onda 1 (`v1` — `Nano Banana Pro`):** `3` imagens geradas (`1376×768`), **`0` créditos consumidos** (`25.050 → 25.050`), geração pura média **`19,42 s`**, **`0` falhas de seletor**, **`0` duplicações de envio**, **`0` variações extras**.

### 2.13 Telemetria Real Onda 1 `v2` (`Nano Banana 2.1`, `0` créditos) + Comparativo `Nano Banana 2.1 × Nano Banana Pro` (`evidence/p06-wave1-v2-nb21-execution.json`)
- **`ref-p06-teatro-frontal` `v2` (`20261207-134541055-9d38`, `0` ingr., `1376×768`, `269.858 B`):** fila externa `187,22 s` · prep/submit `8,69 s` · geração pura Flow **`28,47 s`** (`v1` Pro: `19,59 s`) · download FP `6,10 s` · Atlas save+persist **`1,11 s`** · QC Codex 7 estados (`1` img) `43,58 s` (`72/100`, `revision_required`) · **`0` créditos**.
- **`ref-p06-daniel-look` `v2` (`20261207-135245218-201e`, `1` ingr. `837 KB`, `1376×768`, `203.463 B`):** fila **`0,62 s`** · upload+submit **`17,00 s`** (`v1`: `25,21 s`) · geração pura Flow **`33,42 s`** (`v1` Pro: `18,84 s`) · download FP `5,83 s` · Atlas save+persist **`0,63 s`** · QC Codex 7 estados (`2` imgs) `47,89 s` (**`87/100`, identidade `88/100`, APROVADO QC**) · **`0` créditos**.
- **`ref-p06-caio-look` `v2` (`20261207-135431424-ebea`, `2` ingr. `2,59 MB + 2,94 MB`, `1376×768`, `173.757 B`):** fila **`0,60 s`** · upload+submit **`28,53 s`** (`v1` 1 ingr.: `27,12 s`) · geração pura Flow **`36,19 s`** (`v1` Pro: `19,83 s`) · download direto HTTP FP **`0,73 s`** · Atlas save+persist **`0,95 s`** · QC Codex 7 estados (`3` imgs) `49,44 s` (`78/100`, `revision_required`) · **`0` créditos**.
- **Comparativo honesto entre modelos (sem gerações extras de benchmark):**
  - **Inferência pura:** `Nano Banana Pro` média **`19,42 s`** (`18,8–19,8 s`) vs `Nano Banana 2.1` média **`32,69 s`** (`28,5–36,2 s`, `+68%`), mantendo mesma resolução original (`1376×768`) e **`0` créditos** (`maxCredits: 0`, saldo `25.050 → 25.050`, `6/6` linhas ledger `actual_credits = 0`).
  - **Qualidade composicional observada:** `Nano Banana 2.1` eliminou completamente a duplicação do cantor (`daniel-look_v2` `87/100`), cumpriu todos os 4 ajustes espaciais do teatro (`teatro-frontal_v2`) e aceitou múltiplos ingredientes (`2/2` em `caio-look_v2`, `+1,4 s` no upload total).
  - **Oportunidade observada (não alterada a concorrência global):** QC Codex (`43,6–49,4 s`/img) roda em sequência após cada imagem, podendo futuramente paralelizar com o próximo envio Flow quando houver múltiplas imagens independentes.

### 2.14 Telemetria Real `Caio Look V3` — Edição Localizada (`Nano Banana 2.1`, `0` créditos) + Smart QC 6 Níveis (`evidence/p06-caio-v3-localized-execution.json`)
- **`ref-p06-caio-look` `v3` (`20261207-150003887-1eca`, `editExistingVersion: true`, `2` ingr. `perm-musico-caio_moreira 2,59 MB + ref-p06-caio-look_v2.jpg 173 KB`, `1376×768`, `224.958 B`):** prep Atlas `11 ms` · upload HTTP `42 ms` · geração Flow **`65,92 s`** (`totalMs: 113,08 s`) · detecção+download+save+persist Atlas **`2,05 s`** (`detectLag 1.970 ms`, `download 53 ms`, `save 6 ms`, `persist 12 ms`, `uiNotify 1 ms`) · Smart QC 6 níveis Codex (`3` imgs) **`66,07 s`** (**`82/100`**, subindo de `78/100` na `v2`) · **`0` créditos confirmados** (`maxCredits: 0`, saldo global `24.500 → 24.500`, `delta = 0`, `7/7` linhas ledger `actual_credits = 0`).
- **Orçamento da consolidação:** **`1` de `5` submissões gratuitas utilizadas** (`Caio V3`), **`4` preservadas** (`ref-p06-palco-completo` + `corredor-esquerdo` + `corredor-direito` + `daniel-angles`).

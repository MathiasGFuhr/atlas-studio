# 08 — Encerramento da Estabilização Local e Protocolo de Validação Real (L5 / L6)

**Data de abertura do registro:** 5 de dezembro de 2026  
**Status da fase:** **PREPARADO — AGUARDANDO AUTORIZAÇÃO EXPRESSA DO USUÁRIO (PRODUÇÃO E ORÇAMENTO TOTAL)**  
**Gastos externos executados nesta etapa:** **`0` créditos Google Flow · `US$ 0,00` RunPod · `0` GPUs contratadas**  
**Projetos antigos reativados:** **`0`** (todos os 5 runs legados preservados intactos em `completed` / `exported` / `manually_finalized`)

---

## 1. Baseline Consolidada Preservada (Aprovada pelo Usuário)

O fechamento da estabilização local Master QA foi aprovado sem abertura de novas funcionalidades, refatorações amplas ou alterações arquiteturais desnecessárias. A baseline abaixo está preservada integralmente em **Dev** (`D:\Projetos\AtlasStudio-dev`, `codex/desenvolvimento-local`) e no **Beta Unificado** (`D:\Projetos\AtlasStudio-wt-unified`, `integ/beta-unified`):

| Dimensão | Baseline Preservada | Verificação Atual |
|---|---|---|
| Commit final da estabilização | `5302d27` | Preservado (apenas documentação aditiva acima dele) |
| Código validado (fingerprint) | `9e0d0c3` (`source=89f8269c54a5`) | **Intocado** — `0` linhas de código-fonte alteradas |
| Suíte de regressão automatizada | **1.840 testes aprovados** (`274` suítes ativas, `0` falhas, `3` suítes gated) | Baseline congelada e preservada |
| Banco operacional (Piloto/Beta) | **SQLite `v75`** (`schema_migrations = 75`) | Verificado somente leitura (`D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db`) |
| FlowPilot ao vivo | **v0.1.5 · Hook `6.7.0`** (`selector-v6`, `17/17` regras, `0` unmatched) | Verificado ao vivo em `GET http://127.0.0.1:47820/health` (`HTTP 200`, `healthy: true`) |
| Teto máximo de GPU RunPod | **`US$ 1,11/h` por Pod** (`RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR = 1.11`) | Confirmado em código e em `settings.comfyConfig.runpodMaxUsdPerHour = 1.11` |
| Network Volume RunPod | **`c05obl06ss`** (`AtlasStudio-LTX23`, `EU-RO-1`) | Confirmado em `settings.comfyConfig` (`runpodUseNetworkVolume: true`) |
| Preset padrão LipSync | **`ltx-2.3-hq-a`** (`1600×896`) | Confirmado em `settings.comfyConfig.workflowPreset = "ltx-2.3-hq-a"` |

---

## 2. Investigação Forense dos 3 Registros Antigos Pendentes no `ai_studio_cost_ledger`

**Escopo e diretriz cumprida:** auditoria estritamente **somente leitura** sobre `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db`, cruzada com `ai_studio_async_jobs`, `ai_studio_scene_assets`, `ai_studio_runpod_temp_pods`, `ai_studio_runpod_production_bindings`, recibos em `%LOCALAPPDATA%\FlowPilot\jobs\*.json`, log de créditos `%LOCALAPPDATA%\FlowPilot\credits.jsonl`, saída local `C:\Users\Mathias e Josi\Documents\FlowPilot\` e logs estruturados `D:\Projetos\AtlasStudio-Piloto\user-data\logs\atlas-*.log`.

- **Distribuição total do `ai_studio_cost_ledger` (562 linhas):** `464 committed` · `95 released` · **`1 reserved` (`US$ 0,25`)** · **`2 uncertain_needs_reconciliation` (`0` créditos / `US$ 0,00`)**.
- **Evidência bruta arquivada:** `D:\Projetos\AtlasStudio-Backups\master-qa\20261204-214500\evidence\forensic-3-pending-ledger-summary.json`.
- **Ações proibidas respeitadas rigorosamente:** **`0` jobs reenviados**, **`0` reservas liberadas sem evidência suficiente**, **`0` mutações diretas no SQLite operacional**, **`0` runs antigos reativados**.

### 2.1 Resumo Executivo dos 3 Registros

| # | Ledger ID | Status no Ledger | Ferramenta | Projeto / Run (estado atual) | Cena / Ref | `provider_job_id` | Reservado | Evidência Forense | Disposição Segura |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `350e0658-c7c7-4ba9-aeb7-afb7858f8a0d` | `uncertain_needs_reconciliation` | `flow_generate_broll` (`Veo 3.1 - Lite [Lower Priority]`) | *Belém foi só o começo* (`78467090` · `completed` / `manually_finalized`) | Cena 20 (`B08`) | `20261203-103801608-942c` | `0` cr / `US$ 0,00` | Recibo FlowPilot em disco confirma **`status: "cancelled"`** sem `startedAt`, `results: []`, `0` entradas em `credits.jsonl`, `0` arquivos em disco | **Preservado somente leitura** (cancelado na fila antes do início; `0` impacto financeiro ou operacional em novas produções; **não reenviar**) |
| 2 | `bbffce81-76a2-4c25-9b91-cf3eef4e8696` | `uncertain_needs_reconciliation` | `flow_generate_image` (`Nano Banana 2.1`) | *Belém foi só o começo* (`78467090` · `completed` / `manually_finalized`) | Cena 23 (`B09`) | `20261203-103850972-2443` | `0` cr / `US$ 0,00` | Recibo FlowPilot em disco confirma **`status: "cancelled"`** sem `startedAt`, `results: []`, `0` entradas em `credits.jsonl`, `0` arquivos em disco, `0` scene assets na cena 23 | **Preservado somente leitura** (cancelado na fila antes do início; `0` impacto financeiro ou operacional em novas produções; **não reenviar**) |
| 3 | `70103e23-c580-4628-90da-82b0aa708bdb` | `reserved` | `comfy_generate_lipsync` (`ltx-2.3-hq-a`) | *O Muro Caiu* (`5cfeef8a` · `completed` / `manually_finalized`) | Cena 2 (`I04`) | `null` | `0` cr / **`US$ 0,25`** | **ComfyUI:** provado que **nunca submeteu render** (`provider_job_id: null`, `submitted_jobs_json: []`, checkpoint `recovered_after_atlas_restart` antes de submissão). **RunPod billing:** **evidência local insuficiente** para garantir `US$ 0,00`, pois 9 Pods temporários foram criados na RunPod durante o incidente de `04/12` (antes da recriação do volume) e encerrados/reconciliados com `estimated_usd = 0` no banco local sem leitura da fatura RunPod | **Reserva NÃO liberada** (cumpre estritamente a regra de não liberar reserva sem evidência suficiente de faturamento externo zero; isolada ao `run_id` antigo `5cfeef8a`, não afeta orçamento de novas produções) |

### 2.2 Dossiê Detalhado por Registro

#### Registro #1 — `350e0658-c7c7-4ba9-aeb7-afb7858f8a0d` (`flow_generate_broll`, Cena 20 / `B08`)
- **Identificadores:** `run_id = 78467090-a406-447d-9dde-ff35f7433230` (*Belém foi só o começo*), `request_id = brollvid-framebatch_b-s20-a1-1796294272769-d2eefa67`, `job_id = ajob_f60b9009-783f-4ed7-bcd2-05ada03a82e3`, `provider_job_id = 20261203-103801608-942c`, `flowProjectId = 40d5b7f0-0673-4657-9a25-56d94c0055dc`.
- **Cronologia comprovada:**
  1. `2026-12-03T10:37:52.916Z`: job criado (`Preparando B-roll B08`), submetido ao FlowPilot às `10:38:01.608Z` com `Veo 3.1 - Lite [Lower Priority]`, `baseQuotedCredits: 0`, `reserved_credits: 0`, `reserved_usd: 0`.
  2. `2026-12-03T11:50:09.494Z`: reinício do Atlas detectado (`ATLAS_RESTART_IN_FLIGHT_JOB`); marcado como `interrupted_recoverable` sem reenvio.
  3. `2026-12-03T15:37:25.105Z`: 4ª reconciliação leu `remoteStatus: "queued"` (*"Na fila do FlowPilot"*).
  4. `2026-12-03T19:48:59.606Z`: recibo `%LOCALAPPDATA%\FlowPilot\jobs\20261203-103801608-942c.json` gravou estado terminal **`"status": "cancelled"`**, sem `startedAt` e com `"results": []`.
- **Cruzamento de prova negativa:** `0` entradas em `%LOCALAPPDATA%\FlowPilot\credits.jsonl`; `0` arquivos `20261203-103801608-942c*` em `C:\Users\Mathias e Josi\Documents\FlowPilot\`; apenas o `frame_image` prévio (`B08_frame_v1.jpg`, de `10:31:21Z`) existe em `ai_studio_scene_assets`.
- **Conclusão:** cancelado ainda na fila local do FlowPilot antes do início, sem geração e sem gasto. Como a reserva é `0` créditos / `US$ 0,00` e o run legado já está `manually_finalized`, nenhuma mutação manual no banco é necessária.

#### Registro #2 — `bbffce81-76a2-4c25-9b91-cf3eef4e8696` (`flow_generate_image`, Cena 23 / `B09`)
- **Identificadores:** `run_id = 78467090-a406-447d-9dde-ff35f7433230` (*Belém foi só o começo*), `request_id = framebatch-framebatch_b-s23-a1-1796294326719-9b492cc1`, `job_id = ajob_449fcfe0-9c92-4ccf-b715-69e73d71ccff`, `provider_job_id = 20261203-103850972-2443`, `flowProjectId = 40d5b7f0-0673-4657-9a25-56d94c0055dc`.
- **Cronologia comprovada:**
  1. `2026-12-03T10:38:46.800Z`: job criado (`Preparando frame B09`), submetido ao FlowPilot às `10:38:50.972Z` com `Nano Banana 2.1`, `provider_quoted_credits: 0`, `reserved_credits: 0`, `reserved_usd: 0`.
  2. `2026-12-03T11:50:09.494Z`: reinício do Atlas (`ATLAS_RESTART_IN_FLIGHT_JOB`); marcado como `interrupted_recoverable` sem reenvio.
  3. `2026-12-03T15:37:25.376Z`: 4ª reconciliação leu `remoteStatus: "queued"`.
  4. `2026-12-03T19:48:59.615Z` (9 ms após o Registro #1): recibo `%LOCALAPPDATA%\FlowPilot\jobs\20261203-103850972-2443.json` gravou estado terminal **`"status": "cancelled"`**, sem `startedAt` e com `"results": []`.
- **Cruzamento de prova negativa:** `0` entradas em `credits.jsonl`; `0` arquivos `20261203-103850972-2443*` em `Documents\FlowPilot`; `0` assets na Cena 23 em `ai_studio_scene_assets` (explicando exatamente o placar histórico `22/23` da finalização manual de *Belém foi só o começo*).
- **Conclusão:** cancelado ainda na fila local do FlowPilot antes do início, sem geração e sem gasto. Preservado somente leitura sem mutação manual.

#### Registro #3 — `70103e23-c580-4628-90da-82b0aa708bdb` (`comfy_generate_lipsync`, Cena 2 / `I04`, `US$ 0,25`)
- **Identificadores:** `run_id = 5cfeef8a-57cc-454f-b2c4-f0122b3643bb` (*O Muro Caiu*), `request_id = ui-lipsync-batch-1796415859168-c2a4a82c-I04`, `job_id = ajob_3b49ad60-d271-4941-8347-71cab3a8d88f`, `provider_job_id = null`, `reserved_usd = 0.25`.
- **Cronologia comprovada:**
  1. `2026-12-04T20:24:19.711Z`–`20:24:19.728Z`: job criado (`Preflight ComfyUI (ltx-2.3-hq-a)`) e reserva de `US$ 0,25` aberta no ledger antes da submissão ao ComfyUI.
  2. `2026-12-04T20:24:22Z`–`22:38:25Z`: durante o incidente histórico do volume antigo (corrigido posteriormente pela recriação limpa para `c05obl06ss` + anti-loop circuit breaker), o lote registrou **10 tentativas de Pod temporário** em `ai_studio_runpod_temp_pods` (`9` `terminated` + `1` `never_created`: `7w25k7f79q8a9w`, `15ln087h0pr0td`, `l45bvoqarsga7w`, `wlsrdae3g56vwu`, `z6vkotwfuhl0df`, `it17fu7h7ftvji`, `9uxyaaxklfkg3l`, `dkqrs1i0gq7akh`, `ax18q2egjeuoyj`, todos com `jobs_json = "[]"` e encerrados na RunPod — o último encerrado controladamente com HTTP `204` em `2026-12-04T23:00:50.936Z`). O `ajob` nunca ultrapassou `provisioning_ltx_models` (`28%`) / `waiting_comfy_ready` (`18%`).
  3. `2026-12-05T00:11:32.204Z`: boot seguinte gravou checkpoint `recovered_after_atlas_restart`: *"Reinicialização detectada antes de submissão externa."*
  4. `2026-12-05T08:49:27.285Z`: `ai_studio_runpod_production_bindings` da run `5cfeef8a` foi marcado `environment_state = "completed"` (*"Produção já finalizada ou cancelada na recuperação de boot"*).
- **Por que a reserva NÃO foi liberada:** embora esteja provado que **nenhum prompt foi submetido ao ComfyUI**, os 9 Pods temporários daquela tentativa **existiram fisicamente na RunPod** entre `20:24Z` e `23:00Z` de `04/12` e tiveram `estimated_usd = 0` preenchido apenas por reconciliação durante manutenção, sem conferência de faturamento na API/extrato da RunPod. Portanto, **não há evidência suficiente de ausência de cobrança externa** para liberar a reserva de `US$ 0,25` como `US$ 0,00`. Por ser isolada ao `run_id` antigo `5cfeef8a` (já finalizado), ela **não interfere no orçamento nem nas filas de novas produções**.
- **Nota de regressão já coberta na baseline `9e0d0c3`:** essa reserva remonta a antes da Onda B (`d8a3378`); na baseline atual, `finalizeRun` + o watchdog periódico de 120s impedem reservas locais presas sem `provider_job_id` em novas produções.

---

## 3. Verificação Pré-Voo (Prontidão Operacional para Produção Real L5/L6)

Verificado em `2026-12-05T08:55Z` (somente leitura, sem interferir na sessão ativa do Beta Unificado):

| Item Pré-Voo | Resultado Verificado | Status |
|---|---|---|
| Freshness Dev (`D:\Projetos\AtlasStudio-dev`) | `fresh: true`, código `9e0d0c3` (`source=89f8269c54a5`), árvore limpa | **PRONTO** |
| Freshness Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`) | `fresh: true`, sincronizado em fast-forward com Dev, árvore limpa | **PRONTO** |
| Espaço em disco (`C:` e `D:`) | `C:` **93,88 GB livres** · `D:` **202,81 GB livres** | **PRONTO** |
| FlowPilot ao vivo (`http://127.0.0.1:47820/health`) | `HTTP 200`, `v0.1.5`, hook **`6.7.0`**, `17/17` regras (`0` unmatched), `imagesFirstQueuePriority: true`, `maxConcurrency: 3`, `activeLanes: 0`, `queuedCount: 0`, `jobsRun: 0` | **PRONTO** |
| Caminho FlowPilot configurado | `C:\Projetos\FlowPilot-v015` → resolve fisicamente para `D:\Projetos\FlowPilot-v015` | **PRONTO** |
| Pods RunPod abertos no SQLite | **`0`** (`openTempPods = []`; histórico: `19 terminated`, `3 orphan_terminated`, `5 never_created`) | **PRONTO** |
| Fila ComfyUI multiprojeto aberta | **`0`** (`openComfyQueue = []`) | **PRONTO** |
| Configuração RunPod/LipSync salva (`settings.comfyConfig`) | `workflowPreset: "ltx-2.3-hq-a"` (`1600×896`), `runpodUseNetworkVolume: true`, `runpodNetworkVolumeId: "c05obl06ss"` (`AtlasStudio-LTX23`), **`runpodMaxUsdPerHour: 1.11`**, `comfyRunpodApiKeyEnc` presente (`len=110`), `comfyHfTokenEnc` presente (`len=94`) | **PRONTO** |
| Runs antigos preservados (sem reativação) | `5/5` em `completed` / `exported` / `manually_finalized` (`O Primeiro Choro do Rei`, `Belém foi só o começo`, `Festa no Céu`, `A Morte Perdeu o Trono`, `O Muro Caiu`) | **PRONTO** |
| Provedores IA locais (log `atlas-2026-12-05.log`) | Claude CLI `2.1.335` (`connected`, `mcpProbeOk: true`), Codex `0.166.0` (`appserver.initialized`), Antigravity (`savedSession: true`) | **PRONTO** |
| Creative Runtime (`D:\AtlasStudio-CreativeRuntime`) | `envs/node-motion`, `envs/python-vision`, `models/depth-anything-v2-small`, `models/person-segmentation`, `assets/*`, `cache/stock` íntegros | **PRONTO** |
| Logs nativos estruturados | `D:\Projetos\AtlasStudio-Piloto\user-data\logs\atlas-YYYY-MM-DD.log` gravando JSONL em tempo real | **PRONTO** |

> [!NOTE]
> Em `settings.comfyConfig`, os sinalizadores `runpodAutoInfraEnabled: false` e `runpodDryRunStarts: true` governam apenas o botão manual de conexão de Pod na aba ComfyUI (`comfyConnectOrchestrator.ts`) e garantem segurança extra contra partidas acidentais enquanto aguardamos autorização. Na produção real do AI Studio, o provisionamento RunPod é governado exclusivamente pela autorização explícita da produção/orçamento e respeita o volume `c05obl06ss` e o teto inegociável de `US$ 1,11/h`.

---

## 4. Protocolo Oficial de Registro dos 18 Pontos (Produção Real Autorizada)

**Regra de execução:** a próxima produção real iniciada pelo usuário deverá percorrer **100% do pipeline nativo do Atlas Studio**, sem atalhos, scripts externos de geração ou importações manuais que escondam falhas. Caso surja qualquer defeito reproduzido durante a produção, ele deverá ser diagnosticado pela causa-raiz, corrigido com teste de regressão dedicado e preservando todas as funcionalidades existentes.

### Metadados da Produção Real (preencher somente após autorização do usuário)

- **Projeto / Música:** `AGUARDANDO AUTORIZAÇÃO DO USUÁRIO`
- **Project ID / Run ID:** `—`
- **Orçamento total autorizado pelo usuário:** `—` (Teto por Pod obrigatório: **`≤ US$ 1,11/h`**)
- **Horário oficial de início (`T0`):** `—`
- **Horário oficial de conclusão (`Tf`):** `—`

### Tabela dos 18 Registros Obrigatórios

| # | Ponto Obrigatório de Registro | Fonte Nativa de Evidência (SQLite / Logs / Artefatos) | Registro Real (preencher durante L5/L6) | Status |
|---|---|---|---|---|
| 1 | **Planejamento e análise musical** | `music_tracks`, `music_intelligence_analyses`, `ai_studio_runs` (`music_analysis_json`, `concept_json`), log `ai_studio.autonomous_advance.concepts_generated` | *Aguardando início autorizado* | `PENDENTE` |
| 2 | **Criação de todas as referências** | `ai_studio_references` (total, versões, aprovações), `ai_studio_cost_ledger` (`tool_name='flow_generate_image'`, `reference_id`), logs `ai_studio.art_direction.bible_done` e `references_started` | *Aguardando início autorizado* | `PENDENTE` |
| 3 | **Geração e aprovação de todas as imagens** | `ai_studio_scenes`, `ai_studio_scene_assets` (`asset_role='frame_image'`), `ai_studio_scene_frame_batches`, validação real de decodificação (`imageDecodability.ts`), log `ai_studio.scene_frame_qc.evaluated` | *Aguardando início autorizado* | `PENDENTE` |
| 4 | **Horário exato de liberação da barreira de imagens** | `ai_studio_runs.storyboard_phase` (`images_barrier_check → videos_generation`), `storyboard_phase_json` (`barrier.satisfied: true`), log `ai_studio.autonomous_advance.performances_started` | *Aguardando início autorizado* | `PENDENTE` |
| 5 | **Horário do primeiro despacho de vídeo Flow** | `MIN(created_at)` em `ai_studio_async_jobs` / `ai_studio_cost_ledger` (`tool_name='flow_generate_broll'`), recibo `%LOCALAPPDATA%\FlowPilot\jobs\<jobId>.json` (`createdAt`/`startedAt`), log `ai_studio.flow_pipeline.stage_timings` (**deve ser `>` Item 4**) | *Aguardando início autorizado* | `PENDENTE` |
| 6 | **Horário da contratação da primeira GPU RunPod** | `MIN(created_at)` em `ai_studio_runpod_temp_pods` e `ai_studio_runpod_production_bindings` para o novo `run_id` (**deve ser `>` Item 4** e **`cost_per_hr <= 1.11`**) | *Aguardando início autorizado* | `PENDENTE` |
| 7 | **Reaproveitamento do volume `c05obl06ss`** | `ai_studio_runpod_production_bindings` (`storage_mode='network_volume'`, `storage_volume_id='c05obl06ss'`, `data_center_id='EU-RO-1'`), `runpod_gpu_metrics.storage_mode`, verificação de `ai_studio.runpod.storage_fallback_reason` | *Aguardando início autorizado* | `PENDENTE` |
| 8 | **Quantidade de bytes de modelos baixados** | Telemetria `Ltx23PodProvisioningService` (`downloadProgress.downloadedBytes` / `totalBytes`, `presentModels` / `missingModels`), `runpod_gpu_metrics.download_sec`, checkpoints `inspecting_ltx_pod` / `provisioning_ltx_models` | *Aguardando início autorizado* | `PENDENTE` |
| 9 | **Custo real de cada GPU** | `ai_studio_runpod_temp_pods` (`pod_id`, `gpu_type`, `cost_per_hr`, `created_at`, `finished_at`, `estimated_usd`), `runpod_gpu_metrics.real_scene_cost_usd`, `ai_studio_cost_ledger.actual_usd`, log `ai_studio.runpod_watchdog.stopped` + conferência do saldo/fatura RunPod | *Aguardando início autorizado* | `PENDENTE` |
| 10 | **Execução paralela Flow e ComfyUI** | Sobreposição de intervalos `[created_at, updated_at]` entre jobs `flow_generate_broll` e `comfy_generate_lipsync` + snapshots `GET /health` (`atlasConcurrency`) durante a Fase 4 | *Aguardando início autorizado* | `PENDENTE` |
| 11 | **Recuperações e retentativas automáticas** | `reconciled_at`, `reconciliationDecision` no ledger, logs `ai_studio.flow_pipeline.reconciliation_decision`, `recovered_remote_output_without_rerender`, `runpod_provision_failover` e retentativas de QC | *Aguardando início autorizado* | `PENDENTE` |
| 12 | **Controle de qualidade audiovisual** | Logs `ai_studio.visual_qc.evaluated`, `ai_studio.scene_frame_qc.evaluated`, `ai_studio.lipsync_qc.backfill_enqueued`, notas/decisões em `ai_studio_scene_assets`, auditoria final de lacunas/provisórios | *Aguardando início autorizado* | `PENDENTE` |
| 13 | **Montagem da timeline** | Log `ai_studio.progressive_editor.initialized`, `editor_projects` / `editor_assets` gerados nativamente, preservação da montagem original da IA (`v71`), conferência de cobertura integral sem buracos | *Aguardando início autorizado* | `PENDENTE` |
| 14 | **Execução do Editor com IA** | Logs `open_creative_engine.direct_production.start/.completed` e `editor.open_creative_director.completed` (`provider`, `aiProviderFallbackUsed: false`, `winnerVariant`, `qcScore`, `stockUsedInTimeline`, `customCompositionsCount`) | *Aguardando início autorizado* | `PENDENTE` |
| 15 | **Expansão cinematográfica autorizada** | Registros no ledger/async jobs/editor_assets da expansão narrativa autorizada (modelo, custo/créditos, duração, inserção na timeline e integridade de mídia) | *Aguardando início autorizado* | `PENDENTE` |
| 16 | **Exportação do videoclipe completo** | Log `editor.export.start`, caminho e tamanho do MP4 final, validação real via `ffprobe`/FFmpeg (resolução, fps, duração exata, áudio sincronizado, `0` erros de decodificação) e aceite artístico L6 | *Aguardando início autorizado* | `PENDENTE` |
| 17 | **Tempo total de produção** | `Tf − T0` total e breakdown por etapa (Análise → Referências → Imagens/Barreira → Vídeos Flow+RunPod → Editor IA → Exportação) | *Aguardando início autorizado* | `PENDENTE` |
| 18 | **Número de intervenções manuais exigidas** | Contagem separada entre **(a) decisões previstas** (aprovação de conceito, orçamento/RunPod, aceite L6) e **(b) intervenções corretivas não previstas** (meta: `0`) | *Aguardando início autorizado* | `PENDENTE` |

---

## 5. Critérios Inegociáveis de Aceite L5/L6 e Regras de Parada

1. **Zero gasto sem autorização expressa:** nenhuma GPU RunPod é contratada e nenhum crédito Flow é consumido até que o usuário autorize explicitamente a produção e o orçamento total.
2. **Teto inviolável de `US$ 1,11/h` por Pod:** qualquer tentativa acima de `US$ 1,11/h` deve ser bloqueada antes da criação do Pod; qualquer desvio constitui falha P0 imediata.
3. **Barreira Images-First estrita:** `Item 5` (primeiro despacho de vídeo Flow) e `Item 6` (primeira GPU RunPod) devem ocorrer **estritamente após** `Item 4` (liberação da barreira de imagens).
4. **Pipeline 100% nativo:** proibidos scripts paralelos de geração, importações manuais paliativas ou atalhos fora do fluxo nativo do Atlas.
5. **Critério de conclusão real:** a produção **NÃO** será considerada finalizada enquanto existir qualquer lacuna visual na timeline, mídia provisória/placeholder, falha de sincronismo/áudio, erro de decodificação ou pendência impeditiva no ledger/filas.
6. **Correção disciplinada:** defeitos efetivamente reproduzidos durante a produção real serão corrigidos pela causa-raiz, acompanhados de testes de regressão automatizados e preservação integral da baseline consolidada.

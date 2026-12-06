# Atlas Real Production Lab — 00 LEIA PRIMEIRO

**Piloto ID:** `pilot-2026-12-06`  
**Início:** 2026-12-06  
**Repositório canônico (Dev):** `D:\Projetos\AtlasStudio-dev` (branch `codex/desenvolvimento-local`)  
**Workspace isolado do piloto (fora do Git):** `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\`  
**Regra de ouro:** Leia `01_ESTADO_ATUAL.md` e `HANDOFF.md` antes de qualquer ação. Nunca avance automaticamente entre etapas, nunca realize despesas externas sem autorização explícita registrada em `06_AUTORIZACOES.md`, e nunca toque no Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`), no perfil operacional (`D:\Projetos\AtlasStudio-Piloto\user-data`) nem na instalação oficial (`%APPDATA%\Atlas Studio`).

---

## 1. Documentos vigentes e reconciliação

| Documento | Caminho no repositório | Estado no checkout `bae67f0` | Função neste piloto |
| :--- | :--- | :--- | :--- |
| Protocolo Mestre | `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md` | **Ausente no `bae67f0`** — persistido literalmente a partir da ordem de trabalho do proprietário em P00 | Contrato operacional P00–P14, requisitos `R01`–`R12`, matriz `T01`–`T64` e níveis `E0`–`E5` |
| Especificação Agent Workspace | `docs/ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md` | Presente (884 linhas) | Especificação técnica do Editor agêntico, auditoria `A01`–`A17` e gates `G0`–`G9` |
| Baseline G0 Agent Workspace | `docs/agent-workspace/00_BASELINE_AND_FINDINGS.md` | Presente (`G0 PASS`) | Inventário inicial anterior ao piloto; reconciliado e ampliado por este dossiê |
| Estado e Recuperação do Atlas | `ATLAS-STATUS.md` | Presente | Consolidação oficial da arquitetura, builds e decisões operacionais |
| Documento Mestre | `docs/ATLAS_AI_STUDIO_DOCUMENTO_MESTRE.md` | Presente | Arquitetura dos especialistas, broker single-writer e editor |
| Pipeline Imagens-Primeiro | `docs/IMAGES_FIRST_VIDEOS_SECOND_PIPELINE.md` | Presente | Contrato da barreira de imagens antes dos vídeos |
| Otimização FlowPilot | `docs/FLOWPILOT_THROUGHPUT_OPTIMIZATION.md` | Presente | Baseline e ganhos de throughput do FlowPilot `6.8.0` (`selector-v6`) |
| Validação Real L5/L6 | `docs/qa-master/08_VALIDACAO_REAL_L5_L6.md` | Presente | Evidências históricas anteriores (não substituem `E0`–`E5` deste piloto) |
| Auditoria Autonomia Editor IA | `auditoria_autonomia_editor_ia.md` | **Ausente no checkout** (sumarizada em `ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md` como `A01`–`A17`) | Referência de defeitos críticos `A01`–`A17` |

---

## 2. Mapa Arquitetural do Pipeline (UI → IPC → Serviço → Banco/Arquivo)

Inventário verificado em código (`E0`) no checkout `D:\Projetos\AtlasStudio-dev`:

| Etapa | Interface (Renderer) | Canal / IPC (Main) | Serviços autoritativos (Main) | Tabelas SQLite (`v75`) / Arquivos em disco |
| :--- | :--- | :--- | :--- | :--- |
| **Criação & Configuração da Produção** (`P01`) | `src/renderer/pages/AiStudioPage.tsx`, `src/renderer/pages/SettingsPage.tsx`, `src/renderer/pages/ArtistIdentityPage.tsx` | `src/main/ipc/aiStudioHandlers.ts`, `src/main/ipc/handlers.ts` | `AiStudioProductionOrchestrator.ts`, `AgentModelCatalog.ts`, `ClaudeService.ts`, `CodexService.ts`, `AntigravityService.ts` | `projects`, `ai_studio_runs`, `ai_studio_artist_profiles`, `settings` |
| **Análise Musical, Letra e Cortes** (`P02`–`P03`) | `src/renderer/pages/AiStudioPage.tsx`, `src/renderer/pages/MusicPage.tsx` | `src/main/ipc/aiStudioHandlers.ts`, `src/main/ipc/editorHandlers.ts` | `AiStudioProductionOrchestrator.ts`, `audioCutExecutionService.ts`, `editorAudioAlign.ts`, `VisionAndMusicWorkerService.ts` | `ai_studio_runs`, `ai_studio_artifacts`, `music_tracks`, pasta `<workspace>/projects/<id>/audio-cuts/` |
| **Direção Criativa, Conceitos e Show** (`P04`–`P05`) | `src/renderer/pages/AiStudioPage.tsx` | `src/main/ipc/aiStudioHandlers.ts` | `AiStudioCreativeConceptService.ts`, `AiStudioSpecialistOrchestrator.ts`, `AiStudioProductionOrchestrator.ts` | `ai_studio_concepts`, `ai_studio_artifacts`, `ai_studio_memory_items` |
| **Bíblia Visual e Referências** (`P06`) | `src/renderer/pages/AiStudioPage.tsx`, `src/renderer/pages/ArtistIdentityPage.tsx` | `src/main/ipc/aiStudioHandlers.ts` | `AiStudioArtDirectionService.ts`, `ArtistSheetInterpreterService.ts`, `ArtistSheetVisionService.ts` | `ai_studio_visual_bibles`, `ai_studio_references`, pasta `references/` |
| **Storyboard, Prompts e Dependências** (`P07`) | `src/renderer/pages/AiStudioPage.tsx` | `src/main/ipc/aiStudioHandlers.ts` | `AiStudioStoryboardService.ts`, `AtlasToolsExecutor.ts` | `ai_studio_storyboard_scenes`, `ai_studio_visual_dependencies` |
| **Imagens, QC, Barreira e FlowPilot** (`P08`) | `src/renderer/pages/AiStudioPage.tsx`, `src/renderer/pages/FlowPromptsPage.tsx` | `src/main/ipc/aiStudioHandlers.ts`, `src/main/ipc/flowStudioHandlers.ts` | `FlowSceneAndBrollService.ts`, `FlowDispatchGovernor.ts`, `flowCompat/*`, `FlowVideoQueueService.ts`, `flowInstanceIsolation.ts` | `ai_studio_flow_project_bindings`, `ai_studio_async_jobs`, `ai_studio_cost_ledger`, FlowPilot `:47820`, FlowBridge `:47821` |
| **LipSync LTX-2.3 & RunPod Multi-GPU** (`P09`–`P10`) | `src/renderer/pages/AiStudioPage.tsx`, `src/renderer/pages/LipSyncRefsPage.tsx` | `src/main/ipc/aiStudioHandlers.ts` | `ComfyMultiProjectQueueCoordinator.ts`, `ComfySceneBatchDispatcher.ts`, `ComfyLipsyncExecutionService.ts`, `ComfyClient.ts`, `Ltx23PodProvisioningService.ts` | `ai_studio_comfy_scene_batches`, `ai_studio_temp_pods`, `ai_studio_async_jobs`, `ai_studio_cost_ledger`, Network Volume `c05obl06ss` |
| **Editor Agêntico, MCP, Stock e Composição** (`P11`–`P13`) | `src/renderer/pages/EditorPage.tsx`, `src/renderer/pages/EditorProjectsPage.tsx` | `src/main/ipc/editorHandlers.ts`, `src/main/ipc/creativeRuntimeHandlers.ts` | `EditorAiDirectorService.ts`, `editorMcpSession.ts`, `atlasCentralBroker.ts`, `cli.ts`, `OpenCreativeEngineOrchestrator.ts`, `StockFootageEngineService.ts`, `CreativeRuntimeMcpExtension.ts`, `MotionCompositionEngine.ts`, `NeuralMediaWorkerService.ts`, `UniversalAssetBridgeService.ts`, `CreativeSandboxService.ts` | `editor_projects`, `editor_assets`, `STOCK_PROVENANCE_LEDGER.json`, `<runtime>/projects/<id>/compositions/`, `<userData>/atlas-studio.db` + `.owner.lock` |
| **Exportação & Regressão** (`P14`) | `src/renderer/pages/EditorPage.tsx` | `src/main/ipc/editorHandlers.ts` | `editorExport.ts`, `FfmpegCompositionEngine.ts`, `motionTitleExportRenderer.ts` | MP4/MOV exportado + `editor_projects.timeline_json` + preservação da montagem original da IA (migração v71) |

---

## 3. Arquivos deste dossiê

- [`01_ESTADO_ATUAL.md`](./01_ESTADO_ATUAL.md) — Fonte única de retomada humana, checklist do proprietário e próximo comando.
- [`02_REQUISITOS.md`](./02_REQUISITOS.md) — Rastreamento `R01`–`R12` e gates `G0`–`G9` com níveis de prova `E0`–`E5`.
- [`03_BACKLOG_E_DEFEITOS.md`](./03_BACKLOG_E_DEFEITOS.md) — Defeitos de segurança (`SEC-P00-*`), incidente RunPod (`INC-GPU-01`) e backlog `FEAT-*`/`PERF-*`.
- [`04_DECISOES.md`](./04_DECISOES.md) — Plano de isolamento, decisões técnicas e pendências de decisão humana.
- [`05_METRICAS_E_CUSTOS.md`](./05_METRICAS_E_CUSTOS.md) — Baselines reais e contabilidade de custos (zero gasto externo em P00).
- [`06_AUTORIZACOES.md`](./06_AUTORIZACOES.md) — Tabela de autorizações financeiras e de envio externo (pendente preenchimento antes do P01).
- [`etapas/P00.md`](./etapas/P00.md) — Relatório completo da parada P00.
- [`HANDOFF.md`](./HANDOFF.md) — Resumo mínimo obrigatório de retomada para qualquer agente.
- [`MANIFESTO_EVIDENCIAS.json`](./MANIFESTO_EVIDENCIAS.json) — Hashes SHA-256, caminhos, timestamps e commits de evidências (zero segredos).

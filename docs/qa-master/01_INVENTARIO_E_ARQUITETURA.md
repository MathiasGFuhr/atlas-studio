# 01 — Inventário de Cobertura e Arquitetura Real

**Base auditada:** `D:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`, `f1fdce6`)  
**Totais verificados:** **1.169 arquivos** (`897` produção/scripts/recursos + `272` `.test.ts`), **423 canais IPC** (`394` handlers `ipcMain.handle`, `28` eventos `main→renderer`, `1` canal morto), **65 ferramentas MCP** no Broker Central (`36` core + `2` Toolkit + `27` Creative Runtime), **58 tabelas SQLite** (`75` migrações `v1..v75`).

---

## 1. Mapa de Cobertura de Componentes (Seção 2.2)

| ID | Módulo | Entrypoint | Responsável | IPC / MCP / API | Persistência | Dependências | Testes | Risco | Evidência | Status |
|---|---|---|---|---|---|---|---|---|---|---|
| INV-01 | Main Core & Boot | `src/main/index.ts`, `boot.ts`, `paths.ts`, `splash.ts`, `buildIdentity.ts` | Main Electron | Single-instance, `before-quit`, freshness | `.owner.lock`, `build-info.json` | Electron 37, Node 24 | 0 diretos (boot-check smoke) | P0 | Auditoria A + boot-check | Corrigindo |
| INV-02 | Banco SQLite & Migrações | `src/main/db/database.ts`, `migrations.ts`, `backup.ts`, `seed.ts` | Persistência | API interna `getDb()` | `atlas-studio.db` (`sql.js` WASM, 58 tabelas, `v1..v75`) | `sql.js`, `fs` | 2 (`migrations.test.ts`, etc.) | P0 | Auditoria A + restore G0 | Corrigindo |
| INV-03 | IPC Registradores & Preload | `src/main/ipc/*.ts` (5), `src/preload/index.ts` | Ponte Main↔UI | 394 `ipcMain.handle` / 424 preload methods | N/A | Electron `ipcMain`/`contextBridge`, Zod | 1 (`ipcRegistrationAudit.test.ts`) | P0 | Auditoria A | Corrigindo |
| INV-04 | Repositórios SQLite | `src/main/repositories/*.ts` (16) | Dados | CRUD interno | 58 tabelas SQLite | `getDb()`, `profilePhoto` | 1 direto + integração | P0 | Auditoria A/G | Corrigindo |
| INV-05 | AI Studio Orquestração & Filas | `src/main/services/aiStudio/*` (58) | Produção 100% IA | IPC `aiStudio` (72); MCP 36 tools | `ai_studio_*` (18+ tabelas) | Flow, ComfyUI, RunPod, FFmpeg, Claude/Codex | 63 suítes | P0 | Auditoria B/C | Corrigindo |
| INV-06 | Broker Central & MCP Standalone | `src/main/services/aiStudio/mcp/*`, `scripts/build-ai-studio-mcp.mjs` | Ferramentas IA | 65 tools MCP (stdio + HTTP pipe) | `.owner.lock`, token efêmero | Node HTTP/pipe, Zod | Coberto em testes MCP/Editor | P0 | Auditoria A/F | Corrigindo |
| INV-07 | Google Flow & FlowPilot | `src/main/services/flow/*` (18), `aiStudio/flowCompat/*` | Geração imagens/B-rolls | IPC `flowStudio` (19), `flowVideo` (46); HTTP `47820`/`47821` | `flow_*` (7 tabelas), `FlowPilot\jobs` | FlowPilot v0.1.5 (hook 6.7.0), Chrome | 13 suítes | P0 | Auditoria D + L4 health | Corrigindo |
| INV-08 | ComfyUI, LTX-2.3 & RunPod | `src/main/services/comfy/*` (32), `aiStudio/Comfy*`, `Ltx23*`, `Runpod*` | LipSync / Performance | IPC `comfy` (41); RunPod REST v2; ComfyUI `:8188` | `comfy_*`, `ai_studio_runpod_*`, `settings` | RunPod API v2, Network Volume `c05obl06ss` | 14+ suítes | P0 | Auditoria E | Corrigindo |
| INV-09 | Editor Manual & Exportação | `src/main/services/editor/*` (9), `src/renderer/pages/EditorPage.tsx`, `components/editor/*` | Edição & Render MP4 | IPC `editor` (30) | `editor_projects`, `editor_assets` | FFmpeg, Canvas 2D, `atlas-media://` | 4 main + shared tests | P1 | Auditoria A/G | Corrigindo |
| INV-10 | AI Director & Open Creative Engine | `EditorAiDirectorService`, `OpenCreativeEngineOrchestrator`, `CinematicExpansion*`, `StockFootageEngineService`, `CreativeCodeLabRunner` | Direção IA & Stock | IPC `editor`, `stockMedia` (8); MCP 2 tools | `userData/creative-engine`, DPAPI keys | Claude/Codex/Antigravity, Pexels/Pixabay/Wikimedia, Flow | 13 suítes | P0 | Auditoria F | Corrigindo |
| INV-11 | Creative Runtime (Python/ONNX/Motion) | `src/main/services/creativeRuntime/*` (17), `resources/creative-runtime/*.py` | Visão, Áudio, Motion, Sandbox | IPC `creativeRuntime` (6); MCP 27 tools | `D:\AtlasStudio-CreativeRuntime` | Python 3.12, OpenCV, Librosa, ONNX, Chromium CDP, FFmpeg | 10 suítes | P0 | Auditoria A/G | Corrigindo |
| INV-12 | Provedores IA (Claude/Codex/Antigravity) | `src/main/services/{claude,codex,antigravity,agents}/*` (22) | Agentes CLI/API | IPC `claude` (9), `codex` (13), `antigravity` (8), `agents` (5) | `settings`, `~/.codex/config.toml`, DPAPI | CLIs locais + APIs | 7 suítes | P0 | Auditoria A/F | Corrigindo |
| INV-13 | Áudio, Música & `atlas-media://` | `src/main/services/{audio,musicIntelligence,media}/*` (17) | Análise musical & Mídia | IPC `music` (27), protocolo `atlas-media://` | `music_tracks`, `music_intelligence_*` | `ffmpeg-static`, Python/Librosa | 6 suítes | P1 | Auditoria A/C/G | Corrigindo |
| INV-14 | Shorts, LipSync QC & Processos | `src/main/services/{shorts,lipsyncQc,process,storage,logging,videos,quickPrompts,actions}/*` (36) | Shorts, Transcrição, Logs | IPC `shorts` (19), `lipSyncRefs` (9), `quickPrompts` (13), `videos` (8), `system` (8) | `shorts_jobs`, `lipsync_refs`, `quick_prompts*`, logs | Faster-Whisper, FFmpeg, ONNX QC | 14 suítes | P0 | Auditoria A/G/H | Corrigindo |
| INV-15 | Conta, Supabase, TeamChat, Updates, Ideas | `src/main/services/{account,supabase,teamChat,updates,chat,ideas,workspace}/*` (9) | Suporte & Auth | IPC `account` (6), `teamChat` (17), `updates` (5), `chat` (11), `ideas` (4), `workspace` (1) | `chat_*`, `ideas.json`, Supabase | Supabase, `electron-updater` | 0 diretos | P1 | Auditoria A | Corrigindo |
| INV-16 | Camada Shared | `src/shared/*` (224) | Contratos, Políticas, Workflows | Compartilhado | N/A | Zod, workflows LTX-2.3 JSON | 94 suítes | P1 | Auditoria A–H | Corrigindo |
| INV-17 | Renderer UI | `src/renderer/*` (290+ arquivos, 26 páginas) | Interface Atlas Noir | `window.atlas` | Estado local + SQLite via IPC | React 19, Tailwind 4, HashRouter | 8 testes lógicos | P1 | Auditoria F/G | Corrigindo |
| INV-18 | Extensão Chrome Flow v1 | `extensions/atlas-flow-lipsync/*` (8) | Ponte DOM Flow v1 | WebSocket/HTTP `FlowBridgeServer` | Chrome storage | Chrome MV3 | 0 | P2 | Auditoria A | Compatibilidade |
| INV-19 | Release Studio | `docs/ATLAS_RELEASE_STUDIO_STAGE1_AUDIT_AND_ARCHITECTURE_2026-12-03.md` | Etapa 1 documental | Nenhum em runtime | Nenhuma tabela | N/A | 0 | P3 | Auditoria G | **PLANEJADO (NÃO FUNCIONAL)** |
| INV-20 | Scripts de Build, Freshness & Launchers | `scripts/*` (60) | Build, QA, Piloto | CLI Node / PowerShell / VBS | `dist-electron/build-info.json` | Vite 7, esbuild, Electron | 0 diretos (executados em gate) | P1 | Auditoria A | Corrigindo |

---

## 2. Classificação de Limpeza Segura (A2)

- **Obsoleto comprovado (seguro remover):** `fix-imports.mjs` (raiz; referencia `src/main/electron.ts` inexistente).
- **Obsoleto comprovado (sem impacto de runtime — preservar ou remover apenas após verificação de bundle):** arquivos UI órfãos (`src/renderer/components/aiStudio/AiStudio*Tab.tsx` v1, `components/home/Home*.tsx` v1, `lib/editor/{animationEngines,glTransitions,lottieEngine,particlesEngine,pixiEffectFilters}.ts`, `generationRunRepository.ts`, `codex/prompts.ts`, `shared/adjustInstructions.ts`, `IPC.teamChat.peerOnline`) e devDeps não referenciadas (`@babel/*`, `@rollup/plugin-*`, `@tsparticles/react`).
- **Compatibilidade (NÃO remover):** tabelas SQLite legadas (`niches`, `skills`, `scripts`, `script_versions`, `generation_runs`), 21 `noopSchemaStep` em `migrations.ts`, deps `lottie-react`/`pixi.js` (sondadas em `CreativeRuntimeService.ts:490` e `MotionCompositionEngine.ts:138`), métodos preload de compatibilidade LTX-2.5/Flow v1.
- **Experimental (preservar):** `whisperFfmpeg8Poc.ts`, `hyperframesPoc.ts`, `DirectorExperimentationService.ts`, `AtlasCatalog.tsx`, `flowCreditGateRuntime.ts`.

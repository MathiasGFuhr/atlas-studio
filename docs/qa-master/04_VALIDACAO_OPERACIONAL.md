# 04 — Relatório de Validação Operacional (L1–L4)

**Data:** 2026-12-05 · **Commit validado:** `9e0d0c3`  
**Diretório de evidências persistidas:** `D:\Projetos\AtlasStudio-Backups\master-qa\20261204-214500\evidence\`

---

## 1. Gates Estáticos e Build em Caminho Físico `D:`

| Verificação | Dev (`D:\Projetos\AtlasStudio-dev`) | Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`) |
|---|---|---|
| `npm.cmd run typecheck` (3 tsconfigs) | **PASS** (0 erros) | **PASS** (0 erros) |
| `npm.cmd run lint` (ESLint) | **PASS** (0 erros, 98 warnings pré-existentes; corrigidos os 8 erros do baseline) | **PASS** (0 erros, 98 warnings) |
| `npm.cmd run build` (inclui `atlas-ai-studio-mcp.mjs`) | **PASS** (`dist/`, `dist-electron/main.js`, `preload.cjs`, `atlas-ai-studio-mcp.mjs`) | **PASS** (todos os 152 arquivos do bundle gerados) |
| `node scripts/check-build-freshness.mjs` | **`{"fresh":true,"reason":"ok","commit":"9e0d0c3"}`** | **`{"fresh":true,"reason":"ok","commit":"9e0d0c3"}`** |
| `impeccable.cmd detect --changed` | **PASS** (`0 anti-patterns found`) | Sincronizado via fast-forward |

---

## 2. Regressão Global Automatizada (L1/L2)

- **Execução completa em passada única (`D:\Projetos\AtlasStudio-dev`, `9e0d0c3`, `--maxWorkers=2`):**
  - **Arquivos de teste:** `274 passed | 0 failed | 3 skipped (277)`
  - **Casos de teste:** `1.840 passed | 0 failed | 4 skipped (1.844)`
  - **Duração:** `380,62 s`
  - **Log UTF-8 completo:** `D:\Projetos\AtlasStudio-Backups\master-qa\20261204-214500\evidence\final-dev-vitest-clean.log`
- **Novas suítes permanentes de regressão adicionadas (26 casos novos, 100% verdes em Dev e Beta):**
  1. `src/main/securityAndFoundationWaveA.test.ts` (6 testes — sandbox VM, DPAPI/secrets, logger redaction, SSRF/UNC/cmd hardening)
  2. `src/main/services/aiStudio/autonomyAndBarrierWaveBC.test.ts` (7 testes — barreira fail-closed, watchdog sem `providerJobId`, `reopenRun`, `finalizeRun`, boot isolation, realismo PT/EN)
  3. `src/main/services/aiStudio/flowAndRunpodWaveDE.test.ts` (4 testes — teto RunPod \$1,11/h sem promoção COMMUNITY em volume, órfãos no boot, tarifa pendente, `downloadExistingMedia` sem loop)
  4. `src/main/services/creativeEngine/aiDirectorAndStockWaveF.test.ts` (5 testes — fail-closed IA, Broker `isError`/policy, standalone `get_timeline`, validação real de imagens/orientação Pexels, `title-quote`)
  5. `src/main/editorShortsRuntimeWaveGH.test.ts` (4 testes — Shorts sem degradação silenciosa, Creative Runtime honesto, `clip.locked` + `fontfile` Windows, remoção limpa de canal + `artist_profiles`)
- **3 suítes pré-existentes ignoradas (gated por opt-in de mídia real / live):**
  - `src/main/services/aiStudio/musicRealAudioRegression.test.ts` (áudio real Faster-Whisper + Demucs)
  - `src/main/services/aiStudio/performanceMultimodalRealClip.test.ts` (revisão multimodal em vídeo real)
  - `src/main/services/lipsyncQc/lipSyncQcRealClip.test.ts` (`ATLAS_REAL_LIPSYNC_QC=1`)
  - *Nota:* Nenhuma `.skip` foi adicionada durante esta estabilização.

---

## 3. Validação Operacional Isolada (L3 — Electron, Mídia Real, SQLite e Creative Runtime)

Todas as execuções L3 rodaram sob `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` e em diretórios descartáveis sem tocar dados reais do usuário.

### 3.1. Smoke Electron Isolado (`scripts/cinematic/preview/boot-check.mjs`)
- **Dev (`D:\Projetos\AtlasStudio-dev`, porta `19486`):** `usableMs: 7462`, `firstScreen: "Entre para continuar E-mail Senha Entrar Não tem conta? Criar agora"`, `errors: []`. Evidência: `evidence\dev-electron-smoke.json`.
- **Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, porta `19487`):** `usableMs: 5027`, `firstScreen: "Entre para continuar E-mail Senha Entrar Não tem conta? Criar agora"`, `errors: []`. Evidência: `evidence\beta-electron-smoke.json`.

### 3.2. Exportações Reais FFmpeg (MP4 720p, 1080p com `drawtext` Windows e Shorts 9:16 com SRT)
Executadas e verificadas com decodificação integral de streams (`ffmpeg -i <file> -f null -`) em `evidence\l3-l4-operational-report.json`:

| Artefato | Caminho | Resolução | Codecs | Duração | Tamanho | Decode |
|---|---|---|---|---|---|---|
| Export 720p + `drawtext` (`segoeui.ttf`) | `evidence\l3-export-720p.mp4` | `1280×720` | H.264 High + AAC LC | `3,02 s` | `839.909 B` | **Limpo (`true`)** |
| Export 1080p + `drawtext` (`segoeui.ttf`) | `evidence\l3-export-1080p.mp4` | `1920×1080` | H.264 High + AAC LC | `3,02 s` | `2.342.072 B` | **Limpo (`true`)** |
| Shorts 9:16 + legendas `.srt` queimadas | `evidence\l3-shorts-9x16-subtitled.mp4` | `1080×1920` | H.264 High + AAC LC | `3,02 s` | `1.092.460 B` | **Limpo (`true`)** |

### 3.3. Integridade e Restauração do Banco Operacional (`atlas-studio.db`, `v75`)
- Backup online copiado para diretório temporário descartável e auditado:
  - `PRAGMA integrity_check`: `ok`
  - `PRAGMA foreign_key_check`: `0` violações
  - Migrações: `75` (`v75`)
  - Dados preservados: `5` produções (`ai_studio_runs`), `127` cenas (`ai_studio_scenes`), `357` assets (`ai_studio_scene_assets`), `7` projetos do Editor (`editor_projects`), `1` canal, `1` perfil de artista, `0` referências ao HD legado `E:\`.

### 3.4. Creative Runtime Real Local (`D:\AtlasStudio-CreativeRuntime`)
- **Python/ONNX workers validados em execução real (`NeuralMediaWorkerService.test.ts` 3/3 + `VisionAndMusicWorkerService.test.ts` 3/3):**
  - OpenCV `4.11`, PySceneDetect `0.6.6`, ONNXRuntime `1.21`, Librosa `0.11`, Depth Anything V2 Small ONNX (paralaxe 2.5D real em `3,1 s`), segmentação temporal U2NetP (`7,8 s`), análise musical Librosa (`6,6 s`), e bloqueio de acesso a `src/`.
- **Honestidade de capacidades (`ATLAS-QA-024`):** `CreativeRuntimeService` agora reporta RIFE, Real-ESRGAN e SAM 2 com `productionReady: false` (explicando claramente que apenas aproximações OpenCV/U2Net estão instaladas localmente) e `CreativeToolkitService` reflete o estado real do ambiente (`three-js`, OpenCV/PySceneDetect/Librosa).

### 3.5. Validação Local Comparativa (3+ Estilos Musicais)
- `cinematographicValidationPhase11.test.ts` e `OpenCreativeEngineOrchestrator.test.ts` executaram direção local isolada sobre múltiplos gêneros distintos com export MP4 real e análise de não-repetição cruzada — validando em `L2` a diferenciação estrutural e preservação de master/locks.

---

## 4. Leitura Ao Vivo Somente Leitura (L4)

- **FlowPilot (`GET http://127.0.0.1:47820/health`):** acessível, `v0.1.5`, `activeLanes: 0`, `queuedCount: 0`, `0` recibos em andamento nos últimos 50 arquivos de `%LOCALAPPDATA%\FlowPilot\jobs` (`1.073` recibos históricos preservados).
- **Instalação Oficial (`QA-44`):** `C:\Users\Mathias e Josi\AppData\Local\Programs\Atlas Studio\Atlas Studio.exe` — SHA-256 `66D5ED2975264BC1BD1C7984E28E33E22FC9DD3918E3F1B58CB49023B3701DEF` idêntico ao baseline.
- **Atalho Desktop do Beta Unificado:** `C:\Users\Mathias e Josi\Desktop\Atlas Studio - Beta Unificado.lnk` → `wscript.exe //B //NoLogo "D:\Projetos\AtlasStudio-wt-unified\scripts\launch-beta-pilot.vbs"` (WorkingDir `D:\Projetos\AtlasStudio-wt-unified`).

---

## 5. Ganhos Mensuráveis de Desempenho e Estabilidade
- **Eliminação de O(N×M) em `IPC.editor.list` (`editorHandlers.ts`):** `aiStudioRepository.listAllRuns()` passou de `N` consultas completas (1 por projeto do Editor) para **1 única consulta indexada por Map** por chamada de listagem.
- **Eliminação de tempestades FFmpeg em Shorts (`ShortsAdjustModal.tsx` + `shortsThumbnail.ts`):** slider debounce de `250 ms` + limpeza de pôsteres antigos + cooldown de `60 s` em falhas evita spawns repetidos a cada polling de `2,5 s`.
- **Eliminação de teardown cíclico de polling em `AiDirectorLibraryPanel.tsx`:** dependência booleana `isExpansionPolling` em vez do objeto `expansionSession`.
- **Miniaturas lazy no `MediaPanel.tsx`:** `<img loading="lazy" decoding="async">` em substituição ao `backgroundImage` ansioso.
- **Tempo da suíte global Vitest (`--maxWorkers=2`):** reduzido de `700,6 s` (baseline sob contenção) para **`380,62 s`** em passada única limpa com `0` falhas.

---

## 6. Limites Honestos (L5 e L6 Pendentes)
- **L5 (Canários externos reais Google Flow / ComfyUI / RunPod):** não executados porque exigem autorização expressa de consumo externo pelo usuário (`0` créditos Flow e `0` USD RunPod gastos nesta auditoria).
- **L6 (Revisão audiovisual subjetiva humana):** depende de inspeção visual/auditiva do usuário nos resultados gerados em produção real.

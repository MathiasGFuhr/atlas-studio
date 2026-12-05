# 00 — Baseline Operacional e Pré-Voo (Gate G0)

**Data/Hora:** 2026-12-04 21:45–22:03 (-03:00)  
**Pasta de evidências e backup da sessão:** `D:\Projetos\AtlasStudio-Backups\master-qa\20261204-214500\`

---

## 1. Hardware, Sistema e Ferramentas Reais Detectadas

| Item | Valor Confirmado |
|---|---|
| OS | Microsoft Windows 11 Pro `10.0.26200` |
| CPU | Intel Core i5-7500 @ 3.40 GHz (4 cores / 4 threads) |
| RAM | 15,96 GB total (9,19 GB livres no pré-voo) |
| Disco `C:` | 96,37 GB livres / 126,08 GB usados |
| Disco `D:` | 203,21 GB livres / 273,71 GB usados (SSD principal do ecossistema Atlas) |
| Disco `E:` | Não acessado (`0` referências em SQLite, `0` em variáveis de ambiente, `0` no código-fonte) |
| Node.js / npm | `v24.19.0` / `11.17.0` (`C:\Program Files\nodejs\node.exe`) |
| Git | `2.55.0.windows.5` (`C:\Program Files\Git\cmd\git.exe`) |
| Python | `3.12.10` (`C:\Users\Mathias e Josi\AppData\Local\Programs\Python\Python312\python.exe`) |
| FFmpeg / FFprobe no PATH global | Não no PATH global (fornecidos via `ffmpeg-static` e ambientes do projeto) |
| Variáveis de cache | `HF_HOME=D:\_Caches\huggingface`, `ELECTRON_CACHE=D:\_Caches\electron`, `ELECTRON_BUILDER_CACHE=D:\_Caches\electron-builder`, `npm_config_cache=D:\_Caches\npm-cache`, `PIP_CACHE_DIR=D:\_Caches\pip`, `UV_CACHE_DIR=D:\_Caches\uv` |

---

## 2. Repositórios, Branches, HEADs, Worktrees e Processos

| Repositório / Worktree | Caminho Físico | Branch | HEAD Inicial | Estado Inicial |
|---|---|---|---|---|
| Dev canônico | `D:\Projetos\AtlasStudio-dev` | `codex/desenvolvimento-local` | `bad9e07` → `f1fdce6` (commit de sessão anterior concluído às 21:50:36) | Limpo após `f1fdce6` (no minuto 0 havia 3 arquivos dirty: `aiStudioHandlers.ts`, `flowInstanceIsolation.ts`, `runpodBootAndFinalizeProtection.test.ts`) |
| Beta Unificado | `D:\Projetos\AtlasStudio-wt-unified` | `integ/beta-unified` | `bad9e07` | Limpo (`stash@{0}` preservado) |
| Repo Principal | `D:\Projetos\AtlasStudio` | `feat/atlas-ai-studio` | `12b0abb` | Dirty local preservado (7 modificados + 2 untracked + 9 worktrees) |
| FlowPilot | `D:\Projetos\FlowPilot-v015` | detached HEAD | `e0dce06` | Limpo; processo ativo `PID 16348` em `127.0.0.1:47820` |

### Estado Vivo (Somente Leitura) no Pré-Voo
- **FlowPilot (`GET http://127.0.0.1:47820/health`):** `ok: true`, `version: "0.1.5"`, `hookVersion: "6.7.0"`, `headerValue: "selector-v6"`, `17/17` regras aplicadas (`unmatchedRules: []`), `healthy: true`, `imagesFirstQueuePriority: true`, `maxConcurrency: 3`, `activeLanes: 0`, `queuedCount: 0`, `jobsRun: 0`.
- **Instalação Oficial (Intocada — QA-44):** `C:\Users\Mathias e Josi\AppData\Local\Programs\Atlas Studio\Atlas Studio.exe` — versão `2.0.27`, tamanho `204.770.816` bytes, SHA-256 `66D5ED2975264BC1BD1C7984E28E33E22FC9DD3918E3F1B58CB49023B3701DEF`.
- **Atalho da Área de Trabalho:** `Atlas Studio - Beta Unificado.lnk` → `wscript.exe //B //NoLogo "D:\Projetos\AtlasStudio-wt-unified\scripts\launch-beta-pilot.vbs"` (WorkDir `D:\Projetos\AtlasStudio-wt-unified`).
- **Junctions confirmadas:** `C:\Projetos → D:\Projetos`, `C:\AtlasBackups → D:\AtlasBackups`, `D:\Projetos\AtlasStudio-wt-unified\node_modules → D:\Projetos\AtlasStudio\node_modules`, `%APPDATA%\Atlas Studio\{music,editor} → D:\AtlasStudio-ProdMedia\{music,editor}`.

---

## 3. Backups Consistentes e Verificação de Restauração (G0)

Todos armazenados fora do Git em `D:\Projetos\AtlasStudio-Backups\master-qa\20261204-214500\backup\`:
1. **Git bundles verificados (`git bundle verify` OK):**
   - `git-bundles\AtlasStudio-dev.bundle` (56 refs até `bad9e07`)
   - `git-bundles\AtlasStudio-dev-f1fdce6.bundle` (56 refs até `f1fdce6`)
   - `git-bundles\AtlasStudio-main-and-worktrees.bundle` (41 refs incluindo `refs/stash` e todos os 9 worktrees)
2. **Snapshots dirty/untracked:** `dirty-dev/` e `dirty-main/`.
3. **Backup online consistente do SQLite operacional (`D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db`):**
   - Executado via API oficial `node:sqlite` `backup()` (6.715 páginas, `27.504.640` bytes).
   - Arquivo: `sqlite\atlas-studio-piloto.db` (SHA-256 `e383e76c1feed43e3595e16790282dfe875d5b85e7a65b0ced7129b02f0d624a`).
   - **Restauração validada em cópia descartável (`backup-verify-tmp\restored-atlas-studio.db`):**
     - `PRAGMA integrity_check = ok`
     - `PRAGMA foreign_key_check`: `0` erros
     - `58` tabelas, `75` `schema_migrations` (`v75: ai-studio-storyboard-phase-state`)
     - `5` produções em `ai_studio_runs` (todas `completed`/`exported`/`manually_finalized`), `127` cenas, `357` assets, `74` itens de fila (`0` `running`/`queued`, `1` `paused` em *O Muro Caiu*), `562` linhas em `ai_studio_cost_ledger` (`2` `uncertain_needs_reconciliation` Flow, `1` `reserved` ComfyUI `US$ 0.25` sem `provider_job_id`), `7` projetos em `editor_projects`, `57` chaves em `settings`.
     - Referências a `E:\`: **`0`**. Referências a `C:\Projetos`: `540` (resolvidas pela junction `C:\Projetos → D:\Projetos`).
4. **Launchers, recibos FlowPilot e manifesto de mídias:**
   - `launchers\launch-beta-pilot.{vbs,ps1}` e `.lnk` da área de trabalho.
   - `flowpilot-meta\credits.jsonl`, índice e 50 recibos mais recentes (`1.073` recibos totais em `%LOCALAPPDATA%\FlowPilot\jobs`, zero segredos/cookies copiados).
   - `media-manifest.csv`: `18.013` arquivos (`197,48 GB`) catalogados em `D:\Canais Youtube`.

> **Aviso de resiliência física:** este backup reside no SSD `D:`. Recomenda-se manter cópia externa periódica (HD externo/NAS) dos arquivos irrecuperáveis do usuário (`D:\Canais Youtube`, `atlas-studio.db` e `AtlasStudio-Backups`), sem envio automático à nuvem.

---

## 4. Verificações Iniciais (Baseline Real, Sem Mascaramento)

| Check | Resultado Baseline | Detalhes |
|---|---|---|
| `node scripts/check-build-freshness.mjs` (Dev) | **FAIL (`exit 2`)** | `{"fresh":false,"reason":"source_changed","commit":"bad9e07"}` |
| `node scripts/check-build-freshness.mjs` (Beta) | **PASS (`exit 0`)** | `{"fresh":true,"reason":"ok","commit":"bad9e07"}` |
| `npm.cmd run typecheck` (Dev) | **PASS (`exit 0`)** | 0 erros nos 3 tsconfigs (`node`, `web`, `extensions/atlas-flow-lipsync`) |
| `npm.cmd run lint` (Dev) | **FAIL (`exit 1`)** | **8 erros + 96 warnings** (`prefer-const` em 3 arquivos; `no-useless-escape` em `cinematicExpansion.ts:1145` e bug real de escape Python em `transcribeLocal.ts:327`) |
| `npm.cmd test -- --maxWorkers=2` (Dev — sob contenção de outro Vitest externo) | **FAIL (`exit 1`, 700,6s)** | `267 passed | 2 failed | 3 skipped (272 files)` · `1.811 passed | 3 failed | 4 skipped (1.818 tests)`. Falhas sob contenção: `autonomousRecoveryDefinitive.test.ts` (2 timeouts) e `imageGenerationConcurrencyOptimization.test.ts` (1 ratio parallel/serial). |
| Re-execução isolada dos 2 arquivos sem contenção externa (`f1fdce6`) | **PASS (`exit 0`, 25,4s)** | `2 passed (2 files)` · `25 passed (25 tests)` |
| Creative Runtime (`D:\AtlasStudio-CreativeRuntime`) | **Parcial** | Instalados: `python-vision` (OpenCV 4.11, Librosa 0.11, ONNXRuntime 1.21, PySceneDetect 0.6.6), `node-motion` (`gsap`, `three 0.174`), `depth-anything-v2-small/model_q4f16.onnx`, `person-segmentation/u2netp.onnx`. `tools/` vazio (sem RIFE/Real-ESRGAN/SAM2/Blender/HyperFrames locais). |

# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-07 (UTC / BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · P00 (`dd4c00e` + `750b45c`, aprovada) · P01 (`0581f0f..5952656`, aprovada) · P02 (`00abc62..5ee7fc3`, aprovada) · P03 (`58f2718..828fd6f`, aceite técnico aprovado; `REV-P03-01` aberto) · P04 (`c85b41b`, `88a5eb8`, aprovada **Opção 1 — "A Cadeira à Mesa"**) · P05 (`f4375e6`, `09ca95e`, aprovada **Mapa `v2` Opção C**: `15` jobs / `145 s` / `3.495` frames / `22+1` reservas / `40` faixas) · **P06 (`f1ce80d`, concluída em planejamento + visão multimodal real Codex `E4`, aguardando revisão e autorização das `6` refs Flow)** · build fresco Dev (`fresh: true`) + SQLite piloto (`D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\user-data\atlas-studio.db`) sincronizado pelo serviço nativo (`PRAGMA integrity_check = ok`, `0` FK, `status = 'planning'`, `production_state = 'reference_review'`, `last_checkpoint_step = 'art_direction_ready'`, `active_visual_bible_version = 1`, `refGraphs = 1` [`13` nós], `scenes = 0`, `ledger = 0`).
- **Piloto / produção real / `runId`:** `pilot-2026-12-06` · **`Seu Filho Vai Voltar`** (`projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c`, `runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727`, `283,96 s`, **Daniel de Jesus**, **Codex `gpt-6.2-sol`**, conceito aprovado **`A Cadeira à Mesa`** [`d837fdbb-ada4-48d6-8021-8c2e951d59d6`], Mapa `v2` [`15` jobs + `22+1` reservas], `live_show` / `live_big_stage` + `hybrid`, plateia obrigatória, `16:9`, `lipsyncCutDuration: { mode: 'intelligent' }`, `brollResolutionStrategy: 'editor_ai'`, `ltx-2.3-hq-a`, `Nano Banana Pro`, `flowModality: 'auto'`, `allowWebResearch: false`, `step_by_step`) · `0` cenas, `0` imagens geradas no Flow, `0` vídeos.
- **Estado individual dos provedores IA (sem misturar validações):**
  - **Codex (`codex 0.166.0`, assinatura ChatGPT, `OPENAI_API_KEY` removido):** **`G1/T02 PASS E3 (10/10)`** + **P02 (`E4`)** + **P04 (`E4`)** + **P05 (`E4`)** + **P06 visão multimodal real (`E4`)**: prova cega 2 pranchas (`39,66 s`) + Bíblia Visual autoral `v1` analisando **7 pranchas canônicas** via `-i` (`373,64 s` frio / `151 ms` warm, `1` turno único, `0` reparos, `0` reescritas).
  - **Claude (`claude 2.1.335`, Claude Pro):** **`G1/T02 PARCIAL`** (aguarda reset semanal `02:00 BRT`) · multimodal `--add-dir` + `Read` validado apenas por contrato arquitetural (`E1`/`E2`, `multimodalRealExecutionValidated: false`).
  - **Antigravity (`agy 1.5.25`):** estruturado/mídia legada mantidos; **MCP isolado `BLOQUEADO FAIL-CLOSED`**; multimodal P06 validado apenas por contrato arquitetural (`E1`/`E2`, `multimodalRealExecutionValidated: false`).
- **Última etapa aprovada:** `P05` (`APROVO P05. EXECUTE P06.` — Mapa `v2` Opção C).
- **Etapa atual / status / autorização:** **`P06 — Bíblia Visual, Identidade Artística e Continuidade Cinematográfica`** · status **`aguardando_autorizacao_referencias_flow`** · **`visualBibleFullyValidated: false`** (honesto: inspeção das 7 pranchas oficiais + Bíblia `v1` + Grafo 5 Níveis concluídos, porém a validação visual integral depende de autorização, geração e aprovação visual das **`6` referências novas indispensáveis** no Google Flow: `ref-p06-teatro-frontal`, `ref-p06-daniel-look`, `ref-p06-caio-look`, `ref-p06-corredor-esquerdo`, `ref-p06-corredor-direito`, `ref-p06-daniel-angles`, além de `1` opcional + `4` Editor não bloqueantes e `15` first-frames separados na P08).
- **Artefatos válidos a preservar:**
  - Código/testes P00–P06 em `D:\Projetos\AtlasStudio-dev`.
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Artefatos P02–P06 fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\`:
    - `user-data\music\35fdfc27-ab8a-4029-9caa-d52b96ce1727\captions\music-pipeline-cache-v2.json` (cache `T09` Whisper)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\music-interpretation-ai.json` (interpretação P02 `xhigh`)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\03_Direcao\creative-concepts-ai.json` (conceitos P04)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\03_Direcao\coverage-map-ai.json` e `coverage-map-v1.json` (Mapa P05 `v2` ativo + `v1` recuperável)
    - **`workspace\insumos-musica\Seu Filho Vai Voltar\04_Referencias\visual-bible-ai.json`** (Bíblia Visual P06 `v1`, `cacheKey: 1f56001ca034f781eed5f378`)
    - **`workspace\insumos-musica\Seu Filho Vai Voltar\03_Direcao\visual-bible-v1.json`** (cópia imutável de recuperação `v1`)
    - **`workspace\insumos-musica\Seu Filho Vai Voltar\04_Referencias\DEPENDENCY_GRAPH_STATE.json`** e **`05_Prompts\reference-prompts-plan.json`**
    - **`evidence\p06-codex-vision-proof.json`** (prova cega real de visão Codex)
    - **`evidence\p06-codex-visual-bible.json`** (evidência oficial P06 real)
    - **`evidence\atlas-studio-pre-p06-sync.db.bak`** (backup pré-sync P06)
  - `27/27` arquivos permanentes de `Daniel de Jesus`, Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo), FlowPilot (`:47820`) e Instalação Oficial 100% intocados.
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** `US$ 0,00` API paga / `0` créditos Flow / `US$ 0,00` RunPod / `US$ 0,00` Stock (`0` áudio bruto e `0` pesquisa web; somente as 7 pranchas oficiais enviadas ao Codex autenticado conforme autorizado em P06).
- **Defeitos fechados em P06:** `BUG-P04-11` (para Codex `E4`), `BUG-P06-01..08` (visão multimodal real fail-closed, remoção `"ESTÁDIO GOSPEL"`, Grafo 5 Níveis, schema estrito, 1 turno + cache `151 ms`, contratos individuais, painel editável `v+1`, normalizador `EXPECTED_ALLOWED_PARENTS` + raw backup).
- **Pendências abertas preservadas intactas:**
  - **Autorização e geração das `6` referências indispensáveis no Google Flow** (`Nano Banana Pro`, `auto`, créditos consultados ao vivo) + aprovação visual para marcar `visualBibleFullyValidated: true`.
  - `EXT-FLOW-TIMEOUT-01` (**sincronizar antes de executar gerações no Flow / P08**).
  - `PEND-P06-MULTIMODAL-OTHERS` (homologação multimodal real de Claude e Antigravity).
  - `REV-P03-01` (`SEV-P1`, incertezas auditivas preservadas — incluindo `PERF-04` vs `ED-06`).
  - `BUG-P03-05` (**2ª guarda obrigatória no despacho ComfyUI em P09** + validação real GPU).
  - `INC-GPU-01` (`P09`/`P10`), `GAP-P05-EXPORT-01` (`P11`/`P12`), `GAP-P05-EDIT-SPLIT-01`, `BUG-UI-P01-02`, `BUG-P02-05`, `BLK-P01-CLAUDE-QUOTA`.
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P06.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após revisão da Bíblia Visual `v1` na UI (`Referências → Bíblia Visual Autoral (P06)`), o proprietário pode autorizar as `6` referências no Flow (ou `5` se `PERF-04` virar `ED-06`), pedir ajustes localizados `v1 → v2`, ou autorizar P07.
- **NÃO EXECUTAR:** Não iniciar Google Flow, RunPod, P07 ou P08 sem autorização explícita do proprietário; não reexecutar Whisper/P02/P04/P05/P06 sem necessidade comprovada; não usar API paga; não fazer `git push` nem alterar Beta Unificado, `27` originais do artista ou os 2 arquivos RunPod WIP.

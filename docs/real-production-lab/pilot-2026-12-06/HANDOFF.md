# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-07 (UTC / BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · P00 (`dd4c00e` + `750b45c`, aprovada) · P01 (`0581f0f..5952656`, aprovada) · P02 (`00abc62..5ee7fc3`, aprovada) · P03 (`58f2718..828fd6f`, aceite técnico aprovado; `REV-P03-01` aberto) · P04 (`c85b41b`, `88a5eb8`, aprovada artisticamente **Opção 1 — "A Cadeira à Mesa"** + fechamento operacional + fix `BUG-P04-10`) · **P05 (`f4375e6` + dossiê P05)** · build fresco Dev (`f4375e6`, `fresh: true`) + SQLite piloto (`D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\user-data\atlas-studio.db`) sincronizado com backup prévio (`PRAGMA integrity_check = ok`, `0` FK, `last_checkpoint_step = 'coverage_map_ready'`, `coverageMap v1` carregado imediatamente na UI).
- **Piloto / produção real / `runId`:** `pilot-2026-12-06` · **`Seu Filho Vai Voltar`** (`projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c`, `runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727`, `283,96 s`, **Daniel de Jesus**, **Codex `gpt-6.2-sol`**, conceito aprovado **`A Cadeira à Mesa`** [`d837fdbb-ada4-48d6-8021-8c2e951d59d6`], `live_show` / `live_big_stage` + `hybrid`, plateia obrigatória, `16:9`, `lipsyncCutDuration: { mode: 'intelligent' }`, `brollResolutionStrategy: 'editor_ai'`, `ltx-2.3-hq-a`, `allowWebResearch: false`, `step_by_step`) · `0` Bíblia Visual, `0` referências, `0` storyboard, `0` imagens/vídeos.
- **Estado individual dos provedores IA (sem misturar validações):**
  - **Codex (`codex 0.166.0`, assinatura ChatGPT, `OPENAI_API_KEY` removido):** **`G1/T02 PASS E3 (10/10)`** em P01 + **interpretação musical real `E4` aprovada em P02** + **direção criativa autoral real `E4` aprovada em P04** + **Mapa Inteligente de Cobertura real `E4` em P05** (`gpt-6.2-sol`, `effort: 'medium'`, `47.437` chars sem truncamento, 1ª rodada aprovada com `0` erros/`0` reescritas, `13` jobs ComfyUI + `22` reservas editoriais em `37` faixas `0,00–283,96 s`, `-60,4%` geração vs 100% ComfyUI, cache hit `11 ms`).
  - **Claude (`claude 2.1.335`, Claude Pro):** **`G1/T02 PARCIAL`** — aguarda reset semanal às `02:00 (America/Sao_Paulo)`.
  - **Antigravity (`agy 1.5.25`):** estruturado/visão/áudio/vídeo local mantidos; **MCP isolado `BLOQUEADO FAIL-CLOSED`**.
- **Última etapa aprovada:** `P04` (**Opção 1 — "A Cadeira à Mesa"** + fechamento operacional `evidence/p04-operational-validation.json`).
- **Etapa atual / status / autorização:** **`P05 — Mapa Inteligente de Cobertura Cinematográfica`** · status **`aguardando_revisao`** · Mapa v1 disponível no app real (**Direção Criativa → Mapa Inteligente de Cobertura Cinematográfica (P05)**, editável inline sem reiniciar produção) · `P06`/Bíblia Visual/referências/Flow/RunPod **NÃO autorizados** (aguardando **`APROVO P05. EXECUTE P06.`**).
- **Artefatos válidos a preservar:**
  - Código/testes P00 (`dd4c00e`), P01 (`0581f0f..5952656`), P02 (`00abc62` + `9a5febb`), P03 (`58f2718`), P04 (`c85b41b`) e **P05 (`f4375e6`)**.
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Artefatos P02–P05 fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\`:
    - `user-data\music\35fdfc27-ab8a-4029-9caa-d52b96ce1727\captions\music-pipeline-cache-v2.json` (cache `T09` Whisper)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\music-interpretation-ai.json` (interpretação P02 `xhigh`)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\03_Direcao\creative-concepts-ai.json` (conceitos P04 `cacheKey: fde0151fb0963debff9b2f35`)
    - **`workspace\insumos-musica\Seu Filho Vai Voltar\03_Direcao\coverage-map-ai.json`** (artefato versionado + proveniência + cache P05 `cacheKey: 078f2e9e0f05f13ab745bc8b`, `11 ms` warm hit)
    - **`evidence\p04-operational-validation.json`** (encerramento operacional P04 + `BUG-P04-10`/`BUG-P04-11`)
    - **`evidence\p05-codex-coverage-map.json`** (evidência oficial P05 completa com `13` performances, `22` reservas editoriais, `37` faixas, comparativo e contratos P06–P12)
    - `evidence\atlas-studio-pre-p05-sync.db.bak` (backup pré-sync SQLite P05)
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo) e Instalação Oficial 100% intocados.
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** `US$ 0,00` API paga / `0` créditos Flow / `US$ 0,00` RunPod / `US$ 0,00` Stock (`0` áudio bruto, `0` imagens/CharacterSheets e `0` pesquisa web enviados em P05).
- **Defeitos fechados em P04-fechamento e P05 (`f4375e6`):** `BUG-P04-10` (`approveConcept` supervisionado `step_by_step` não dispara mais `runArtDirection`), `CONF-P05-QUOTA-01` (`editor_ai` sem 100% ComfyUI forçado + barreira `deferred_to_editor` P08 + preservação `initial_batch`/manual), `BUG-P03-05` no planejamento (`evaluatePerformanceUnitWorkflowWindow` 4–24s / `8n+1` sem esticar duração editorial), `BUG-P05-01` (remoção de preset `buildCinematographicBlueprint` no storyboard quando há dossiê/mapa P05).
- **Pendências abertas (preservadas intactas para P06 e etapas futuras):**
  - `BUG-P04-11` (**P06**): inspeção visual real das pranchas oficiais `CharacterSheet`/`BandSheet` (`get_artist_references` / visão multimodal) ainda não executada em P04/P05 (somente texto); obrigatória em **P06**.
  - `BUG-P03-05` (**2ª guarda P09**): implementar a 2ª guarda obrigatória contra `< 4 s` / `> 24 s` no despacho real do ComfyUI + comprovar qualidade em GPU real em P09/P10 (`realRenderValidatedMaxSec: null`).
  - `REV-P03-01` (`SEV-P1`, **incertezas auditivas preservadas**): `8` slots com `needsHumanReview: true` + condicional `PERF-04`/`ED-06` mantidos abertos sem invenção de confirmação.
  - `BUG-UI-P01-02`, `BUG-P02-05` *(comparação empírica `medium` vs `xhigh`)*, `BLK-P01-CLAUDE-QUOTA`, `EXT-FLOW-TIMEOUT-01`, `INC-GPU-01` (`P09`/`P10`), autonomia do Editor (`P11`/`P12`).
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P05.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após aprovação do proprietário (`APROVO P05. EXECUTE P06.`): `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md, HANDOFF.md e etapas/P05.md. Execute P06 (Bíblia Visual e Referências) para "Seu Filho Vai Voltar" ("A Cadeira à Mesa") usando o Mapa de Cobertura P05 v1 como fonte de verdade e realizando inspeção visual real das pranchas CharacterSheet e BandSheet oficiais de Daniel de Jesus, sem iniciar gerações pagas sem autorização.`
- **NÃO EXECUTAR:** Não iniciar Bíblia Visual, `P06`, storyboard, referências, Flow ou RunPod sem `APROVO P05. EXECUTE P06.`; não regenerar os 3 conceitos nem reexecutar Whisper/P02/P05 sem necessidade comprovada; não acionar API paga; não fazer `git push` nem alterar o Beta Unificado ou os 2 arquivos RunPod pré-existentes.

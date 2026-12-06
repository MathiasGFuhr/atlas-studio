# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-06 (BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · P00 (`dd4c00e` + `750b45c`, aprovada) · P01 (`0581f0f..5952656`, aprovada) · P02 (`00abc62`, `98a3ad8`, `9a5febb`, `5ee7fc3`, aprovada) · **P03 (`58f2718` + `6bfd3be` + fechamento operacional P03)** · build fresco Dev carregado ao vivo na instância **`PID 9356`** sobre `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\user-data\atlas-studio.db` (**`31` intervalos preliminares persistidos nativamente no SQLite em `2,64 s` com cache hit duplo**).
- **Piloto / produção real / `runId`:** `pilot-2026-12-06` · **`Seu Filho Vai Voltar`** (`projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c`, `runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727`, `283,96 s`, **Daniel de Jesus**, **Codex `gpt-6.2-sol`**, `lipsyncCutDuration: { mode: 'intelligent' }` preservada intacta, `brollResolutionStrategy: 'editor_ai'`, `ltx-2.3-hq-a`, `step_by_step`) · checkpoint `music_analysis_completed`, `0` conceitos/referências/mídias.
- **Estado individual dos provedores IA (sem misturar validações):**
  - **Codex (`codex 0.166.0`, assinatura ChatGPT, `OPENAI_API_KEY` removido):** **`G1/T02 PASS E3 (10/10)`** em P01 + **interpretação musical real `E4` aprovada em P02** (`gpt-6.2-sol`, `23` seções, artefato original `xhigh` preservado byte a byte `SHA-256 55b506cf...67d15dc8`; `0` novas chamadas em P03).
  - **Claude (`claude 2.1.335`, Claude Pro):** **`G1/T02 PARCIAL`** — aguarda reset semanal às `02:00 (America/Sao_Paulo)`.
  - **Antigravity (`agy 1.5.25`):** estruturado/visão/áudio/vídeo local mantidos; **MCP isolado `BLOQUEADO FAIL-CLOSED`**.
- **Última etapa aprovada:** `P02` (`APROVO P02. EXECUTE P03.`).
- **Etapa atual / status / autorização:** **`P03 — Sincronização, Classificação Musical e Inteligência dos Cortes LipSync (Validação Operacional Final PASS 10/10)`** · status **`pronta_para_aprovacao`** · `P04`/`P05` **NÃO autorizados** (aguardando **`APROVO P03. EXECUTE P04.`**).
- **Artefatos válidos a preservar:**
  - Código/testes P00 (`dd4c00e`), P01 (`0581f0f..5952656`), P02 (`00abc62` + `9a5febb`) e **P03 (`58f2718`)**.
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Artefatos P02/P03 fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\`:
    - `user-data\music\35fdfc27-ab8a-4029-9caa-d52b96ce1727\captions\music-pipeline-cache-v2.json` (cache `T09` Whisper — `transcriptionMs: 0`)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\music-interpretation-ai.json` (interpretação Codex `gpt-6.2-sol` original `xhigh` `SHA-256 55b506cf...67d15dc8`)
    - `evidence\p03-temporal-audit.json` (`SHA-256 0B534A26...`, auditoria temporal real P03) e `evidence\p03-operational-validation.json` (`SHA-256 480E7ED6...`, validação operacional final 10/10 no `PID 9356`: `2,64 s`, `31` intervalos no SQLite, `0` Whisper, `0` Codex, `US$ 0,00`)
    - `evidence\p02-baseline-measurement.json`, `evidence\p02-codex-real-analysis.json` e `evidence\p02-operational-validation.json`
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo) e Instalação Oficial 100% intocados.
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** `US$ 0,00` API paga / `0` créditos Flow / `US$ 0,00` RunPod / `US$ 0,00` Stock (`0` chamadas externas novas na P03).
- **Defeitos fechados em P03 (`58f2718`):** `BUG-P03-01` (interlúdio `189,66–210,34 s` íntegro sem promoção indevida de DSP ambíguo nem contradição interna), `BUG-P03-02` (`11` classes + `3` blocos `spoken` dedicados), `BUG-UI-P02-01` (`~67 / 133,9 BPM · Ambíguo · Style 72 BPM`), `BUG-P03-03` (teto LTX-2.3 HQ-A `<= 24 s / 577 frames` com `8n+1`), `BUG-P03-04` (`"Nenhum"` recuperado nos 3 Refrões + fix DTW em `"E"`/`"Mas"`).
- **Pendências abertas (NÃO bloqueiam revisão P03; escopo de revisão humana / P05 / P09):**
  - `BUG-P03-05` (`SEV-P2`, **P05/P09**): intervalos musicais curtos `< 4 s` (`Trecho 6`: `2,32 s` e `Trecho 24`: `1,92 s`) exibiram `LTX 3 s` abaixo do piso `minSec = 4 s` do catálogo HQ-A; **não** esticar duração editorial — reservar à cobertura B-roll/Editor na P05 ou exigir `genDuration >= 3,0 s` (`>= 4 s / 97 frames`) via expansão exclusiva de handles / guarda fail-closed no despacho ComfyUI.
  - `REV-P03-01` (`SEV-P1`, **incertezas auditivas preservadas**): conferência auditiva dos `5` intervalos marcados `requiresReview: true` (especialmente `03:14.5–03:26.1` e coda `04:30.7–04:44.0`) + `3` pontos de legenda mantida aberta enquanto não confirmada pelo proprietário.
  - `CONF-P05-QUOTA-01` (`SEV-P1`, **prioridade obrigatória P05**): substituir `requestedComfyScenePercent: 100 / requestedBrollScenePercent: 0` (`AiStudioStoryboardService.ts:960-1008`) pelo Mapa de Cobertura Cinematográfica; os `31` intervalos P03 possuem `preliminaryPendingP05: true` e **não** determinam `31` vídeos.
  - `BUG-UI-P01-02`, `BUG-P02-05` *(comparação empírica `medium` vs `xhigh`)*, `BLK-P01-CLAUDE-QUOTA`, `EXT-FLOW-TIMEOUT-01`, `INC-GPU-01` (`P09`), `R06` (`P05`/`P08`).
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P03.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após revisão auditiva e aprovação do proprietário (`APROVO P03. EXECUTE P04.`): `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md, HANDOFF.md e etapas/P03.md. Execute P04 (Direção Criativa — 3 Conceitos) na produção b94c31c7-4644-45c9-9343-06e90cc27883 usando Codex gpt-6.2-sol, preservando a pausa explícita em concept_review e sem iniciar P05 ou gerações.`
- **NÃO EXECUTAR:** Não iniciar `P04`/`P05` sem `APROVO P03. EXECUTE P04.`; não reexecutar Whisper nem chamar Codex sem necessidade comprovada; não alterar `lipsyncCutDuration.mode = 'intelligent'` da produção piloto; não acionar API paga nem gerar mídia Flow/RunPod; não fazer `git push` nem alterar o Beta Unificado.

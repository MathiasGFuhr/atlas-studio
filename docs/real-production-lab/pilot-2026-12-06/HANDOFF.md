# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-06 (BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · P00 (`dd4c00e` + `750b45c`, aprovada) · P01 (`0581f0f..5952656`, aprovada) · P02: **`00abc62`** + **`98a3ad8`** + **`9a5febb`** (`BUG-P02-06`) + commit de encerramento operacional P02 · build fresco Dev (`dist` + `dist-electron`, `fresh: true`) · instância viva do piloto **`PID 16304`** rodando o build `9a5febb` sobre `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\user-data\atlas-studio.db`.
- **Piloto / produção real / `runId`:** `pilot-2026-12-06` · **`Seu Filho Vai Voltar`** (`projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c`, `runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727`, `283,96 s`, **Daniel de Jesus**, **Codex `gpt-6.2-sol`**) · SQLite em **`status: planning` / `last_checkpoint_step: music_analysis_completed`** (`36` versos + `20` cortes preliminares persistidos nativamente pela UI, `0` conceitos/referências/mídias).
- **Estado individual dos provedores IA (sem misturar validações):**
  - **Codex (`codex 0.166.0`, assinatura ChatGPT, `OPENAI_API_KEY` removido):** **`G1/T02 PASS E3 (10/10)`** em P01 + **interpretação musical real `E4` concluída e integrada no app vivo em P02** (`gpt-6.2-sol`, `36.341` chars válidos, 5 camadas epistêmicas, `23` seções, artefato original `xhigh` preservado intacto em [`01_Audio/music-interpretation-ai.json`](D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06/workspace/insumos-musica/Seu%20Filho%20Vai%20Voltar/01_Audio/music-interpretation-ai.json); novo padrão `medium` somente para `effort: null`, nunca reduzindo esforço explícito do usuário, pendente comparação real `medium` vs `xhigh`).
  - **Claude (`claude 2.1.335`, Claude Pro):** **`G1/T02 PARCIAL`** — aguarda reset semanal às `02:00 (America/Sao_Paulo)`.
  - **Antigravity (`agy 1.5.25`):** estruturado/visão/áudio/vídeo local mantidos; **MCP isolado `BLOQUEADO FAIL-CLOSED`**.
- **Última etapa aprovada:** `P01` (`APROVO P01. EXECUTE P02.`).
- **Etapa atual / status / autorização:** **`P02 — Análise Musical Real, Qualidade e Desempenho (Validação Operacional Final PASS)`** · status **`pronta_para_aprovacao`** · `P03`/`P04` **NÃO autorizados** (aguardando **`APROVO P02. EXECUTE P03`**).
- **Artefatos válidos a preservar:**
  - Código/testes P00 (`dd4c00e`), P01 (`0581f0f..5952656`) e **P02 (`00abc62` + `9a5febb`)**.
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Artefatos P02 persistidos e validados fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\`:
    - `user-data\music\35fdfc27-ab8a-4029-9caa-d52b96ce1727\captions\music-pipeline-cache-v2.json` (cache `T09` Whisper validado ao vivo — `transcriptionMs: 0`)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\music-interpretation-ai.json` (interpretação real Codex `gpt-6.2-sol` original `xhigh` preservada intacta)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\music-analysis-35fdfc27-ab8a-4029-9caa-d52b96ce1727.json` (gravado nativamente pelo `PID 16304` com `pipelineCacheHit: true` + `interpCacheHit: true`)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\cuts-plan-preview.json` (prévia provisória de 20 cortes — NÃO equivalem a 20 gerações de vídeo)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\02_Legendas\` (`whisper-raw.json`, `subtitles-aligned.json`, `subtitles.srt`)
    - `evidence\p02-baseline-measurement.json`, `evidence\p02-codex-real-analysis.json` e `evidence\p02-operational-validation.json`
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo) e Instalação Oficial 100% intocados.
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** `US$ 0,00` API paga / `0` créditos Flow / `US$ 0,00` RunPod / `US$ 0,00` Stock (`1` análise real Codex `gpt-6.2-sol` na assinatura ChatGPT autorizada em P02; `0` novas chamadas na validação operacional).
- **Defeitos fechados em P02:** `BUG-UI-P01-01`, `BUG-P02-01`, `BUG-P02-02`, `BUG-P02-03`, `BUG-P02-04`, `BUG-P02-05` *(comparação empírica `medium` vs `xhigh` pendente)*, `BUG-P02-06` *(comprovado ao vivo no `PID 16304`)*.
- **Defeitos/pendências abertos (NÃO invalidam P02; escopo de P03/P05/P09):**
  - `BUG-P03-01` (`SEV-P1`, **P03**): divergência entre Codex (`03:09.7–03:30.3` interlúdio instrumental) e `cutPlanner` (`Trecho 14` instrumental, `Trecho 15` `canto` vindo de região DSP `VOCALIZATION` com `ambiguous: true`, `Trecho 16` `canto` com contradição interna `reason: "Trecho sem canto"`). **Investigar com análise e escuta real do áudio em P03 sem assumir automaticamente nem Codex nem planejador.**
  - `BUG-P03-02` (`SEV-P1`, **P03 / P05**): distinguir explicitamente `fala`, `canto`, `instrumental`, `pausa` e `vocalização` (ex.: `03:39.4–03:49.8` fundida em `Trecho 17` como `canto`).
  - `BUG-UI-P02-01` (`SEV-P2`, **P03 / UI**): representar honestamente na interface principal a ambiguidade de BPM (`133,9` / `~67` / `72`).
  - `REV-P03-01` (`SEV-P1`, **P03**): revisão auditiva e temporal real dos `36` versos (`QC 100/100` automático não a substitui).
  - `CONF-P05-QUOTA-01` (`SEV-P1`, **prioridade obrigatória P05**): eliminar obrigatoriedade de `100%` ComfyUI (`AiStudioStoryboardService.ts:960-1008`); os `20` cortes preliminares não equivalem a `20` gerações de vídeo.
  - `BUG-UI-P01-02`, `BLK-P01-CLAUDE-QUOTA`, `EXT-FLOW-TIMEOUT-01`, `INC-GPU-01` (`P09`), `R06` (`P05`/`P08`).
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P02.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após aprovação do proprietário (`APROVO P02. EXECUTE P03`): `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md, HANDOFF.md e etapas/P02.md. Execute P03 (Legenda, Sincronismo e Cortes LipSync) na produção b94c31c7-4644-45c9-9343-06e90cc27883 reutilizando os artefatos/caches P02 sem iniciar P04.`
- **NÃO EXECUTAR:** Não iniciar `P03`/`P04` sem `APROVO P02. EXECUTE P03`; não chamar o Codex com `forceRefresh: true` desnecessariamente (reaproveitar `music-interpretation-ai.json` já validado); não acionar API paga nem gerar mídia Flow/RunPod; não fazer `git push` nem alterar o Beta Unificado.

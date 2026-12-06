# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-06 (BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · P00 (`dd4c00e` + `750b45c`, aprovada) · P01 (`0581f0f..5952656`, aprovada) · P02 código/testes: **`00abc62`** + commit documental P02 · build fresco Dev (`dist` + `dist-electron`, `fresh: true`) · workspace piloto isolado fora do Git: `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\` (`user-data\atlas-studio.db` + `workspace\insumos-musica\Seu Filho Vai Voltar\`).
- **Piloto / produção real / `runId`:** `pilot-2026-12-06` · **`Seu Filho Vai Voltar`** (`projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c`, `runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727`, `283,96 s`, **Daniel de Jesus**, **Codex `gpt-6.2-sol`**).
- **Estado individual dos provedores IA (sem misturar validações):**
  - **Codex (`codex 0.166.0`, assinatura ChatGPT, `OPENAI_API_KEY` removido):** **`G1/T02 PASS E3 (10/10)`** em P01 + **interpretação musical real `E4` concluída em P02** (`gpt-6.2-sol`, `36.341` chars válidos, 5 camadas epistêmicas, `23` seções, `0` áudio bruto enviado — [`01_Audio/music-interpretation-ai.json`](D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06/workspace/insumos-musica/Seu%20Filho%20Vai%20Voltar/01_Audio/music-interpretation-ai.json)).
  - **Claude (`claude 2.1.335`, Claude Pro):** **`G1/T02 PARCIAL`** — aguarda reset semanal às `02:00 (America/Sao_Paulo)`.
  - **Antigravity (`agy 1.5.25`):** estruturado/visão/áudio/vídeo local mantidos; **MCP isolado `BLOQUEADO FAIL-CLOSED`**.
- **Última etapa aprovada:** `P01` (`APROVO P01. EXECUTE P02.`).
- **Etapa atual / status / autorização:** **`P02 — Análise Musical Real, Qualidade e Desempenho`** · status **`pronta_para_aprovacao`** · `P03`/`P04` **NÃO autorizados** (aguardando **`APROVO P02. EXECUTE P03`**).
- **Artefatos válidos a preservar:**
  - Código/testes P00 (`dd4c00e`), P01 (`0581f0f..5952656`) e **P02 (`00abc62`)**.
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Artefatos P02 já persistidos e cacheados fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\`:
    - `user-data\music\35fdfc27-ab8a-4029-9caa-d52b96ce1727\captions\music-pipeline-cache-v2.json` (cache `T09` Whisper — `0 ms` re-transcrição)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\music-interpretation-ai.json` (interpretação real Codex `gpt-6.2-sol` — `1 ms` em cache)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\music-analysis-35fdfc27-ab8a-4029-9caa-d52b96ce1727.json`
    - `workspace\insumos-musica\Seu Filho Vai Voltar\01_Audio\cuts-plan-preview.json` (prévia provisória de 20 cortes, pendente P03)
    - `workspace\insumos-musica\Seu Filho Vai Voltar\02_Legendas\` (`whisper-raw.json`, `subtitles-aligned.json`, `subtitles.srt`)
    - `evidence\p02-baseline-measurement.json` e `evidence\p02-codex-real-analysis.json`
  - **Nota sobre SQLite e `PID 6888`:** a janela aberta do proprietário (`PID 6888`, iniciada pré-P02) foi preservada sem escrita direta sob o lock do SQLite. Ao reabrir o atalho `Atlas Studio — DEV PILOTO` no novo build `fresh: true`, clicar em **"Analisar música"** sincroniza o SQLite nativamente em **~3–5 s** usando ambos os caches validados (sem re-transcrever nem chamar o Codex novamente).
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo) e Instalação Oficial 100% intocados.
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** `US$ 0,00` API paga / `0` créditos Flow / `US$ 0,00` RunPod / `US$ 0,00` Stock (`1` análise real Codex `gpt-6.2-sol` na assinatura ChatGPT autorizada em P02).
- **Defeitos fechados em P02:** `BUG-UI-P01-01` (40% falso em `draft`), `BUG-P02-01` (`7` falsos `BASS_SOLO`), `BUG-P02-02` (análise musical agora invoca a IA escolhida), `BUG-P02-03` (schema estrito Codex em `MusicIntelligenceOrchestrator`), `BUG-P02-04` (cache `T09` + retry em lote), `BUG-P02-05` (`effort: 'medium'` padrão no Codex para evitar `xhigh` de 4+ min).
- **Defeitos/pendências ainda abertos:**
  - `CONF-P05-QUOTA-01` (`SEV-P1`, **P05**): `AiStudioStoryboardService.ts:960-1008` ainda aplica `requestedComfyScenePercent: 100` / `requestedBrollScenePercent: 0` ignorando `brollResolutionStrategy === 'editor_ai'`.
  - `BUG-UI-P01-02` (`SEV-P2`): rótulo legado `"Beta Unificado · Piloto"` em `StudioHubView.tsx:1275` e `"Perfil Beta Isolado"` em `AiStudioProjectHub.tsx:190`.
  - `BLK-P01-CLAUDE-QUOTA` (`G1`/`T02` Claude): cota semanal Claude Pro reseta às `02:00 BRT`.
  - `EXT-FLOW-TIMEOUT-01` (coordenação paralela): frente separada de timeouts do Google Flow; sincronizar antes de P08.
  - `INC-GPU-01` (`SEV-P1`, `R04`): correção/teste local em `P09`, prova A+B paga somente em `P10` se autorizada.
  - `R06` (`PARCIAL`): implementação completa do Mapa de Cobertura entra em `P05`/`P08`.
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P02.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após aprovação do proprietário (`APROVO P02. EXECUTE P03`): `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md, HANDOFF.md e etapas/P02.md. Execute P03 (Legenda, Sincronismo e Cortes LipSync) na produção b94c31c7-4644-45c9-9343-06e90cc27883 reutilizando os artefatos/caches P02 sem iniciar P04.`
- **NÃO EXECUTAR:** Não iniciar `P03`/`P04` sem `APROVO P02. EXECUTE P03`; não chamar o Codex com `forceRefresh: true` desnecessariamente (reaproveitar `music-interpretation-ai.json` já validado); não acionar API paga nem gerar mídia Flow/RunPod; não fazer `git push` nem alterar o Beta Unificado.

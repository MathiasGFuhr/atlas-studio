# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-06 (BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · commits P01: `0581f0f` (base P01) → `ef87bbd` (dossiê P01) → `ef2a11b` (complementação P01: roteamento 11 etapas, canário Codex MCP 10/10, cortes LipSync, criação em `draft`, auditoria filtrada do Broker) + commit documental P01 final · build fresco Dev (`dist` + `dist-electron`, `fresh: true`, smoke `boot-check.mjs` porta `19492` `usableMs = 5.561 ms`, `errors = []`) · workspace piloto isolado fora do Git: `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\` (`user-data` + `workspace` + launcher `launch-atlas-dev-pilot.ps1`).
- **Piloto / música / `runId` / revisão atual:** `pilot-2026-12-06` · preferências iniciais do piloto preservadas (`Daniel de Jesus`, `Show ao vivo/DVD com plateia`, `Claude Opus`, `LipSync Inteligente — IA decide`, `LTX-2.3 HQ-A`, `B-rolls no Editor com IA`) sem fixá-las no sistema nem substituir Claude por Codex · aguardando o proprietário criar pessoalmente a produção piloto na janela isolada do Atlas Dev (sem iniciar P02 automaticamente) · `runId: pendente criação manual pela interface`.
- **Estado individual dos provedores IA (sem misturar validações):**
  - **Codex (`codex 0.166.0`, assinatura ChatGPT, `OPENAI_API_KEY` removido):** **`G1/T02 PASS E3 (10/10 critérios)`** — `gpt-6.2-sol`, `--ignore-user-config`, `--sandbox read-only`, `28` tools somente leitura (`0` pagas), `discover_tools` + `list_artists` executados no Broker retornando o nonce `ATLAS_CANARY_CODEX_P01_1A75CD59` na resposta final, `16` registros auditados, `0` vazamentos ([`p01-codex-mcp-canary.json`](D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06/evidence/p01-codex-mcp-canary.json)).
  - **Claude (`claude 2.1.335`, assinatura Claude Pro, `stripAnthropicApiKey=true`):** **`G1/T02 PARCIAL`** — CLI invocado pelo Atlas com `--model opus --effort low --mcp-config --strict-mcp-config`, zero fallback e temp limpo, recusado pela cota semanal (`You've hit your weekly limit · resets 2am (America/Sao_Paulo)`). Reexecutar `p01ClaudeMcpCanary.test.ts` após `02:00 BRT`.
  - **Antigravity (`agy 1.5.25`):** estruturado/visão/áudio/vídeo local mantidos; **MCP isolado `BLOQUEADO FAIL-CLOSED`** (`ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED`).
- **Última etapa aprovada:** `P00` (preparação, correções de segurança e evidências locais).
- **Etapa atual / status / autorização:** `P01 — Complementação e validação final` · status **`aguardando_criacao_ui_e_revisao`** · `P02` **NÃO autorizado**.
- **Artefatos válidos a preservar:**
  - Código/testes P00 (`dd4c00e`) + P01 (`0581f0f` + `ef2a11b`).
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Launcher isolado do piloto: `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\launch-atlas-dev-pilot.ps1`.
  - Evidências fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\` (`p00-*`, `p01-claude-mcp-canary.json`, `p01-codex-mcp-canary.json`, `p01-smoke-boot.png`, `p01-ui-wizard-step1..4.png`, `p01-ui-wizard-step3-models.png`).
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo), FlowPilot (`PID 3388`, `:47820`, `0.1.5`) e Instalação Oficial 100% intocados.
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`. Beta operacional intocado.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** Autorizado `US$ 0,00 / 0 créditos` (+ canários sintéticos Claude/Codex em assinaturas existentes sem API paga) · gasto confirmado `US$ 0,00 / 0 créditos` · reservas `US$ 0,00` · restante `US$ 0,00` (zero dados reais da música enviados).
- **Defeitos em aberto, coordenação e bloqueios:**
  - `BLK-P01-CLAUDE-QUOTA` (`G1`/`T02` Claude): cota semanal do Claude Pro reseta às `02:00 (America/Sao_Paulo)`.
  - `EXT-FLOW-TIMEOUT-01` (coordenação paralela): solicitação prioritária separada para corrigir timeouts de geração do Google Flow em andamento no mesmo checkout — não duplicar nem conflitar com arquivos de timeout do Flow; sincronizar antes de P08.
  - `INC-GPU-01` (`SEV-P1`, `R04`): forense P00 pronta; causa raiz final/fix em `P09`, prova A+B paga somente em `P10` se autorizada.
  - `R06` (`PARCIAL`): apenas estratégia `editor_ai` vs `initial_batch` persistida em P01; mapa de cobertura e nova barreira entram em `P05`/`P08`.
  - Criação manual da produção piloto na interface nativa do Atlas Dev isolado + validação pós-criação (`runId`, insumos, persistência, reabertura, isolamento).
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P01.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Quando o proprietário concluir a criação da produção no Atlas Dev isolado (ou em troca de agente): `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md e HANDOFF.md. Valide a produção criada em P01 sem iniciar P02.`
- **NÃO EXECUTAR:** Não iniciar `P02` sem validação pós-criação e `APROVO P01. EXECUTE P02`; não substituir Claude por Codex nas configurações do piloto; não acionar API paga nem gerar mídia Flow/RunPod; não editar lógica de timeout do Flow (`EXT-FLOW-TIMEOUT-01`) sem coordenação; não fazer `git push` nem alterar o Beta Unificado.

# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-06 (BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · commit de código P01 `0581f0f` (sobre `750b45c` dossiê P00 / `dd4c00e` segurança P00 / `344040c`) + commit documental P01 · build fresco Dev (`dist` + `dist-electron`, `fresh: true`, smoke `boot-check.mjs` porta `19491` `usableMs = 7.583 ms`, `errors = []`) · workspace piloto isolado fora do Git: `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\` (perfil/SQLite isolados, separado de `D:\Projetos\AtlasStudio-Piloto\user-data` e de `%APPDATA%\Atlas Studio`).
- **Piloto / música / `runId` / revisão atual:** `pilot-2026-12-06` · preferências iniciais do piloto registradas (`Daniel de Jesus`, `Show ao vivo/DVD com plateia`, `Claude Opus`, `LipSync Inteligente — IA decide`, `LTX-2.3 HQ-A`, `B-rolls no Editor com IA`) sem fixá-las no sistema · música real ainda a ser fornecida/selecionada pelo proprietário na interface nativa **Nova Produção** antes de P02 · `runId: pendente criação com arquivos reais da música` · revisão código `0581f0f`.
- **IA selecionada / modelo / capacidades comprovadas:** preferência inicial do piloto: **Claude Opus** via assinatura autenticada (`claude 2.1.335`, `claude_cli`, `subscriptionType: 'pro'`). Roteador multi-provedor `AiStudioStructuredAiRouter` implementado e testado (`70/70` testes) suportando **Claude**, **Codex** e **Antigravity** por produção, com fail-closed absoluto (zero fallback silencioso). Transporte MCP servidor (`--stdio` ↔ Broker IPC) comprovado em `E3` (P00) e invocação real do `claude 2.1.335` com `--model opus --effort low --mcp-config --strict-mcp-config` comprovada em `E3` (P01), porém recusada pela cota semanal da assinatura (`You've hit your weekly limit · resets 2am (America/Sao_Paulo)`). **`G1` e `T02` permanecem `PARCIAL`**.
- **Última etapa aprovada:** `P00` (preparação, correções de segurança e evidências locais; `G1`/`T02` preservados como parciais).
- **Etapa atual / status / autorização:** `P01 — Criação da produção, escolha real da IA, modelos, cortes LipSync e canário Claude + MCP` · status **`aguardando_revisao`** · autorizado apenas `APROVO P00. EXECUTE P01` (sem gastos pagos Flow/RunPod/API).
- **Artefatos válidos a preservar:**
  - Código/testes de segurança P00 (`dd4c00e`) + código/testes/UI de P01 (`0581f0f`: `productionDirectorConfig.ts`, `AiStudioStructuredAiRouter.ts`, `ClaudeService.ts`, `CodexService.ts`, `StudioCreationWizardModal.tsx`, `StudioWorkspaceShell.tsx`, `StudioOverviewModule.tsx`, `p01ProductionDirectorAndCuts.test.ts`, `p01ClaudeMcpCanary.test.ts`).
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Evidências fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\` (`p00-*`, `p01-claude-mcp-canary.json`, `p01-smoke-boot.png`, `p01-ui-wizard-step1..4.png`, `p01-ui-wizard-step3-models.png`).
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo), FlowPilot (`PID 3388`, `:47820`, `0.1.5`, `hookVersion: "6.8.0"`) e suas produções ativas intocados.
  - Pasta `%TEMP%\atlas-editor-mcp-sessions\` limpa (`OBS-TEMP-01` encerrado, `0` arquivos).
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`. Beta operacional intocado.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** Autorizado `US$ 0,00 / 0 créditos` (+ canário sintético na assinatura Claude Pro CLI sem API paga) · gasto confirmado `US$ 0,00 / 0 créditos` · reservas `US$ 0,00` · restante `US$ 0,00` (zero dados reais da música enviados).
- **Defeitos em aberto e bloqueios:**
  - `BLK-P01-CLAUDE-QUOTA` (`G1` / `T02` parciais): cota semanal da assinatura Claude Pro atingida (`resets 2am America/Sao_Paulo`). Reexecutar `ATLAS_RUN_P01_CLAUDE_CANARY=1` em `p01ClaudeMcpCanary.test.ts` após `02:00 BRT`, ou mediante autorização expressa para canário no Codex CLI (`codex 0.166.0`).
  - `INC-GPU-01` (`SEV-P1`, `R04`): forense P00 pronta; causa raiz final/fix em `P09`, prova A+B paga somente em `P10` se autorizada.
  - Insumos reais da música piloto pendentes do proprietário (áudio master, letra oficial, `Style`) via interface nativa **Nova Produção** para iniciar `P02`.
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P01.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após aprovação do proprietário (`APROVO P01. EXECUTE P02`), ou em troca de agente: `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md e HANDOFF.md. Não refaça as etapas aprovadas.`
- **NÃO EXECUTAR:** Não iniciar `P02` sem `APROVO P01. EXECUTE P02` e sem os arquivos reais da música fornecidos pelo proprietário; não acionar API paga da Anthropic nem trocar silenciosamente de IA; não gerar mídia paga (Flow/RunPod); não fazer `git push` e não promover para o Beta Unificado sem gate separado (`G9`/`P14`).

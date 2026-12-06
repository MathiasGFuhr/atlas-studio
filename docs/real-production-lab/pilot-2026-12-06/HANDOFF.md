# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-06 (BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · commits P01: `0581f0f` → `ef87bbd` → `ef2a11b` → `c39bbb6` → `a386efb` (auto-start preservado fora do piloto) → `3b54f20` (identificação visual `ATLAS STUDIO — DEV | PILOTO` + importação controlada de Daniel de Jesus) + commit documental P01 · build fresco Dev (`dist` + `dist-electron`, `fresh: true`) · workspace piloto isolado fora do Git: `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\` (`user-data\atlas-studio.db` com Daniel de Jesus importado e `0` produções + `workspace` + launchers `launch-atlas-dev-pilot.ps1` / `Abrir-Atlas-Dev-Piloto.cmd` / `.vbs`).
- **Piloto / produção real / `runId`:** `pilot-2026-12-06` · **`Seu Filho Vai Voltar`** (`projectId: 6f1b8af8-99a1-4232-8770-0601dd96bd5c`, `runId: b94c31c7-4644-45c9-9343-06e90cc27883`, `trackId: 35fdfc27-ab8a-4029-9caa-d52b96ce1727`, `283,96 s`) criada na interface nativa do **`ATLAS STUDIO — DEV | PILOTO`** (`PID 6888`, atalho permanente `C:\Users\Mathias e Josi\Desktop\Atlas Studio — DEV PILOTO.lnk`) em **`draft` (`step_by_step`)**, com **Daniel de Jesus** (5 integrantes, `27/27` mídias isoladas), **Codex `gpt-6.2-sol`** como IA principal e de edição, **Show ao vivo com plateia** (`live_big_stage` + `hybrid`), **LipSync Inteligente**, **LTX-2.3 HQ-A** (`autoTemporaryPod: false`), **Nano Banana Pro**, **B-rolls no Editor com IA (`editor_ai`)** e **Modo 4 (`full_creative_director`)** · **15/15 critérios pós-criação PASS** ([`p01-real-production-validation.json`](D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06/evidence/p01-real-production-validation.json)).
- **Estado individual dos provedores IA (sem misturar validações):**
  - **Codex (`codex 0.166.0`, assinatura ChatGPT, `OPENAI_API_KEY` removido):** **`G1/T02 PASS E3 (10/10 critérios)`** — `gpt-6.2-sol`, `--ignore-user-config`, `--sandbox read-only`, `28` tools somente leitura (`0` pagas), `discover_tools` + `list_artists` executados no Broker retornando o nonce `ATLAS_CANARY_CODEX_P01_1A75CD59` na resposta final, `16` registros auditados, `0` vazamentos ([`p01-codex-mcp-canary.json`](D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06/evidence/p01-codex-mcp-canary.json)).
  - **Claude (`claude 2.1.335`, assinatura Claude Pro, `stripAnthropicApiKey=true`):** **`G1/T02 PARCIAL`** — CLI invocado pelo Atlas com `--model opus --effort low --mcp-config --strict-mcp-config`, zero fallback e temp limpo, recusado pela cota semanal (`You've hit your weekly limit · resets 2am (America/Sao_Paulo)`). Reexecutar `p01ClaudeMcpCanary.test.ts` após `02:00 BRT`.
  - **Antigravity (`agy 1.5.25`):** estruturado/visão/áudio/vídeo local mantidos; **MCP isolado `BLOQUEADO FAIL-CLOSED`** (`ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED`).
- **Última etapa aprovada:** `P00` (preparação, correções de segurança e evidências locais).
- **Etapa atual / status / autorização:** `P01 — Validação Pós-Criação Concluída (15/15 PASS)` · status **`pronta_para_aprovacao`** · `P02` **NÃO autorizado** (aguardando `APROVO P01. EXECUTE P02`).
- **Artefatos válidos a preservar:**
  - Código/testes P00 (`dd4c00e`) + P01 (`0581f0f` + `ef2a11b` + `a386efb` + `3b54f20`).
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Launchers isolados do piloto (com `ATLAS_PILOT_ENVIRONMENT=dev_pilot` e guarda de instância única): `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\launch-atlas-dev-pilot.ps1`, `Abrir-Atlas-Dev-Piloto.cmd`, `Abrir-Atlas-Dev-Piloto.vbs`.
  - Evidências fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\` (`p00-*`, `p01-claude-mcp-canary.json`, `p01-codex-mcp-canary.json`, `p01-daniel-artist-import.json`, `p01-dev-pilot-electron-real.png`, `p01-real-production-validation.json`, `p01-smoke-boot.png`, `p01-ui-wizard-step1..4.png`, `p01-ui-wizard-step3-models.png`).
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, limpo), FlowPilot (`PID 3388`, `:47820`, `0.1.5`) e Instalação Oficial 100% intocados.
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`. Beta operacional intocado.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** Autorizado `US$ 0,00 / 0 créditos` (+ canários sintéticos Claude/Codex em assinaturas existentes sem API paga) · gasto confirmado `US$ 0,00 / 0 créditos` · reservas `US$ 0,00` · restante `US$ 0,00` (zero dados reais da música enviados).
- **Defeitos em aberto, coordenação e bloqueios:**
  - `BLK-P01-CLAUDE-QUOTA` (`G1`/`T02` Claude): cota semanal do Claude Pro reseta às `02:00 (America/Sao_Paulo)`.
  - `EXT-FLOW-TIMEOUT-01` (coordenação paralela): solicitação prioritária separada para corrigir timeouts de geração do Google Flow em andamento no mesmo checkout — não duplicar nem conflitar com arquivos de timeout do Flow; sincronizar antes de P08.
  - `INC-GPU-01` (`SEV-P1`, `R04`): forense P00 pronta; causa raiz final/fix em `P09`, prova A+B paga somente em `P10` se autorizada.
  - `R06` (`PARCIAL`): apenas estratégia `editor_ai` vs `initial_batch` persistida em P01; mapa de cobertura e nova barreira entram em `P05`/`P08`.
  - `BUG-UI-P01-01` (`SEV-P2`): `studioDomain.ts:1714` exibe `40%` na barra "Análise musical" em rascunho apenas por ter áudio importado.
  - `BUG-UI-P01-02` (`SEV-P2`): `StudioHubView.tsx:1275` exibe `"Beta Unificado · Piloto"` (e `AiStudioProjectHub.tsx:190` `"Perfil Beta Isolado"`) em vez de `DEV | PILOTO`.
  - Aguardando `APROVO P01. EXECUTE P02` pelo proprietário.
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P01.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após aprovação do proprietário (`APROVO P01. EXECUTE P02`): `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md e HANDOFF.md. Execute P02 (Análise Musical) na produção b94c31c7-4644-45c9-9343-06e90cc27883 sem iniciar P03/P04 automaticamente.`
- **NÃO EXECUTAR:** Não iniciar `P02` sem validação pós-criação e `APROVO P01. EXECUTE P02`; não substituir Claude por Codex nas configurações do piloto; não acionar API paga nem gerar mídia Flow/RunPod; não editar lógica de timeout do Flow (`EXT-FLOW-TIMEOUT-01`) sem coordenação; não fazer `git push` nem alterar o Beta Unificado.

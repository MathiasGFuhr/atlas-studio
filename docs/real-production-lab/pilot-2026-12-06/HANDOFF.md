# RETOMADA — Atlas Real Production Lab

- **Última atualização:** 2026-12-06 (BRT)
- **Branch / HEAD / build / perfil / banco isolado:** `codex/desenvolvimento-local` em `D:\Projetos\AtlasStudio-dev` · commit de código P00 `dd4c00e` (sobre `344040c` / `bae67f0`) + commit documental P00 · build fresco Dev (`dist` + `dist-electron`, `fresh: true`, smoke `boot-check.mjs` `usableMs = 17.432 ms`, `errors = []`) · workspace piloto isolado fora do Git: `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\` (perfil/SQLite isolados, separado de `D:\Projetos\AtlasStudio-Piloto\user-data` e de `%APPDATA%\Atlas Studio`).
- **Piloto / música / `runId` / revisão atual:** `pilot-2026-12-06` · música ainda não fornecida pelo proprietário (definir no P01) · `runId: pendente` · revisão base `bae67f0` → `344040c` (commit paralelo de banda/palco) → `dd4c00e` (segurança P00/G1).
- **IA selecionada / modelo / capacidades comprovadas:** ainda não escolhida pelo proprietário para produção. CLIs inventariados no host: `claude 2.1.335` (Pro logado, MCP via `--mcp-config --strict-mcp-config`), `codex 0.166.0` (sandbox `read-only` + `env_vars` MCP verificados via `codex mcp get --json`), `agy 1.5.25` (estruturado OK; anexo MCP efêmero sem mutação global **não suportado** e bloqueado fail-closed em P00). Transporte MCP servidor (`--stdio` ↔ Broker IPC) comprovado em `E3`.
- **Última etapa aprovada:** nenhuma (aguardando aprovação do proprietário para `P00`).
- **Etapa atual / status / autorização:** `P00 — Pré-voo, incidentes e segurança` · status `aguardando_revisao` · autorizado apenas `INICIAR P00` (local, zero despesa externa).
- **Artefatos válidos a preservar:**
  - Código/testes de segurança P00 (`src/main/services/security/networkAndPathGuards.ts`, `p00SecurityAndMcpGate.test.ts` e hardening em Broker/MCP/CLIs/Stock/Motion/Neural/Sandbox).
  - Dois arquivos RunPod pré-existentes no working tree de Dev (NÃO commitar nem descartar; auditar em P09): `src/main/services/aiStudio/ComfyLipsyncExecutionService.ts` e `src/main/services/aiStudio/runpodIntelligentGpuSelection.test.ts`.
  - Evidências fora do Git em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\`.
  - Beta Unificado (`D:\Projetos\AtlasStudio-wt-unified`, `1fcdd63`, `PID 1396`), FlowPilot (`PID 3388`, `:47820`) e suas produções ativas (*Deus Não Lembra Mais*, *O Céu Já Cantava*, *Rio de Graça*).
- **Jobs em andamento ou incertos:** Zero jobs do piloto `pilot-2026-12-06`. No Beta operacional (intocado, apenas observado): 3 produções ativas (*Deus Não Lembra Mais* com Pod RunPod `3f7rweg3dorgn5` saudável, *O Céu Já Cantava*, nova *Rio de Graça*) + 12 entradas históricas `uncertain_needs_reconciliation` de execuções anteriores do Beta.
- **Orçamento autorizado / gasto confirmado / reservas / restante verificável:** Autorizado `US$ 0,00 / 0 créditos` · gasto confirmado `US$ 0,00 / 0 créditos` · reservas `US$ 0,00` · restante `US$ 0,00` (preencher `06_AUTORIZACOES.md` antes de qualquer uso externo).
- **Defeitos em aberto e bloqueios:**
  - `INC-GPU-01` (`SEV-P1`, `R04`): forense P00 pronta; causa raiz final/fix em `P09`, prova A+B paga somente em `P10` se autorizada.
  - `T02` parte 2 (`G1`): canário externo do CLI escolhido pendente seleção de IA e autorização em `06_AUTORIZACOES.md` (executar em `P01`).
  - `OBS-TEMP-01` (`SEV-P2`): 2 arquivos antigos de 04/12 e 05/12 em `%TEMP%\atlas-editor-mcp-sessions\` aguardam decisão de limpeza do proprietário.
  - Insumos de P01 pendentes (áudio master novo, letra, `Style`, artista, formato, IA escolhida e preferências de cortes).
- **Arquivos/documentos que o próximo agente deve ler:**
  1. `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md`
  2. `docs/real-production-lab/pilot-2026-12-06/01_ESTADO_ATUAL.md`
  3. `docs/real-production-lab/pilot-2026-12-06/HANDOFF.md`
  4. `docs/real-production-lab/pilot-2026-12-06/etapas/P00.md`
  5. `docs/real-production-lab/pilot-2026-12-06/06_AUTORIZACOES.md`
- **Comando de retomada recomendado:** Após aprovação do proprietário (`APROVO P00. EXECUTE P01`), ou em troca de agente: `RETOMAR PILOTO. Leia 01_ESTADO_ATUAL.md e HANDOFF.md. Não refaça as etapas aprovadas.`
- **NÃO EXECUTAR:** Não iniciar `P01` sem `APROVO P00. EXECUTE P01`; não gerar mídia paga (Flow/RunPod), não enviar dados a terceiros sem preencher `06_AUTORIZACOES.md`, não fazer `git push` e não promover para o Beta Unificado sem gate separado (`G9`/`P14`).

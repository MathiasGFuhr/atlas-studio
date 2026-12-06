# 04 — Registro de Decisões Técnicas e Pendências Humanas

## 1. Plano de Isolamento do Piloto (`T01`, `R12`)

Para operar o piloto em Dev sem nenhuma interferência no Beta Unificado (`PID 1396`), no FlowPilot operacional (`PID 3388`, porta `:47820`), no FlowBridge (`:47821`) ou na instalação oficial (`%APPDATA%\Atlas Studio`):

| Recurso | Ambiente Operacional (Beta — INTOCADO) | Ambiente Oficial (INTOCADO) | Ambiente Piloto Dev (`pilot-2026-12-06`) |
| :--- | :--- | :--- | :--- |
| **Repositório / Branch** | `D:\Projetos\AtlasStudio-wt-unified` (`integ/beta-unified`, `1fcdd63`) | Instalador empacotado | `D:\Projetos\AtlasStudio-dev` (`codex/desenvolvimento-local`) |
| **User Data / SQLite** | `D:\Projetos\AtlasStudio-Piloto\user-data\atlas-studio.db` (`v75`) | `C:\Users\Mathias e Josi\AppData\Roaming\Atlas Studio\atlas-studio.db` (275,5 MB) | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\user-data\atlas-studio.db` |
| **Workspace / Mídias** | `D:\Projetos\AtlasStudio-Piloto\...` | Padrão do usuário | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\workspace\` |
| **Evidências volumosas** | — | — | `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\` (fora do Git) |
| **Broker Central IPC** | Named pipe próprio do PID `1396` | — | Named pipe exclusivo por PID/teste; desativado em smoke (`ATLAS_DISABLE_INPROCESS_BROKER=1`) |
| **FlowPilot / FlowBridge** | `:47820` / `:47821` (ativos, saudáveis) | — | Bloqueado em P00 (`ATLAS_ISOLATED_TEST_INSTANCE=1`, `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, `VITEST=true` em smokes) |
| **Porta CDP Smoke** | — | — | Porta livre dedicada (ex.: `19489`), encerrada ao fim do smoke |

---

## 2. Decisões técnicas registradas em P00

| ID | Data | Decisão | Justificativa e impacto |
| :--- | :--- | :--- | :--- |
| **DEC-P00-01** | 2026-12-06 | Persistir `docs/ATLAS_PROTOCOLO_MESTRE_PRODUCAO_REAL.md` literalmente em Dev | O arquivo referenciado na seção 1.1 estava ausente no checkout `bae67f0`. Persistir o texto integral garante retomada sem perda por qualquer agente. |
| **DEC-P00-02** | 2026-12-06 | Preservar intocados os 2 arquivos RunPod já modificados antes do P00 (`ComfyLipsyncExecutionService.ts` e `runpodIntelligentGpuSelection.test.ts`) | Cumpre Seção 3.1 ("Não apagar trabalho não commitado nem usar reset/clean destrutivos"). Serão auditados e integrados formalmente na etapa P09. |
| **DEC-P00-03** | 2026-12-06 | Migrar política MCP do Editor para **allowlist positiva estrita** + TTL finito + bloqueio `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` direto no Broker | Elimina a brecha de 9 nomes inexistentes na denylist e impede que ferramentas pagas/administrativas (`runpod_start`, `flow_generate_image`, `prepare_dependency`, `approve_concept_for_planning`) vazem para sessões do Editor. |
| **DEC-P00-04** | 2026-12-06 | Migrar Codex CLI para `--sandbox read-only` + `--ephemeral` + `env_vars` (zero segredo em `argv`, zero `danger-full-access`) | Comprovado empiricamente no `codex 0.166.0` (`codex mcp get --json`). Elimina execução irrestrita e exposição de `ATLAS_BROKER_TOKEN` na linha de comando. |
| **DEC-P00-05** | 2026-12-06 | Bloquear fail-closed anexo MCP via `agy mcp add` no `AntigravityService` (`ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED`) | Comprovado empiricamente que `agy 1.5.25 --settings` rejeita `mcpServers` (`unknown setting`) e `agy mcp add` muta a configuração global do usuário expondo token em `argv`. Fluxos estruturados do Antigravity sem MCP continuam funcionando normalmente; MCP isolado no Editor usa Claude CLI ou Codex CLI até que exista escopo isolado suportado pelo `agy`. |
| **DEC-P00-06** | 2026-12-06 | Substituir `--allow-file-access-from-files` + `file:` CSP em `MotionCompositionEngine` por servidor loopback efêmero `127.0.0.1` com token por renderização e limites rígidos (`3840×2160`, `60fps`, `30s`, `1800 frames`) | Elimina acesso irrestrito ao filesystem via Chromium headless mantendo renderização WebM VP9 alpha comprovada (`MotionAndFfmpegEngine.test.ts` passou em 11,1s). |
| **DEC-P00-07** | 2026-12-06 | Manter canário externo de LLM (`claude -p` / `codex exec`) pendente para P01 | Cumpre Seção 3.2 ("Uma autorização para analisar ou implementar não equivale a autorização para enviar dados a terceiros ou gastar créditos"). O transporte real do servidor MCP (`E3`) foi comprovado localmente com zero envio externo. |

---

## 3. Decisões humanas pendentes antes de avançar para P01

1. **Aprovação do Gate P00:** confirmar `APROVO P00. EXECUTE P01` (ou indicar correções).
2. **Definição da música piloto nova:** caminho do áudio master, letra completa, `Style`, artista e formato da produção.
3. **Escolha da IA principal e modelo:** `claude` (Claude Code CLI `2.1.335`, assinatura Pro logada), `codex` (`0.166.0`), ou `antigravity` (`1.5.25` — lembrando que MCP isolado no Editor hoje está habilitado para Claude/Codex, não Antigravity).
4. **Preenchimento de [`06_AUTORIZACOES.md`](./06_AUTORIZACOES.md):** ao menos a autorização para o provedor de IA escolhido executar o canário e a criação da produção em P01 (com Flow e RunPod ainda em US\$ 0 / 0 créditos).
5. **Opcional (`OBS-TEMP-01`):** autorizar ou não a exclusão manual dos 2 arquivos antigos de sessão MCP de 04/12 e 05/12 em `%TEMP%\atlas-editor-mcp-sessions\`.

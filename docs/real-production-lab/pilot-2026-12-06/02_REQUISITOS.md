# 02 — Matriz de Requisitos (`R01`–`R12`) e Gates Agent Workspace (`G0`–`G9`)

> Níveis de prova: `E0` (leitura de código/logs), `E1` (unitário/mock), `E2` (integração local com banco/arquivos/renderer reais), `E3` (canário real de CLI/MCP/serviço), `E4` (produção real), `E5` (aceite artístico humano).

## 1. Requisitos do Proprietário (`R01`–`R12`)

| ID | Requisito obrigatório | Etapas principais | Status atual | Nível de prova alcançado | Evidências / Pendências |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **R01** | Usuário escolhe qual IA analisa, planeja, cria direção e edita; não fixar Antigravity | P01–P07, P12 | `nao_iniciado` | `E0` | CLIs inventariados (`claude 2.1.335`, `codex 0.166.0`, `agy 1.5.25`). Auditoria de rotas hardcoded e canário do provedor escolhido ficam em P01. |
| **R02** | Direção e edição efetivamente autorais, não determinadas por presets do Atlas | P04, P05, P07, P11–P13 | `nao_iniciado` | `E0` | Especificado em `ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md` (`G3`–`G7`). |
| **R03** | Show ao vivo/DVD tem plateia realista, mapa espacial consistente e palco coerente | P04, P06–P08, P10, P13 | `nao_iniciado` | `E0` | Commit `344040c` adicionou regras de banda ativa, proibição de palco vazio e `bandAndLiveShowIntegrity.test.ts` no branch Dev; auditoria e validação real entram em P04/P06 conforme formato escolhido em P01. |
| **R04** | Duas GPUs RunPod produzem independentemente para dois projetos | P00, P09, P10 | `em_investigacao` (forense P00 concluída) | `E0` | Linha do tempo forense `INC-GPU-01` registrada em `03_BACKLOG_E_DEFEITOS.md`. Correção/teste local fica em P09; prova real paga A+B em P10 mediante autorização explícita. |
| **R05** | Duração dos cortes LipSync configurável ou inteligente, sem sacrificar sincronismo | P01, P03, P05, P09 | `nao_iniciado` | `E0` | Verificação real de UI/persistência e limites LTX-2.3 entra em P01/P03/P09. |
| **R06** | B-roll editorial criado/selecionado pelo Editor com IA, não pelo lote inicial obrigatório | P05, P07, P08, P11, P12 | `nao_iniciado` | `E0` | Atualmente no Beta `Deus Não Lembra Mais` usa 37 imagens (22 vocais + 15 B-roll). Separação da barreira entra em P05/P08. |
| **R07** | Planejar inteligentemente o que precisa de performance e o que pode ser coberto por B-roll | P02–P07, P11–P13 | `nao_iniciado` | `E0` | Contrato do mapa de cobertura será construído em P05. |
| **R08** | Reduzir tempo até videoclipe final sem piorar qualidade ou aumentar gasto silencioso | P00, P08–P14 | `baseline_coletado` | `E0` | Baselines reais FlowPilot `6.8.0` (`preSubmitTotalMs p50 = 7,46s`, `52/58` ok) e RunPod (`provisioning_sec = 102,9s`) registrados em `05_METRICAS_E_CUSTOS.md`. |
| **R09** | Sair da tela do Editor não cancela o que foi ativado; jobs e sessões sobrevivem à navegação | P01, P08–P12 | `nao_iniciado` | `E0` | Auditoria e testes de ciclo de vida de sessão/navegação entram em P08/P12. |
| **R10** | Editor com IA opera ferramentas reais, visão, curadoria, scripts isolados, timeline e revisão | P00, P11–P13 | `parcial (G1 transporte MCP comprovado)` | `E3` (transporte MCP) / `E2` (Motion loopback + Asset Bridge) | Transporte MCP `--stdio` → Broker IPC comprovado (`E3`, 60 tools com `FORBID_ALL_PAID_TOOLS=1`, allowlist estrita no Editor). Canário de CLI externo pendente autorização em P01; G2–G8 em P11–P13. |
| **R11** | Auditoria e correção passo a passo, com parada e registro para troca de agente | P00–P14 | `em_andamento (P00 completo)` | `E2` | Dossiê completo persistido em `docs/real-production-lab/pilot-2026-12-06/`, `HANDOFF.md` e `MANIFESTO_EVIDENCIAS.json`. |
| **R12** | Preservar modo manual, projetos existentes, mídia, regras financeiras e segurança | P00–P14 | `validado_em_p00` | `E2`/`E3` | 6 vulnerabilidades críticas P0 corrigidas/bloqueadas; 0 gasto externo; Beta Unificado (`PID 1396`), FlowPilot (`PID 3388`), produções ativas e 2 arquivos RunPod pré-existentes 100% preservados. |

---

## 2. Reconciliação com Gates do Agent Workspace (`G0`–`G9`)

| Gate | Escopo | Status atual | Nível de prova | Observação |
| :--- | :--- | :--- | :--- | :--- |
| **G0** | Inventário, baseline e proteção operacional | **PASS** (reconfirmado em P00) | `E2` | Reconciliado com `docs/agent-workspace/00_BASELINE_AND_FINDINGS.md` e ampliado com forense `INC-GPU-01` e mapa UI→Service→DB. |
| **G1** | Transporte MCP real, allowlist positiva, TTL, bloqueio de CLIs inseguros, SSRF, sandbox/caminhos | **PASS PARCIAL — Servidor/Transporte e Guardas PASS (`E3`); Canário CLI Agente Externo PENDENTE autorização humana (`P01`)** | `E1`/`E2`/`E3` | Todos os defeitos críticos `A04`, `A12`, `A13`, `A14`, `A15`, `A16` corrigidos ou bloqueados fail-closed. Canário `claude`/`codex` com envio externo aguarda seleção de provedor e autorização em `06_AUTORIZACOES.md`. |
| **G2–G8** | Sessões duráveis, contratos de patches, observação visual, sandbox de scripts, curadoria e revisão audiovisual | `nao_iniciado` | `E0` | Programados para `P11`–`P13`. |
| **G9** | Regressão completa e promoção separada para Beta Unificado | `nao_iniciado` | `E0` | Programado para `P14` com aprovação independente. |

---

## 3. Matriz de Testes de Aceitação do P00 (`T01`–`T04`)

| Teste | Critério | Status em P00 | Nível de prova | Evidência |
| :--- | :--- | :--- | :--- | :--- |
| **T01** | Dev isolado do Beta/instalação oficial; portas/perfis distintos; produção alheia preservada | **PASS** | `E2` | `flowInstanceIsolation.ts` auditado; smoke isolado `boot-check.mjs` em porta livre + temp profile sem interferência no Beta `PID 1396` nem FlowPilot `:47820`. |
| **T02** | MCP real `initialize`/`tools/list`/`tools/call`; CLI agente invoca ferramenta escopada | **PARCIAL (`Servidor/Transporte PASS E3`; `CLI Agente Externo PENDENTE P01`)** | `E3` (transporte) | Canário real `dist-electron/atlas-ai-studio-mcp.mjs --stdio` ↔ `--broker-daemon` + `p00SecurityAndMcpGate.test.ts` comprovados; invocação real de LLM externo aguarda autorização em `06_AUTORIZACOES.md` (P01). |
| **T03** | Provedor sem capacidade/permissão insegura fica bloqueado, sem bypass ou fallback silencioso | **PASS** | `E1`/`E2` | Codex sem `danger-full-access`/`--dangerously-bypass-approvals-and-sandbox` nem segredo em `argv`; Antigravity fail-closed para MCP global (`ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED`); Stock bloqueia SSRF/redirect/bytes/timeout/traversal. |
| **T04** | Token expira/revoga; log sem segredo; ações fora do escopo e autorização financeira negadas | **PASS** | `E2`/`E3` | Broker aplica TTL (`HTTP 401 Expired`), allowlist positiva, redação de `atk_*` em auditoria e bloqueio `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` (`SESSION_TOOL_POLICY_BLOCKED`). |

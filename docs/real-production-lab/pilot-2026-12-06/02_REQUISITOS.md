# 02 — Matriz de Requisitos (`R01`–`R12`) e Gates Agent Workspace (`G0`–`G9`)

> Níveis de prova: `E0` (leitura de código/logs), `E1` (unitário/mock), `E2` (integração local com banco/arquivos/renderer reais), `E3` (canário real de CLI/MCP/serviço), `E4` (produção real), `E5` (aceite artístico humano).

## 1. Requisitos do Proprietário (`R01`–`R12`)

| ID | Requisito obrigatório | Etapas principais | Status atual | Nível de prova alcançado | Evidências / Pendências |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **R01** | Usuário escolhe qual IA analisa, planeja, cria direção e edita; não fixar Antigravity | P01–P07, P12 | `implementado_e_validado_p01` (canário externo bloqueado por cota) | `E1`/`E2` (roteamento + persistência) + `E3` parcial (invocação CLI) | `AiStudioStructuredAiRouter` roteia `claude`, `codex` e `antigravity` sem fallback silencioso em Conceitos, Direção de Arte, Storyboard, QC visual e Editor; persistido em `productionConfig.primaryAiDirector` por produção; UI unificada com modelos reais (`0581f0f`, `p01ProductionDirectorAndCuts.test.ts`). Uso real em música piloto entra em P02–P07/P12 após reset de cota Claude Pro ou troca explícita. |
| **R02** | Direção e edição efetivamente autorais, não determinadas por presets do Atlas | P04, P05, P07, P11–P13 | `nao_iniciado` | `E0` | Especificado em `ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md` (`G3`–`G7`). |
| **R03** | Show ao vivo/DVD tem plateia realista, mapa espacial consistente e palco coerente | P04, P06–P08, P10, P13 | `preparado_em_p01` | `E1`/`E2` | Corrigida contradição no assistente (`studioDomain.ts`) que injetava `"Sem plateia visível"` em `Show ao vivo`/`DVD`/`Worship`; validação criativa e visual completa entra em P04/P06. |
| **R04** | Duas GPUs RunPod produzem independentemente para dois projetos | P00, P09, P10 | `em_investigacao` (forense P00 concluída) | `E0` | Linha do tempo forense `INC-GPU-01` registrada em `03_BACKLOG_E_DEFEITOS.md`. Correção/teste local em P09; prova real paga A+B em P10 mediante autorização explícita. |
| **R05** | Duração dos cortes LipSync configurável ou inteligente, sem sacrificar sincronismo | P01, P03, P05, P09 | `configuracao_e_limites_prontos_p01` | `E1`/`E2` | Modos `Inteligente — IA decide` e `Personalizada` (alvo + teto rígido) implementados, persistidos por produção e validados contra limites reais LTX-2.3 HQ-A (`4–24 s`) e LTX-2.3 Original (`4–30 s`) sem clamp silencioso; removidos tetos hardcoded `14s`/`10.6s`/`8.0s`. Validação temporal/musical real em P03/P05/P09. |
| **R06** | B-roll editorial criado/selecionado pelo Editor com IA, não pelo lote inicial obrigatório | P05, P07, P08, P11, P12 | `preferencia_persistida_p01` | `E1`/`E2` | Preferência por produção `brollResolutionStrategy: 'editor_ai' | 'initial_batch'` persistida no SQLite e visível no assistente/configurações (`editor_ai` reserva 100% da fila inicial para performances). Separação operacional de barreira/storyboard entra em P05/P08/P12. |
| **R07** | Planejar inteligentemente o que precisa de performance e o que pode ser coberto por B-roll | P02–P07, P11–P13 | `nao_iniciado` | `E0` | Contrato do mapa de cobertura será construído em P05. |
| **R08** | Reduzir tempo até videoclipe final sem piorar qualidade ou aumentar gasto silencioso | P00, P08–P14 | `baseline_coletado` | `E0` | Baselines reais FlowPilot `6.8.0` (`preSubmitTotalMs p50 = 7,46s`, `52/58` ok) e RunPod (`provisioning_sec = 102,9s`) registrados em `05_METRICAS_E_CUSTOS.md`. |
| **R09** | Sair da tela do Editor não cancela o que foi ativado; jobs e sessões sobrevivem à navegação | P01, P08–P12 | `em_progresso` | `E1`/`E2` | Configurações da produção verificadas em persistência SQLite e recarregamento no drawer (`StudioWorkspaceShell`). Ciclo de vida de jobs/sessões do Editor entra em P08/P11/P12. |
| **R10** | Editor com IA opera ferramentas reais, visão, curadoria, scripts isolados, timeline e revisão | P00, P11–P13 | `parcial (transporte MCP E3; canário externo bloqueado por cota)` | `E3` (transporte) / `E2` (Motion + Asset Bridge) | Transporte MCP `--stdio` → Broker IPC comprovado (`E3`) e invocação real de `claude 2.1.335` comprovada (`E3`), porém bloqueada por cota semanal Claude Pro antes da chamada da tool; G2–G8 em P11–P13. |
| **R11** | Auditoria e correção passo a passo, com parada e registro para troca de agente | P00–P14 | `em_andamento (P00 aprovado; P01 aguardando revisão)` | `E2` | Dossiê completo persistido em `docs/real-production-lab/pilot-2026-12-06/`, `etapas/P01.md`, `HANDOFF.md` e `MANIFESTO_EVIDENCIAS.json`. |
| **R12** | Preservar modo manual, projetos existentes, mídia, regras financeiras e segurança | P00–P14 | `validado_em_p00_e_p01` | `E2`/`E3` | Modo manual (`step_by_step`, `editingDirectorProvider: 'manual'`), produções legadas sem `primaryAiDirector`, Beta Unificado (`1fcdd63`), FlowPilot (`PID 3388`), 2 arquivos WIP RunPod e todas as travas de segurança P00 preservados (70/70 testes). |

---

## 2. Reconciliação com Gates do Agent Workspace (`G0`–`G9`)

| Gate | Escopo | Status atual | Nível de prova | Observação |
| :--- | :--- | :--- | :--- | :--- |
| **G0** | Inventário, baseline e proteção operacional | **PASS** | `E2` | Aprovado em P00. |
| **G1** | Transporte MCP real, allowlist positiva, TTL, bloqueio de CLIs inseguros, SSRF, sandbox/caminhos e canário externo | **PARCIAL — Servidor/Transporte, Guardas e Invocação CLI PASS (`E3`); Turno MCP completo pelo Claude BLOQUEADO POR COTA SEMANAL (`resets 2am BRT`)** | `E1`/`E2`/`E3` parcial | Em P01 o canário real executou `claude 2.1.335 --model opus --mcp-config --strict-mcp-config` com `stripAnthropicApiKey=true` e recebeu `You've hit your weekly limit · resets 2am (America/Sao_Paulo)`, sem fallback silencioso. `G1` só será marcado como `PASS` completo após conclusão dos 10 critérios em `p01ClaudeMcpCanary.test.ts`. |
| **G2–G8** | Sessões duráveis, contratos de patches, observação visual, sandbox de scripts, curadoria e revisão audiovisual | `nao_iniciado` | `E0` | Programados para `P11`–`P13`. |
| **G9** | Regressão completa e promoção separada para Beta Unificado | `nao_iniciado` | `E0` | Programado para `P14` com aprovação independente. |

---

## 3. Matriz de Testes de Aceitação (`T01`–`T04` + P01)

| Teste | Critério | Status atual | Nível de prova | Evidência |
| :--- | :--- | :--- | :--- | :--- |
| **T01** | Dev isolado do Beta/instalação oficial; portas/perfis distintos; produção alheia preservada | **PASS** | `E2` | Smoke isolado P01 (`boot-check.mjs`, porta `19491`, `usableMs=7583`, `errors=[]`); Beta (`1fcdd63`) e FlowPilot (`PID 3388`, `:47820`) intocados. |
| **T02** | MCP real `initialize`/`tools/list`/`tools/call`; CLI agente invoca ferramenta escopada | **PARCIAL (`Servidor/Transporte PASS E3`; `Invocação Claude CLI PASS E3`; `Chamada de tool pelo Claude BLOQUEADA POR COTA SEMANAL até 02:00 BRT`)** | `E3` (parcial) | Recibo honesto salvo em `D:\Projetos\AtlasStudio-Lab-Pilot\pilot-2026-12-06\evidence\p01-claude-mcp-canary.json`. |
| **T03** | Provedor sem capacidade/permissão insegura fica bloqueado, sem bypass ou fallback silencioso | **PASS** | `E1`/`E2`/`E3` | Reforçado em P01 com `AiStudioStructuredAiRouter` (`AI_PROVIDER_UNAVAILABLE`, `AI_PROVIDER_CAPABILITY_UNSUPPORTED`) e comprovado ao vivo na recusa de cota do Claude Pro (zero fallback para API paga/Codex/Antigravity). |
| **T04** | Token expira/revoga; log sem segredo; ações fora do escopo e autorização financeira negadas | **PASS** | `E2`/`E3` | Revalidado em `p00SecurityAndMcpGate.test.ts` e limpeza automática de `mcp-*.json` após erro de cota no canário P01 (`0` resíduos em `%TEMP%\atlas-editor-mcp-sessions\`). |
| **T-P01-IA** | Escolha individual de IA, modelo, esforço, Flow, LTX-2.3, duração de LipSync e B-rolls persiste isolada por produção e roteia corretamente | **PASS** | `E1`/`E2` | `p01ProductionDirectorAndCuts.test.ts` (5/5) + `studioDomain.creation.test.ts` (3/3) + 5 capturas visuais de UI (`consoleErrors: []`). |

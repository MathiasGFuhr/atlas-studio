# 02 — Matriz de Requisitos (`R01`–`R12`), Validação por Provedor e Gates (`G0`–`G9`)

> Níveis de prova: `E0` (leitura de código/logs), `E1` (unitário/mock), `E2` (integração local com banco/arquivos/renderer reais), `E3` (canário real de CLI/MCP/serviço), `E4` (produção real), `E5` (aceite artístico humano).

## 1. Requisitos do Proprietário (`R01`–`R12`)

| ID | Requisito obrigatório | Etapas principais | Status atual | Nível de prova alcançado | Evidências / Pendências |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **R01** | Usuário escolhe qual IA analisa, planeja, cria direção e edita; não fixar Antigravity | P01–P07, P12 | **`validado_em_p01` (Codex `gpt-6.2-sol` escolhido na produção real e `E3` 10/10; Claude `PARCIAL` separado)** | `E1`/`E2`/`E3`/`E4` (criação real) | Produção real `"Seu Filho Vai Voltar"` (`runId: b94c31c7-4644-45c9-9343-06e90cc27883`) persistiu `primaryAiDirector: { provider: "codex", model: "gpt-6.2-sol", effort: null }` e `editingDirectorProvider: "codex"`. Roteamento sem fallback silencioso auditado nas 11 etapas (`AiStudioStructuredAiRouter`). |
| **R02** | Direção e edição efetivamente autorais, não determinadas por presets do Atlas | P04, P05, P07, P11–P13 | `nao_iniciado` | `E0` | Especificado em `ATLAS_AGENT_WORKSPACE_MASTER_IMPLEMENTATION.md` (`G3`–`G7`). |
| **R03** | Show ao vivo/DVD tem plateia realista, mapa espacial consistente e palco coerente | P04, P06–P08, P10, P13 | `preparado_em_p01` | `E1`/`E2` | Corrigida contradição no assistente (`studioDomain.ts`) que injetava `"Sem plateia visível"` em `Show ao vivo`/`DVD`/`Worship`; validação criativa e visual completa entra em P04/P06. |
| **R04** | Duas GPUs RunPod produzem independentemente para dois projetos | P00, P09, P10 | `em_investigacao` (forense P00 concluída) | `E0` | Linha do tempo forense `INC-GPU-01` registrada em `03_BACKLOG_E_DEFEITOS.md`. Correção/teste local em P09; prova real paga A+B em P10 mediante autorização explícita. |
| **R05** | Duração dos cortes LipSync configurável ou inteligente, sem sacrificar sincronismo | P01, P03, P05, P09 | `configuracao_e_roteamento_p01_prontos` (**limites de catálogo ainda NÃO comprovados em render real**) | `E1`/`E2` | Modos `Inteligente — IA decide` e `Personalizada` (alvo + teto rígido) validados sem clamp silencioso contra os **limites declarados no catálogo** (`LTX-2.3 HQ-A`: `4–24 s`; `LTX-2.3 Original`: `4–30 s`; `realRenderValidatedMaxSec: null`). Eliminadas também as fragmentações ocultas em `AiStudioStoryboardService` (`12,0 s` instrumental, divisor `8,2 s`, teto de margem acústica `11,95 s`) e propagado `targetCutSec` até `vocalAutoCut.ts`. Validação audiovisual real da qualidade em cortes longos ocorre exclusivamente em **P09/P10**. |
| **R06** | B-roll editorial criado/selecionado pelo Editor com IA, não pelo lote inicial obrigatório | P05, P07, P08, P11, P12 | **`PARCIAL` (apenas estratégia persistida em P01)** | `E1`/`E2` | Estratégia `brollResolutionStrategy: 'editor_ai' | 'initial_batch'` persistida por produção e preservando compatibilidade do lote inicial sem eliminar referências essenciais (palco, banda, plateia, cenário). **NÃO concluído em P01:** mapa inteligente de cobertura, separação de dependências e nova barreira de performance serão implementados e validados em **P05 e P08**. |
| **R07** | Planejar inteligentemente o que precisa de performance e o que pode ser coberto por B-roll | P02–P07, P11–P13 | `nao_iniciado` | `E0` | Contrato do mapa de cobertura será construído em P05. |
| **R08** | Reduzir tempo até videoclipe final sem piorar qualidade ou aumentar gasto silencioso | P00, P08–P14 | `baseline_coletado` | `E0` | Baselines reais FlowPilot `6.8.0` (`preSubmitTotalMs p50 = 7,46s`, `52/58` ok) e RunPod (`provisioning_sec = 102,9s`) registrados em `05_METRICAS_E_CUSTOS.md`. Coordenação com correção paralela de timeouts do Flow registrada em `EXT-FLOW-TIMEOUT-01`. |
| **R09** | Sair da tela do Editor não cancela o que foi ativado; jobs e sessões sobrevivem à navegação | P01, P08–P12 | `em_progresso` | `E1`/`E2` | Persistência por produção e criação em `draft` sem auto-start P02 validadas. Ciclo de vida de jobs/sessões do Editor entra em P08/P11/P12. |
| **R10** | Editor com IA opera ferramentas reais, visão, curadoria, scripts isolados, timeline e revisão | P00, P11–P13 | `parcial (Codex MCP E3 10/10; Claude aguarda reset; G2-G8 pendentes)` | `E3` (Codex MCP + transporte) / `E2` (Motion + Asset Bridge) | Canário real Codex + MCP comprovado em 10/10 critérios (`p01-codex-mcp-canary.json`); Claude aguarda reset semanal (`02:00 BRT`); Antigravity MCP bloqueado fail-closed; G2–G8 em P11–P13. |
| **R11** | Auditoria e correção passo a passo, com parada e registro para troca de agente | P00–P14 | **`p01_pronta_para_aprovacao` (P00 aprovado; P01 15/15 PASS)** | `E2`/`E3`/`E4` (criação real) | Dossiê completo persistido em `docs/real-production-lab/pilot-2026-12-06/`, `etapas/P01.md`, `HANDOFF.md`, `MANIFESTO_EVIDENCIAS.json` e `evidence/p01-real-production-validation.json`. |
| **R12** | Preservar modo manual, projetos existentes, mídia, regras financeiras e segurança | P00–P14 | `validado_em_p00_e_p01` | `E2`/`E3` | Modo manual, produções legadas, Beta Unificado (`1fcdd63`), FlowPilot (`PID 3388`), 2 arquivos WIP RunPod e todas as travas P00 preservados (`77/77` testes em 12 suítes). |

---

## 2. Estado de Validação Separado por Provedor e por Capacidade (`P01`)

> **Regra de honestidade:** a aprovação do canário Codex **não** substitui a validação específica do Claude nem promove Antigravity para MCP.

| Provedor | CLI / Autenticação | JSON Estruturado & Roteamento | Visão de Imagens | Áudio MP3 / Vídeo MP4 Nativo | MCP Isolado (Allowlist Read-Only + Tool Call + Auditoria) | Estado Geral `G1` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Codex (OpenAI)** | `codex 0.166.0` · ChatGPT subscription (`OPENAI_API_KEY` removido) | `E1`/`E2` (`PASS`) | `E1`/`E2` (`-i <image>`, `PASS`) | Não nativo no CLI (evidências acústicas estruturadas; sem fallback silencioso) | **`E3 PASS (10/10 critérios)`** — modelo `gpt-6.2-sol`, `--ignore-user-config`, `--sandbox read-only`, `28` tools read-only, `discover_tools` + `list_artists` executados com nonce `ATLAS_CANARY_CODEX_P01_1A75CD59`, `0` vazamentos ([`p01-codex-mcp-canary.json`](D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06/evidence/p01-codex-mcp-canary.json)) | **`PASS E3` (Codex)** |
| **Claude (Anthropic)** | `claude 2.1.335` · Assinatura Claude Pro (`stripAnthropicApiKey=true`) | `E1`/`E2` (`PASS`) | `E1`/`E2` (via `--add-dir` + `Read`, `PASS`) | Não nativo no CLI (evidências acústicas estruturadas; sem fallback silencioso) | **`PARCIAL (E3 parcial)`** — CLI invocado pelo Atlas com `--model opus --effort low --mcp-config --strict-mcp-config`, zero fallback e temp limpo, mas recusado pela cota semanal (`You've hit your weekly limit · resets 2am (America/Sao_Paulo)`). Reexecutar após `02:00 BRT` ([`p01-claude-mcp-canary.json`](D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06/evidence/p01-claude-mcp-canary.json)) | **`PARCIAL` (aguarda reset `02:00 BRT`)** |
| **Antigravity (Google)** | `agy 1.5.25` | `E1`/`E2` (`PASS`) | `E1`/`E2` (`PASS`) | MP3 proxy + MP4 ~1 fps (`E2` legado) | **`NÃO SUPORTADO — BLOQUEADO FAIL-CLOSED`** (`ANTIGRAVITY_SCOPED_MCP_UNSUPPORTED`: `agy --settings` rejeita `mcpServers` e mutação global `~/.gemini` é proibida) | **`BLOQUEADO FAIL-CLOSED` para MCP** |

---

## 3. Reconciliação com Gates do Agent Workspace (`G0`–`G9`)

| Gate | Escopo | Status atual | Nível de prova | Observação |
| :--- | :--- | :--- | :--- | :--- |
| **G0** | Inventário, baseline e proteção operacional | **PASS** | `E2` | Aprovado em P00. |
| **G1** | Transporte MCP real, allowlist positiva, TTL, bloqueio de CLIs inseguros, SSRF, sandbox/caminhos e canário externo | **PASS PARA CODEX (`E3` 10/10) · PARCIAL GLOBAL (Claude aguarda reset semanal `02:00 BRT`; Antigravity bloqueado fail-closed para MCP)** | `E1`/`E2`/`E3` | Não declarado integralmente aprovado enquanto o canário do **Claude** (IA preferencial do piloto) não concluir os 10 critérios após o reset das `02:00 BRT`. |
| **G2–G8** | Sessões duráveis, contratos de patches, observação visual, sandbox de scripts, curadoria e revisão audiovisual | `nao_iniciado` | `E0` | Programados para `P11`–`P13`. |
| **G9** | Regressão completa e promoção separada para Beta Unificado | `nao_iniciado` | `E0` | Programado para `P14` com aprovação independente. |

---

## 4. Matriz de Testes de Aceitação (`T01`–`T04` + P01)

| Teste | Critério | Status atual | Nível de prova | Evidência |
| :--- | :--- | :--- | :--- | :--- |
| **T01** | Dev isolado do Beta/instalação oficial; portas/perfis distintos; produção alheia preservada | **PASS** | `E2` | Smoke isolado P01 complementação (`boot-check.mjs`, porta `19492`, `usableMs=5561`, `errors=[]`); launcher dedicado `launch-atlas-dev-pilot.ps1` com `ATLAS_ISOLATED_TEST_INSTANCE=1` e `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`; Beta (`1fcdd63`) e FlowPilot (`PID 3388`) intocados. |
| **T02** | MCP real `initialize`/`tools/list`/`tools/call`; CLI agente invoca ferramenta escopada | **PASS PARA CODEX (`E3` 10/10) · PARCIAL PARA CLAUDE (aguarda reset `02:00 BRT`)** | `E3` | Codex 10/10 em `evidence/p01-codex-mcp-canary.json` (`12,08 s`, `gpt-6.2-sol`, `discover_tools` + `list_artists` + nonce + auditoria filtrada 28 tools + 0 segredos); Claude parcial em `evidence/p01-claude-mcp-canary.json`. |
| **T03** | Provedor sem capacidade/permissão insegura fica bloqueado, sem bypass ou fallback silencioso | **PASS** | `E1`/`E2`/`E3` | `AiStudioStructuredAiRouter`, `MusicIntelligenceOrchestrator`, `createRoutedPerformanceMultimodalReviewer` e `EditorAiDirectorService` fail-closed; comprovado ao vivo na recusa de cota do Claude e no bloqueio MCP do Antigravity. |
| **T04** | Token expira/revoga; log sem segredo; ações fora do escopo e autorização financeira negadas | **PASS** | `E2`/`E3` | `p00SecurityAndMcpGate.test.ts` + auditoria filtrada de `tools/list` em `atlasCentralBroker.ts` (`28` tools read-only, `0` pagas) + `secretLeakCheck` 100% negativo no canário Codex + `0` resíduos em `%TEMP%\atlas-editor-mcp-sessions\`. |
| **T-P01-IA** | Escolha de IA, modelos independentes, cortes LipSync (sem fragmentação oculta), B-roll e criação em `draft` (sem auto-start P02) | **`PASS (15/15 critérios pós-criação na produção real)`** | `E1`/`E2`/`E4` (criação real) | Produção real `"Seu Filho Vai Voltar"` (`runId: b94c31c7-4644-45c9-9343-06e90cc27883`) validada 15/15 em `evidence/p01-real-production-validation.json` + suítes unitárias P01. |

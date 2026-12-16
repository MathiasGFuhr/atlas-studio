# Especificação de Contratos MCP da Expansão Cinematográfica — Microtarefa 1.3

**Data:** 15/12/2026 · **Base:** `codex/desenvolvimento-local`, HEAD `7cebf98` (pré-1.3)
**Natureza:** especificação documental derivada do diagnóstico da 1.1 (VALIDADA_EXISTENTE, §G do plano mestre). Nenhum código de produção alterado por este documento; cada item marcado **IMPL** exige autorização específica e é implementado como microtarefa própria (1.4, 3.2, 3.4 etc.), nunca em lote.
**Fontes verificadas em código (15/12/2026):** `src/main/services/creativeRuntime/CreativeRuntimeMcpExtension.ts` (descritores ~488–580; handlers 1536–1830), `src/main/services/editor/editorMcpSession.ts` (política 60–240), `src/main/services/aiStudio/mcp/atlasCentralBroker.ts` (limites 425–510), `src/main/services/creativeEngine/FlowExpansionQueueBridge.ts` (decisão de capacidade 691–800), `src/shared/costPolicy/index.ts` (registros 49–90), `src/shared/creativeEngine/cinematicExpansion.ts` (estados 60–76; resumo 1034+), `src/shared/editor/agenticChatContext.ts:370`.

---

## 1. Vocabulário de erros estruturados (códigos canônicos)

Códigos já emitidos pela produção hoje (mantidos; qualquer mudança é breaking e exige decisão registrada):

| Código | Camada | Semântica | Quando ocorre |
|---|---|---|---|
| `EDITOR_PROJECT_NOT_FOUND` | handler de expansão | `editorProjectId` inexistente no repositório do editor | qualquer ferramenta de expansão com projeto errado |
| `PAID_TOOLS_FORBIDDEN` | handler de expansão (CreativeRuntimeMcpExtension:1547) | despacho bloqueado pela trava de ambiente `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` | `expansion_request_flow_broll` com trava ativa |
| `FLOW_MODEL_UNAVAILABLE` | FlowExpansionQueueBridge:723 | o modelo pedido não está disponível na conta Flow atual (sonda dinâmica) | despacho com modelo inexistente/indisponível na conta |
| `FLOW_MODALITY_UNAVAILABLE` | FlowExpansionQueueBridge:748 | a modalidade exigida pela cena não é suportada pela conta | cena exige i2v e só t2v existe, etc. |
| `FLOW_PAID_FALLBACK_BLOCKED` | FlowExpansionQueueBridge:775 | modalidade `free_only` e o único modelo suportado é pago | bloqueio financeiro deliberado |
| `SESSION_TOOL_POLICY_BLOCKED` | política da sessão MCP (editorMcpSession) | ferramenta fora da allowlist da sessão | qualquer ferramenta negada |
| `SESSION_TOOL_CALL_LIMIT_EXCEEDED` | broker (atlasCentralBroker:442) | limite de chamadas da sessão atingido | `maxToolCalls` estourado |
| `SESSION_TOOL_LOOP_DETECTED` | broker (atlasCentralBroker:479) | repetição idêntica excessiva | `maxConsecutiveIdenticalCalls` estourado |
| `COST_POLICY_BLOCKED_PAID` / `COST_POLICY_BLOCKED_UNKNOWN` | **esperado apenas pelo teste 01.4.2** (não emitido pela produção hoje) | bloqueio financeiro fail-closed na fronteira do broker | ver §4 (C2) |

**Novos códigos introduzidos por esta especificação (todos IMPL, pendentes de autorização):**

| Código propuesto | Camada | Semântica | Regra |
|---|---|---|---|
| `EXPANSION_DISPATCH_UNAVAILABLE` | resposta da ferramenta de plano | nenhuma ferramenta de despacho está disponível para a conta/projeto atual | substitui a comunicação implícita "modelo escolheu errado"; obrigatório retornar `availableDispatchTools: []` |
| `EXPANSION_ACCOUNT_CAPACITY_UNKNOWN` | resposta de despacho | a sonda de capacidades falhou (conta não verificável) | distingue "modelo indisponível" (sonda respondeu negativamente) de "conta não verificável" (sonda falhou); nunca vira fallback pago |

**Regra geral:** todo erro estruturado viaja com `{ code, message, retryable: boolean }`. `retryable: true` apenas para falhas de transporte/sonda (`FLOW_ACCOUNT_*`, timeouts); `false` para bloqueios de política (não tentar de novo sem mudança de autorização).

## 2. Matriz de bloqueio por sessão MCP (fonte: editorMcpSession.ts)

| Ferramenta | consulta (`consult`/assisted) | execução autônoma | trava de ambiente `FORBID_ALL_PAID_TOOLS=1` |
|---|---|---|---|
| `expansion_plan_cinematic_brolls` | **NEGADA** (mutação editorial) | permitida (sempre `planOnly: true`) | permitida (não é paga) |
| `expansion_request_flow_broll` | **NEGADA** | **NEGADA** (`paid_external_flag` → CostPolicyGate; endurecimento 01.4) | **NEGADA** (trava explícita no handler) |
| `expansion_reconcile_and_import` | **NEGADA** | permitida | permitida |
| `expansion_control_session` | **NEGADA** | permitida | permitida |
| `expansion_get_session_status` | permitida (read-only) | permitida | permitida |
| `flow_generate_broll` / `flow_generate_image` | NEGADA | NEGADA (denylist estática) | NEGADA |

**Invariante de segurança (preservar):** o gate financeiro e a política de sessão **só endurecem**, nunca ampliam privilégio. Qualquer mudança que amplie privilégio de despacho exige decisão explícita do usuário registrada no checkpoint (é exatamente o que a 3.2/3.5 fará com autorização específica).

## 3. Envelope de resposta das ferramentas de expansão

Formato único, já praticado em `CreativeRuntimeMcpExtension.ts:1536+`:

```jsonc
// sucesso
{ "status": "ok", "requestId": "...", "data": { ... } }
// erro
{ "status": "fatal_error" | "error", "requestId": "...", "error": { "code": "...", "message": "...", "retryable": false } }
```

Campos obrigatórios em `data` de qualquer resposta de expansão (IMPL 1.3a):

| Campo | Tipo | Regra |
|---|---|---|
| `planOnly` | boolean | `true` iff a chamada não pôde despachar; espelha `resolvedContext.planOnlyEnforced` |
| `availableDispatchTools` | string[] | ferramentas de despacho realmente permitidas pela sessão atual (pode ser `[]`) |
| `accountCapacity` | `"verified"` \| `"unknown"` | sonda de capacidades respondeu ou não; `"unknown"` exige `EXPANSION_ACCOUNT_CAPACITY_UNKNOWN` quando o despacho for impossível |
| `summary` | CinematicExpansionOperationalSummary | já existe (`summarizeExpansionSessionOperationalState`); invariante: "gerando no Flow" só conta com `providerAcceptedAt`/ID remoto |

## 4. Estados da sessão de expansão (fonte canônica: cinematicExpansion.ts:60)

`planned → awaiting_queue → generating_image → inspecting_image → awaiting_video_queue → accepted_by_provider → generating_video → downloading → inspecting_qc → replanning → approved → imported_to_timeline`, mais os terminais `paused`, `cancelled`, `blocked_policy`, `failed`. **Nenhum estado novo é introduzido por esta especificação.** A fila persistente (`ai_studio_production_queues`) é a fonte de verdade entre sessões/reaberturas; o estado em memória (`CinematicExpansionSessionState`) é projeção, nunca o contrário.

## 5. Regras de decisão (gate de capacidade) — comportamento existente, documentado

1. Sonda de capacidades é dinâmica, sem cache durável (limitação registrada em 1.1/C3; mitigação = 7.1/7.2).
2. Sonda falhou ou conta ocupada → **nunca** assumir capacidade; retornar `accountCapacity: "unknown"` (IMPL 1.3a) e `retryable: true`.
3. Modelo pedido não existe na conta → `FLOW_MODEL_UNAVAILABLE`, `retryable: false` (mudar de modelo é decisão do usuário/agente, não retry cego).
4. `free_only` + único modelo pago → `FLOW_PAID_FALLBACK_BLOCKED` (nunca fallback silencioso; invariante Seção 13).
5. Limite de chamadas/loop da sessão → `SESSION_TOOL_CALL_LIMIT_EXCEEDED` / `SESSION_TOOL_LOOP_DETECTED` no broker; o modelo deve encerrar e reportar, não insistir.

## 6. Lacunas derivadas do diagnóstico 1.1 ( cada uma é uma microtarefa própria )

| Lacuna | Causa 1.1 | Tarefa responsável | Mudança |
|---|---|---|---|
| L1 — política de sessão barra `unknown` antes do gate financeiro; teste 01.4.2 espera `COST_POLICY_BLOCKED_UNKNOWN` | C2 | **3.4** | Implementar a fronteira fail-closed no broker/política para que os códigos canônicos existam; alinhar teste×produção. Decisão de escopo atual (camada desligada em editorMcpSession.ts:207-218) deve ser revertida ou o teste reescrito — decisão registrada no checkpoint. |
| L2 — o modelo não sabe quais ferramentas de despacho existem | C4 | **1.4** (contexto) + **3.5** (gate de despacho real) | Injetar `availableDispatchTools` e `accountCapacity` no contexto agêntico (`agenticChatContext.ts`), eliminando a ambiguidade "ferramentas pagas permanecem bloqueadas" sem informar quais são as gratuitas disponíveis. |
| L3 — plano de expansão não vira fila retomável de forma confiável entre sessões | — (fila persiste, ligação ao agente incompleta) | **1.4** | Ligar `expansion_plan_cinematic_brolls` à fila persistente com retomada (5.4). |

## 7. Critérios de aceite da 1.3

- [x] Vocabulário de erros canônicos documentado com camada e semântica (§1) — verificado em código.
- [x] Matriz de bloqueio por sessão documentada (§2) — verificada em `editorMcpSession.ts`.
- [x] Envelope único e campos obrigatórios especificados (§3).
- [x] Estados canônicos mapeados sem introdução de novos (§4).
- [x] Lacunas C2/C4 atribuídas a tarefas do plano (§6).
- [ ] **IMPL 1.3a** (código de produção: campos `availableDispatchTools`/`accountCapacity` + códigos novos) — **aguarda autorização específica do usuário**.
- [ ] Teste de contrato correspondente (a ser escrito junto com 1.3a ou 3.4, sem mock de fronteira: usar o broker real em processo).

## 8. Limitações desta especificação

- Não certifica a disponibilidade de modalidade gratuita da conta Google Flow (sonda é dinâmica; ver §5.2).
- Não altera política financeira existente; qualquer ampliação de despacho é decisão futura explícita (3.2/3.5).
- Códigos `COST_POLICY_BLOCKED_*` permanecem "esperados pelo teste, ausentes na produção" até a 3.4.

**Fim da 1.3 (especificação). Implementação IMPL 1.3a pendente de autorização explícita.**

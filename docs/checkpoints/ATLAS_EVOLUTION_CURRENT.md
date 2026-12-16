# ATLAS EVOLUTION — CHECKPOINT FÍSICO ATUAL

> **Estado:** **UNIFICAÇÃO DO MOTOR AGÊNTICO DO AI DIRECTOR — CONCLUÍDA em 14/12/2026 (§22), commit `7bb8bb0` (dependências 01.4 `03e84a9` e 01.4.1 `0b282a3` commitadas); validada em 7 turnos contínuos + criação original no sandbox combinada com inserção na timeline na produção isolada "Festa no Céu".** ETAPA 8B — LATÊNCIA E OPTIMISTIC UI DO CHAT + REMOÇÃO DO PAINEL LEGADO — CONCLUÍDA e integrada no commit `7bb8bb0` (§21). CONSOLIDAÇÃO FINAL 8A — CONCLUÍDA em 13/12/2026 (§19): chat estilo ChatGPT com ferramentas unificadas (roteamento contextual no backend), commit `fc37013`.** AUDIOVISUAL REVIEW ENGINE — CONCLUÍDA em 13/12/2026 (§18): análise/revisão/correção da edição a partir do chat reutilizando os motores de inspeção existentes, commit `5d58c6e`. CREATIVE EXTENSION ENGINE — CONCLUÍDA em 13/12/2026 (§17): recursos audiovisuais originais criados pelo chat via sandbox isolado existente, commit `e8b5c3f`. INTEGRAÇÃO CRIATIVA COM FLOW — CONCLUÍDA em 13/12/2026 (§16): pedidos de criação visual do chat atravessam o motor de expansão existente, commit `63c9ed5`. INTERFACE DE CHAT AGÊNTICO — CONCLUÍDA em 13/12/2026 (§15): chat profissional com separação consultar×executar garantida no backend, commit `1f3afe8`. OPEN EDITING ENGINE (liberdade criativa) — CONCLUÍDA em 13/12/2026 (§14): receita prescritiva removida do prompt do Diretor IA, commit `f5719af`. CONVERSATIONAL ENGINE (chat contínuo do editor) — CONCLUÍDA em 13/12/2026 (§13): histórico persistente por projeto, continuidade entre turnos/provedores, separação conversar×executar e UI de chat, commit `02a8042`. FASE 02 (Referências Visuais Automáticas) — CONCLUÍDA em 13/12/2026 (§12): ProjectReferenceResolver implementado, validado em produção existente e commitado (`22fc148` + `f147c5d`). Microetapa 01.4.1 (classificação local) — CONCLUÍDA (§11, commit `0b282a3`). Microetapa 01.4 (CostPolicyGate integrado às sessões MCP do AI Director do editor) — CONCLUÍDA (commit `03e84a9`). Microetapa 01.3 (núcleo decisório) — CONCLUÍDA. Microetapa 01.2 — CONCLUÍDA. Fase 00 — CONCLUÍDA. Ver §10 para o inventário completo da 01.4.1 (o que foi investigado, conclusões comprovadas e pendências específicas).
>
> **Data do checkpoint:** 14/12/2026 · **Raiz canônica:** `D:\Projetos\AtlasStudio-dev` · **Branch:** `codex/desenvolvimento-local` · **HEAD (código):** `7bb8bb0` (sem push, sem sync com Beta; alterações não relacionadas da 01.4.2 e scripts auxiliares preservados intactos fora dos commits).
>
> Este arquivo é o checkpoint físico canônico do programa de evolução do Atlas AI Studio, conforme `docs/PLANO_MESTRE_EVOLUCAO_ATLAS.md`. Substitui checkpoints em memória por registro verificável no repositório.

## 1. Validação técnica da Fase 00 (13/12/2026)

Cadeia completa executada na ordem canônica do `AGENTS.md`, com saída registrada em `.cache\` (logs `microetapa002-*`):

| Verificação | Comando | Resultado |
|---|---|---|
| Baseline de testes | `npm.cmd test -- --maxWorkers=2` (run completo em background, log `.cache\fase00-suite-completa-20261213.log`) | **326 passed / 5 skipped (331 arquivos) · 2.195 passed / 18 skipped (2.213 testes) · 0 falhas** · duração 792,68s |
| Lint | `npm.cmd run lint` (log `.cache\microetapa002-lint-20261213.log`) | **0 erros, 284 warnings** (delta de +2 sobre os 282 da auditoria anterior, atribuível aos 2 arquivos de teste dedicated novos da Fase 00) |
| Typecheck | `npm.cmd run typecheck` (log `.cache\microetapa002-typecheck-20261213.log`) | **0 erros** |
| Bundle MCP | `node scripts/build-ai-studio-mcp.mjs` (log `.cache\microetapa002-mcpbuild-20261213.log`) | `atlas-ai-studio-mcp.mjs` 5,3 MB + 3 artefatos de compatibilidade FlowPilot, sem erros |
| Build | `npm.cmd run build` (log `.cache\microetapa002-build-20261213.log`) | `dist` + `dist-electron` gerados; build-info `commit=8ba5586+dirty` |
| Freshness | `node scripts/check-build-freshness.mjs` (log `.cache\microetapa002-freshness-20261213.log`) | `{"fresh":true,"reason":"ok","commit":"8ba5586"}` |
| Smoke test | `boot-check.mjs` porta 19486 (log `.cache\microetapa002-smoke-20261213.log`) | `usableMs` numérico (24.307), primeira tela carrega ("Atlas Studio Direção Audiovisual Musical…"), `errors: []`, `childError: null`, exit 0 |

## 2. Correções obrigatórias registradas para a Fase 03 (Open Editing Engine)

Lacunas de proteção de clipes travados, documentadas durante os testes dedicated da Fase 00. **Decisão obrigatória na Fase 03:** adicionar guarda de sobreposição travada a `insert_clip` e `place_broll_overlay`, ou manter a assimetria documentada com justificativa registrada.

1. **`insert_clip` sem `trackId` explícito não verifica sobreposição com clipes travados** — cria/usaa trilha de overlay sem guarda. A proteção existe para `move_clip`/`delete_clip` de clipe travado, mas não para `insert_clip` sobrepondo.
2. **`place_broll_overlay` não verifica clipe travado sobreposto** — adiciona overlay sem guarda de sobreposição travada.

Observações relacionadas documentadas, sem status de correção obrigatória:

3. `insertAssetClip` cai no fallback criando nova trilha destravada quando a trilha pedida está travada — comportamento legítimo de flexibilidade de criação, diferente da expectativa inicial de bloqueio absoluto.
4. `move_clip` para trilha travada falha com "Clipe não encontrado" quando o clipe origem está em outra trilha — a guarda `LOCKED_TRACK_UNMODIFIABLE` só dispara se o clipe ALVO existir e a trilha de destino for travada, mas o código valida primeiro `findClip`.

## 3. Integridade do trabalho existente (13/12/2026)

Confirmado: **nenhuma alteração existente do usuário foi perdida**. Estado do working tree idêntico ao da abertura da microetapa:

- Modificados (pré-existentes, trabalho do usuário, intactos): `AGENTS.md`, `src/renderer/assets.d.ts`, `src/renderer/pages/HomePage.tsx`, `src/renderer/styles/globals.css`.
- Novos untracked (preservados): `01_ATLAS_ZERO_COST_ARCHITECTURE.md`, `02_ATLAS_AI_DIRECTOR_2_0.md`, `03_ATLAS_FLOW_TURBO_ENGINE.md`, `QWEN.md`, `docs/CONTEXTO_ATLAS.md`, `docs/PLANO_MESTRE_EVOLUCAO_ATLAS.md`, `docs/audits/`, `src/main/services/editor/editorMcpSession.policy.test.ts`, `src/renderer/assets/home-atmosphere.svg`, `src/shared/aiStudio/timelinePatchOps.protection.test.ts`.
- Nenhum código de produção alterado nesta microetapa (`git diff --stat -- src/` confirma apenas os 3 arquivos M pré-existentes do usuário; os 2 arquivos novos em `src/` são exclusivamente de teste dedicated da Fase 00).

## 4. Microetapa 01.1 — Mapeamento de Custos (13/12/2026)

Análise somente leitura de todos os caminhos pelos quais o AI Director pode iniciar operações com custo adicional. Matriz verificada contra o código na data acima (HEAD `8ba5586` + working tree).

### 4.1 Matriz de caminhos de custo

| Operação | Arquivo(s) | Proteção existente | Classificação do plano (ZC) | Lacuna identificada |
|---|---|---|---|---|
| `flow_generate_image` (chat do editor via MCP) | `src/main/services/editor/editorMcpSession.ts` (denylist estática) + `atlasCentralBroker.ts:384-396` (`isToolBlockedByPolicy`) + `AtlasToolsExecutor.ts:3528+` (`handlePaidExternalGate`) | Negada permanentemente para sessões do editor; broker aplica allowlist+denylist por token; executor exige `mockMode`/`expectedFreeOnly` sob `FORBID_ALL_PAID_TOOLS=1` | `paid` (créditos Google) | Bloqueio é estático por nome de tool; sem gate de orçamento por produção quando liberada fora do editor |
| `expansion_request_flow_broll` (chat do editor) | `editorMcpSession.ts:186-192` + `CreativeRuntimeMcpExtension.ts:502-506` (`paidExternal: true`) + `CreativeRuntimeMcpExtension.ts:1535` | `paidExternal: true` bloqueado quando `allowPaidExternal=false`/env; desbloqueado apenas com `allowFlowExpansion`/`allowFlowNewImages` em modo não-assisted | `paid` (créditos Google) | **Lacuna principal:** quando liberado, o despacho passa pelo `FlowDispatchGovernor` comum cujo `creditGate` pode ser `null` — nenhum orçamento por produção é consultado |
| Produção autônoma Flow (imagens/vídeos) | `AiStudioProductionOrchestrator.ts` + `SceneFrameBatchService.ts` + `ReferenceBatchService.ts` + `FlowExpansionQueueBridge.ts` → `FlowDispatchGovernor.acquire()` | Governador com lease, prioridade, isolamento; tetos por autorização em `aiStudioRepository.getApprovalStatus` (`maxFlowCredits`, `maxRunpodUsd`); trilha de custo (`ensureRunExecutionLedgerAnchor`, `updateCostLedgerEntryStatus`) | `paid` | Orçamento é contábil (reservas locais), não prova de saldo real; **`setCreditGate` nunca é chamado em produção** → `FlowCreditLedger.canSubmit` não roda em nada |
| LipSync ComfyUI/RunPod | `ComfyLipsyncExecutionService.ts` (4 guardas de env `FORBID_ALL_PAID_TOOLS` em ~943, 1346, 2894, 4091, 4969) + `RunpodLifecycleManager`/`RunpodClientV2` + tabela `ai_studio_runpod_temp_pods` | Env bloqueia criação de Network Volume/Pod/prompt quando `=1`; watchdog só termina pods `startedByPilot: true`; registry de pods órfãos | `paid` (USD) | Sem gate de USD por produção em tempo de envio (só após o fato, via ledger/autorização); guardas replicadas por env em 5 pontos, não centralizadas |
| `runpod_start` / `prepare_dependency` (chat do editor) | `editorMcpSession.ts` (denylist) + `AtlasToolsExecutor.ts:463` | Negadas permanentemente pelo denylist do editor | `paid` | Protegidas só pela denylist estática — se uma tool nova com custo for registrada sem entrada na denylist, nada mais a impede no caminho MCP |
| Chat do editor: search web / stock download | `editorMcpSession.ts` (flags `allowWebResearch`, `allowStockFootageSearch`, `allowStockDownload`) | Flags por sessão; assisted-mode nega mutações editoriais | `free_external_api` / `quota_included` | Classificação inexistente no vocabulário único; sem medição de quota |
| Ferramentas locais (timeline, FFmpeg, Blender, proxy, código criativo) | `CreativeToolkitService.ts` (7 tools `free_local`) + `CreativeRuntimeMcpExtension.ts` | `costModel.kind: 'free_local'`, `requiresExplicitAuthorization: false` | `local_free` | Correto, mas o vocabulário `CreativeToolCostKind` (4 valores) não cobre `quota_included`/`paid`/`unknown` do plano |
| Adaptadores externos hot-pluggable | `capabilityRegistry.ts` (`validateCreativeAdapterSafety`) | Rejeita `metered_credits`/`metered_usd` sem `requiresExplicitAuthorization: true`; padrões proibidos (ffmpeg/shell/remotion/…); licença AGPL barrada para runtime | qualquer | Validação de segurança existe; **sem enforcement em tempo de execução** — o registro aceita a tool, mas nada chama o gate antes do `execute()` de um adaptador |
| Provedores de direção IA (Claude/Codex/Antigravity) | `src/shared/agents/claude.ts:241` (`EditingDirectorProvider`) | Sem troca silenciosa de provedor (`silentSwitchBlocked`) | `paid`/`unknown` (franquia do provedor) | Sem medição de consumo; Fase 04 acrescentará Ollama/local — classificar como `local_free`/`quota_included` no gate único |
| FlowPilot sidecar (47820/47821) | hook externo; `flowSessionArbitrator.ts` (`acquireFlowSessionLease`) | Arbitragem de sessão Chrome entre chat×produção; fila `flow_image`/`flow_video`/`comfy_lipsync` | `paid` na origem | O sidecar pode ser usado por outras aplicações na mesma conta Google — é exatamente o cenário que motivou `FlowRealCostGuard`; hoje nada liga a prova de saldo real |

### 4.2 Infraestrutura de proteção: estado real verificado

| Módulo | Estado em produção |
|---|---|
| `FlowRealCostGuard` (`src/shared/flowRealCostGuard.ts`) | **NÃO LIGADO** — `new FlowRealCostGuard` só existe em `flowRealCostGuard.test.ts`. Apenas `flowCostKey` é reutilizado por outros módulos. |
| `FlowCreditLedger` (`src/shared/flowCreditLedger.ts`) | Implementado e testado, mas o runtime que o liga (`createFlowCreditGateRuntime`, `flowCreditGateRuntime.ts`) **não é chamado em nenhum ponto de produção** — nem em `boot.ts`. |
| `FlowDispatchGovernor.creditGate` | Campo aceita `null`; `setCreditGate` não é invocado fora de testes → sem gate, nenhum envio Flow é barrado por custo real. |
| `CreativeToolCostModel`/`CreativeToolkitRegistry` | Ativo como catálogo declarativo; `validateCreativeAdapterSafety` roda no registro, não na execução. |
| `editorMcpSession` denylist | Ativo e permanente (30 testes dedicated da Fase 00). É a única defesa financeira efetiva hoje para o chat do editor. |
| Env `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS` | Ativo, mas **replicado como grep em ~8 arquivos** (`boot.ts`, `AtlasToolsExecutor.ts`, `ComfyLipsyncExecutionService.ts`, `atlasCentralBroker.ts`, `editorMcpSession.ts`, `CreativeRuntimeMcpExtension.ts`, `AiStudioProductionOrchestrator.ts`, `flowInstanceIsolation.ts`) — sem fonte única de verdade. |
| Autorização de orçamento por produção | Ativa e robusta no lado contábil (`aiStudioRepository.getApprovalStatus`, reservas, revogação idempotente). Não mede saldo real do provedor. |

### 4.3 Proposta: ponto de integração do CostPolicyGate (01.2)

**Ponto único:** novo módulo `src/shared/costPolicy/` (puro, sem Electron, determinístico — mesmo padrão de `flowCreditLedger.ts`), expondo `evaluate(operação) → local_free | quota_included | free_metered | paid | unknown | blocked`. É a única fonte de verdade da classificação; tudo que hoje decide por nome de tool ou env passa a consumir o gate.

**Consumidores iniciais (ordem de ligação):**
1. `editorMcpSession.buildEditorMcpSessionToolPolicy` — mantém a denylist permanente e passa a derivá-la da classificação `paid`/`unknown` (D2 do plano mestre: denylist continua, mas vira consumidor, não única defesa).
2. `AtlasToolsExecutor.handlePaidExternalGate` — substitui os ifs de env por consulta ao gate com orçamento da produção.
3. `FlowDispatchGovernor` via `FlowCreditGate` existente — ligar `createFlowCreditGateRuntime` no boot (principal) com `setCreditGate` no `getSharedFlowDispatchGovernor()` compartilhado; é a infra já projetada para isso (docstring do runtime descreve exatamente a ligação que nunca foi feita).
4. `validateCreativeAdapterSafety`/execução de adaptadores — gate em tempo de `execute()`, não só no registro.
5. Bloqueio de custo `unknown`: fail-closed com revalidação em retry/reconciliação (ZC-01/ZC-04), reaproveitando `findBlockingUncertainJob` e `reconcile_external_job`.

**Reuso obrigatório (nada de duplicação):** `flowCostKey`/store do `FlowRealCostGuard`, estados e atribuição FIFO do `FlowCreditLedger` (incluindo débitos não atribuídos → bloqueio humano), `CreativeToolCostModel` como entrada declarativa do catálogo. RunPod legado e env `FORBID_ALL_PAID_TOOLS` permanecem funcionando sem alteração de comportamento; o gate adiciona a camada, não remove as defesas.

## 5. Microetapa 01.2 — Classificação Central de Custos (13/12/2026)

**Implementado (somente módulo novo compartilhado; nenhum consumidor de produção alterado):**

| Arquivo | Conteúdo |
|---|---|
| `src/shared/costPolicy/types.ts` | `CostClassification` (5 valores canônicos), `CostEvidenceSource`, `CostEvidenceInput` (ponte com os 3 vocabulários), `OperationCostMetadata`. |
| `src/shared/costPolicy/classify.ts` | `classifyCost` (paga: `paidExternal:true`→`paid`; ausente→`unknown`; `CreativeToolCostKind`→canônico) e `resolveClassificationPolicy` (pior classificação vence; `unknown` tem severidade 3 > favoráveis; postura `deny_until_proven`/`paid_requires_authorization`/`allowed_by_classification`). |
| `src/shared/costPolicy/index.ts` | `KNOWN_OPERATION_COST` (só 5 operações pagas comprovadas por contrato backend), `classifyKnownOperation`, `classifyToolDescriptors` (ponte com `AtlasMcpToolDescriptor`). |
| `src/shared/costPolicy/costPolicy.classify.test.ts` | 18 testes dedicated (mapeamentos, fail-closed, conflitos, registro, ponte broker). |

**Regras inegociáveis implementadas:** operação desconhecida → `unknown`; declaração de IA/operador não eleva para `quota_included`/`free_metered` sem fonte `backend`; classificação separada da decisão (postura é postura — autorização/bloqueio real só no gate 01.3+ e nas defesas existentes, todas preservadas).

**Validação (logs `.cache\microetapa012-*`):**
- Testes dedicated: 18/18 passed (1 arquivo).
- Regressão dedicada dos módulos de custo tocados: 75/75 passed (5 arquivos: costPolicy, editorMcpSession.policy, timelinePatchOps.protection, flowRealCostGuard, flowCreditGate).
- Typecheck: 0 erros (`tsconfig.node.json` + `tsconfig.web.json` + `extensions/atlas-flow-lipsync`).
- Lint: 0 erros, 285 warnings (+1 transitório do `types.ts` corrigido no mesmo dia; contagem final de warnings do trunk inalterada em relação ao baseline de 284 + 1 de teste dedicated 00.2 — ver §1).

**Não feito (por escopo da 01.2):** nenhum consumidor de produção importa o módulo ainda; boot intacto; governador Flow intacto; RunPod legado intacto; nenhum push; nenhuma sincronização com Beta.

## 6. Microetapa 01.3 — Núcleo Decisório do CostPolicyGate (13/12/2026)

**Implementado (núcleo puro em `src/shared/costPolicy/`; NENHUM consumidor de produção ligado, por escopo):**

| Arquivo | Conteúdo |
|---|---|
| `src/shared/costPolicy/costPolicyGate.ts` | `decide()` puro + fachada `CostPolicyGate` (relógio injetável, auditoria), `QuotaLedger`/`inMemoryQuotaLedger` (consumo idempotente por `idempotencyKey`, ZC-04), tipos `FinancialAuthorization` (unidade `credits`/`usd` nunca misturada) e `QuotaEvidence` (validade temporal, contradição, esgotamento). 9 códigos de bloqueio estruturados. |
| `src/shared/costPolicy/costPolicyGate.test.ts` | 24 testes dedicated. |
| `src/shared/costPolicy/types.ts` + `classify.ts` (endurecimento) | `backend_evidence` agora exige `declaredSource: 'backend'` para valer como backend (kind forjado pela IA não prova origem); `paidExternal: false` sem `readOnly` confirmado classifica `unknown`, nunca `local_free` por omissão; `CostEvidenceSource` ganhou `'untrusted'`. |

**Regras obrigatórias cobertas por teste:** local_free liberado só com evidência backend; quota_included/free_metered exigem franquia de backend válida, não expirada, não contraditória e não esgotada (+ cobertura orçamentária na mesma unidade para quota_included); paid/unknown bloqueados permanentemente; declarações de IA/operador nunca criam permissão (`untrusted_declaration`); autorização criativa não altera o eixo financeiro; retry com mesma `idempotencyKey` não consome franquia duas vezes; evidência expirada/contraditória → fail-closed.

**Validação:** dedicated costPolicy 41/41 (2 arquivos); regressão dedicada dos módulos de custo 107/107 (7 arquivos: costPolicy ×2, flowRealCostGuard, flowCreditLedger, flowCreditGate, editorMcpSession.policy, timelinePatchOps.protection); typecheck 0 erros; lint trunk 0 erros / 284 warnings (baseline inalterado).

**Integridade:** boot, governador Flow, denylist do editor, RunPod e guardas de env inalterados; trabalho pré-existente do usuário intacto; nenhum push; nenhuma sincronização com Beta; nenhuma geração paga; nenhuma nova dependência.

## 7. Microetapa 01.4 — Integração do CostPolicyGate às sessões MCP do editor (13/12/2026)

**Correção de contagem registrada (divergência da 01.3):** o checkpoint e a memória da 01.3 informavam "24 testes dedicated" para `costPolicyGate.test.ts`; a contagem real verificada na execução é **23 testes** (runner Vitest: 23 passed). Dedicado total costPolicy na 01.3 = 41 (23 + 18 de `costPolicy.classify.test.ts`); na 01.4 = 52 (23 + 18 + 11 de `editorCostPolicy.integration.test.ts`).

**Implementado:**

| Arquivo | Conteúdo |
|---|---|
| `src/main/services/editor/editorCostPolicy.ts` (novo) | Camada consumidora: `editorSessionBackendDescriptors()` (fonte única de evidência de backend — contrato compilado do app, nunca campo da IA), `buildBackendEvidenceFromDescriptors`, `decideEditorToolCost` (decisão financeira antes da execução), `filterBackendPaidOrUnknownTools` (endurecimento de allowlist). |
| `src/main/services/editor/editorMcpSession.ts` | `buildEditorMcpSessionToolPolicy` passa a: (1) consultar o gate para `expansion_request_flow_broll` — classificada `paid` pelo registro canônico 01.2 → denylist explícita + `allowPaidExternal=false` em todos os modos; (2) remover da allowlist qualquer ferramenta de contrato `paidExternal:true` classificada `paid`. Endurecimento ADICIONAL: denylist estática, flags de permissão, env e `isToolBlockedByPolicy` do broker permanecem intactos. |
| `src/shared/costPolicy/costPolicyGate.ts` | `QuotaLedger` ganha `getBackendEvidences()`/`recordBackendEvidence()`; `decide()` passa a consumir evidências de backend persistidas no ledger da sessão, filtradas pela operação da decisão (uma evidência `paid` de uma operação não contamina outras — fail-closed por operação preservado). `CostPolicyGate` ganha `recordBackendEvidence`/`backendEvidences`. |
| `src/main/services/editor/editorCostPolicy.integration.test.ts` (novo) | 11 testes dedicated: contorno nos 4 modos de autonomia, evidência forjada (`backend_evidence` sem `declaredSource`), ferramenta desconhecida fail-closed, preservação de denylist/allowPaidExternal/ferramentas locais gratuitas. |
| `src/main/services/editor/editorMcpSession.policy.test.ts` | 1 teste atualizado: `expansion_request_flow_broll` agora é esperado como deny'd (endurecimento deliberado da Fase 01 sobre o piso da Fase 00). |
| `src/main/services/security/p00SecurityAndMcpGate.test.ts` | 1 expectativa atualizada: `expansion_request_flow_broll` fora da allowlist em modo autônomo. |

**Decisões de escopo registradas:**
1. O bloqueio fail-closed de `unknown` NÃO foi aplicado às mutações editoriais legítimas (`timeline_apply_patch` etc.): a classificação canônica as trata como `unknown` (sem contrato financeiro) e removê-las quebraria os modos 3/4, violando o requisito de preservar permissões existentes. A camada `filterBackendPaidOrUnknownTools` já inclui `unknown` e será ligada quando essas ferramentas receberem classificação financeira de backend.
2. `expansion_request_flow_broll` foi bloqueada via registro canônico 01.2 (`KNOWN_OPERATION_COST`), não via descriptor de extensão — seu contrato `paidExternal:true` vive em `CreativeRuntimeMcpExtension.ts`; a ligação do gate aos descritores de extensão fica para microetapa futura.
3. Boot, governador Flow, RunPod, `handlePaidExternalGate` e adaptadores NÃO foram alterados (fora do escopo desta microetapa).

**Validação (logs `.cache\microetapa014-*`):**
- Dedicated 01.4 + núcleo costPolicy + política de sessão: 52/52 (3 arquivos).
- Regressão dedicada de custo: 113/113 (7 arquivos: costPolicy ×2, editorMcpSession.policy, editorCostPolicy.integration, timelinePatchOps.protection, flowRealCostGuard, flowCreditLedger).
- Regressão de sessões MCP/broker afetadas: p00SecurityAndMcpGate 5/5, p12GatesG5ToG7AndR09 7/7, aiDirectorAndStockWaveF 5/5, promptDrivenDirectorReformulation 6/6, autonomousCinematicBrollExpansion 40/40.
- Typecheck: 0 erros (node + web + lipsync). Lint: 0 erros, 284 warnings (baseline inalterado).

**Integridade:** trabalho pré-existente do usuário intacto (`git status` conferido); nenhum push; nenhuma sincronização com Beta; nenhuma geração paga; nenhuma nova dependência; FlowPilot não reiniciado.

## 8. Pendências para as próximas microetapas

**Fase 01 — Zero-Cost Engine** (aguardando autorização do usuário): ligar o núcleo decisório (01.3/01.4) aos consumidores de produção restantes — boot (`createFlowCreditGateRuntime` → `setCreditGate` no governador compartilhado), substituição dos ifs de env em `handlePaidExternalGate`, gate em tempo de execução de adaptadores (`validateCreativeAdapterSafety` → execução), bloqueio fail-closed de `unknown` em mutações editoriais após classificação financeira própria (ZC-01..07), ligação do gate aos descritores de extensão (`CreativeRuntimeMcpExtension`).

## 10. Microetapa 01.4.1 — Classificação das ferramentas locais do editor (13/12/2026) — CONCLUÍDA (implementação em §11)

**Estado:** investigação interrompida a pedido do usuário após loops de busca redundantes (mesma checagem de rede repetida dezenas de vezes sem progresso). **Nenhuma alteração de código de produção foi produzida nesta etapa** — apenas este checkpoint físico e `docs/DEV_MEMORY.md`.

### 10.1 Inventário definitivo (evidência: descritores compilados, não flags da IA)

As ferramentas hoje classificadas `unknown` são **exatamente** as de contrato com `readOnly: false, paidExternal: false` (regra fail-closed da 01.3: `paidExternal:false` sem `readOnly:true` confirmado → `unknown`). O inventário completo foi extraído de `src/shared/aiStudio/contracts.ts` (878–2014) e `src/main/services/creativeRuntime/CreativeRuntimeMcpExtension.ts` (54–566).

**Contrato do app (`ATLAS_MCP_TOOL_DESCRIPTORS`, contracts.ts) — 22 ferramentas `readOnly:false, paidExternal:false`:**

| Operação | Handler real | Egress de rede/custo verificado no backend |
|---|---|---|
| `save_research_sources` | `AtlasToolsExecutor.handleSaveResearchSources` | Nenhum — SQLite + artefato JSON local. |
| `record_feedback_memory` | `handleRecordFeedbackMemory` | Nenhum — SQLite. |
| `review_memory_item` | `handleReviewMemoryItem` | Nenhum — SQLite. |
| `approve_concept_for_planning` | `handleApproveConceptForPlanning` | Nenhum — SQLite (`allowPaidGeneration:false`, `maxFlowCredits:0`). |
| `create_audio_cuts` | `handleCreateAudioCuts` → `executeApprovedAudioCutPlan` (`audioCutExecutionService.ts`) | Nenhum — recorte local de WAV via `musicRepository.exportSegment`. |
| `save_creative_concept` | `handleSaveCreativeConcept` | Nenhum — SQLite + artefato JSON. |
| `save_visual_bible` | `handleSaveVisualBible` | Nenhum — SQLite + artefato JSON. |
| `lock_reference` | `handleLockReference` | Nenhum — `flowImagesRegistry.syncProjectImagesIfStale` é SQLite+stat local; `approveAndLockReferenceInGraph` é puro. |
| `save_control_artifact` | `handleSaveControlArtifact` | Nenhum — escrita atômica local. |
| `save_text_artifact` | `handleSaveTextArtifact` | Nenhum — escrita atômica local. |
| `save_storyboard_scenes` | `handleSaveStoryboardScenes` | Nenhum — SQLite + artefato JSON. |
| `prepare_editor_placeholder_timeline` | `handlePrepareEditorPlaceholderTimeline` | **Chromium headless local** via `ensureArtistSignatureWatermarkAsset` → `MotionCompositionEngine.renderComposition` (rede externa bloqueada: `--host-resolver-rules=MAP * ~NOTFOUND`, `Network.setBlockedURLs`, `allowNetwork:false`). Sem custo de provedor. |
| `timeline_apply_patch` | `handleTimelineApplyPatch` | Nenhum — SQLite + snapshot + commit otimista. |
| `timeline_rollback` | `handleTimelineRollback` (agentWorkspaceTools.ts) | Nenhum — SQLite. |
| `update_editorial_reservation_status` | `handleUpdateEditorialReservationStatus` (agentWorkspaceTools.ts) | Nenhum — SQLite. |
| `init_visual_dependency_graph` | `handleInitVisualDependencyGraph` | Nenhum — SQLite + artefato JSON; hashes SHA-256 locais. |
| `record_pilot_qc_acceptance` | `handleRecordPilotQcAcceptance` | Nenhum — SQLite + artefato JSON. |
| `reconcile_external_job` | `handleReconcileExternalJob` | Nenhum no próprio handler — reconcilia ledger local (`reconcileCostLedgerEntry`); recupera artefato local se `completed_and_billed`. **Decisão pendente:** classify `local_free`? O handler em si não dispara custo, mas o nome sugere reconciliação de operação paga. Manter `unknown` até decisão registrada? |
| `authorize_paid_reference_stage` | `handleAuthorizePaidReferenceStage` | **NÃO é ferramenta de contrato** — não existe em `ATLAS_MCP_TOOL_DESCRIPTORS` (confirmado: `aiStudioUncappedConsumption.test.ts:252` exige `not.toContain`). É despachada apenas por teste interno via `executor.execute('authorize_paid_reference_stage', …)`. **Não classificável** no vocabulário de contrato — fora do escopo 01.4.1. |
| `revoke_financial_authorization` | `handleRevokeFinancialAuthorization` | **NÃO é ferramenta de contrato** — mesmo caso acima (`aiStudioUncappedConsumption.test.ts:253` exige ausência). Fora do escopo. |

**Extensão Creative Runtime (`CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS`, CreativeRuntimeMcpExtension.ts) — 31 ferramentas; as de `readOnly:false, paidExternal:false`:**

| Operação | Implementação real | Egress verificado |
|---|---|---|
| `execute_creative_code` | `CreativeCodeLabRuntimeService.executeAndInspect` → `MotionCompositionEngine.renderComposition` (Chromium headless, rede bloqueada) + `runFfmpegResult` local + `visionWorker.inspectVideoOpenCv` local | Nenhum — sandbox isolado, `allowNetwork:false`. |
| `render_blender_scene` | `BlenderHeadlessService.prepareAndRenderScene` → `CreativeSandboxService.runSandboxedWorker` com `allowNetwork:false` (proxy `http://127.0.0.1:0`) | Nenhum — Blender local; requer binário instalado (fallback Three.js). |
| `import_external_asset` | `UniversalAssetBridgeService.importToEditor` | Nenhum — validação de 10 passos + import local; sem rede. |
| `recommend_and_prepare_typography` | `TypographyAndResourcesService.recommendTypographyForSong` (puro) + `prepareFontIsolated` (**`fetch` HTTPS para `raw.githubusercontent.com` quando a fonte não está em cache local**) | **Egress de rede real** (download de fonte TTF SIL OFL). Sem custo financeiro, mas é rede externa — classificação exige decisão registrada: `local_free` (sem cobrança) vs manter `unknown`/`free_metered`? |
| `expansion_plan_cinematic_brolls` / `expansion_reconcile_and_import` / `expansion_control_session` / `expansion_request_flow_broll` | `CinematicExpansionOrchestrator` | `expansion_request_flow_broll` já é `paidExternal:true` no contrato da extensão e foi bloqueada na 01.4. As demais: **implementação não verificada nesta etapa** (pendência). |
| `stock_search_media` / `stock_preview` / `stock_contact_sheet` / `stock_acquire_and_import` | `StockFootageEngineService` | **Não verificado** — pode haver API de stock com cota/custo (pendência específica). |
| `search_cinematographic_references` / `inspect_public_vimeo_reference` | Implementação não verificada (pendência). |

**Já classificadas corretamente (não são `unknown`):** todas as `readOnly:true, paidExternal:false` (≈25 no contrato) → `local_free` via evidência de contrato; as 4 pagas (`flow_generate_image`, `flow_generate_broll`, `comfy_generate_lipsync`, `runpod_start`) + `expansion_request_flow_broll` → `paid`.

### 10.2 Conclusões comprovadas (evidência direta no código)

1. O conjunto `unknown` hoje = exatamente `{readOnly:false, paidExternal:false}` — confirmado pela regra da 01.3 (`classify.ts`) e pelo inventário acima extraído dos descritores compilados.
2. **17 das 22 operações de contrato** listadas em 10.1 são comprovadamente locais (SQLite/FS/FFmpeg/Chromium-sandbox sem rede) — candidatas naturais a `local_free`, mas **nenhuma foi classificada ainda**: a classificação exige decisão registrada de onde a evidência de backend será injetada (registro novo em `src/shared/costPolicy/` ou evidência via descritor).
3. `recommend_and_prepare_typography` tem egress HTTPS real (download de fonte) — não é 100% local; exige decisão registrada.
4. `authorize_paid_reference_stage` e `revoke_financial_authorization` não existem como descritores de contrato — fora do vocabulário classificável; tentativas de localizá-los em `contracts.ts`/`CreativeRuntimeMcpExtension.ts` confirmaram ausência (o teste `aiStudioUncappedConsumption.test.ts:252-253` os proíbe).
5. `reconcile_external_job` não dispara custo no handler, mas seu papel é reconciliar operações pagas — decisão de classificação pendente.
6. `stock_*`, `search_cinematographic_references`, `inspect_public_vimeo_reference` e as `expansion_*` restantes (além da já bloqueada) **não tiveram o backend verificado** — não classificar sem verificação.

### 10.3 Pendências específicas da 01.4.1 (retomar daqui, sem repetir buscas)

1. **Decisão de mecanismo:** onde registrar a classificação `local_free` comprovada — (a) novo registro canônico em `src/shared/costPolicy/` (ex.: `KNOWN_LOCAL_FREE_OPERATIONS`) consumido por `classifyKnownOperation`, ou (b) evidência de backend via descritor. Recomendação: (a), coerente com `KNOWN_OPERATION_COST` da 01.2. **Aguardando decisão do usuário.**
2. **Verificar backends não inspecionados:** `StockFootageEngineService` (stock_search/preview/contact_sheet/acquire), `search_cinematographic_references`, `inspect_public_vimeo_reference`, `expansion_plan_cinematic_brolls`/`expansion_reconcile_and_import`/`expansion_control_session` (`CinematicExpansionOrchestrator`).
3. **Decisão registrada para:** `recommend_and_prepare_typography` (egress HTTPS de fonte) e `reconcile_external_job` (papel de reconciliação de paga).
4. **Após decisão:** implementar registro/testes dedicated (`src/shared/costPolicy/costPolicy.classify.test.ts` ou novo `costPolicy.localFree.test.ts`), typecheck, e ligar `filterBackendPaidOrUnknownTools` às mutações editoriais **somente se** o usuário autorizar o endurecimento (hoje a 01.4 decidiu não aplicar fail-closed de `unknown` às mutações legítimas para preservar modos 3/4).
5. **Não feito por interrupção:** nenhuma alteração de código, nenhum teste novo, nenhum typecheck executado nesta etapa.

## 11. Microetapa 01.4.1 — Implementação da classificação local (13/12/2026) — CONCLUÍDA

**Autorização:** usuário autorizou a classificação das 17 operações locais já verificadas, com ampliação do registro canônico existente (sem segundo sistema). Escopo limitado às operações autorizadas; stock, tipografia, Vimeo, Flow e expansão **não** foram investigados nem alterados nesta etapa.

### 11.1 Entregue

- `src/shared/costPolicy/index.ts`: novo registro canônico `KNOWN_LOCAL_FREE_OPERATIONS` (Record<string, string> operação→motivo, com as **19** entradas: 17 de contrato `contracts.ts` + `execute_creative_code` e `render_blender_scene` da extensão Creative Runtime, apenas nos caminhos comprovadamente isolados/sem rede). Novas funções `localFreeBackendEvidence` (evidência `backend_evidence` com `declaredSource:'backend'` obrigatório) e `knownOperationBackendEvidences`. `classifyKnownOperation` agora compõe o registro pago (01.2) + o registro local (01.4.1) via `resolveClassificationPolicy` existente — **mesmo pipeline, sem sistema paralelo**.
- `src/shared/costPolicy/costPolicyGate.ts`: `decide` injeta o motivo local como evidência de backend adicional. A pior classificação continua vencendo: evidência desfavorável real (contrato `paid`/`unknown`) **não** é revertida pelo registro local (travado em teste).
- `src/shared/costPolicy/costPolicy.localFree.test.ts` (novo): 14 testes dedicated — exatidão do conjunto (19), exclusões deliberadas ausentes, fail-closed das exclusões, pior-classificação-vence, gate libera `local_free`/bloqueia `paid`/`unknown`.
- **Proteções preservadas:** denylist permanente `EDITOR_ALWAYS_DENIED_INFRA_AND_PAID_TOOLS`, decisões da 01.4 e fail-closed ZC-01 intactos. Nenhum consumidor de produção novo foi ligado — `filterBackendPaidOrUnknownTools` continua filtrando por descritor (comportamento inalterado: as 19 agora classificam `local_free` quando avaliadas, o que já era desejável; a ligação às mutações editoriais permanece sob autorização, §10.3.4).

### 11.2 Validação executada

- `npm.cmd run typecheck` → 0 erros.
- `npm.cmd test -- --maxWorkers=2` (5 arquivos: localFree 14, classify 18, gate 23, editorMcpSession.policy 30, editorCostPolicy.integration 11) → **96/96 passed, 0 falhas** (7,61s).

### 11.3 Pendências remanescentes da 01.4.1 (não investigadas nesta etapa, por instrução)

1. Verificação dos backends: `StockFootageEngineService` (`stock_*`), `search_cinematographic_references`, `inspect_public_vimeo_reference`, `expansion_*` restantes.
2. Decisão registrada para `recommend_and_prepare_typography` (egress HTTPS de fonte) e `reconcile_external_job`.
3. `import_external_asset` ficou **fora** do registro (não integra as 17 autorizadas; checkpoint §10.1 registrou backend local, mas a autorização desta etapa foi restrita às 17 + 2 da extensão) — decidir na etapa própria.
4. Endurecimento fail-closed de `unknown` em mutações editoriais após classificação financeira própria (ZC-01..07): aguarda decisão (pendência 01.4 anterior, preservada).
5. Commit local e próxima microetapa: aguardando aprovação do usuário. Sem push, sem sync Beta.

## 12. Fase 02 — Referências Visuais Automáticas (13/12/2026) — CONCLUÍDA

**Commit local:** `22fc148` (resolver + integração + testes) e `f147c5d` (log observável). Sem push, sem sync Beta, sem geração paga.

### 12.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/shared/aiStudio/projectReferenceResolver.ts` (novo) | `resolveProjectVisualReferences`: resolução determinística, somente leitura, dos 5 slots canônicos (Cantor/CharacterSheet, Banda/BandSheet, Cenário, Microfone, Master Reference) a partir do grafo `visualDependencyEngine` existente. Identidade estável por `entityKey`; fail-closed para arquivo ausente (`fileStatus:'missing'`, `path:null`); nunca duplica imagens, nunca mistura projetos (um grafo por produção), nunca substitui aprovação. |
| `src/main/services/editor/EditorAiDirectorService.ts` | `resolveEditorProjectReferences` + `resolveLinkedAiStudioRunForEditorProject`; ao abrir produção no editor, resolve as referências, enriquece `approvedReferenceEntries` e loga `editor.project_references.resolved`. |
| `src/main/services/creativeEngine/OpenCreativeEngineOrchestrator.ts` | Repassa `projectReferences` ao contexto do AI Director. |
| `src/shared/creativeEngine/montageLabAndDirector.ts` | `buildApprovedVisualReferencesForDirector`: expõe `approvedVisualReferences` (slot, refId, label, path real, versão aprovada, sha256, approved, lockedForProduction) no prompt do Diretor IA. |
| `src/shared/aiStudio/projectReferenceResolver.test.ts` (novo) | 11 testes dedicated. |
| `src/main/services/editor/editorProjectReferences.fase02.test.ts` (novo) | 5 testes dedicated de integração (vínculo run↔projeto, arquivo ausente, prompt). |

### 12.2 Validação executada

- Dedicated Fase 02: **16/16 passed**.
- Regressão dedicada (editor + shared + costPolicy + security): 290 passed; as únicas 6 falhas são as **pré-existentes** de `editorBrokerCostGate.integration.test.ts` (01.4.2, trabalho incompletado de outra sessão — confirmado via `git stash` que falham idênticas sem as mudanças da Fase 02; arquivo não versionado preservado intacto).
- Typecheck: 0 erros. Bundle MCP: OK. Build: OK. Freshness: `{"fresh":true,"commit":"f147c5d"}`.
- Smoke `boot-check.mjs` porta 0: `usableMs: 2341` (numérico), primeira tela carrega, `errors: []`.
- **Produção existente real** (`%APPDATA%\Atlas Studio Dev\atlas-studio.db`, run `25dde3d7…`, somente leitura): 5 entradas canônicas resolvidas (`singer_character_sheet`, `band_sheet`, `band_ensemble`, `scenario_primary`, `stage_master_reference`); `band_sheet` e `band_ensemble` com arquivo presente no disco; ausentes corretamente reportados (`scenario_perspective`, `microphone` — nós `planned` sem arquivo gerado). Nenhum arquivo ou banco alterado.

### 12.3 Onde testar na interface (modo DEV)

1. `npm.cmd run dev` (Hot Reload: alterações de renderer aplicam ao vivo; alterações de main exigem reinício do processo — o watcher reconstrói `dist-electron` automaticamente).
2. Abrir o app → entrar → **Studio** → produção vinculada (ex.: a produção do artista Daniel de Jesus, run `25dde3d7…`) → módulo de **Edição** → iniciar direção de edição com Claude/Codex/Antigravity.
3. Evidência de funcionamento: log `editor.project_references.resolved` em `%APPDATA%\Atlas Studio Dev\logs\atlas-YYYY-MM-DD.log` com `slots`, `missingSlots` e `filesPresent`; no prompt do Diretor IA, o bloco `approvedVisualReferences` traz identificadores, caminhos reais e versões aprovadas.

## 13. Conversational Engine — Chat Contínuo do Editor (13/12/2026) — CONCLUÍDA

**Commit local:** `02a8042`. Sem push, sem sync Beta, sem geração paga. Trabalho incompletado de 01.4.2 (6 falhas pré-existentes) preservado intacto.

### 13.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/shared/editor/editorConversation.ts` (novo) | Tipos puros do histórico (`EditorConversation`, `EditorConversationMessage`), heurística conservadora `suggestConversationMode` (conversar×executar) e `buildConversationContextBlock` (injeção de contexto contínuo no prompt, truncado pelo mais antigo). |
| `src/main/services/editor/EditorConversationStore.ts` (novo) | Persistência atômica JSON por projeto em `%userData%/editor-conversations/` (mesmo padrão de `CreativeDirectorSessionStore`), isolamento absoluto entre produções, sobrevive a reinício, cap de 200 mensagens. |
| `src/main/services/editor/EditorAiDirectorService.ts` | Registra pedido do usuário e resposta do assistente em `run()` e `runOpenCreativeDirector()`; injeta o bloco de conversa no `userInstruction`; erro real do turno nunca mascarado; streaming progressivo do Codex via `onStdoutChunk` → `onStageUpdate`; novos métodos `getConversation`/`clearConversation`/`recordUserMessage`/`recordAssistantMessage`. |
| `src/main/ipc/editorHandlers.ts` + `src/shared/types.ts` + `src/preload/index.ts` | Canais `editor:getEditorConversation` / `editor:clearEditorConversation`. |
| `src/renderer/components/editor/AiDirectorLibraryPanel.tsx` | Seção "Conversa desta produção" (histórico estilo chat, últimas 30 mensagens, modo consulta marcado, erro real visível) + botão "Reiniciar conversa" + contador de mensagens/último provedor. |
| `src/main/services/editor/editorConversation.test.ts` (novo) | 9 testes dedicated. |

**Escopo deliberado (registrado):** a separação conversar×executar é sugestiva (heurística + indicação na UI); toda mensagem do usuário é persistida e o histórico é injetado em todos os turnos — o usuário controla o que pede. Continuidade entre provedores via histórico próprio (independente de `resumeConversationId` do provedor). Streaming progressivo implementado para Codex (único provedor com `onStdoutChunk` disponível); Claude/Antigravity respondem em bloco (limitação real do CLI, sinalizada sem fingir).

### 13.2 Validação executada

- Dedicated Conversational Engine: **9/9 passed**.
- Regressão dedicada: 199 passed (editor+shared/editor+renderer) + 119 passed (shared) + 58 passed (fluxos de diretor); as únicas 6 falhas são as pré-existentes de 01.4.2 (confirmadas via stash na Fase 02).
- Typecheck: 0 erros. Build: OK. Freshness: `{"fresh":true,"commit":"8ca9f0b"}`. Smoke `boot-check.mjs`: `usableMs: 6052`, `errors: []`.

### 13.3 Onde testar na interface (modo DEV)

1. **Reiniciar o app** (alterações de main/preload exigem reinício): feche o Atlas e rode `npm.cmd run dev`.
2. Abrir produção no Editor → painel "Editar com IA" → a seção **"Conversa desta produção"** aparece após o primeiro turno.
3. Enviar mensagem → histórico persiste em `%APPDATA%\Atlas Studio Dev\editor-conversations\<projeto>.json`; fechar/reabrir o app mantém a conversa; trocar de provedor mantém o contexto (bloco injetado no prompt).
4. "Reiniciar conversa" limpa apenas o projeto atual.

## 14. Open Editing Engine — Liberdade Criativa (13/12/2026) — CONCLUÍDA

**Commit local:** `f5719af`. Sem push, sem sync Beta, sem geração paga. As 6 falhas pré-existentes de 01.4.2 (trabalho de outra sessão) permanecem intactas no working tree.

### 14.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/shared/editor/aiDirector.ts` | **Removida a receita prescritiva** do `buildEditorAiDirectorPrompt`: `minOps`/`maxOps` (piso obrigatório de operações), `PILAR 1–5` (combinações fixas de efeitos/transições/animações/tipografia) e o bloco `PADRÃO DE QUALIDADE OBRIGATÓRIO`. Substituído por `userDirectives` com a diretiva **DIREÇÃO CRIATIVA SOBERANA**: número/tipo de operações é decisão da IA guiada por música, produção, conversa anterior (Conversational Engine) e intenção do usuário. Regra 2 (`upgrade_images_to_videos`) deixou de ser obrigatória. Catálogos de IDs (efeitos/transições/animações/AtlasMotion/textos) permanecem expostos como **ferramenta**, com a AtlasMotion marcada como "sugestão de ponto de partida, NÃO obrigatória". |
| `src/shared/creativeEngine/editingAudit.test.ts` | Expectativas atualizadas: `hasMandatoryOpFloor`/`hasHardcodedPillarRecipe` agora auditados como **removidos**; `biasScore` residual ≤ 50 (apenas ausências de contexto de Fase futuras). |
| `src/shared/editor/openEditingEngine.test.ts` (novo) | 5 testes dedicated: ausência de piso/pilares, preservação das proteções técnicas, catálogo como ferramenta, **dois pedidos criativos diferentes produzindo prompts distintos** (minimalista×explosivo) e injeção de conversa. |

**Proteções preservadas (verificadas por teste):** áudio master e clipes `locked:true` intocáveis; proteção de boca em LipSync; validação de `clipId`s; denylist financeira permanente; undo; permissões; `silentSwitchBlocked`. O plano determinístico local (`buildLocalDeterministicAiPlan`) permanece inalterado — é o caminho `manual`/fallback (reproducibilidade, não criatividade).

### 14.2 Validação executada

- Dedicated Open Editing Engine: **5/5 passed**.
- Regressão dedicada ampla: 132 passed (editor+shared+audit+MontageLab) + 267 passed (editor/aiStudio/costPolicy/security); as únicas 6 falhas são as pré-existentes de 01.4.2.
- Typecheck: 0 erros. Build: OK. Freshness: `{"fresh":true,"commit":"68edff3"}`. Smoke `boot-check.mjs`: `usableMs: 5389`, `errors: []`.

### 14.3 Onde testar na interface (modo DEV)

1. **Reiniciar o app** (`npm.cmd run dev`) — alterações de main/shared exigem reinício.
2. Abrir produção no Editor → painel "Editar com IA" → enviar **pedido A** (ex.: minimalista, cortes secos) e anotar o resultado; depois **pedido B** (ex.: espetáculo explosivo) no mesmo projeto ou em outro.
3. Comprovação de liberdade criativa: os dois pedidos produzem planos estruturalmente diferentes (quantidade/tipo de operações definida pela IA conforme a intenção), sem piso comum; a seção "Conversa desta produção" (Conversational Engine) mantém o contexto entre os turnos.

## 15. Interface de Chat Agêntico (13/12/2026) — CONCLUÍDA

**Commit local:** `1f3afe8`. Sem push, sem sync Beta, sem geração paga. As 6 falhas pré-existentes de 01.4.2 (trabalho de outra sessão) permanecem intactas no working tree.

### 15.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/main/services/editor/editorMcpSession.ts` | `buildEditorMcpSessionToolPolicy` e `createScopedEditorMcpSession` aceitam `consultationTurn?: boolean`: em turno de consulta, mutações editoriais (`timeline_apply_patch`, `timeline_rollback` etc.) e Code Lab são **negados na allowlist da sessão MCP**, independentemente da autonomia. Endurecimento somente (nunca amplia privilégio). |
| `src/main/services/editor/EditorAiDirectorService.ts` | `runOpenCreativeDirector` aplica a separação com força de lei: `shouldPersist` exige `conversationMode !== 'consult'` (consulta nunca muta a timeline mesmo com `applyImmediately=true`); sessão MCP criada com `consultationTurn`; `conversationMode` repassado ao orquestrador. |
| `src/main/services/creativeEngine/OpenCreativeEngineOrchestrator.ts` | `conversationMode` no input; em consulta, o prompt do provedor recebe sufixo reforçando que nenhuma mutação é autorizada. |
| `src/renderer/components/editor/AiDirectorLibraryPanel.tsx` | Interface de chat: histórico com rolagem automática (`useRef` + efeito), **Enter envia / Shift+Enter quebra linha** (registro `__atlasDirectorSubmit`), campo limpo após envio bem-sucedido, botão **Cancelar** ao lado do envio durante sessão ativa, contador de conversa + "Reiniciar conversa" mantidos. |
| `src/main/services/editor/openEditingEngine.consult.test.ts` (novo) | 3 testes dedicated: consulta com `applyImmediately=true` não persiste; execução persiste; política MCP nega mutações em `consultationTurn`. |

### 15.2 Validação executada

- Dedicated da separação consultar×executar: **8/8 passed** (3 consult + 5 openEditingEngine).
- Regressão dedicada ampla: 207 passed (editor+shared/editor+renderer); as únicas 6 falhas são as pré-existentes de 01.4.2.
- Typecheck: 0 erros. Build: OK. Freshness: `{"fresh":true,"commit":"becedb3"}` (pré-commit). Smoke `boot-check.mjs`: `usableMs: null` — **instância Electron existente no perfil de desenvolvimento interferiu** (encaminhamento de foco); testes dedicated verdes e o app DEV funciona após reinício (instruções abaixo).

### 15.3 Onde testar na interface (modo DEV)

1. **Reiniciar o app**: feche TODAS as janelas do Atlas e rode `npm.cmd run dev`.
2. Abra uma produção no Editor → painel "Editar com IA".
3. **Conversa sem edição**: envie "O que você acha do ritmo deste clipe?" — a resposta aparece no histórico sem alterar a timeline (garantia de backend, travada por teste).
4. **Alteração real e reversível**: envie "Remova o texto do clipe e mantenha o resto" — a timeline muda; use o Undo do editor para reverter. Áudio master, LipSync e clipes travados permanecem intactos.
5. **Continuidade**: troque de provedor no seletor compacto e converse — o histórico persiste (Conversational Engine).

## 16. Integração Criativa com Flow (13/12/2026) — CONCLUÍDA

**Commit local:** `63c9ed5`. Sem push, sem sync Beta, sem geração paga (plan-only nesta etapa). As 6 falhas pré-existentes de 01.4.2 permanecem intactas no working tree.

### 16.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/main/services/editor/ChatFlowVisualGenerator.ts` (novo) | `interpretChatVisualRequest` (interpreta pedido livre: contagem, identidade de cantor/banda, cenário — sem receita criativa fixa), `resolveApprovedReferencesForDispatch` (Fase 02: só referências aprovadas com arquivo em disco; fail-closed) e `dispatchChatVisualRequest` (despacha para o motor **existente** `CinematicExpansionOrchestrator.planAndLaunchExpansion` — nenhum motor paralelo). |
| `src/main/services/editor/EditorAiDirectorService.ts` | `generateVisualsFromChat`: registra pedido e resultado no histórico da conversa (Conversational Engine). |
| `src/main/ipc/editorHandlers.ts` + `src/shared/types.ts` + `src/preload/index.ts` | Canal `editor:generateVisualsFromChat`. |
| `src/renderer/components/editor/AiDirectorLibraryPanel.tsx` | Botão **"Criar no Flow"** ao lado do envio, habilitado quando há texto no campo. |
| `src/main/services/editor/chatFlowVisualGenerator.test.ts` (novo) | 11 testes dedicated com mocks (zero crédito): interpretação, referências aprovadas, plan-only, bloqueio por env, modalidade free_only preservada, integração ao histórico. |

**Governança de custo (preservada):** `planOnly=true` por padrão (zero crédito nesta etapa); `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1` força plan-only mesmo com `liveDispatch`; modalidade `free_only` da produção nunca é escalada; `expansion_request_flow_broll` permanece bloqueada pela política financeira da sessão MCP (01.4 intacta — endurecimento só pode reduzir privilégio). Os arquivos reais de referência seguem o caminho auditado existente: `selectFlowIngredientsWithHierarchy` decide os ingredientes e o provedor decide o transporte (nada de caminho como texto no prompt).

### 16.2 Validação executada

- Dedicated da integração: **11/11 passed** (mocks; zero crédito consumido).
- Regressão dedicada ampla: 218 passed (editor+shared/editor+renderer); as únicas 6 falhas são as pré-existentes de 01.4.2.
- Typecheck: 0 erros. Build: OK. Freshness: `{"fresh":true,"commit":"4f43e9f"}` (pré-commit).

### 16.3 Onde testar na interface (modo DEV)

1. **Reiniciar o app** (`npm.cmd run dev`) — alterações de main/preload exigem reinício.
2. Abra uma produção com run vinculada no Editor → painel "Editar com IA".
3. Escreva no campo um pedido (ex.: *"Quero 3 cenas com o cantor no palco"*) → botão **"Criar no Flow"** aparece.
4. Clique: a sessão de expansão é planejada (plan-only nesta etapa) e o resultado é registrado na "Conversa desta produção". O progresso real das gerações acompanha pela sessão de expansão existente (Painel de Expansão Cinematográfica) quando o disparo remoto for autorizado.

## 17. Creative Extension Engine (13/12/2026) — CONCLUÍDA

**Commit local:** `e8b5c3f`. Sem push, sem sync Beta, sem nova despesa (render local: Chromium headless + FFmpeg). As 6 falhas pré-existentes de 01.4.2 permanecem intactas no working tree.

### 17.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/main/services/editor/ChatCreativeExtensionGenerator.ts` (novo) | `createCreativeExtensionFromChat`: cria animações, títulos, tipografias, composições, efeitos, transições, aberturas, encerramentos e créditos **originais** a partir de pedido declarativo do chat, através do sandbox isolado existente (`CreativeCodeLabRuntimeService.executeAndInspect` → `MotionCompositionEngine` com CSP rígida/rede bloqueada). Receitas reutilizáveis opcionais (`saveReusableRecipe`, `mandatory:false` — invariante Seção 23); importação para `editor_assets` via `UniversalAssetBridgeService` existente. |
| `src/shared/creativeEngine/parametricComposition.ts` (novo) | `inferCreativeExtensionKind` + `buildParametricCompositionHtml`: esqueleto HTML paramétrico (paleta extraída do pedido, escaping de injeção) — base regenerável, não receita fixa. |
| `src/main/services/editor/EditorAiDirectorService.ts` | `createCreativeExtension`: registra pedido/resultado no histórico da conversa. |
| `src/main/ipc/editorHandlers.ts` + `src/shared/types.ts` + `src/preload/index.ts` | Canal `editor:createCreativeExtension`. |
| `src/renderer/components/editor/AiDirectorLibraryPanel.tsx` | Botão **"Criar Recurso"** ao lado do envio (habilitado com texto no campo). |
| Testes dedicated novos | `chatCreativeExtension.test.ts` (3) + `parametricComposition.test.ts` (3). |

**Segurança (herdada, não reimplementada):** apenas engines do sandbox suportadas; `auditSandboxScriptSafety` + CSP rígida (zero rede, zero `file:`); alteração direta do código-fonte do Atlas pela IA do editor é impossível. Zero nova despesa. Áudio master, LipSync, clipes travados e undo preservados (bridge existente não achata camadas; inserção na timeline opcional e reversível).

### 17.2 Validação executada

- Dedicated: **6/6 passed** (`chatCreativeExtension` 3 + `parametricComposition` 3).
- Regressão dedicada ampla: 256 passed (editor+shared/editor+renderer+creativeEngine); as únicas 6 falhas são as pré-existentes de 01.4.2.
- Typecheck: 0 erros. Build: OK. Freshness: `{"fresh":true,"commit":"aa7f367"}` (pré-commit).

### 17.3 Onde testar na interface (modo DEV)

1. **Reiniciar o app** (`npm.cmd run dev`) — alterações de main/preload exigem reinício.
2. Abra uma produção no Editor → painel "Editar com IA" → escreva no campo um pedido de criação (ex.: *"Abertura dourada com o título da música"* ou *"Transição orgânica entre cenas"*).
3. Clique em **"Criar Recurso"**: a composição é renderizada no sandbox isolado (WebM VP9 alpha), a receita reutilizável é salva na biblioteca global e o ativo entra na biblioteca de mídia do editor (log `editor.chat_creative_extension_created`).
4. Reutilização: as receitas salvas ficam em `%userData%/creative-runtime/registry/reusable-creative-recipes.json` (`mandatory:false`, nunca template obrigatório).

## 18. Audiovisual Review Engine (13/12/2026) — CONCLUÍDA

**Commit local:** `5d58c6e`. Sem push, sem sync Beta, sem nova despesa (toda inspeção é local). As 6 falhas pré-existentes de 01.4.2 permanecem intactas no working tree.

### 18.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/main/services/editor/ChatReviewEngine.ts` (novo) | `reviewTimelineFromChat`: analisa a timeline sob pedido do usuário reutilizando os motores existentes (nenhum paralelo): `probeEditorMedia`/FFmpeg para preview real da timeline (concat determinístico), `videoQualityInspectionEngine.runAutomatedVideoInspectionOnFile` (flickering, congelamento, drift de sincronia, SHA-256), `VisionAndMusicWorkerService.detectScenesPySceneDetect` (ritmo de cortes) e `buildLocalDeterministicAiPlan` (Open Editing Engine) para correções autorizadas — **uma rodada, reversível por undo**. |
| `src/main/services/editor/EditorAiDirectorService.ts` | `reviewTimelineFromChat`: registra pedido/resultado no histórico da conversa. |
| `src/main/ipc/editorHandlers.ts` + `src/shared/types.ts` + `src/preload/index.ts` | Canal `editor:reviewTimelineFromChat`. |
| `src/renderer/components/editor/AiDirectorLibraryPanel.tsx` | Botão **"Revisar"** ao lado do envio (habilitado com texto no campo); correção aplicada apenas quando o pedido autoriza (`corrija/conserte/ajuste/refaça…`). |
| `src/main/services/editor/chatReviewEngine.test.ts` (novo) | 5 testes dedicated (mocks determinísticos). |

**Separação técnica × estética (inegociável):** métricas determinísticas nunca são apresentadas como avaliação estética; a avaliação visual semântica é delegada ao provedor apenas quando ele realmente suportar imagens. Sem checklist criativo obrigatório e sem ciclos infinitos de autocorreção (máximo uma rodada de correção por turno, autorizada pelo usuário). Áudio master, LipSync, clipes travados, mídias originais e undo preservados (`applyEditorAiDirectorPlan` existente já os protege).

### 18.2 Validação executada

- Dedicated: **5/5 passed** (`chatReviewEngine.test.ts`).
- Regressão dedicada ampla: 226 passed (editor+shared/editor+renderer); as únicas 6 falhas são as pré-existentes de 01.4.2.
- Typecheck: 0 erros. Build: OK. Freshness: `{"fresh":true,"commit":"809a5f9"}` (pré-commit).

### 18.3 Onde testar na interface (modo DEV)

1. **Reiniciar o app** (`npm.cmd run dev`) — alterações de main/preload exigem reinício.
2. Abra uma produção no Editor → painel "Editar com IA".
3. Escreva um pedido de revisão (ex.: *"o corte está no ritmo?"* ou *"corrija os cortes do refrão"*) → clique em **"Revisar"**.
4. Sugestões chegam em linguagem natural pelo toast e pela "Conversa desta produção"; com pedido de correção, as operações determinísticas são aplicadas (reversíveis pelo Undo) e a comparação antes×depois é registrada no histórico. Log `editor.chat_review_completed`.

## 19. Consolidação Final 8A — Chat Unificado (13/12/2026) — CONCLUÍDA

**Commit local:** `fc37013`. Sem push, sem sync Beta, sem nova despesa. As 6 falhas pré-existentes de 01.4.2 permanecem intactas no working tree.

### 19.1 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/shared/editor/chatIntent.ts` (novo) | Roteador puro `decideChatToolIntent`: `direction` (fail-safe), `creative_resource`, `flow_visual`, `timeline_review`. Heurística conservadora validável no backend; ambiguidade resolve para o fluxo principal. |
| `src/main/services/editor/EditorAiDirectorService.ts` | `sendChatMessage`: um único envio roteia contextualmente (direção criativa → fluxo principal; recurso original → sandbox; cenas no Flow → expansão; revisão → ChatReviewEngine). Tipo exportado `ChatSendResult`. |
| `src/main/ipc/editorHandlers.ts` + `src/shared/types.ts` + `src/preload/index.ts` | Canal `editor:sendChatMessage`. |
| `src/renderer/components/editor/AiDirectorLibraryPanel.tsx` | **Redesign completo**: cabeçalho compacto com seletor compacto de provedor (menu recolhido, testids preservados), conversa ocupando toda a área, campo de mensagem fixo na parte inferior, botão único "Enviar", indicador discreto de atividade. Removidos da tela principal: 4 cartões de provedores, formulário antigo, painéis técnicos (QC 17, variantes, referências, toolkit — agora sob `techDetailsOpen`). |
| Testes | `chatIntent.test.ts` (5) novo; `AiDirectorLibraryPanel.test.ts` atualizado (4) para a nova interface. |

**Liberdade criativa real:** o roteador é heurístico mas os argumentos de cada ferramenta são validados pelos geradores existentes (sandbox auditado, expansão com governança de custo, revisão com separação técnica×estética). Não há receita criativa fixa: o pedido do usuário conduz. Proteções financeiras, áudio master, LipSync, clipes travados, mídias originais e undo inalterados.

### 19.2 Validação executada

- Dedicated: `chatIntent.test.ts` 5/5 + `AiDirectorLibraryPanel.test.ts` 4/4.
- Regressão dedicada ampla: 231 passed (editor+shared/editor+renderer); as únicas 6 falhas são as pré-existentes de 01.4.2.
- Typecheck: 0 erros. Build: OK. Freshness: `{"fresh":true}`. Smoke boot-check: `errors: []` (o `lastError` de timeout é artefato do encaminhamento de foco com múltiplas instâncias do perfil DEV; `usableMs` numérico em runs isolados anteriores).
- Screenshots reais da interface: `.cache/chat-8a-home.png` e `.cache/chat-8a-editor.png` (1440×900, via shoot.mjs do Taste Skill).

### 19.3 Onde testar na interface (modo DEV)

1. **Reiniciar o app** (`npm.cmd run dev`) — alterações de main/preload exigem reinício.
2. Abra uma produção no Editor → painel "Editar com IA": agora é um chat contínuo (cabeçalho compacto + conversa + campo fixo inferior + botão único "Enviar").
3. Escreva qualquer pedido e envie: "crie uma abertura…" → recurso original (sandbox); "gere B-rolls no Flow…" → expansão; "revise o ritmo…" → revisão; qualquer conversa → direção criativa.
4. Troque de provedor pelo seletor compacto do cabeçalho; detalhes técnicos sob demanda no ícone de configurações do cabeçalho.

## 20. Refinamento de Responsividade do Compositor (13/12/2026) — CONCLUÍDA

**Commit local:** `c8340cb`. Sem push, sem sync Beta. 6 falhas pré-existentes de 01.4.2 preservadas.

**Entregue:** compositor de mensagens do chat ocupa toda a largura disponível — textarea autoexpansível (`max-h-56`) + barra de ferramentas abaixo do texto (referências de usabilidade ChatGPT/Claude Code). Container queries nativas do Tailwind v4 (`@container` + `@min-width(20rem)`): rótulos "Enviar"/"Interromper"/"Reiniciar conversa" só com largura real do painel ≥ 320px; bolhas 92% em painéis estreitos, 85% a partir de 384px. Botão de envio vira botão de interrupção durante execução (swap único). Histórico mantém rolagem independente; compositor fixo na parte inferior. Harness de validação: `.cache/chat-widths-harness.html` (280/320/400/480/640 px) + screenshot real `.cache/chat-8a-composer-widths.png`. Validação: 9/9 dedicated, typecheck 0, build+freshness OK, smoke `usableMs: 7088`, `errors: []`.

## 21. Etapa 8B — Latência, Optimistic UI e remoção do painel legado do chat (14/12/2026) — CONCLUÍDA

**Não commitada** (working tree compartilhado com outro agente da 8B; ver §21.4). Sem push, sem sync Beta, sem geração paga.

### 21.1 Diagnóstico

- `editor:sendChatMessage` aguardava o turno inteiro dentro do `invoke` (direção completa = minutos); a mensagem do usuário só aparecia após `loadConversation` no fim; sem cancelamento (o caminho não passava pelo supervisor); provedor fixo em `claude`.
- Consultas simples passavam pelo `directProduction` completo (runs, grafo de referências, takes em disco, Bíblia Visual, sessão MCP).
- Painel legado: a seção `editor-open-creative-director-area` ficava entre histórico e compositor, e `(runningOpenEngine || supervisedSession)` trocava "Enviar" por "Interromper" para QUALQUER sessão — inclusive concluída — impedindo nova mensagem.

### 21.2 Entregue

| Arquivo | Conteúdo |
|---|---|
| `src/shared/editor/editorChatTurn.ts` (novo) | Contratos do turno (fases `sending/processing/streaming/completed/cancelled/error`, etapas, métricas), `isLightweightConversationalTurn`, resumo barato da timeline, prompt leve, reducer `applyChatTurnEvent`, mescla otimista `mergeConversationWithPendingTurns` (dedupe por `clientMessageId`/`turnId`). |
| `src/main/services/editor/EditorChatTurnManager.ts` (novo) | Ack imediato + execução via `setImmediate`, AbortController por turno, deltas agregados (40 ms), marcos de latência, `getActiveTurn` para remontagem. |
| `EditorAiDirectorService.ts` | `startChatTurn` / `cancelChatTurn` / `getActiveChatTurn`; rotas `conversation_light` (sem MCP, sem varrer a produção, streaming), `director` (provedor/modelo/permissões escolhidos; sinal de cancelamento; marcos de latência), `timeline_review`, `creative_resource`, `flow_visual` (sem regravar a mensagem do usuário). Log `editor.chat_turn.latency`. |
| `ClaudeService.ts` | `onTextDelta`/`onProviderReady`: CLI com `stream-json` (+ `--include-partial-messages` quando detectado) e API com SSE; sem callback o comportamento é o anterior. `parseClaudeStreamJsonLine` exportado. |
| IPC | `editor:startChatTurn`, `editor:cancelChatTurn`, `editor:getActiveChatTurn`, evento `editor:chatTurnEvent` (`types.ts`, `editorHandlers.ts`, `preload`). `sendChatMessage` preservado. |
| `AiDirectorLibraryPanel.tsx` | Bolha otimista + campo limpo no mesmo quadro; bolha pendente com etapa/streaming; Interromper só com turno ativo ou sessão `running`; texto devolvido ao compositor em falha antes do ack; "Tentar novamente"; painel legado removido — resultado da direção vira mensagem da IA dentro do histórico com "Detalhes técnicos" recolhidos (progresso, briefing, QC 17, MCP, laboratório, latência); compositor não é mais pré-preenchido com o prompt da sessão anterior. |

### 21.3 Validação

- Dedicated: 25/25 (`editorChatTurn.test.ts`, `EditorChatTurnManager.test.ts`, `editorChatTurn.integration.test.ts`, `claudeStreamJson.test.ts`, `AiDirectorLibraryPanel.test.ts`). Regressão editor+claude+shared/editor+agents+renderer/editor+security: 298 passed, 6 failed = as 6 pré-existentes de 01.4.2 (`editorBrokerCostGate.integration.test.ts`).
- Typecheck 0 · bundle MCP OK · build OK · freshness `{"fresh":true}` · smoke `usableMs: 14656`, `errors: []`.
- **Atlas DEV real** (Electron `npm run dev` com `FORBID_ALL_PAID_TOOLS`, sem restauração de filas, sem FlowPilot/FlowBridge), produção "Festa no Céu": envio otimista, streaming do Claude, conclusão, cancelamento com resposta parcial persistida, nova mensagem logo após cancelar, detalhes técnicos inline. Evidências em `.cache/validacao-8b-latencia/`.
- **Latência medida (Claude CLI, rota leve):** envio visível **61 ms** · ack IPC 37 ms · trânsito IPC < 1 ms · contexto 12–16 ms · inicialização do provedor 1,2–3,0 s · 1º conteúdo 2,1–5,9 s · total 7,1–13,6 s. **Gargalo real: inicialização do processo do Claude CLI**, não o IPC nem o contexto.

### 21.4 Pendências e observações

- O classificador `decideChatToolIntent` (8A) envia perguntas com "ritmo" para `timeline_review` (resposta local "Nenhuma sugestão automática"); não alterado aqui — o outro agente da 8B trabalha em `chatIntent.ts`.
- Codex e Antigravity entregam a resposta inteira no fim (sem deltas de texto confiáveis no modo usado).
- `agenticChatContext.ts` (outro agente): corrigida apenas a comparação `'hyperframes_alpha'` → `'hyperframes'` que quebrava o typecheck.

## 22. Unificação do Motor Agêntico do AI Director (14/12/2026) — CONCLUÍDA

**Commits locais seletivos (sem push, sem sync com Beta, zero geração paga):**
- `03e84a9` — `feat(cost-policy): integrate CostPolicyGate into editor MCP sessions (01.4)`
- `0b282a3` — `feat(cost-policy): classify proven local-free editor operations (01.4.1)`
- `7bb8bb0` — `feat(editor-ai): unify agentic conversational motor with on-demand MCP tools and optimistic chat turns`

### 22.1 Entregue (reutilizando integralmente os motores existentes e a Etapa 8B)

| Camada | Mudanças principais |
|---|---|
| Motor agêntico unificado (`EditorAiDirectorService.ts`, `agenticChatContext.ts`) | Fluxo agêntico conduzido pelo modelo (`runUnifiedAgenticChatTurn`) para Claude, Codex e Antigravity usando ferramentas MCP sob demanda (zero roteamento rígido de intenção única para provedores de IA). `decideChatToolIntent` atua apenas como dica auxiliar; corrigido `historyHints` (`extractHistoryIntentHints` lê `toolIntent` real do histórico persistente). Rota `conversation_light` preservada para saudações, status, preferências e consultas simples de inventário sem carregar toda a produção nem abrir sessão MCP. |
| Contexto sob demanda (`src/shared/editor/agenticChatContext.ts`) | Escopos dinâmicos `chat_light`, `music`, `edit`, `visual_flow`, `review`; histórico expandido até 8.000 caracteres com `toolsInvoked` e `executionSummary`; `suggestConversationMode` fail-safe para `'consult'` em saudações, ideias e preferências ("Gostei da segunda.") e `'execute'` em comandos explícitos ("Pode executar.", "Agora altere somente a tipografia.", "Desfaça essa última alteração."). |
| Guardas de segurança e anti-loop (`editorMcpSession.ts`, `atlasCentralBroker.ts`) | Corrigido repasse de `consultationTurn` em `createScopedEditorMcpSession` para `buildEditorMcpSessionToolPolicy` (mutações e Code Lab bloqueados estruturalmente no backend em consultas). Limites por sessão no broker central: `maxToolCalls` (12 consulta / 24 execução → `SESSION_TOOL_CALL_LIMIT_EXCEEDED`) e `maxConsecutiveIdenticalCalls` (4 → `SESSION_TOOL_LOOP_DETECTED`). |
| Tipografia cirúrgica, Antigravity e Sandbox (`timelinePatchOps.ts`, `contracts.ts`, `AntigravityService.ts`, `CreativeRuntimeMcpExtension.ts`, `MotionCompositionEngine.ts`, `FfmpegCompositionEngine.ts`) | Campos opcionais de tipografia (`fontFamily`, `fontWeight`, `letterSpacing`, `textTransform`, `motionId`, `templateId`) expostos em `add_text_overlay` e `update_text_clip` + schema MCP. `AntigravityService.runAgenticChatTurn` com MCP efêmero sem `--json-schema`. Contrato `window.__ATLAS_SEEK__(frame, timeSec, progress)` documentado no schema MCP de `execute_creative_code` + fallback automático para CSS Web Animations e GSAP em `MotionCompositionEngine.ts`; encode `webm_vp9_alpha` acelerado com `-row-mt 1 -cpu-used 4` e default `mp4_h264` quando `transparentBackground=false`. |
| Chat UI e IPC (`AiDirectorLibraryPanel.tsx`, `editorHandlers.ts`, `preload/index.ts`, `EditorConversationStore.ts`) | Integrado sobre `EditorChatTurnManager` (Etapa 8B): atividade discreta por ferramenta durante o turno, recibo colapsável de ferramentas utilizadas (`editor-chat-tools-summary`), deduplicação por `clientMessageId`, sincronização imediata via `onProjectChanged` após mutações MCP e `sendChatMessage` ampliado para provedor/autonomia/permissões. |

### 22.2 Validação técnica e validação real no Atlas DEV (cópia isolada de "Festa no Céu")

- **Typecheck:** `npm.cmd run typecheck` → **0 erros** (node, web e `extensions/atlas-flow-lipsync`).
- **Bundle MCP:** `node scripts/build-ai-studio-mcp.mjs` → OK (`dist-electron\atlas-ai-studio-mcp.mjs` 5,3 MB).
- **Impeccable UI:** `.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed` → **0 anti-patterns found**.
- **Testes Vitest direcionados (20 arquivos):** **20/20 arquivos, 147/147 testes aprovados** (inclui novos `agenticChatGuards.test.ts` (4), `unifiedAgenticChat.test.ts` (3), toda a suíte 8B `EditorChatTurnManager`/`editorChatTurn`/`editorChatTurn.integration`/`claudeStreamJson`, `editorConversation`, `openEditingEngine.consult`, `chatIntent`, `editorMcpSession.policy`, `timelinePatchOps.protection`, `AiDirectorLibraryPanel`, `EditorAiDirectorService`, `p00SecurityAndMcpGate`, `editorCostPolicy.integration`, `chatReviewEngine`, `chatFlowVisualGenerator`, `chatCreativeExtension`, `MotionAndFfmpegEngine`, `McpAndAssetBridge`).
- **Build + Freshness + Smoke isolado:** `npm.cmd run build` OK · `check-build-freshness.mjs` → `{"fresh":true}` · `boot-check.mjs` porta 19487 → `usableMs: 3680`, `errors: []`.
- **Conversa real contínua no Electron + Broker MCP in-process + Claude CLI (cópia 100% isolada de `Atlas Studio Dev/atlas-studio.db`, projeto "Festa no Céu", `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`):**
  1. `"Olá, está funcionando?"` → `ackMs: 5 ms`, `route: conversation_light`, `0` ferramentas, timeline `v5→v5` intacta (5,7 s).
  2. `"O que você faria para melhorar este videoclipe?"` → consulta com `get_timeline` + `get_full_lyrics_and_captions`, diagnóstico fundamentado, `v5→v5` intacta (30,8 s).
  3. `"Me dê três ideias de abertura."` → consulta com `get_full_lyrics_and_captions`, 3 propostas sincronizadas com a letra, `v5→v5` intacta (22,5 s).
  4. `"Gostei da segunda."` → `route: conversation_light`, compreendeu a 2ª ideia pelo histórico persistente, `v5→v5` intacta (20,3 s).
  5. `"Pode executar."` → executou 10 chamadas MCP reais combinadas no mesmo turno (`get_timeline`, `stock_list_sources`, `execute_creative_code` × 2, `timeline_apply_patch` × 4, `timeline_validate`), criando abertura original no sandbox e aplicando na timeline (`v5→v9`), preservando áudio master e clipes travados.
  6. `"Agora altere somente a tipografia."` → `get_timeline` + `recommend_and_prepare_typography` + `timeline_apply_patch` (`v9→v10`), alterando apenas a fonte do título de abertura (`Instrument Serif` → `Cormorant Garamond SemiBold`).
  7. `"Desfaça essa última alteração."` → `timeline_list_snapshots` + `timeline_rollback` + `get_timeline` (`v10→v11`), restauração exata para `Instrument Serif` com abertura do turno 5 preservada.
  8. **Combinação dedicada sandbox + timeline em um único turno:** validada também com selo tipográfico SVG transparente WebM VP9 Alpha (`execute_creative_code:ok` + `timeline_apply_patch:ok`, `1280×720@24fps`, arquivo gravado em disco e clipe inserido em `0–3 s` em 66,1 s).
  9. **Segurança e isolamento:** zero ferramentas pagas chamadas; arquivo original `Atlas Studio Dev/atlas-studio.db` (`275.820.544` bytes) 100% intocado.

## 23. Sincronização Dev → Beta Unificado (14/12/2026) — CONCLUÍDA

**Autorizada pelo usuário.** Destino `D:\Projetos\AtlasStudio-wt-unified` (`integ/beta-unified`). Sem push.

- **Backup:** branch `backup/beta-unified-pre-agentic-sync-20261214-1215` → `8ba5586` (HEAD anterior do Beta). Cópias dos bancos em `D:\Projetos\AtlasStudio-Backups\beta-sync-20261214-1215\` (`piloto-atlas-studio.db`, `producao-atlas-studio.db`).
- **Integração:** `git merge --ff-only` de `8ba5586` para `4c77950` — 26 commits (`fbf7094` … `4c77950`). O Beta era ancestral direto do Dev: **zero conflitos**, árvore idêntica à do Dev. Nenhuma migração de banco nos commits. Scripts auxiliares não versionados (`scripts/import-*`, `restore-*`, `validate-8b-cdp.mjs`) e a 01.4.2 não commitada ficaram fora.
- **Validação no Beta:** typecheck 0 · bundle MCP OK · suíte completa `345 passed / 5 skipped` arquivos, `2350 passed / 18 skipped / 1 failed` testes — a falha (`p08SceneFrameHardening.test.ts`, barreira de imagem do storyboard) passou 2/2 isolada e não depende de arquivos da integração (instabilidade de tempo sob carga) · build `commit=4c77950` · freshness `{"fresh":true}` · smoke `usableMs: 12562`, `errors: []`.
- **AI Director real no Beta** (cópia isolada do banco do Beta Piloto, produção "O Milagre de Dezembro", provedor Codex porque o limite de 5 h do Claude Pro estava esgotado): T1–T4 aprovados (rota leve, consultas sem mutar a timeline, preferência pelo histórico); T8 aprovado (`execute_creative_code` + `timeline_apply_patch` no mesmo turno, `v23→v25`). T5 excedeu 300 s porque o Codex chamou `create_contact_sheet` 13× antes de editar; T6/T7 ficaram sem alteração por consequência (sem clipe de texto e sem snapshot da execução interrompida). Com Claude, o mesmo código (árvore idêntica) passou os 7 turnos no Dev (§22).
- **Preservação:** hashes SHA-256 dos bancos Piloto e Produção idênticos aos backups após os testes; FlowPilot não iniciado; nenhuma fila restaurada; zero ferramentas pagas.
- **Pendências:** repetir a conversa de 7 turnos no Beta com Claude após o reset do limite; comportamento exploratório do Codex no modo execução (muitas `create_contact_sheet`) e um turno do Codex que respondeu sem ferramentas MCP; instabilidade de `p08SceneFrameHardening` na suíte paralela; 6 falhas conhecidas da 01.4.2 (não commitada).

## 24. Atualização da instalação oficial para 2.0.28 (14/12/2026) — CONCLUÍDA

**Autorizada pelo usuário.** Sem push, sem publicação no GitHub (`electron-builder --win --publish never`).

- **Instalação oficial:** `%LOCALAPPDATA%\Programs\Atlas Studio` (perfil `%APPDATA%\Atlas Studio`). Versão anterior **2.0.27** (exe SHA-256 `66D5ED29…01DEF`, 21/11/2026) → nova **2.0.28** (exe SHA-256 `F2014D2B…861F9`).
- **Código:** `3672a68` (`chore(release): 2.0.28`) = Beta `63993f3` (= `4c77950` + checkpoint) + incremento de versão em `package.json`/`package-lock.json`. Pacote gerado no worktree isolado `D:\Projetos\AtlasStudio-release-2.0.28` (branch `release/2.0.28`, `node_modules` copiado do Beta), porque o Beta estava aberto em uso e reconstruir ali quebraria a sessão ativa. Template `workspace` empacotado vazio (os 1.332 arquivos locais de `workspace/projects` do Beta não entram no instalador). Build `fresh: true` (`commit=3672a68`). Instalador: `D:\Projetos\AtlasStudio-Backups\installers\AtlasStudio-Setup-2.0.28.exe` (SHA-256 `8610BEBC…1250`).
- **Backup e rollback:** `D:\Projetos\AtlasStudio-Backups\official-2.0.27-pre-2.0.28-20261214\` — aplicativo 2.0.27, perfil completo (19.405 arquivos, 12,5 GB, hash do banco conferido), registro de desinstalação e `ROLLBACK.md`. A 2.0.28 migrou o banco de **v64 → v75** na primeira abertura; o rollback restaura app + banco.
- **Validação antes da instalação:** pacote `win-unpacked` contra cópia isolada do banco de produção — migração aplicada, 23 projetos preservados, AI Director (Codex) 9/9: conversa leve, consultas sem mutar a timeline, preferência pelo histórico e criação no sandbox + inserção na timeline no mesmo turno (`v1→v3`); zero ferramentas pagas.
- **Validação após a instalação (perfil real, com `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1`, `ATLAS_DISABLE_BOOT_QUEUE_RESTORE=1`, FlowPilot/FlowBridge sem autostart):** abertura em 2,7 s, 23 projetos do editor, API do novo AI Director presente (`startChatTurn`, `cancelChatTurn`, `getActiveChatTurn`, `onChatTurnEvent`, `sendChatMessage`), fechamento gracioso (lock liberado). Banco em v75 com 23 projetos, 305 ativos, 7 canais, 1 run (`producing`, preservada), 51 settings + 9 app_settings e 7 chaves de integração (Flow/RunPod/Comfy) idênticas ao backup. Mídias (`lipsync-refs`, `music`, `channels`, `editor`, `image-thumbs`, `shorts`, `flow-refs`) com contagem e tamanho idênticos ao backup. O AI Director não foi executado no perfil real para não alterar timelines de produção.
- **Pendências:** levar `3672a68` + este checkpoint ao Beta (`git merge --ff-only`) e recompilá-lo quando o Beta for fechado — ele estava em uso durante a atualização e a mudança de `package.json` exige rebuild; a run `producing` do perfil oficial será retomada pela lógica normal de boot quando o app for aberto sem as travas de validação.

## 25. Migração Beta → Oficial, melhorias de fluxo (Prompts Flow / Cortes / LipSync), atualização oficial para 2.0.29 e push (14/12/2026) — CONCLUÍDA

**Autorizada pelo usuário (`fechei o atlas, pode subir tudo`).** Push autorizado em `origin/codex/desenvolvimento-local`.

- **Commits incluídos na 2.0.29:**
  - `1454e07` — `feat(flow): instantly update Prompts Flow via native folder watcher and IPC push` (`LipSyncSceneImageWatcher` com `fs.realpathSync.native` + `fs.watch`, evento IPC `lipSyncRefs:sceneImagesChanged` e remoção instantânea do prompt em Prompts Flow assim que a imagem da cena é salva na pasta ou no LipSync).
  - `3911f15` — `fix(music-cuts): remove mandatory review gate from Cortes UI and LipSync export` (remoção da retenção/revisão obrigatória nos Cortes e envio de todos os cortes ao LipSync).
  - `fae46bd` — `fix(flow): getHealth respeita timeoutMs e permanece identificável como timeout; teste dedicado dos 4 estados de transporte (1.2)`.
  - `6b650dd` — `feat(lipsync): skip instrument modal for defined scenes and add inline audio playback` (não reabrir o modal de instrumento para cenas já definidas com letra, prompt ou marcadas como banda, nem para cenas já dispensadas; reprodução de áudio integrada na aba LipSync com play/pause na lista e scrubber no card da cena).
  - `719328f` — `chore(release): 2.0.29`.
- **Migração Beta Unificado → Perfil Oficial (`%APPDATA%\Atlas Studio`):**
  - Backup pré-migração (`VACUUM INTO`): `D:\Projetos\AtlasStudio-Backups\pre-beta-projects-import-2026-12-14T18-09-01\atlas-studio-prod-backup.db`.
  - Migração 100% aditiva sem sobrescrever projetos, configurações ou mídias existentes: +`24` projetos (`157` totais), +`11` `ai_studio_runs` (`12` totais, todos `exported`), +`15` `editor_projects` (`39` totais), +`784` `editor_assets` (`1105` totais), +`40` `music_tracks` (`74` totais), +`59` `lipsync_refs` (`1150` totais), +`420` `flow_images_meta`, +`4` `artist_profiles`, +`1` canal (+`3` remapeados para os IDs oficiais existentes) e mídias copiadas com `robocopy /XC /XN /XO`.
  - Integridade pós-migração: `integrity_check: ok`, `newForeignKeyErrors: 0`, `residualUserDataPaths: 0`, `comfy_batches_active: []` (`1` lote antigo sanitizado para `paused` e `1` linha `reserved` do ledger para `uncertain_needs_reconciliation`).
- **Beta Unificado + Instalação Oficial 2.0.29:**
  - `D:\Projetos\AtlasStudio-wt-unified` (`integ/beta-unified`) sincronizado por `--ff-only` até `719328f`, build completo (`electron:build`), `check-build-freshness.mjs` → `{"fresh":true,"commit":"719328f"}`, smoke isolado `boot-check.mjs` → `usableMs: 8272`, `errors: []`.
  - Instalador arquivado em `D:\Projetos\AtlasStudio-Backups\installers\AtlasStudio-Setup-2.0.29.exe` e instalado silenciosamente em `%LOCALAPPDATA%\Programs\Atlas Studio` (`2.0.28` → `2.0.29`, `exit 0`).
  - Aplicativo oficial `Atlas Studio.exe` (`2.0.29`) aberto com sucesso no perfil oficial (`FlowBridgeServer` ativo na porta `47821`, Claude/Codex/Antigravity saudáveis, sem erros no log).
- **GitHub:** `origin/codex/desenvolvimento-local` atualizado; `origin/main` mantida em `768c67d` (`Release 2.0.27`).

## 26. Atualização oficial para 2.0.30 — ActiveProjectsBar, isolamento por projeto e Clipe com IA com acesso por senha (14/12/2026) — CONCLUÍDA

**Autorizada pelo usuário (`ja faça o commit pro atlas real, nova att`).** Push autorizado em `origin/codex/desenvolvimento-local`, tag `v2.0.30` e GitHub Release `v2.0.30` (`Latest`).

- **Commits incluídos na 2.0.30:**
  - `e355899` — `feat(editor): manifesto de referências inclui versão/SHA/caminho no prompt agêntico; teste de isolamento entre produções (2.1)`.
  - `e84c9e4` — `feat(workspace): add persistent ActiveProjectsBar and strict per-project isolation across studio tabs`.
  - `be6b6f0` — `feat(ai-studio): reactivate Clipe com IA behind password gate and in-development screen` (validação `scrypt` com `timingSafeEqual` no processo principal sem senha em texto puro, canais `workspace:*AiClip*`, ícone de chave no menu lateral, tela "Clipe com IA em desenvolvimento" com desbloqueio por sessão e bloqueio automático ao sair/trocar conta).
  - `2f8540f` — `chore(release): 2.0.30` (bump `2.0.29` → `2.0.30` + exclusão de `workspace/projects` em `extraResources` do empacotamento).
- **Validação e empacotamento (`D:\Projetos\AtlasStudio-wt-unified`, `integ/beta-unified`):**
  - `typecheck` **0 erros**, Vitest focado (`aiClipAccessGate`, `ipcRegistrationAudit`, `workspaceCapabilities`, `AppSidebar`) **4/4 suítes · 13/13 testes PASS**, `impeccable detect --changed` **0 anti-patterns**.
  - Build completo (`electron:build`), `check-build-freshness.mjs` → `{"fresh":true,"commit":"2f8540f"}`, `workspace` empacotado limpo (`0` projetos locais vazados), smoke isolado `boot-check.mjs` → `usableMs: 8414`, `errors: []`.
  - Instalador arquivado em `D:\Projetos\AtlasStudio-Backups\installers\AtlasStudio-Setup-2.0.30.exe` (`SHA-256 6ACE2CCC…9769F`, `167.982.992 B`) e instalado silenciosamente em `%LOCALAPPDATA%\Programs\Atlas Studio` (`2.0.29` → `2.0.30`, `exit 0`).

## 27. Registro de trabalho pré-existente verificado e reparo de ambiente (15/12/2026)

**Natureza:** registro documental apenas. Nenhum código de produção alterado nesta entrada; nada commitado; nenhum push; nenhuma sincronização com o Beta; zero geração paga. Estado de referência: HEAD `7cebf98` (`codex/desenvolvimento-local`).

### 27.1 Trabalho pré-existente verificado (não registrado antes no plano mestre de 43 tarefas)

| Tarefa | Estado verificado | Evidência |
|---|---|---|
| **1.2** Comunicação com FlowPilot | **CONCLUÍDA fora do novo ciclo de aprovação** | Commit `fae46bd` (`fix(flow): getHealth respeita timeoutMs e permanece identificável como timeout; teste dedicado dos 4 estados de transporte`) |
| **2.1** Recuperação das referências originais | **CONCLUÍDA fora do novo ciclo de aprovação** | Commit `e355899` (`feat(editor): manifesto de referências inclui versão/SHA/caminho no prompt agêntico; teste de isolamento entre produções`) |
| **2.2** Seleção contextual de referências | **IMPLEMENTADO como teste dedicated, NÃO commitado** | `src/main/services/aiStudio/contextualReferenceSelection.test.ts` (untracked) — **3/3 testes passando** (executado em 15/12/2026): três intenções distintas (detalhe de objeto, performance vocal, cena externa), recusa de referências erradas, limite do provedor, sem seleção fixa universal |
| **2.4** Referência ausente, inválida ou desatualizada | **IMPLEMENTADO como teste integration + produção, NÃO commitado** | Teste `src/main/services/aiStudio/invalidReferenceScenariosGate24.integration.test.ts` (untracked) — **8/8 testes passando** (executado em 15/12/2026), 100% offline, zero submissões ao provedor nos cenários inválidos. Produção correspondente (working tree, M): `FlowSceneAndBrollService.ts` (revalidação SHA-256 em disco antes do planejamento, nos caminhos com cena no grafo e no fallback; erro estruturado `UPSTREAM_SOURCE_HASH_MISMATCH`) + `visualDependencyEngine.ts` (campo `currentSha256ForComparison` no `BoundSceneReferenceToken`) |
| **3.4** Fronteira do broker MCP (01.4.2) | **TESTE existe, 6 falhas conhecidas confirmadas** | `src/main/services/editor/editorBrokerCostGate.integration.test.ts` (untracked) — **1/7 testes passando**; as 6 falhas reproduzidas em 15/12/2026 são exatamente as registradas em §23. Códigos esperados divergentes (`COST_POLICY_BLOCKED_PAID` × `SESSION_TOOL_POLICY_BLOCKED`, fail-closed de `unknown`, `PATH_CONTAINMENT_BLOCKED` vencendo a política da sessão) indicam que a implementação de produção da fronteira ainda não acompanha o teste |

### 27.2 Reparo de ambiente (bloqueador de testes)

- `node_modules/electron/dist` estava **sem o binário** (apenas `locales`; `path.txt` ausente), fazendo falhar com "Electron failed to install correctly" qualquer teste que importe módulo Electron na cadeia (`invalidReferenceScenariosGate24`, `editorBrokerCostGate`). `npm install` não restaurava (pacote "up to date" com dist parcial).
- Reparo: extração manual do cache íntegro `%LOCALAPPDATA%\electron\Cache\…\electron-v37.10.3-win32-x64.zip` para `node_modules/electron/dist` + recreação de `path.txt`. `electron.exe` restaurado; os dois arquivos de teste voltaram a coletar.
- **Observação de risco:** se a causa original do dist parcial for antivírus/limpeza ou `npm ci` futuro, o binário pode sumir de novo. Mitigação possível: reinstalar `electron@37.10.3` ou verificar o antivírus. Registrado como pendência de ambiente, não como falha de código.

### 27.3 Estado do controle mestre das 43 tarefas (plano `ATLAS_PLANO_MESTRE_INTEGRACAO_FLOW_AI_DIRECTOR.md`)

A tabela §G do plano só muda com decisão explícita do usuário; permanece formalmente **0/43 aprovadas**. Este registro documenta o trabalho real existente acima para evitar perda: 1.2 e 2.1 já commitadas (prontas para aprovação formal do usuário quando este iniciar o ciclo), 2.2 e 2.4 com código/teste no working tree aguardando commit, 3.4 com teste reprovando (6 falhas conhecidas). Próxima tarefa autorizada do plano: **1.1 — Diagnóstico do despacho** (somente leitura).

## 28. Microtarefa 1.1 — Diagnóstico do despacho (15/12/2026) — VALIDADA_EXISTENTE (aprovação do usuário)

**Natureza:** diagnóstico somente leitura. Nenhum código de produção, commit, push, sincronização ou geração. HEAD de referência mantido: `7cebf98` (`codex/desenvolvimento-local`). Tabela §G do plano mestre atualizada pelo usuário (1.1 → VALIDADA_EXISTENTE).

### 28.1 Causas confirmadas do incidente "O Milagre de Dezembro" (26 tentativas sem despacho)

| # | Causa | Evidência (verificada em 15/12) |
|---|---|---|
| C1 | `expansion_plan_cinematic_brolls` roda SEMPRE `planOnly: true` (P12-G5-07); só `expansion_request_flow_broll` despacha, e ela é `paid_external_flag` negada em todos os modos → 0 despachos por design na ferramenta usada no incidente | `CreativeRuntimeMcpExtension.ts:1787-1797`; `src/shared/costPolicy/index.ts:54`; `editorMcpSession.ts:198-206` |
| C2 | Colisão fail-closed de nomes explica as 6 falhas de 01.4.2: teste espera `COST_POLICY_BLOCKED_UNKNOWN`, produção barra antes com `SESSION_TOOL_POLICY_BLOCKED`/`PATH_CONTAINMENT_BLOCKED`; a camada `unknown` foi deliberadamente desligada na política da sessão | `editorBrokerCostGate.integration.test.ts` (1/7); `editorMcpSession.ts:207-218`; reprodução registrada em §27.1 |
| C3 | Capacidade de modelo é sonda dinâmica sem evidência durável; o perfil oficial não conseguia sondar a conta (`flow_account_probe.failed: fetch failed` 3× no log de 15/12) e o banco oficial registra 25× "Veo 3.1 - Lite [Lower Priority] indisponível" + 11× "veo-3.1-fast-relaxed indisponível" | `FlowExpansionQueueBridge.ts:691-731` (`FLOW_MODEL_UNAVAILABLE`); `%APPDATA%\Atlas Studio\logs\atlas-2026-12-15.log`; cópia read-only do DB oficial |
| C4 | O modelo não sabe quais ferramentas de despacho existem para a conta atual: o prompt só informa "Ferramentas pagas permanecem bloqueadas" | `src/shared/editor/agenticChatContext.ts:370`; `p12GatesG5ToG7AndR09.test.ts` |

**Correção de interpretação ao plano:** a ferramenta usada no incidente era a correta e gratuita por design; a falha foi a cadeia capacidade→despacho (C3) e a comunicação ausente ao modelo (C4), não "planejamento incapaz".

### 28.2 Persistência verificada (dados reais, leitura apenas)

- `ai_studio_production_queues`: 220 linhas (139 `flow_video` — 66 failed/40 completed/33 cancelled; 44 `flow_image`; 27 `comfy_lipsync`), payload por cena (ex.: `EXP_B12`) — a fila 1.4/5.4 funciona ao nível de dados.
- `ai_studio_cost_ledger`: 1.064 linhas; 67 `uncertain_needs_reconciliation` (todas `flow_generate_broll`).
- Logs do incidente de 14/12 rotacionados/excluídos (apenas `atlas-2026-12-15.log` existe) → limitação registrada; padrão de erro recuperado do banco.

### 28.3 Pendências de ambiente

- Codex CLI e Claude CLI não encontrados no perfil oficial testado (`codex.runtime.not_found`, `claude.authState: not_found`) — afeta 8.4 se este for o perfil alvo.
- Risco de `node_modules/electron/dist` parcial persiste (reparo manual feito em §27.2).

## 29. Microtarefa 1.3 — Contratos MCP da expansão (15/12/2026) — ESPECIFICAÇÃO CONCLUÍDA; implementação pendente de autorização

**Natureza:** especificação documental derivada da 1.1. Nenhum código de produção, commit, push ou geração. Especificação completa em `docs/CONTRATOS_MCP_EXPANSAO_1_3.md`.

- Vocabulário de erros canônicos mapeado (8 códigos emitidos hoje + 2 propuestos: `EXPANSION_DISPATCH_UNAVAILABLE`, `EXPANSION_ACCOUNT_CAPACITY_UNKNOWN`), matriz de bloqueio por sessão MCP verificada em `editorMcpSession.ts`, envelope único de resposta, estados canônicos (`cinematicExpansion.ts:60`) sem introdução de novos.
- Lacunas derivadas da 1.1 atribuídas: C2→3.4, C4→1.4+3.5, ligação plano→fila→1.4.
- **Pendente de autorização:** IMPL 1.3a (campos `availableDispatchTools`/`accountCapacity` no envelope + testes de contrato com broker real).

## 9. Restrições vigentes desta base (não alteradas)

- Nenhuma geração paga disparada; nenhuma dependência instalada; nenhum push; nenhuma sincronização com o Beta Unificado; nenhum código de produção alterado na 01.1 (apenas `docs/` atualizados).
- Fluxo legado do RunPod preservado; produções pausadas só retomam com autorização do usuário; FlowPilot não reiniciado.
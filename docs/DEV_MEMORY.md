# DEV MEMORY — Atlas Studio (desenvolvimento local)

Registro de memória persistente de desenvolvimento, conforme `QWEN.md` §6. Entradas datadas, factuais, com evidência. Este documento não substitui `AGENTS.md` nem `docs/PLANO_MESTRE_EVOLUCAO_ATLAS.md`.

---

## 13/12/2026 — Microetapa 01.4.1: Classificação das ferramentas locais do editor — INTERRUMPIDA

**Estado:** investigação interrompida a pedido do usuário após loops de busca redundantes. **Nenhuma alteração de código de produção foi produzida** — apenas documentação (este arquivo e `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §10). Inventário completo, conclusões comprovadas e pendências específicas gravados no checkpoint físico §10.

**Conclusões comprovadas (evidência direta):** o conjunto hoje `unknown` = exatamente as ferramentas de `readOnly:false, paidExternal:false`; 17 das 22 operações de contrato (`contracts.ts`) são comprovadamente locais (SQLite/FS/FFmpeg/Chromium-sandbox sem rede); `recommend_and_prepare_typography` tem egress HTTPS real (download de fonte TTF); `authorize_paid_reference_stage` e `revoke_financial_authorization` não existem como descritores de contrato (fora do vocabulário classificável); `stock_*`, referências cinematográficas e `expansion_*` restantes têm backend não verificado.

**Pendências:** decisão de mecanismo (registro canônico novo em `src/shared/costPolicy/` vs evidência via descritor — recomendação: registro novo, coerente com `KNOWN_OPERATION_COST`); verificação dos backends restantes; decisões registradas para `recommend_and_prepare_typography` e `reconcile_external_job`. Detalhes em `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §10.3.

---

## 13/12/2026 — Microetapa 01.4: CostPolicyGate integrado às sessões MCP do editor

**Estado:** 01.4 concluída. Boot, governador Flow, RunPod, `handlePaidExternalGate` e adaptadores NÃO foram alterados (escopo reservado). Aguardando autorização para as próximas ligações.

**Correção de divergência da 01.3:** contagem real de `costPolicyGate.test.ts` é **23 testes dedicated** (não 24 como registrado). Dedicado costPolicy 01.3 = 41; 01.4 = 52 (23+18+11).

**Entregue:**
- `src/main/services/editor/editorCostPolicy.ts` (novo) — camada consumidora: `editorSessionBackendDescriptors()` (evidência de backend = contrato compilado do app, nunca campo da IA), `decideEditorToolCost` (decisão financeira antes da execução efetiva), `filterBackendPaidOrUnknownTools`.
- `src/main/services/editor/editorMcpSession.ts` — `buildEditorMcpSessionToolPolicy` consulta o gate: `expansion_request_flow_broll` (classificada `paid` via `KNOWN_OPERATION_COST` 01.2) vai para denylist + `allowPaidExternal=false` em todos os 4 modos; ferramentas de contrato `paidExternal:true` classificadas `paid` são removidas da allowlist. Endurecimento adicional: denylist estática, flags, env e `isToolBlockedByPolicy` do broker intactos.
- `src/shared/costPolicy/costPolicyGate.ts` — `QuotaLedger`/`CostPolicyGate` ganham `recordBackendEvidence`/`getBackendEvidences`; `decide()` consome evidências de backend persistidas, filtradas pela operação (sem contaminação entre operações).
- `src/main/services/editor/editorCostPolicy.integration.test.ts` (novo) — 11 testes dedicated (contorno nos 4 modos, evidência forjada, ferramenta desconhecida fail-closed, preservação de permissões locais gratuitas).
- Testes existentes atualizados (endurecimento deliberado): `editorMcpSession.policy.test.ts`, `p00SecurityAndMcpGate.test.ts` — `expansion_request_flow_broll` agora deny'd.

**Decisões de escopo:** bloqueio fail-closed de `unknown` não foi aplicado às mutações editoriais legítimas (que classificam `unknown` por ausência de contrato financeiro — removê-las quebraria modos 3/4); ligação do gate aos descritores de extensão (`CreativeRuntimeMcpExtension`) fica para microetapa futura.

**Validação:** dedicated 01.4+costPolicy+política 52/52; regressão dedicada de custo 113/113 (7 arquivos); regressão de sessões MCP 63/63 (p00 5/5, p12 7/7, waveF 5/5, promptDriven 6/6, brollExpansion 40/40); typecheck 0 erros; lint 0 erros / 284 warnings (baseline).

**Integridade:** trabalho pré-existente do usuário intacto (`git status` conferido); nenhum push; nenhuma sincronização com Beta; nenhuma geração paga; nenhuma nova dependência.

---

## 13/12/2026 — Microetapa 01.3: Núcleo Decisório do CostPolicyGate

**Estado:** 01.3 concluída (núcleo decisório implementado e testado). Aguardando autorização para 01.4 (ligações em consumidores de produção). Nenhum consumidor de produção foi ligado nesta microetapa: boot, governador Flow, denylist do editor, RunPod e guardas de env permanecem intactos.

**Entregue (módulo `src/shared/costPolicy/`):**
- `costPolicyGate.ts` — núcleo decisório: `decide()` puro, fachada `CostPolicyGate` (relógio injetável, trilha de auditoria), `QuotaLedger` + `inMemoryQuotaLedger` (consumo idempotente por `idempotencyKey`, ZC-04), `FinancialAuthorization`/`QuotaEvidence` tipados. Códigos de bloqueio estruturados: `unknown_cost_fail_closed`, `paid_blocked_permanently`, `no_valid_evidence`, `evidence_expired`, `evidence_contradictory`, `untrusted_declaration`, `quota_exhausted`, `no_financial_authorization`, `over_financial_budget`.
- `costPolicyGate.test.ts` — 23 testes dedicated (evidências falsificadas, franquia esgotada, autorização indevida, expiração, contradição, idempotência de retry, unidades nunca misturadas). [Contagem corrigida na 01.4: o registro original informava 24; runner Vitest confirma 23.]
- `types.ts` / `classify.ts` (ajustes de endurecimento): `CostEvidenceInput.backend_evidence` passou a exigir `declaredSource: 'backend'` para contar como backend — o discriminador `kind` sozinho não prova origem (IA pode forjar `kind`). `paidExternal: false` sem `readOnly: true` confirmado agora classifica `unknown` (fail-closed), não mais `local_free` por omissão. `CostEvidenceSource` ganhou `'untrusted'`.

**Regras implementadas (obrigatórias da 01.3):** local_free liberado só com classificação de backend; quota_included/free_metered exigem franquia de backend válida (não expirada, não contraditória, não esgotada) e, para quota_included, cobertura orçamentária do usuário na mesma unidade financeira (créditos nunca cobrem USD); paid/unknown bloqueados permanentemente; declarações de IA/operador nunca criam permissão; autorização criativa não remove restrição financeira (eixos separados por tipo).

**Validação:** dedicated costPolicy 41/41 (2 arquivos); regressão dedicada dos módulos de custo 107/107 (7 arquivos: costPolicy ×2, flowRealCostGuard, flowCreditLedger, flowCreditGate, editorMcpSession.policy, timelinePatchOps.protection); typecheck 0 erros; lint trunk 0 erros / 284 warnings (baseline inalterado). [Contagem de `costPolicyGate.test.ts` corrigida para 23 na entrada da 01.4.]

**Integridade:** trabalho pré-existente do usuário intacto (`AGENTS.md`, `assets.d.ts`, `HomePage.tsx`, `globals.css`); nenhum push; nenhuma sincronização com Beta; nenhuma geração paga; nenhuma nova dependência.

---

## 13/12/2026 — Microetapa 01.2: Classificação Central de Custos

**Estado:** 01.2 concluída. Aguardando autorização para 01.3 (CostPolicyGate completo + ligações).

**Entregue (módulo novo `src/shared/costPolicy/`, nenhum consumidor de produção alterado):**
- `types.ts` — `CostClassification` canônico (local_free/quota_included/free_metered/paid/unknown), `CostEvidenceSource`, `CostEvidenceInput`, `OperationCostMetadata`.
- `classify.ts` — `classifyCost` + `resolveClassificationPolicy` (pior classificação vence; `unknown` severidade 3; postura de política separada da classificação).
- `index.ts` — `KNOWN_OPERATION_COST` (apenas as 5 operações pagas comprovadas por contrato backend), `classifyKnownOperation`, `classifyToolDescriptors`.
- `costPolicy.classify.test.ts` — 18 testes dedicated.

**Validação (logs `.cache\microetapa012-*`):** dedicated 18/18; regressão dedicada dos módulos de custo 75/75 (5 arquivos); typecheck 0 erros; lint 0 erros.

**Regras implementadas:** desconhecida→unknown (fail-closed); declaração não comprova inclusão (só `source: backend` eleva); classificação ≠ autorização (postura é informativa; bloqueio real fica para 01.3+ e defesas existentes, todas intactas).

**Integridade:** nenhuma proteção existente removida; boot, governador Flow, RunPod legado, denylist do editor e env `FORBID_ALL_PAID_TOOLS` inalterados; nenhum push; nenhuma sincronização com Beta; nenhuma geração paga.

---

## 13/12/2026 — Microetapa 01.1: Mapeamento de Custos (análise somente leitura)

**Estado:** 01.1 concluída. Nenhum código de produção alterado, nenhuma dependência instalada, nenhuma geração paga disparada. Aguardando autorização para a 01.2 (implementação do CostPolicyGate).

**Entregue:** matriz de caminhos de custo registrada em `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md` §4 (operação · arquivo · proteção existente · classificação · lacuna) + proposta de ponto de integração do CostPolicyGate.

**Achados load-bearing confirmados no código:**
1. `createFlowCreditGateRuntime` (FlowCreditLedger + persistência JSON + amostrador de saldo) **não é ligado em nenhum ponto de produção** — `src/main/boot.ts` não o chama; `setCreditGate` só aparece na docstring do próprio runtime e em testes.
2. `new FlowRealCostGuard` só existe em `src/shared/flowRealCostGuard.test.ts` — a classe serial completa (preflight/settle de saldo real) é infra não ligada; só a chave `flowCostKey` é reutilizada.
3. `FlowDispatchGovernor.creditGate` pode ser `null` — sem gate ligado, nenhum envio Flow é barrado por custo.
4. Defesas ativas hoje: denylist estática em `editorMcpSession.ts` (paga tools sempre negadas do chat do editor); `isToolBlockedByPolicy` no broker (`atlasCentralBroker.ts:384-396`); bloqueio de env `ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS` replicado em ~8 arquivos (grep, não centralizado); `handlePaidExternalGate` em `AtlasToolsExecutor.ts:3528+`; tetos USD/créditos por autorização em `aiStudioRepository.getApprovalStatus`.
5. Lacunas mapeadas (detalhes na matriz do checkpoint): expansão do editor libera `expansion_request_flow_broll` (custoso) via `allowFlowNewImages` sem gate de saldo por produção; `paidExternal: true` declarado só em 4 tools + 1 extensão, sem classificação de custo único; classificação do plano (local_free/quota_included/free_metered/paid/unknown) não existe — dois vocabulários (`CreativeToolCostKind` e `FlowCostKey`) sem ponte.

**Ponto de integração proposto para o CostPolicyGate:** novo módulo único em `src/shared/costPolicy/` (puro, sem Electron), consumido pelo processo main e pelo broker; consumidores iniciais: `editorMcpSession.buildEditorMcpSessionToolPolicy`, `AtlasToolsExecutor.handlePaidExternalGate`, `FlowDispatchGovernor` (via `FlowCreditGate` existente) e futuros paths Ollama/Colab. Detalhe completo no checkpoint físico.

---

## 13/12/2026 — Fase 00 concluída (validação técnica final, Microetapa 00.2)

**Estado:** Fase 00 — CONCLUÍDA. Aguardando autorização do usuário para a Fase 01 (Zero-Cost Engine).

**Entregues na Fase 00 (implementação):**
- `docs/PLANO_MESTRE_EVOLUCAO_ATLAS.md` — plano mestre consolidado das specs 01/02/03, fases 00–08.
- `src/shared/aiStudio/timelinePatchOps.protection.test.ts` — 15 testes dedicated (proteções G3/T44 da timeline).
- `src/main/services/editor/editorMcpSession.policy.test.ts` — 30 testes dedicated (denylist de custo permanente).

**Validações da Microetapa 00.2 (todas com saída registrada em `.cache\microetapa002-*.log`):**
- Baseline: 326/331 arquivos, 2.195 passed/18 skipped testes, 0 falhas (run completo, 792,68s; log `.cache\fase00-suite-completa-20261213.log`).
- Lint: 0 erros, 284 warnings.
- Typecheck: 0 erros.
- Bundle MCP: `atlas-ai-studio-mcp.mjs` 5,3 MB gerado sem erros.
- Build: `dist` + `dist-electron` gerados (build-info `commit=8ba5586+dirty`).
- Freshness: `{"fresh":true}`.
- Smoke `boot-check.mjs`: `usableMs` numérico (24.307), primeira tela carrega, `errors: []`, exit 0.

**Correções obrigatórias registradas para a Fase 03 (Open Editing Engine):**
1. `insert_clip` sem `trackId` explícito não verifica sobreposição com clipes travados.
2. `place_broll_overlay` não verifica clipe travado sobreposto.
Decisão obrigatória na Fase 03: adicionar guarda de sobreposição travada a esses ops ou manter a assimetria documentada.

**Integridade confirmada:** nenhuma alteração do usuário perdida; nenhum código de produção alterado nesta microetapa; nenhum push, nenhuma sincronização com Beta, nenhuma geração paga, nenhuma nova dependência.

**Checkpoint físico:** `docs/checkpoints/ATLAS_EVOLUTION_CURRENT.md`.

**Próxima ação (aguardando autorização):** Microetapa 01.3 — CostPolicyGate completo (consumindo `src/shared/costPolicy/`; ligações no boot/governador; ZC-01..07).
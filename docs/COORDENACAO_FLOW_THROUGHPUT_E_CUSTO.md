# Coordenação — vazão do Flow e custo real (Claude ↔ Codex)

> Registro histórico de calibração. Desde a simplificação do Flow, o saldo compartilhado tem finalidade informativa. Os passos de orçamento obrigatório e de ativação de raias descritos abaixo pertencem à proposta de 1º de dezembro. [Decisão vigente e estado local](../ATLAS-STATUS.md)

Atualizado: 01/12/2026 ~22:45 UTC. Autor: sessão Claude "Resolução automática de itens pendentes".
Branch: `feat/flow-throughput-real-cost` (worktree `C:\Projetos\AtlasStudio-wt-throughput`), criada a partir de
`integ/beta-unified` @ `6585cf6`. **Não toca nos arquivos com alterações não commitadas da worktree unificada.**

## Contexto medido (não repetir)
`docs/PIPELINE_PERFORMANCE_BASELINE_2026-12-01.md` (no checkout principal): FlowPilot serial (1 imagem/80 s para 4
produções; fila interna 62 s > geração 51 s); −385 créditos reais com o FlowPilot registrando `credits: 0`.
As 4 produções foram PAUSADAS pelo usuário às 21:50 UTC — **não retomar automaticamente**.

## O que já está pronto nesta branch (commits `6793f5d`, `020b4bd`)
| Peça | Arquivo | Toca arquivo do Codex? |
|---|---|---|
| Razão de créditos reais multi-produção (atribuição de débito atrasado, orçamento por produção, reserva em voo, bloqueio de débito não atribuído) | `src/shared/flowCreditLedger.ts` (+teste) | não (novo) |
| Guard serial existente trazido da branch cinematic | `src/shared/flowRealCostGuard.ts` (+teste) | não (novo nesta linha) |
| Runtime: persistência JSON + amostrador do saldo real | `src/main/services/flow/flowCreditGateRuntime.ts` | não (novo) |
| Trava de crédito opcional no governador (`costKey`, `FlowCreditBlockedError`, `release({ submittedToFlow })`) | `src/main/services/flow/FlowDispatchGovernor.ts` | não (fora do diff do Codex) |
| Raias por projeto no FlowPilot + trava de envio + aba de controle (hook) | `flowCompat/flowPilotConcurrencyPatch.ts`, `flowPilotSelectorCompatHooks.ts`, `flowCompatRegistry.ts` | não |
| Capacidade efetiva lida do `/health` | `FlowPilotHttpProvider.ts` (linhas ~690, ~1050, ~1330) | **mesmo arquivo, regiões diferentes** das alterações do Codex (~1668+) |
| Variável repassada ao FlowPilot | `FlowPilotServiceManager.ts` | não |

Replay dos 117 jobs reais de 01/12: 355 dos 385 créditos atribuídos por produção (hoje: 16 de 46 débitos);
custo real aprendido = 5 por imagem (Nano Banana 2.1 e Pro).

## Calibração real (22:11–22:32 UTC, autorizada, 0 crédito gasto)
`docs/FLOW_CONCURRENCY_CALIBRATION_2026-12-01.md`: 55 → 32 s/imagem com 2 raias em regime; proporção e modelo
corretos em 6/6 com 2 abas gerando juntas. Defeito encontrado e corrigido (`6e3af73`): com raia aberta, selftest e
exclusão respondem "ocupado" — o item 5 abaixo (selftest ocupado ≠ falha do job) passa a ser OBRIGATÓRIO antes de ligar
as raias em produção. FlowPilot restaurado ao hook da linha unificada, 1 raia.

## O que falta e está nos arquivos do Codex (pedido de integração)
1. **Inicialização** (onde o governador compartilhado é usado pelo orquestrador): criar
   `createFlowCreditGateRuntime({ storePath: <userData>/flow-credit-ledger.json, readBalance })`, com
   `readBalance = provider.getCredits(true)` → `{ balance: flowBalance.credits, readAtMs: Date.parse(flowBalance.readAt) }`;
   `start()`; `getSharedFlowDispatchGovernor().setCreditGate(runtime.gate)`.
2. **Orçamento por produção**: `runtime.setBudget(runId, créditos)` a partir da configuração da produção (campo novo
   na produção + UI). Sem orçamento = 0 = só gratuito comprovado → com o custo real atual (5/imagem) a produção para
   com motivo claro, sem travar as outras.
3. **Produtores** (`ReferenceBatchService` ~1243, `SceneFrameBatchService` ~3776/~4090, orquestrador ~4234): passar
   `costKey: { model, kind, outputs, durationSec }` no `acquire`; tratar `FlowCreditBlockedError` como
   "aguardando orçamento" daquela produção (item recuperável na seção de atenção, sem laço de novas tentativas);
   `release({ ok:false, submittedToFlow:false })` quando falhar antes do clique de envio.
4. **`FREE_MODALITY_BECAME_PAID`**: manter como proteção até o item 1–3 estarem ligados; depois, trocar a pausa GLOBAL
   pela decisão por produção do razão.
5. **`FLOW_SESSION_BUSY`** no selftest: com as raias ligadas a aba de controle responde durante os jobs; com 1 raia,
   "ocupado com job" deve contar como sessão saudável, não como falha do job (71 falhas em 01/12).
6. **Importação imediata / download ∥ QC**: com raias, cada job conclui independentemente; o produtor deve persistir e
   enviar ao QC assim que o SEU job termina, sem esperar o restante do lote.

## Protocolo de ativação (não pular)
1. Integrar 1–3 e rodar a suíte completa.
2. Com as produções pausadas: reiniciar o FlowPilot com `ATLAS_FLOWPILOT_MAX_CONCURRENCY=2` (variável do processo do
   Atlas; o `FlowPilotServiceManager` repassa). Conferir `/health` → `atlasConcurrency.gatePatched=true`.
3. Teste real de calibração COM ORÇAMENTO AUTORIZADO PELO USUÁRIO (projetos de teste, não as 4 produções):
   2 projetos × 3 imagens; verificar modelo/proporção corretos em cada resultado (risco de configuração compartilhada
   entre abas), atribuição de débito por projeto e tempo total. Depois 3 e 4 raias, parando no primeiro erro de limite.
4. Medir "depois" com `scripts/perf/flowpilot_jobs_baseline.py` (mesmo método do "antes").

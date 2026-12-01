# Custo real no Google Flow: divergência registrada e proteção permanente

## 1. Divergência de cobrança (01/12/2026, projeto "Atlas Studio — Identidade · A Primeira Nota")

O catálogo do FlowPilot (`GET /models`) e o contador interno (`credits.jsonl`, campo `credits` de cada job) registraram
**0 crédito** para todas as imagens. O saldo real lido no painel do Flow (`GET /credits?flow=1`) mostra outra coisa:

| Janela (UTC) | O que rodou no FlowPilot | Saldo real | Queda |
|---|---|---|---|
| 15:16 → 15:26 | K00 · Nano Banana Pro · 4 saídas | 10.236 → 10.211 | 25 |
| 15:26 → 15:28 | K01 · Nano Banana Pro · 4 saídas | 10.211 → 10.206 | 5 |
| 15:28 → 15:29 | K01b · Nano Banana Pro · 4 saídas | 10.206 → 10.201 | 5 |
| 15:29 → 15:35 | K02 (falhou no download) + K03 · Nano Banana Pro · 4 saídas | 10.201 → 10.181 | 20 |
| 15:35 → 15:45 | K02, K04, K05, K06, K07 · Nano Banana 2.1 · 4 saídas | 10.181 → 10.181 (lido logo após cada job) | 0 |
| 15:45 → 16:21 | **nenhum job** | 10.181 → 10.141 | 40 (débito atrasado) |
| 16:21 → 16:26 | K04r · Nano Banana 2.1 · 4 saídas, 2 referências | 10.141 → 10.141 (lido logo após) | 0 |
| 16:26 → 16:27 | V1 falhou **antes de gerar** (nome do modelo) | 10.141 → 10.126 | 15 (débito atrasado) |
| 16:30 → 16:33 | **nenhum job** (saldo estável por 3 min antes) | 10.126 → 10.111 | 15 |

Conclusões:
1. **O catálogo não prova custo.** Nano Banana Pro e Nano Banana 2.1 com 4 saídas cobraram, apesar de constarem como 0.
   Os jobs do próprio Atlas com Nano Banana 2.1 e **1 saída** mantiveram o saldo estável por horas (10.876, 02:40–04:35 UTC).
2. **O Flow debita com atraso.** Uma leitura logo após o job não prova custo: o débito apareceu minutos depois.
3. **Há quedas sem job correspondente** (16:30 → 16:33). Origem fora do FlowPilot não identificada: uso manual da conta, a
   extensão do Atlas no Chrome ou débito atrasado ainda maior. O Beta estava parado (banco sem alteração desde 07:24).
4. Total observado de 10.236 → 10.111: **125 créditos** sem geração de vídeo. 55 antes da autorização de 120 créditos
   (Nano Banana Pro); o restante após.

### Vídeo (Veo 3.1 Fast, orçamento autorizado de 120 créditos, medido com a proteção)

| Job | Catálogo | Custo real liquidado | Observação |
|---|---|---|---|
| K04r · Nano Banana 2.1 · 4 saídas · 2 referências | 0 | 15 | débito atrasado (apareceu durante a tentativa do V1) |
| V1 1ª tentativa | 10 | 0 | falhou antes de gerar: o Flow mostra o modelo como "Veo 3.1 - Fast" |
| V1 · gota (início + fim) | 10 | 15 | provável débito atrasado residual somado |
| V2 · V3 · V4 · V5 · V6 | 10 cada | 10 cada | igual ao catálogo |
| Download 1080p do V5 | — | 0 | |
| Download 1080p do V1 | — | 10 | inconclusivo (upscale ou débito atrasado); fila de downloads interrompida pela proteção |
| **Total** | | **90 de 120** | |

## 2. Proteção permanente (`src/shared/flowRealCostGuard.ts`)

Módulo sem dependência do Electron, reutilizável no processo principal, em scripts e em testes.

- **Pré-envio:** lê o saldo real até ele ficar estável (duas leituras iguais); calcula o custo esperado pelo **maior** valor
  entre catálogo e custo já observado para o mesmo modelo/saídas/duração; bloqueia se o saldo não puder ser lido ou se o
  custo esperado não couber no orçamento autorizado restante.
- **Liquidação:** espera a janela de débito atrasado (padrão: 90 s mínimos, leituras a cada 20 s, 3 leituras iguais, até
  6 min); calcula o custo real; registra a observação e a divergência catálogo × real; sinaliza estouro de orçamento ou
  custo não verificado para quem chamou interromper o lote.
- **Aprendizado:** o maior custo real observado por chave persiste (`flow-cost-store.json`) e vence o catálogo nos
  próximos envios. O incidente de 01/12 está semeado: Nano Banana Pro (4 saídas) ≥ 25; Nano Banana 2.1 (4 saídas) ≥ 15.
- **Conservador por construção:** qualquer débito externo que aconteça durante um job conta contra o orçamento.
- Testes: `src/shared/flowRealCostGuard.test.ts` (7 casos, incluindo a reprodução do incidente e o débito atrasado).

Uso atual: `scripts/cinematic/flowpilot-brand.mjs` (orçamento persistente em `flow-budget.json`).

## 3. Integração proposta para todo o Atlas Studio (não aplicada nesta branch)

A pedido do usuário, a proteção deve servir ao Atlas inteiro. A integração toca o pipeline de produção, por isso fica
como proposta para uma decisão separada:

1. `FlowPilotHttpProvider.submitImage/submitVideo`: chamar `preflight` antes do `POST /jobs` e `settle` quando o job
   termina (em `getJob`), com o orçamento por produção vindo do gerenciador de custos da fábrica multiprojeto.
2. `FlowAccountCapabilitiesService`: exibir "custo real observado" ao lado do custo do catálogo em cada modelo.
3. Filas (`FlowVideoQueueService`, lotes de referências e frames): pausar o lote com `paused_needs_intervention` quando
   `settle` sinalizar `overBudget`, `unverified` ou `catalog_understated` sem orçamento.
4. Store persistente no `userData` (`flow-cost-store.json`), compartilhado entre perfis pela mesma conta do Flow.
5. Imagens: preferir 1 saída por job quando o custo real de múltiplas saídas não estiver comprovado como zero.

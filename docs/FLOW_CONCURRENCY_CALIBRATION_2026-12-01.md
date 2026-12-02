# Calibração real de concorrência do FlowPilot — 01/12/2026 22:11–22:32 UTC

Autorizada pelo usuário (teto de 30 créditos). 4 produções pausadas durante todo o teste. FlowPilot reiniciado com o
hook da branch `feat/flow-throughput-real-cost` e `ATLAS_FLOWPILOT_MAX_CONCURRENCY=2`; depois restaurado ao hook da
linha unificada (1 raia, 12 regras, saudável) às ~22:35.

## Execução
- 2 projetos de teste novos: "Atlas calibracao A 2211" (16:9) e "Atlas calibracao B 2211" (9:16); 6 imagens
  Nano Banana 2.1, 1 saída, prompts simples sem referências. Projetos das produções não foram tocados.
- Fase 1 (criação dos projetos; raia exclusiva = comportamento serial original): 2 imagens.
- Fase 2: 4 imagens enviadas de uma vez (A2, B2, A3, B3).

## Resultados
| Medida | Valor |
|---|---|
| Imagens concluídas | 6/6 |
| Modelo usado | Nano Banana 2.1 em 6/6 |
| Proporção correta (16:9 → 5504×3072; 9:16 → 3072×5504) | 6/6, inclusive com 2 abas gerando juntas |
| Custo real | **0 crédito** (saldo 9.616 estável de 22:11 a 22:32, 14 min após a última imagem) |
| Serial (fase 1) | 110 s para 2 imagens = **55 s/imagem** |
| 2 raias, 1ª rodada (abre aba + navega) | A2/B2 juntos em ~98 s = 49 s/imagem |
| 2 raias, 2ª rodada (aba reaproveitada, navegação pulada) | A3/B3 juntos em ~63 s = **32 s/imagem** |
| Fase 2 inteira | 163 s para 4 imagens = 41 s/imagem |
| Trava de envio | ocupada 7,9 s por job em média; espera total 29 s |
| Navegações pela tela inicial evitadas | 2 |

Ganho em regime (mesmas condições, mesma sessão): 55 → 32 s/imagem (−42 %, 1,7×) com 2 raias.

## Defeito encontrado e corrigido
Com abas de raia abertas, `/models` (descoberta de modelos na aba de controle, que abre o projeto mais recente) falhou a
cada consulta do Beta (22:18–22:28) e parou quando as raias fecharam. Correção (`flowPilotConcurrencyPatch.ts`): com
raia aberta, selftest/exclusão respondem "ocupado" (semântica original do FlowPilot durante um job), modelos vêm do
cache ou são lidos DENTRO da raia mais recente; raias ociosas fecham em 3 min. Coberto por teste.

## Limites desta medição
- Amostra pequena (6 imagens) e prompts sem referências; nos lotes reais o upload de referências fica dentro da trava
  de envio (~13 s estimados), o que limita o ganho com 3–4 raias.
- O FlowPilot continua desligado por padrão (1 raia). Uso em produção depende da integração do razão de créditos nos
  produtores (ver `COORDENACAO_FLOW_THROUGHPUT_E_CUSTO.md`).
- Os 2 projetos de teste continuam no Google Flow (excluir é permanente; decisão do usuário).

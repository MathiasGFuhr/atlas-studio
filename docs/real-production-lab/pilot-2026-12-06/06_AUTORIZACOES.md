# 06 — Registro de Autorizações Financeiras e Uso Externo (`pilot-2026-12-06`)

> **Regra da Seção 3.2 do Protocolo:** Este arquivo não concede orçamento por si só. Nenhum serviço pago, GPU RunPod, geração no Google Flow ou envio de materiais a terceiros é autorizado enquanto os campos abaixo estiverem indefinidos. Zero segredos, senhas ou tokens devem ser registrados aqui.

## Tabela de autorizações do piloto (preencher/confirmar com o proprietário)

| Campo | Valor atual | Status | Etapa mínima em que passa a ser necessário |
| :--- | :--- | :---: | :---: |
| **Produção piloto / `runId`** | `a definir no P01` | `PENDENTE` | `P01` |
| **IA e modelo selecionados / quota ou API** | `a definir (opções detectadas: claude 2.1.335 Pro, codex 0.166.0, agy 1.5.25)` | `PENDENTE` | `P01` (canário e direção) |
| **Autorização de envio de letra/briefing à IA escolhida** | `não autorizado em P00` | `PENDENTE` | `P01` |
| **Flow imagem e vídeo** (modalidade, créditos totais, modelos, limite de novos jobs) | `não autorizado (0 créditos)` | `NAO_AUTORIZADO` | `P08` / `P12` |
| **RunPod** (limite cumulativo em USD incluindo startup/idle/teardown; teto por Pod; concorrência) | `não autorizado (US$ 0,00; teto histórico US$ 1,11/h não é autorização de gasto)` | `NAO_AUTORIZADO` | `P10` |
| **Teste de duas GPUs (A+B)** (autorização distinta para segundo projeto/fixture e seus custos) | `não autorizado` | `NAO_AUTORIZADO` | `P10` |
| **Stock** (fontes autorizadas, limite de downloads/disco, licenças; compra de mídia proibida) | `não autorizado (apenas fontes gratuitas licenciadas quando liberado)` | `NAO_AUTORIZADO` | `P12` |
| **Scripts / rede** (capacidades autorizadas, isolamento, cotas) | `somente sandbox local offline em P00` | `RESTRITO_LOCAL` | `P11` / `P12` |
| **Prazo e política de pause/cancel** | `a acordar com o proprietário` | `PENDENTE` | `P01` |

---

## Histórico de autorizações concedidas

| Data/Hora | Etapa | Escopo autorizado pelo proprietário | Limite | Referência |
| :--- | :---: | :--- | :--- | :--- |
| 2026-12-06 | `P00` | Pré-voo local, auditoria somente leitura de logs/DB do piloto, correções de segurança P0 e canário local sem despesas externas | `US$ 0,00 / 0 créditos / 0 envio externo` | Comando `INICIAR P00` |

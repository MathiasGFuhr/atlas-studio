# Atlas Studio — Visual Renaissance · Etapa 5: Hub e Visão Geral com hierarquia

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Base `integ/beta-unified` @ `897e82e` (sem mudanças desde a Etapa 4).

## 1. O que mudou

| # | Mudança | Arquivo | Problema |
|---|---|---|---|
| 1 | **Hub: contadores viram filtros compactos.** Os 6 cartões grandes (quase sempre 0) e o `<select>` de status duplicado deram lugar a uma linha de filtros ("Todas 4 · Em andamento 1 · Pausadas 2 · Atenção necessária 1…"). Zeros ficam discretos; os que têm contagem ganham ponto colorido; o ativo fica em esmeralda; `aria-pressed` e um grupo rotulado para acessibilidade. | `StudioHubView.tsx` | H5 |
| 2 | Hub: título "Clipe com IA" em Instrument Serif; o aviso de pouco espaço em disco usa o novo alerta `caution`. | `StudioHubView.tsx` | I4, I2 |
| 3 | **Visão Geral: painel de destaque.** O banner da situação virou o foco da tela: filete dourado, kicker "Agora" / "Situação da produção", título serifado e descrição em corpo legível. | `StudioOverviewModule.tsx` | H5 |
| 4 | **Números que não brigam.** O KPI de créditos usa a mesma regra do monitor de custos — número principal confirmado pelo controle de custo real e o registrado na dica ("0 créd. · 75 créd. registrados · confirmação pendente"); antes eram "75 créd." no topo e "0 créd." embaixo. Custo de GPU e créditos ficaram neutros (custo é informação, não alerta). | `StudioOverviewModule.tsx`, `StudioResourceMonitor.tsx` | H4 |
| 5 | Monitor de custos: "Saldo Google Flow: Não consultado" → "—" com "Conecte o Google Flow para ver o saldo"; "Custo desconhecido" em laranja → "Sem estimativa ainda", com o motivo na dica ("O Flow ainda não informou o preço de alguns modelos"). | `StudioResourceMonitor.tsx` | H4 |
| 6 | **Alerta separado do ouro em todo o estúdio:** o tom `warning` das primitivas `Studio*` (badge, ponto, barra, texto) passa a usar `caution` (#F08A4B). Os painéis de "Itens que requerem sua atenção" também. | `studioDesign.tsx`, `StudioOverviewModule.tsx` | I2 |

## 2. Capturas

- **Antes:** `docs/visual-renaissance/etapa-4/capturas/depois/` (mesmas cenas, base idêntica).
- **Depois:** `docs/visual-renaissance/etapa-5/capturas/` — 23 arquivos (11 combinações cena × resolução; Hub e Visão Geral nas 4
  resoluções), escala do app reproduzida.

## 3. Verificação

- `npm run build` (typecheck completo + build): verde.
- Vitest `src/renderer` + `src/shared`: 118 arquivos, 856 testes, 0 falhas. Nenhum teste depende dos rótulos alterados.
- ESLint nos arquivos alterados: 0 erros (1 aviso antigo de dependência de hook em `StudioOverviewModule.tsx:91`, não introduzido aqui).

## 4. Pendências

- **Fonte única de créditos (backend):** `flowCreditsConsumed` (registrado) e `flowCreditsConfirmedAtlas` (confirmado) divergem na
  produção "A Morte" (75 × 0). A interface agora mostra os dois de forma coerente, mas a reconciliação é decisão do pipeline de custo.
- O selo "build xxx+dirty" e o selo "Beta Unificado · Piloto" no cabeçalho do Hub são intencionais da linha do Beta; ficam.
- Telas ainda não migradas: Direção Criativa, Referências, Storyboard (grade), Edição, Exportação, Configurações, biblioteca do artista,
  etapa 3 do assistente; Inter local (aguarda autorização de download).

## 5. Próxima etapa proposta (aguarda autorização)

**Etapa 6 — Configurações e assistente "Nova produção" sem jargão (H7, H10, U2, U5).**
1. Configurações em seções navegáveis (Conta, Integrações, Produção, Atualizações, Avançado), com a infraestrutura (tokens, URLs,
   nós do workflow, comandos de instalação) em "Avançado" recolhido.
2. Assistente: etapa 3 "IA e provedores" com escolhas em linguagem de resultado (qualidade × velocidade × custo) e os detalhes técnicos
   recolhidos; "Suno Style" → "Estilo musical"; remover a opção "via Codex ainda em desenvolvimento" da vista principal; modal maior.
3. Capturas antes/depois nas 4 resoluções.

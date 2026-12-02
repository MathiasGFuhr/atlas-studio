# Atlas Studio — Visual Renaissance · Etapa 4: base sincronizada e interior do estúdio

Data: 2026-12-02 · Branch `feat/atlas-visual-renaissance` · Worktree `C:\Projetos\AtlasStudio-wt-renaissance`

## 1. Sincronização com a linha do Beta

O Codex commitou o trabalho que estava pendente na `wt-unified`. A base canônica de desenvolvimento passou a ser
`C:\Projetos\AtlasStudio-dev`, branch `codex/desenvolvimento-local`, no mesmo commit que `integ/beta-unified` (`897e82e`). Ela já inclui a
abertura "A Primeira Nota", a linha de vazão e custo do Flow e a consolidação do Codex.

| Passo | Commit | Observação |
|---|---|---|
| Merge de `integ/beta-unified` (`b4ae243`) | `c888be3` | 25 commits, 150 arquivos. Conflito só em `src/renderer/pages/AiStudioPage.tsx` (resolvido abaixo); `globals.css` e as fontes da Instrument Serif mesclaram sem conflito (arquivos idênticos). |
| Merge do último commit (`897e82e`) | `04206e7` | sem conflito |

**Resolução em `AiStudioPage.tsx`:** mantidas as mudanças do Codex — recarga silenciosa do Hub, coalescência de eventos (220 ms),
`mergeHubDataPreservingUnchangedRuns`, proteção contra resposta de produção trocada (`activeRunIdRef`), `handleRefreshHub`/`handleOpenRun`.
Reaplicados por cima os blocos da Etapa 3: tela de erro na primeira leitura (Hub e workspace), esqueleto de carregamento, "não
encontrada" × "não foi possível abrir" e o assistente via `?nova=1`. Na recarga silenciosa, uma falha continua sem aviso, como o Codex quis.

**Suíte completa depois do merge (`--maxWorkers=2`):** 1442 aprovados, 5 falhas, todas explicadas:
- 2 em `aiStudioOriginalityAndBroker.test.ts`: falta do bundle `dist-electron/atlas-ai-studio-mcp.mjs` (pré-requisito de ambiente citado
  no `ATLAS-STATUS`). Com `node scripts/build-ai-studio-mcp.mjs`, passam.
- 1 em `multiProjectFactory.test.ts`: benchmark de tempo (1153 contra o limite de 1056 ms) sob carga. Passa isolado na base pura
  `897e82e` (conferido numa worktree temporária, já removida) e 2 de 2 vezes nesta branch.
- As outras 2 vieram da mesma rodada sob carga e não se repetiram ao rodar a suíte de novo.

## 2. O que mudou nas telas

O Codex resolveu parte do H2: os cartões do Hub mostram "Atenção necessária · N ocorrências — Detalhes" e "Próxima etapa" no lugar
dos erros crus. Esta etapa cuidou do restante, em mudanças pequenas e localizadas nos arquivos dele:

| # | Mudança | Arquivo | Problema |
|---|---|---|---|
| 1 | **Pausa vence atividade remanescente.** `translateLiveActivity` checa `productionState === 'paused'` logo depois das operações de estágio do backend (Bíblia Visual, conceitos, análise, edição, exportação), antes dos lotes; a checagem antiga, que vinha depois e ficava inalcançável, saiu. A Visão Geral e a Central de Produção dizem "Produção pausada pelo usuário" em vez de "Gerando referência B05 · 45 %". | `studioDomain.ts` (+ teste) | H3 |
| 2 | **"Arquivo não encontrado" ≠ "Ainda não gerada".** Arquivo registrado que não abre aparece em laranja-âmbar, com ícone e o caminho na dica; sem arquivo, "Ainda não gerada" (antes ambos diziam "Sem imagem cadastrada"). Em miniaturas com menos de 96 px só o ícone aparece (consulta de contêiner), o que corrige o texto cortado no cabeçalho do workspace. | `AiStudioMediaPreview.tsx` | E2, C5 |
| 3 | **Geração automática em linguagem de produção.** O título "Filas independentes · Imagens → QC → Veo → Download → LTX-2.3" virou "Geração automática das cenas", com descrição sem jargão. Watchdog, reconciliação de jobs remotos e concorrência do FlowPilot foram para "Detalhes técnicos" (recolhido, com contagem). O rodapé fala em "Cenas narrativas" e "vídeo(s) recuperado(s) automaticamente". | `StudioUnifiedBrollBatchPanel.tsx` | H1 |
| 4 | **Opções de infraestrutura recolhidas.** Pod temporário RunPod, Network Volume, preset LTX e qualidade de download estão em "Opções avançadas", e o resumo mostra as escolhas atuais (p. ex. "LTX-2.3 HQ-A · download 720p original · GPU temporária permitida"). "Gerar todas as performances" continua visível. | `StudioMediaProductionModule.tsx` | H1 |
| 5 | A API simulada marca a abertura "A Primeira Nota" como vista (`atlas.firstExperience.v1:mock-author`) quando `first=0`. | `scripts/visual-audit/auditMockApi.ts` | — |

Nenhum `data-testid` foi removido: `technical-queue-details` e `production-advanced-options` são novos.

## 3. Capturas

- **Antes** (base sincronizada, sem as mudanças desta etapa): `docs/visual-renaissance/etapa-4/capturas/antes/` — 16 arquivos.
- **Depois:** `docs/visual-renaissance/etapa-4/capturas/depois/` — 58 arquivos (26 combinações cena × resolução, matriz nas telas-chave),
  com a escala do app reproduzida.

Fixtures re-extraídas com o código do processo principal da base nova (migração v71 em memória) a partir da mesma cópia isolada do
backup `schema-70-to-71`.

## 4. Verificação

- `npm run typecheck` e `npm run build`: verdes.
- Vitest `src/renderer` + `src/shared`: **118 arquivos, 856 testes, 0 falhas** (inclui a nova checagem de pausa em `studioDomain.test.ts`).
- Suíte completa: ver seção 1.
- ESLint nos arquivos alterados: limpo.

## 5. Próxima etapa proposta (aguarda autorização)

**Etapa 5 — Hub e Visão Geral com hierarquia.** Hoje cada um empilha blocos de mesmo peso (H5) e números que brigam (H4: "75 créd." ×
"Saldo não consultado"; "US$ 0.00" × "Custo desconhecido").
1. Hub: os 6 contadores viram filtros compactos; a grade passa a usar `AtlasStatus` e a capa da produção com estado de mídia.
2. Visão Geral: um painel de destaque (o próximo passo da produção), progresso e custos num só bloco coerente, e a auditoria de
   contadores em "Detalhes técnicos".
3. Aposentar `--color-warning` nessas telas em favor de `caution`.
4. Capturas antes/depois nas 4 resoluções.

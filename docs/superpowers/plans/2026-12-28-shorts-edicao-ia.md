# Shorts com edição da IA — plano

**Goal:** transformar o Short recortado em uma montagem vertical própria.
**Architecture:** `shortCut.ts` valida a lista de planos e monta a timeline temporária; `shortLyrics.ts` gera a letra em ASS; `shortCutService.ts` faz a montagem e a revisão com IA; `makeShort` liga tudo.
**Spec:** `docs/superpowers/specs/2026-12-28-shorts-edicao-ia-design.md`

## Global Constraints
- Cena com canto: `start - inPoint` igual ao da montagem. Áudio do trecho intacto. Sem geração paga.
- Textos de tela no idioma do canal; mensagens em português.

## Review Focus
- Música sem batida medida; trecho sem letra; clipe com áudio próprio audível; resposta da IA com buracos, sobreposição ou cenas inexistentes; vídeo-fonte curto demais para o plano.

## Tarefas
- [x] 1. `src/shared/editor/shortDirection.ts`: `ShortReframe` ganha `zoom`, `hit`, `panel`; filtros de recorte, impacto e painel. Teste com FFmpeg real.
- [x] 2. `src/shared/editor/shortCut.ts`: `resolveShortCut`, `planLocalShortCut`, `applyShortCut`. Testes de cobertura total, batida, sincronia, áudio e limites.
- [x] 3. `src/shared/editor/shortLyrics.ts`: `buildShortTextAss`; entrada `textOverlay` em `buildEditorExportPlan`; fontes em `resources/short-fonts`.
- [x] 4. `src/main/services/shorts/shortCutService.ts`: `editShort` (IA + local) e `reviewShort`. Testes com IA simulada.
- [x] 5. `editorHandlers.ts`: `directShorts` com trecho e pedido; `makeShort` monta, renderiza, revisa. Teste do projeto ao arquivo.
- [x] 6. Tela: Fazer Short na janela de prévia, Refazer, etapas de progresso.
- [x] 7. Documentação, typecheck, lint, suíte.

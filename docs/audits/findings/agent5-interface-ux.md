# Auditoria Técnica V2 — Agente A5: Interface e UX (renderer)

- **Agente:** A5 (Auditoria Técnica V2)
- **Data:** 12/12/2026
- **Escopo:** Dashboard/Home, Hub de projetos, Biblioteca de artistas, Conceitos criativos, Bíblia Visual, Storyboard, Navegação, fluxo de abertura "Mergulho" → Sala de Estreia, e fundações transversais (Design System "Luz ambiente", foco/WCAG, estados erro/loading/vazio, feedback de operações longas).
- **Fonte de verdade do design system:** `DESIGN.md` (raiz) — tema "Luz ambiente", accent `#ff5a36`, Archivo em telas de trabalho, Instrument Serif só na abertura e Sala de Estreia, regra 6 "Sem rótulo em caixa alta espaçada".
- **Formato de finding:** `AUD-V2-A5-NNN` · severidade P0/P1/P2/P3 · estado COMPROVADO/SUSPEITA/MELHORIA · tela/módulo · arquivo:linha · evidência · causa · impacto · solução.

---

## Grupo 1 — Fundações / Design System

### AUD-V2-A5-001
- **Severidade:** P3 · **Estado:** COMPROVADO · **Tela/módulo:** Fundações — foco de formulários
- **Arquivo:** `src/renderer/styles/globals.css:361-366`
- **Evidência:** `input/textarea/select` usam `outline: none` e trocam por `box-shadow: 0 0 0 3px color-mix(... accent 18%)` no foco. Há substituição de foco visível, mas com intensidade de 18% do accent sobre fundo escuro.
- **Causa:** escolha de acabamento estético (glow suave) em vez do outline global (`:focus-visible` com outline accent, linhas 356-358).
- **Impacto:** foco visível, porém de contraste baixo; pode ficar imperceptível para usuários com baixa visão em fundos escuros. Tende a violar "foco visível em tudo que recebe teclado" se o glow for indistinguível do repouso.
- **Solução recomendada:** manter substituição apenas se o ring for claramente perceptível (avaliar subir para ~35–50% ou usar outline de 2px em combinação); caso contrário, restaurar outline padrão.

### AUD-V2-A5-002
- **Severidade:** P3 · **Estado:** COMPROVADO · **Tela/módulo:** Fundações — documentação divergente do design system
- **Arquivo:** `src/renderer/design/AtlasCatalog.tsx:122` e `src/renderer/components/atlas/AtlasType.tsx:21`
- **Evidência:** `AtlasCatalog.tsx:122` descreve a seção Tipografia como "Instrument Serif (local, OFL) para títulos de marca; Inter para todo o resto"; comentário em `AtlasType.tsx:21` diz "Serifada como voz da marca no título; Inter no resto". Ambos contradizem o `DESIGN.md` (todas as telas de trabalho usam Archivo; `font-display` = Archivo). O código real usa Archivo corretamente (`h1` do `AtlasPageHeader` usa `font-display`).
- **Causa:** documentação/comentários herdados da fase "Atlas Noir / Visual Renaissance" não atualizados após a identidade "Luz ambiente" (aprovada 07/12/2026).
- **Impacto:** risco de novos contribuintes reintroduzirem Instrument Serif/Inter em telas de trabalho, violando DESIGN.md.
- **Solução recomendada:** atualizar os dois textos para refletir "Archivo em telas de trabalho; Instrument Serif só na abertura e Sala de Estreia". (Observação: `src/shared/editor/atlasMotion/properties.ts:50` oferece Inter como opção de fonte para texto de vídeo — uso legítimo, fora das telas de trabalho.)

### AUD-V2-A5-003
- **Severidade:** P3 · **Estado:** COMPROVADO · **Tela/módulo:** Boas-vindas/Home — rótulos em caixa alta espaçada
- **Arquivo:** `src/renderer/components/cinematic/WelcomeSplash.tsx:214,217,222`; `WelcomePremiereV2.tsx:114,118`; `src/renderer/components/home/HomeMarketsCard.tsx:50`; `src/renderer/components/music/MusicalStudyModal.tsx:211`
- **Evidência:** rótulos `uppercase` com `letterSpacing` 0,2–0,28em.
- **Causa:** herança da identidade anterior; DESIGN.md regra 6 diz explicitamente "Sem rótulo em caixa alta espaçada".
- **Impacto:** inconsistência com o design system vigente; HomeMarketsCard e MusicalStudyModal são telas de trabalho (não abertura), onde a violação é clara. WelcomeSplash/WelcomePremiereV2 podem ter status de telas de abertura (exceção de Instrument Serif) — verificar escopo da exceção.
- **Solução recomendada:** remover uppercase+tracking em telas de trabalho (HomeMarketsCard, MusicalStudyModal); decidir explicitamente se Welcome* entra na exceção de abertura e registrar em DESIGN.md caso contrário.

### AUD-V2-A5-004
- **Severidade:** P3 · **Estado:** COMPROVADO · **Tela/módulo:** Fundações — token morto
- **Arquivo:** `src/renderer/styles/globals.css:128` (`--tracking-kicker: 0.22em`) vs `src/renderer/components/atlas/AtlasType.tsx:4-16`
- **Evidência:** o token `--tracking-kicker` está definido mas o componente `AtlasKicker` não aplica tracking algum; a docstring do componente menciona "tracking da abertura (0,32 em)", valor que não bate com o token (0,22em) nem com os 0,28em usados em WelcomeSplash.
- **Causa:** refactor parcial da identidade; resto de comentário e token órfão.
- **Impacto:** confusão de contribuição futura; três valores de tracking divergentes coexistindo (0,32 no comentário, 0,22 no token, 0,28 no código de boas-vindas).
- **Solução recomendada:** decidir o valor oficial (provavelmente 0, se regra 6 valesse também para kickers de abertura) e alinhar token/docstring/usos.

---
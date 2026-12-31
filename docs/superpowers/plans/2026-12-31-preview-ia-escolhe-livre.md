# "IA escolhe" livre: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** "IA escolhe" cria um formato único, com até quatro lugares, em vez de apontar um dos seis tipos.
**Architecture:** novo tipo `free` sobre o motor `tellsStory`; lista `places` na ideia; cada cena aponta um lugar.
**Tech Stack:** TypeScript, Zod, React, Vitest.
**Spec:** `docs/superpowers/specs/2026-12-31-preview-ia-escolhe-livre-design.md`

## Global Constraints

- Os seis tipos atuais produzem os mesmos textos de antes. Máximo de 4 lugares.
- Nenhuma geração paga nos testes. Sem publicação nem push.

## Review Focus

- A IA devolve ideia livre sem lugares: vale o cenário único, sem erro.
- A cena aponta um lugar que não existe: é recusada e reescrita.
- A pessoa desmarca a banda e pede "Outra ideia": a banda não volta.
- O usuário troca a imagem de um lugar: só as cenas dele perdem o texto antigo.
- Lugar cujo nome contém "plateia" não é confundido com a foto do público.

### Task 1: contratos e ideia livre
**Files:** `contracts.ts`, `presentations.ts`, `storyPlaces.ts` (novo), `concept.ts`, `chat.ts`, `sceneRealism.ts`, `previewConceptService.ts` e testes.
**Produces:** `isFree(presentation)`, `PRESENTATION_CARDS`, `storyPlaces(config): StoryPlace[]` (`{ key, name, look }`), `isPlaceReferenceKey(key)`, `conceptAiSchema(free)`.
- [ ] Testes: tipo `free` devolvido, banda e plateia da IA, esquema com `drafts`, lugares normalizados, escolha manual respeitada.
- [ ] Implementar e passar.

### Task 2: referências e cenas
**Files:** `automaticDirection.ts`, `previewSceneDirector.ts`, `AtlasPreviewService.ts`, `stageGeometry.ts`, `referenceConsistency.ts`, `sceneReferences.ts` e testes.
**Consumes:** Task 1. **Produces:** `WrittenScene.place?: string`, `AutomaticSceneSpec.place?: string`, `freePlacePrompt()`.
- [ ] Testes: uma referência por lugar, cena leva a foto do seu lugar, palco e microfone aceitos no `free` e recusados no `clip`, lugar inválido recusado, troca de lugar limpa só as cenas dele.
- [ ] Implementar e passar.

### Task 3: tela
**Files:** `PresentationPicker.tsx`, `IdeaStep.tsx`, `ConceptPanel.tsx`, `atlasPreview.css`.
- [ ] Faixa larga, lugares e formato editáveis, banda e plateia visíveis após a ideia. Conferir na tela e com o detector do Impeccable.

### Task 4: documentação e validação
- [ ] `docs/CONTEXTO_ATLAS.md`, tipos, testes, build, mapa.

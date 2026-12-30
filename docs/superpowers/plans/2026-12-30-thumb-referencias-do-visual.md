# Referências do Visual do clipe para thumbs — Plano de Implementação

> **For agentic workers:** Executar inline com TDD estrito (`test-driven-development`) e verificação completa (`verification-before-completion`).

**Goal:** Fazer as thumbs do Pacote de lançamento usarem exclusivamente as referências criadas no Visual do próprio clipe (garantindo o Look do cantor deste vídeo e usando cenário, banda e objetos conforme necessário), sem puxar fotos cadastradas no canal.

**Architecture:** Separar `thumbReferences` de `references` em `ReleaseView`, extrair as referências ativas do Visual do clipe em `thumbnailFrames.ts` (Atlas Preview, Live Director e AI Studio, excluindo sempre fotos/fichas do canal), estender `thumbnailEngine.ts` com `ThumbVisualRef`, `reference_visuals` e `selectThumbVisualRefs`, e conectar `thumbnailDirector.ts`, `thumbnailRun.ts`, `releasePackageService.ts` e `ReleasePackage.tsx`.

**Tech Stack:** TypeScript, Electron, React 19, Vitest, FFmpeg.

**Spec:** `docs/superpowers/specs/2026-12-30-thumb-referencias-do-visual-design.md`

## Global Constraints

- Nunca puxar nem fazer fallback silencioso para fotos cadastradas no canal nas thumbs.
- O Look do cantor criado para o clipe deve entrar sempre em toda fotografia nova enviada ao Flow.
- Cenário, banda, objetos e plateia entram conforme a proposta precisar, respeitando o limite seguro de anexos do Flow (máx. 8 referências no total).
- Capas SomVibe (`ReleaseCovers.tsx` / `scope: 'cover'`) mantêm o comportamento atual.
- Miniaturas das referências de `atlas-preview` precisam abrir via `atlas-media://` com `&w=320`.

## Review Focus

1. Referências em `atlas-preview/<id>/references/` retornam `null` em `localImageThumbUrl` se `atlas-preview` não estiver em `IMAGE_ROOTS`.
2. Vazamento de fichas oficiais do canal via `job.sourceIds`, `historyReferenceIds`, montagens manuais (`CharacterSheet · ...` / `BandSheet`), Live Director (`artist_existing`) ou AI Studio (`permanent_*`).
3. Música com mais de uma montagem (uma antiga com Visual pronto e um rascunho novo vazio): deve escolher a mais recente que realmente possui referências visuais válidas no disco.
4. Clipe com muitos itens no Visual (dupla + banda + 4 objetos + cenário + plateia + 4 ângulos): deve travar o(s) Look(s) do cantor primeiro e respeitar o limite do Flow sem descartar o rosto/look.
5. Música sem Visual gerado e sem referência manual: não pode cair para fotos do canal e deve recusar geração de thumb com mensagem clara, sem bloquear Capas SomVibe.

---

### Task 1: Liberar miniaturas de `atlas-preview` em `localImageUrl.ts`

**Files:**
- Modify: `src/main/services/media/localImageUrl.ts`
- Test: `src/main/services/media/localImageUrl.test.ts`

- [ ] **Step 1:** Adicionar teste em `localImageUrl.test.ts` verificando `localImageThumbUrl(writeImage(userData, 'atlas-preview', 'p1', 'references', 'look.png'), 320)` retornando `atlas-media://...&w=320` e rejeitando `.json` em `atlas-preview`.
- [ ] **Step 2:** Rodar `npx.cmd vitest run src/main/services/media/localImageUrl.test.ts` e confirmar falha (RED).
- [ ] **Step 3:** Incluir `'atlas-preview'` em `IMAGE_ROOTS` em `src/main/services/media/localImageUrl.ts`.
- [ ] **Step 4:** Rodar o teste e confirmar PASS (GREEN).

### Task 2: Regras puras de referências do Visual em `thumbnailEngine.ts` e contratos em `releasePackage.ts`

**Files:**
- Modify: `src/shared/thumbnailEngine.ts`
- Modify: `src/shared/releasePackage.ts`
- Test: `src/shared/thumbnailEngine.test.ts`

**Interfaces:**
- Produces in `src/shared/thumbnailEngine.ts`:
  - `ThumbVisualRole = 'singer' | 'band' | 'stage' | 'object' | 'audience' | 'camera' | 'manual'`
  - `ThumbVisualRef = { key: string; name: string; role: ThumbVisualRole; path: string }`
  - `MAX_THUMB_FLOW_REFS = 8`
  - `selectThumbVisualRefs(visualRefs: readonly ThumbVisualRef[], proposal: ThumbProposal, chosenPaths?: readonly string[], maxRefs?: number): ThumbVisualRef[]`
  - `ThumbPhoto` com `visuals?: string[]` no ramo `source: 'flow'`, `ThumbState` com `visuals?: string[]`, `ThumbDirectionInput` com `visualRefs?: readonly ThumbVisualRef[]`
  - `thumbPhotoPrompt` aceitando `hasClipLook?: boolean; hasStageRef?: boolean; hasObjectRefs?: boolean`
- Produces in `src/shared/releasePackage.ts`:
  - `ReleaseReference` com `source: 'artist' | 'clip' | 'manual'` e `role?: ThumbVisualRole`
  - `ReleaseView` com `thumbReferences: ReleaseReference[]`

- [ ] **Step 1:** Escrever testes em `src/shared/thumbnailEngine.test.ts` cobrindo: lista numerada `REFERÊNCIAS DO VISUAL DESTE CLIPE` no prompt de direção, leitura de `reference_visuals` em `readThumbDirections`, `selectThumbVisualRefs` (sempre mantém Look(s) do cantor, usa apenas os extras escolhidos pela direção quando informados, usa fallback sensato de banda não-cinematográfica + cenário quando vazio, respeita limite máximo sem perder o Look) e `thumbPhotoPrompt` travando Look do clipe, cenário, banda e objetos.
- [ ] **Step 2:** Rodar `npx.cmd vitest run src/shared/thumbnailEngine.test.ts` e confirmar falha (RED).
- [ ] **Step 3:** Implementar tipos, schema `reference_visuals`, prompt, `selectThumbVisualRefs` e `thumbPhotoPrompt` em `src/shared/thumbnailEngine.ts` e `thumbReferences` em `src/shared/releasePackage.ts`.
- [ ] **Step 4:** Rodar `npx.cmd vitest run src/shared/thumbnailEngine.test.ts src/shared/releasePackage.test.ts` e confirmar PASS (GREEN).

### Task 3: Extrair referências do Visual do clipe em `thumbnailFrames.ts`

**Files:**
- Modify: `src/main/services/production/thumbnailFrames.ts`
- Test: `src/main/services/production/thumbnailFrames.test.ts`

**Interfaces:**
- Produces in `src/main/services/production/thumbnailFrames.ts`:
  - `montageVisualReferences(previewRoot: string, projectId: string, excludedPaths?: ReadonlySet<string>): ThumbVisualRef[]`
  - `liveDirectorVisualReferences(liveDirectorRoot: string, projectId: string, excludedPaths?: ReadonlySet<string>): ThumbVisualRef[]`

- [ ] **Step 1:** Escrever testes em `thumbnailFrames.test.ts` cobrindo: extração dos itens do Visual (`singer`, `singer2`, `duo`, `band`, `stage`, `microphone`, `object-*`, `audience`, `front`) da montagem mais recente com visual pronto (ignorando rascunho vazio mais novo, `sourceIds` oficiais do canal, `historyReferenceIds`, arquivos sumidos e `excludedPaths`), suporte a montagem manual sem `automation.references` (filtrando `CharacterSheet · ...` e `BandSheet` crua) e suporte a `liveDirectorVisualReferences` (excluindo `artist_existing`).
- [ ] **Step 2:** Rodar `npx.cmd vitest run src/main/services/production/thumbnailFrames.test.ts` e confirmar falha (RED).
- [ ] **Step 3:** Implementar `montageVisualReferences` e `liveDirectorVisualReferences` em `src/main/services/production/thumbnailFrames.ts`.
- [ ] **Step 4:** Rodar o teste e confirmar PASS (GREEN).

### Task 4: Conectar direção, execução, revisão e envio ao Flow (`thumbnailDirector.ts`, `thumbnailRun.ts`, `releasePackageService.ts`)

**Files:**
- Modify: `src/main/services/production/thumbnailDirector.ts`
- Modify: `src/main/services/production/thumbnailRun.ts`
- Modify: `src/main/services/production/releasePackageService.ts`
- Test: `src/main/services/production/thumbnailDirector.test.ts`
- Test: `src/main/services/production/thumbnailRun.test.ts`
- Test: `src/main/services/production/releasePackageService.test.ts`

- [ ] **Step 1:** Escrever/atualizar testes falhando em `thumbnailDirector.test.ts`, `thumbnailRun.test.ts` e `releasePackageService.test.ts` cobrindo:
  - `directThumbs` anexa Look do cantor do clipe + folha numerada do Visual (`visual.jpg`) e lista `visualRefs` no prompt;
  - `reviewThumbs` confere contra o Look do clipe (e BandSheet/cenário quando aplicável);
  - `startThumbs` / `fromDirection` grava `thumb.visuals` e alinha `thumbPhotoPrompt` às referências realmente anexadas;
  - `releasePackageService`: `getRelease` retorna `thumbReferences` exclusivamente do Visual do clipe (+ manuais) sem fotos do canal; `generateReleaseArt` para `thumbnail` exige `thumbReferences` (nunca cai para o canal), envia ao Flow o Look do clipe + apenas cenário/banda/objetos necessários + quadros escolhidos (nunca fotos do canal); `cover` continua usando `references` do canal sem regressão.
- [ ] **Step 2:** Rodar os 3 arquivos de teste e confirmar falhas (RED).
- [ ] **Step 3:** Implementar em `thumbnailDirector.ts`, `thumbnailRun.ts` e `releasePackageService.ts` (incluindo leitura de AI Studio visual graph como 3ª fonte opcional com fallback seguro quando a tabela não existir).
- [ ] **Step 4:** Rodar os 3 arquivos de teste e confirmar PASS (GREEN).

### Task 5: Atualizar UI da seção Thumbs (`ReleasePackage.tsx`, `useRelease.ts`, `mocks/mockApi.ts`)

**Files:**
- Modify: `src/renderer/components/production/ReleasePackage.tsx`
- Modify: `src/renderer/components/production/useRelease.ts`
- Modify: `mocks/mockApi.ts`

- [ ] **Step 1:** Atualizar `ReleasePackage.tsx` para usar `view.thumbReferences` (miniaturas 16:9 `aspect-video h-14`, rótulo contextual curto, botão `Adicionar referência`, aviso claro quando não houver Visual gerado).
- [ ] **Step 2:** Atualizar `useRelease.ts` (`addReferences` aceitando título contextual do seletor) e `mocks/mockApi.ts` (`thumbReferences: []`).
- [ ] **Step 3:** Rodar `npm.cmd run typecheck` e `.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed`.

### Task 6: Validação integral, mapa Graphify e atualização de `docs/CONTEXTO_ATLAS.md`

- [ ] **Step 1:** Rodar `npm.cmd run typecheck`.
- [ ] **Step 2:** Rodar suítes relacionadas + suíte completa `npm.cmd test -- --maxWorkers=2`.
- [ ] **Step 3:** Atualizar a seção do Motor de thumbs em `docs/CONTEXTO_ATLAS.md`.
- [ ] **Step 4:** Rodar `node scripts/build-ai-studio-mcp.mjs`, `npm.cmd run build` e `node scripts/check-build-freshness.mjs`.
- [ ] **Step 5:** Rodar `node scripts/graphify/mapa.mjs atualizar` e `node scripts/graphify/mapa.mjs impacto --diff`.

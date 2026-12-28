# Catálogo HyperFrames para as IAs: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** dar às IAs do Editor um catálogo offline de peças HyperFrames que elas consultam, personalizam e renderizam.

**Architecture:** `scripts/hyperframes/build-catalog.mjs` converte peças escolhidas em `resources/hyperframes-catalog/`. `HyperFramesCatalogService` valida parâmetros e monta um HTML autocontido. `hyperframes_render` entrega esse HTML ao mesmo caminho de `execute_creative_code`.

**Tech Stack:** Node 24, TypeScript, Vitest, GSAP 3.15.1 já instalado. Nenhuma dependência de runtime nova.

**Spec:** `docs/superpowers/specs/2026-12-27-hyperframes-catalogo-ia-design.md`

## Global Constraints

- HTML montado com menos de 512.000 caracteres e aprovado por `auditSandboxScriptSafety`.
- Nenhuma URL `http(s)` carregada pela peça.
- Custo zero, sem rede; sem Remotion e sem Puppeteer.
- Textos ao usuário em português do Brasil.

## Review Focus

1. Texto com aspas, `</script>` ou acento → aparece como foi escrito e não executa (Tarefa 2).
2. Nome longo → a letra diminui e cabe no quadro (Tarefas 1 e 2).
3. Vídeo vertical com peça só horizontal → recusa clara, com indicação de peça compatível (Tarefa 2).
4. App instalado, sem `node_modules/gsap` → a peça ainda renderiza (Tarefa 1).
5. Peça com erro de script → a renderização falha com o motivo, em vez de gerar vídeo vazio (Tarefa 3).

### Task 1: Catálogo

**Files:** Create `scripts/hyperframes/{pieces.mjs,build-catalog.mjs}`, `resources/hyperframes-catalog/**`; Modify `package.json` (`extraResources`).

**Produces:** `catalog.json` `{ upstreamCommit, fonts[], pieces[] }`; `pieces/<id>.html` com marcas `{{tipo:parametro}}`.

- [ ] Script falha se um trecho a substituir não existir na peça de origem.
- [ ] Gerar e commitar.

### Task 2: Serviço

**Files:** Create `src/main/services/creativeRuntime/HyperFramesCatalogService.ts` e `.test.ts`.

**Produces:** `search({query, category, orientation})`, `getPiece(id)`, `compose({pieceId, variables, durationSec, width, height}) → {ok, htmlSource, compositionRole, transparentBackground, durationSec} | {ok:false, code, message}`.

- [ ] Testes: toda peça compõe, passa na auditoria e não tem URL externa; busca em português; valores inválidos; escape; vertical; duração.

### Task 3: Motor e ferramentas

**Files:** Modify `MotionCompositionEngine.ts` (espera `__ATLAS_READY__`, falha com `__ATLAS_PIECE_ERROR__`), `CreativeRuntimeMcpExtension.ts`, `editorMcpSession.ts`, `EditorAiDirectorService.ts`, `agenticChatContext.ts`, `costPolicy/index.ts`.

- [ ] Testes: ferramentas listadas; consulta liberada em leitura; render negado em consulta e no modo assistido; render real com alfa.

### Task 4: Conferência

- [ ] Renderizar todas as peças pelo motor real e olhar os quadros; retirar as reprovadas.
- [ ] `typecheck`, testes relacionados, build do broker, `CONTEXTO_ATLAS.md`.

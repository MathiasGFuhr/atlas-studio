# Atlas Preview: show com várias músicas — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** criar, ao lado do clipe de uma música, um show com 2 a 4 músicas no mesmo cenário, montado como um vídeo só no Editor.

**Architecture:** cada música é um `PreviewProject` normal, com `showId` e `songDuration`. Um registro `PreviewShow` guarda a ordem, a música que define o visual (`leadId`) e as filas de imagens e vídeos. Serviços novos ficam em arquivos próprios; os atuais recebem só ganchos que não fazem nada sem `showId`.

**Tech Stack:** TypeScript, Electron IPC, zod, React, ffmpeg (`runFfmpeg`), Vitest. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-28-preview-show-varias-musicas-design.md`

## Global Constraints

- Preview sem `showId` se comporta exatamente como hoje; os testes atuais não mudam.
- 2 a 4 músicas, todas do mesmo cantor; segundo cantor opcional e igual em todas.
- Tipos no show: `show`, `dvd`, `studio`, `acoustic`. Sem `autoPresentation`.
- Respiro de 5 s no fim de toda música, inclusive a última.
- Vídeo só começa com confirmação explícita, uma música por vez.
- Nunca sobrescrever um projeto do Editor: montar de novo cria outro.
- Qualidade (seção "Qualidade de DVD" do desenho): Full HD no show, prova antes do lote, vídeo conferido pela IA, volume e cor iguais. Nada disso gera ou refaz vídeo sem clique.
- O padrão `ltx-2.3-hq-a` dos clipes comuns não muda.
- Gravação com `writeJsonDurable` / `readJsonDurable`.
- Textos de tela em português simples, sem termos técnicos. Visual segue `DESIGN.md`.
- Não ler `AiStudioProductionOrchestrator.ts` nem `ComfyLipsyncExecutionService.ts` inteiros.

## Review Focus

1. A terceira música falha ao ser copiada na criação: nada fica pela metade, e o erro diz qual música falhou (Task 3).
2. A pessoa muda uma música depois de confirmar "Gerar todas": essa música não gera; as outras seguem, com aviso (Task 6).
3. O Atlas fecha no meio das imagens ou dos vídeos: o show volta pausado, com "Continuar", sem reenvio automático (Task 6).
4. Dupla com "quem canta" ainda não conferido em uma música: ela espera a conferência e as outras seguem (Task 6).
5. O visual da primeira música muda enquanto outra cria imagens: a tela avisa, e a troca só é aceita quando a outra estiver parada (Task 5).

---

### Task 1: Contrato e regras puras do show

**Files:**
- Create: `src/shared/atlasPreview/show.ts`, `src/shared/atlasPreview/show.test.ts`
- Modify: `src/shared/atlasPreview/contracts.ts` (`PreviewProject`: `showId?: string`, `songDuration?: number`; `PreviewCatalogItem`: `showId?: string`)

**Interfaces — Produces:**

```ts
export const SHOW_BREATH_SECONDS = 5
export const SHOW_MIN_SONGS = 2
export const SHOW_MAX_SONGS = 4
export const SHOW_PRESENTATIONS = ['show', 'dvd', 'studio', 'acoustic'] as const
export interface PreviewShow {
  schemaVersion: 1; id: string; name: string
  channelId: string | null; secondaryChannelId: string | null
  leadId: string            // música que define o visual; não muda com a ordem
  songs: string[]           // ids dos Previews, na ordem do show
  images: 'idle' | 'running' | 'paused'
  videos: { status: 'idle' | 'running' | 'paused'; queue: { previewId: string; revision: number }[] }
  notes: Record<string, string>   // aviso por música
  editorProjectId?: string; deliveryNumber: number; createdAt: string; updatedAt: string
}
export type ShowSongState = 'waiting' | 'needs-voices' | 'creating' | 'review' | 'approved' | 'videos' | 'ready' | 'problem'
export interface ShowSong { previewId: string; name: string; duration: number; state: ShowSongState; staleVisual: boolean; note?: string; scenes: number; readyVideos: number }
export interface PreviewShowView { show: PreviewShow; songs: ShowSong[]; canAssemble: boolean; missing: string[] }
export const songLength = (p: { duration: number; songDuration?: number }) => p.songDuration ?? p.duration
export function songOffsets(durations: number[]): number[]
export function nextImageSong(leadReady: boolean, songs: ShowSong[], leadId: string): string | null
export function moveSong(songs: string[], from: number, to: number): string[]
```

- [ ] **Step 1: Testes**

```ts
expect(songOffsets([10, 20, 30])).toEqual([0, 10, 30])
expect(songLength({ duration: 15, songDuration: 10 })).toBe(10)
expect(songLength({ duration: 15 })).toBe(15)
expect(moveSong(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
const song = (previewId: string, state: ShowSongState) => ({ previewId, name: previewId, duration: 10, state, staleVisual: false, scenes: 0, readyVideos: 0 })
expect(nextImageSong(false, [song('a', 'creating'), song('b', 'waiting')], 'a')).toBeNull()            // visual ainda não pronto
expect(nextImageSong(true, [song('a', 'creating'), song('b', 'waiting')], 'a')).toBeNull()             // uma por vez
expect(nextImageSong(true, [song('a', 'review'), song('b', 'waiting')], 'a')).toBe('b')
expect(nextImageSong(true, [song('a', 'review'), song('b', 'problem'), song('c', 'waiting')], 'a')).toBe('c')
expect(nextImageSong(true, [song('a', 'review'), song('b', 'needs-voices'), song('c', 'waiting')], 'a')).toBe('c')
```

- [ ] **Step 2:** `npx vitest run src/shared/atlasPreview/show.test.ts` → FAIL (módulo não existe)
- [ ] **Step 3:** implementar as funções e os tipos acima
- [ ] **Step 4:** mesmo comando → PASS
- [ ] **Step 5:** commit `feat(preview): contrato do show com várias músicas`

### Task 2: Áudio da música com respiro e aplauso

**Files:** Create `src/main/services/atlasPreview/showAudio.ts`, `showAudio.test.ts`

**Interfaces — Produces:**

```ts
export function renderApplause(seconds: number, seed: number, sampleRate?: number): { left: Float32Array; right: Float32Array }
export async function buildSongWithBreath(input: { source: string; songDuration: number; applause: boolean; applauseFile?: string; gainDb: number; target: string; seed: number }): Promise<void>
export async function measureLoudness(file: string): Promise<{ lufs: number; truePeak: number }>   // ffmpeg ebur128=peak=true
export function showGains(songs: { lufs: number; truePeak: number }[]): number[]
```

Algoritmo do aplauso (determinístico pela semente): 70 pessoas, cada uma batendo de 3,0 a 4,8 vezes por segundo com variação de ±12%; cada palma é ruído de 8 a 14 ms com queda exponencial, filtrado entre 900 e 2200 Hz, com posição estéreo e volume próprios. Subida de 0,8 s, descida no 1,8 s final, pico normalizado em 0,5.

`buildSongWithBreath`: música em 0 s sem alteração; aplauso entra 1,5 s antes do fim; mistura sem normalizar, com `alimiter=limit=0.95`; saída `pcm_s16le`, 48 kHz, estéreo, exatamente `songDuration + SHOW_BREATH_SECONDS`. Sem plateia, o respiro é silêncio.

`showGains`: ganho fixo por música, sem compressão. Alvo de −14 LUFS; se alguma não chega lá sem passar de −1 dBTP, o alvo de todas desce até o nível que essa alcança. `applauseFile`, quando existe, substitui o aplauso criado.

- [ ] **Step 1: Testes**

```ts
const a = renderApplause(6.5, 7), b = renderApplause(6.5, 7)
expect(a.left).toEqual(b.left)
expect(renderApplause(6.5, 8).left).not.toEqual(a.left)
expect(a.left.length).toBe(6.5 * 48000)
const peak = (v: Float32Array) => v.reduce((m, x) => Math.max(m, Math.abs(x)), 0)
expect(Math.max(peak(a.left), peak(a.right))).toBeCloseTo(0.5, 2)
expect(peak(a.left.slice(-480))).toBeLessThan(0.02)   // termina em silêncio
```

`showGains`:

```ts
expect(showGains([{ lufs: -14, truePeak: -1 }, { lufs: -20, truePeak: -8 }])).toEqual([0, 6])
expect(showGains([{ lufs: -14, truePeak: -1 }, { lufs: -20, truePeak: -3 }])).toEqual([-4, 2])   // alvo comum de -18
```

Com ffmpeg disponível (`it.skipIf(!ffmpegAvailable)`): um tom de 10 s gera um WAV de 15,00 s ± 0,02; com `gainDb: 0`, os primeiros 8 s têm diferença máxima de 0,01 em relação ao tom; com `applause: false`, de 10,1 s a 15 s o pico é 0.

- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/showAudio.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** mesmo comando → PASS
- [ ] **Step 5:** gerar uma amostra de 10 s e enviar ao usuário para ele aprovar de ouvido. Se for recusada, só `renderApplause` muda; as tarefas seguintes não esperam.
- [ ] **Step 6:** commit `feat(preview): respiro com aplauso no fim de cada música do show`

### Task 3: Criar, guardar, listar e excluir o show

**Files:**
- Create: `src/main/services/atlasPreview/PreviewShowStore.ts`, `PreviewShowService.ts`, `PreviewShowService.test.ts`
- Modify: `AtlasPreviewService.ts` (`createPreview`, `catalogPreview`, `ideasFromOtherPreviews`, `deletePreview`), `previewLooks.ts`

**Interfaces — Produces:**

```ts
// PreviewShowStore.ts — %userData%/atlas-shows/<id>/show.json
export function readShow(id: string): PreviewShow
export function writeShow(show: PreviewShow): PreviewShow
export function listShows(): PreviewShow[]
export function showOfPreview(previewId: string): PreviewShow | null
// PreviewShowService.ts
export async function createShow(input: { name: string; songs: { projectId: string; trackId: string }[]; secondaryChannelId: string | null }): Promise<PreviewShowView>
export function getShow(id: string): PreviewShowView
export function reorderShow(id: string, songs: string[]): PreviewShowView
export async function deleteShow(id: string, trash: (dir: string) => Promise<void>): Promise<void>
```

`createPreview` ganha `show?: { id: string }`: grava `showId` e `songDuration`. O áudio com respiro só é gerado em `startShow` (Task 5), quando já se sabe se há plateia; até lá `duration === songDuration`.

- [ ] **Step 1: Testes** (mocks no padrão de `AtlasPreviewService.test.ts`)
  - cria 3 Previews com o mesmo `showId`, na ordem pedida, `leadId` igual ao primeiro, `mode: 'automatic'`
  - recusa 1 e 5 músicas: `Um show tem de 2 a 4 músicas.`
  - recusa a mesma faixa duas vezes: `Esta música já está no show.`
  - recusa cantores diferentes: `Todas as músicas do show precisam ser do mesmo cantor.`
  - a 3ª cópia falha: nenhum Preview nem `show.json` sobra em disco, e o erro contém o nome da música
  - `ideasFromOtherPreviews` e `looksFromOtherPreviews` ignoram Previews com o mesmo `showId`; `openingsFromOtherPreviews` e `shotsFromOtherPreviews` continuam a incluí-los
  - `reorderShow` recusa lista que não seja permutação das músicas atuais
  - `deletePreview` em música de show: `Esta música faz parte de um show. Exclua o show inteiro.`
  - `deleteShow` confere se todas podem sair antes de mandar a primeira para a Lixeira; com uma em produção, nada é excluído
- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/PreviewShowService.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** rodar o novo teste, `AtlasPreviewService.test.ts` e `previewConceptService.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): criar e excluir show com várias músicas`

### Task 4: Cenas do respiro e duração da música

**Files:**
- Create: `src/main/services/atlasPreview/showBreath.ts`, `showBreath.test.ts`
- Modify: `automaticDirection.ts` (exportar `composeScene`), `AtlasPreviewService.ts` (`advanceAutomatic`, `seedMusicCuts`), `previewConceptService.ts`, `previewSceneDirector.ts`, `previewVoiceService.ts`

**Interfaces — Produces:** `export function showBreathScenes(p: PreviewProject, config: PreviewAutomaticConfig, layout: StageLayout): AutomaticScene[]`

Em `advanceAutomatic`, `automaticScenes` recebe `{ ...p, duration: songLength(p) }`; depois da escrita da IA, as cenas do respiro são somadas. Onde o texto enviado à IA, as legendas e "quem canta" usam `project.duration`, passam a usar `songLength(project)`.

Cenas, com `songDuration = 10` e `duration = 15`:

| Plateia | Faixa | Trecho | Conteúdo |
|---|---|---|---|
| sim | `audience`, `singing: false` | 10–12,5 | rostos da plateia aplaudindo; chaves `audience`, `stage` |
| sim | `audience`, `singing: false` | 12,5–15 | de trás do público, mãos no alto, palco inteiro ao fundo; chaves `front`, `audience` |
| não | `broll` | 10–15 | lugar em silêncio, luz baixando; chave `stage` |

- [ ] **Step 1: Testes:** a tabela acima (faixa, início, fim, chaves e `resolvePreviewVideoEngine` = `flow`); Preview sem `showId` devolve `[]`; com show e plano musical de 10 s, `previewMontageGaps` do resultado é `[]` e nenhuma cena do cantor passa de 10 s; o escritor de cenas não recebe as cenas do respiro
- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/showBreath.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** novo teste + `automaticDirection.test.ts`, `previewSceneDirector.test.ts`, `previewVoiceService.test.ts`, `AtlasPreviewService.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): cenas de respiro entre as músicas do show`

### Task 5: Mesmo visual em todas as músicas

**Files:**
- Create: `src/main/services/atlasPreview/showVisual.ts`, `showVisual.test.ts`
- Modify: `AtlasPreviewService.ts` (`startAutomaticPreview`; exportar o que `showVisual.ts` precisar), `previewConceptService.ts`, `contracts.ts` (`PreviewAutomation.showVisual?: Record<string, string>`: chave → id da referência na música principal)

**Interfaces — Produces:**

```ts
export async function startShow(id: string, expected: number, config: PreviewAutomaticConfig, paid: boolean, consent: boolean): Promise<PreviewShowView>
export const showVisualReady = (lead: PreviewProject): boolean     // todas as referências 'ready' e fase 'frames' ou status 'review'
export async function startShowSong(showId: string, previewId: string, deps: NeuralChatRuntimeDeps): Promise<PreviewProject>
export function staleShowVisual(lead: PreviewProject, song: PreviewProject): string[]   // chaves diferentes
export function applyShowVisual(showId: string, previewId: string): PreviewProject
// previewConceptService.ts
export async function askShowSongConcept(id: string, lead: PreviewAutomaticConfig, deps: NeuralChatRuntimeDeps): Promise<PreviewAutomaticConfig>
```

Regras:
- `startShow` recusa tipo fora de `SHOW_PRESENTATIONS`, gera o áudio com respiro de **todas** as músicas (`applause: config.audience`), atualiza `masterPath`, `masterUrl` e `duration`, marca `images: 'running'` e chama `startAutomaticPreview` na principal.
- Roteiro do show (`showRole(index: number, total: number): 'opening' | 'intimate' | 'lift' | 'finale'`, em `show.ts`): 2 músicas = opening, finale; 3 = opening, intimate, finale; 4 = opening, intimate, lift, finale. O papel entra no pedido da ideia de cada música, inclusive da principal, com instruções concretas de luz, plateia e câmera: `opening` começa no escuro e explode na entrada da banda; `intimate` usa pouca luz e planos próximos; `lift` traz a plateia cantando; `finale` usa a luz mais aberta e o maior número de planos do palco inteiro.
- Mudar a ordem depois de criada a ideia não reescreve cenas; a tela avisa que o roteiro foi pensado na outra ordem.
- `askShowSongConcept` mantém da principal `wardrobeSinger`, `wardrobeSecond`, `wardrobeBand`, `scenery`, `props`, `audience`, `palette` e `objects`. A IA escreve `title`, `story`, `mood`, `lighting`, `camera` e `moments` da música nova. Esses campos fixos são sobrescritos no código, mesmo que a IA os mude. Não passa pela regra de figurino repetido.
- `startShowSong` copia os arquivos de referência para a pasta da música, clona palco e câmeras com os ids remapeados, clona as referências como `ready` já aceitas pela conferência e entra em `analyzing`. Nenhum pedido de referência vai ao Flow.
- `applyShowVisual` recusa se a música tiver imagem ou vídeo em andamento; troca só as chaves diferentes e respeita cenas travadas.

- [ ] **Step 1: Testes**
  - música 2 termina com as mesmas chaves, arquivos de conteúdo idêntico, caminhos dentro da própria pasta e zero `addScene` de referência
  - entidades e câmeras da música 2 têm a mesma posição da principal
  - IA devolve outra roupa e outro cenário → a configuração final traz os da principal e a `lighting` nova
  - áudio: `duration === songDuration + 5` em todas depois de `startShow`
  - trocar o look na principal → `staleShowVisual` devolve `['singer', …dependentes]`; `applyShowVisual` zera a lista e não altera cena travada
  - `applyShowVisual` com imagem em andamento → `Espere as imagens desta música terminarem para trocar o visual.`
  - `startShow` com `clip` ou `solo` → `Este tipo não funciona em show com várias músicas.`
- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/showVisual.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** novo teste + `AtlasPreviewService.test.ts` + `previewConceptService.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): mesmo palco e figurino em todas as músicas do show`

### Task 6: Filas de imagens e de vídeos do show

**Files:**
- Create: `src/main/services/atlasPreview/showRunner.ts`, `showRunner.test.ts`
- Modify: `AtlasPreviewVideoProductionService.ts`, `AtlasPreviewVideoProductionService.test.ts`

**Interfaces — Produces:**

```ts
export function setShowRunnerDeps(deps: NeuralChatRuntimeDeps): void
export async function advanceShow(id: string): Promise<void>      // um passo; agendado a cada 2 s enquanto houver fila rodando
export function pauseShowImages(id: string): PreviewShowView
export function resumeShowImages(id: string, paid: boolean, consent: boolean): PreviewShowView
export async function startShowVideos(id: string, confirmed: boolean): Promise<PreviewShowView>
export async function pauseShowVideos(id: string): Promise<PreviewShowView>
export function restoreShows(): void   // na abertura: filas 'running' viram 'paused'
```

Em `AtlasPreviewVideoProductionService`, com `p.showId`: `deliverProgress` não faz nada; ao terminar, o estado vira `complete` sem criar projeto no Editor; `deliver` recusa com `As músicas do show vão juntas para o Editor. Use "Montar o show".`; `start` e `retry` recusam se outra música do mesmo show estiver gerando: `Espere os vídeos de "<nome>" terminarem.`

- [ ] **Step 1: Testes**
  - visual pronto e principal em `review` → começa a música 2; música 2 falha → começa a 3 e `notes` guarda o motivo
  - dupla com vozes não confirmadas na música 2 → começa a 3; ao confirmar, a 2 começa no passo seguinte
  - pausa do show pausa a música em andamento e nenhuma outra começa
  - `startShowVideos` sem `confirmed` recusa; com ele, põe na fila só as músicas aprovadas, com a revisão do momento
  - revisão mudou depois da confirmação → a música sai da fila com `Mudou depois da confirmação. Aprove e gere de novo.`; a seguinte começa
  - nunca há duas músicas com vídeo `running`
  - `restoreShows` com filas `running` → `paused`, sem nenhuma chamada a Flow ou ComfyUI
  - Preview sem `showId`: os testes atuais do arquivo passam sem edição
- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/showRunner.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** novo teste + `AtlasPreviewVideoProductionService.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): produção do show, uma música por vez`

### Task 7: Montar o show no Editor

**Files:**
- Create: `src/shared/atlasPreview/showTimeline.ts`, `showTimeline.test.ts`, `src/main/services/atlasPreview/showAssembly.ts`, `showAssembly.test.ts`
- Modify: `AtlasPreviewVideoProductionService.ts` (extrair a criação de legendas para `showTimeline.ts`, sem mudar o resultado)

**Interfaces — Produces:**

```ts
export function addPreviewCaptions(timeline: EditorTimeline, captions: PreviewCaption[], duration: number, offset?: number): EditorTimeline
export function showTimeline(parts: { project: PreviewProject; videos: ReadonlyMap<string, PreviewVideoFile> }[]): { timeline: EditorTimeline; assets: Map<string, EditorAsset> }
export async function assembleShow(id: string): Promise<{ editorProjectId: string }>
```

Ids de áudio na timeline: `master-<previewId>`. `syncAnchorSec` recebe o mesmo deslocamento da cena. Nome do projeto: `Atlas Preview · <show> · V<n>`.

- [ ] **Step 1: Testes**
  - duas músicas de 15 s: áudios em 0 e 15; cena do cantor em 3 s da segunda aparece em 18, com `syncAnchorSec` 18; legenda em 2 s aparece em 17
  - uma faixa por tipo, sem duplicar, e uma faixa `captions`; nenhum id de clipe repetido
  - falta um vídeo na música 2 → `Ainda faltam vídeos em: <nome>.` e nenhum projeto criado
  - montar duas vezes → dois projetos, o primeiro sem alteração
  - falha ao importar mídia → erro, e o projeto vazio criado é reaproveitado na próxima tentativa
- [ ] **Step 2:** `npx vitest run src/shared/atlasPreview/showTimeline.test.ts src/main/services/atlasPreview/showAssembly.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** novos testes + `AtlasPreviewVideoProductionService.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): monta o show inteiro no Editor`

### Task 8: Full HD e prova antes do lote

**Files:**
- Modify: `src/main/services/comfy/ComfyQueueService.ts` (`startBatch`), `AtlasPreviewVideoProductionService.ts`, `showRunner.ts`, `src/shared/atlasPreview/show.ts`
- Test: `ComfyQueueService.test.ts`, `AtlasPreviewVideoProductionService.test.ts`, `showRunner.test.ts`

**Interfaces — Produces:**

```ts
startBatch(input: { …; preset?: ComfyBuiltInPreset })            // sem `preset`, igual a hoje
export type ShowProof = { sceneIds: string[]; status: 'running' | 'review' | 'approved'; compareVideo?: PreviewVideoFile }
// PreviewShow ganha: preset: ComfyBuiltInPreset ('ltx-2.3-hq-b' ao criar), proof?: ShowProof
export function proofScenes(scenes: PreviewVideoScene[], refrain: { start: number; end: number } | null): string[]
export async function startShowProof(id: string, confirmed: boolean): Promise<PreviewShowView>
export function approveShowProof(id: string, preset: ComfyBuiltInPreset): PreviewShowView
```

O preset do show entra no `comfySettingsKey`, então a prova aprovada é reaproveitada no lote. Trocar para HQ-A depois da prova usa o vídeo de comparação. `cropTo1080p` fica ligado nesses lotes. GPU sem 48 GB mantém a recusa que já existe, com a opção de seguir em HQ-A.

- [ ] **Step 1: Testes**
  - `startBatch` sem `preset` grava o mesmo workflow de hoje; com `ltx-2.3-hq-b` grava o workflow e o mapeamento dele, sem alterar a configuração global
  - `proofScenes` devolve um cantor, uma banda e uma plateia do refrão; sem refrão conhecido, do trecho central; sem banda ou plateia, só o que existe
  - `startShowVideos` antes da prova aprovada → `Veja a prova antes de gerar o show.`
  - prova em HQ-B aprovada → o lote não reenvia essas cenas; escolher HQ-A → a cena do cantor usa `compareVideo`, também sem reenvio
  - `startShowProof` sem `confirmed` recusa
- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/showRunner.test.ts src/main/services/comfy` → FAIL nos novos
- [ ] **Step 3:** implementar
- [ ] **Step 4:** mesmos arquivos + `AtlasPreviewVideoProductionService.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): show em Full HD com prova antes de gerar`

### Task 9: Conferência dos vídeos

**Files:** Create `src/main/services/atlasPreview/previewVideoReview.ts`, `previewVideoReview.test.ts`

**Interfaces — Produces:**

```ts
export type VideoFlag = { sceneId: string; problem: 'face' | 'hands' | 'instrument' | 'mouth' | 'outfit' | 'place' | 'morph' | 'frozen'; note: string }
export async function reviewShowVideos(previewId: string, sceneIds: string[], deps: NeuralChatRuntimeDeps): Promise<VideoFlag[]>
```

Extrai com ffmpeg os quadros em 10%, 50% e 90% do trecho usado e envia com a imagem aprovada, em lotes de 4 cenas, à IA escolhida na montagem. `frozen` é local: diferença média entre os três quadros abaixo de 1% não chama a IA. Roda uma vez por vídeo novo. Os apontamentos ficam em `video-production/review.json` com o caminho do vídeo; vídeo trocado apaga o apontamento. Falha da IA não para a produção e aparece como "não conferido".

- [ ] **Step 1: Testes:** quadros nos tempos certos; 9 cenas = 3 pedidos; vídeo parado apontado sem IA; apontamento some ao trocar o vídeo; falha da IA → lista vazia e aviso; nenhuma chamada a `controlPreviewVideos`
- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/previewVideoReview.test.ts` → FAIL
- [ ] **Step 3:** implementar e chamar em `showRunner.ts` quando uma música termina os vídeos (inclusive a prova)
- [ ] **Step 4:** novo teste + `showRunner.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): IA confere os vídeos do show`

### Task 10: Cor igual entre os vídeos

**Files:** Create `src/main/services/atlasPreview/showColor.ts`, `showColor.test.ts`; Modify `showAssembly.ts`

**Interfaces — Produces:**

```ts
export type FrameColor = { luma: number; saturation: number; red: number; blue: number }   // médias de 0 a 1
export function colorFix(approved: FrameColor, video: FrameColor): EditorClipColorGrade | null
```

Correção só de `exposure` (limite ±0,35), `saturation` (0,85 a 1,15) e `temperature` (6500 ± 600). Diferença abaixo de 3% devolve `null`. Cenas com `stageLights` não são corrigidas, porque a luz muda com a música. Fica como ajuste do clipe no Editor, que a pessoa pode tirar.

- [ ] **Step 1: Testes:** cores iguais → `null`; vídeo mais escuro → `exposure` entre 0 e 0,35; diferença enorme respeita os limites; `stageLights` → sem ajuste
- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/showColor.test.ts` → FAIL
- [ ] **Step 3:** implementar e aplicar em `assembleShow`
- [ ] **Step 4:** novo teste + `showAssembly.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): cor dos vídeos do show segue a imagem aprovada`

### Task 11: Canais do show

**Files:**
- Create: `src/main/ipc/atlasPreviewShowHandlers.ts`, `atlasPreviewShowHandlers.test.ts`
- Modify: `src/shared/types.ts`, `src/preload/index.ts`, `src/main/ipc/handlers.ts`

**Interfaces — Produces:** grupo `IPC.atlasPreviewShows` e `atlasPreviewShows` no preload, com `list, create, get, reorder, start, pauseImages, resumeImages, applyVisual, startProof, approveProof, startVideos, pauseVideos, setApplause, assemble, remove`. Entradas validadas com zod `.strict()`. `create` inicia a escuta de "quem canta" de cada música, como o clipe comum. O registro chama `setShowRunnerDeps` e `restoreShows`.

- [ ] **Step 1: Testes:** todo canal do grupo tem handler; id `../fora` é recusado; `start` e `startVideos` sem confirmação são recusados; falha na escuta não impede a criação
- [ ] **Step 2:** `npx vitest run src/main/ipc/atlasPreviewShowHandlers.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** novo teste + `atlasPreviewHandlers.test.ts` + `ipcRegistrationAudit.test.ts` → PASS
- [ ] **Step 5:** commit `feat(preview): canais do show`

### Task 12: Tela de criação e cartão do show

**Files:**
- Create: `src/renderer/components/atlasPreview/ShowCreatorPanel.tsx`, `showCreator.ts`, `showCreator.test.ts`
- Modify: `AtlasPreviewCatalog.tsx`, `src/renderer/pages/AtlasPreviewPage.tsx`, `src/renderer/lib/atlasPreviewCatalogGroups.ts`

**Interfaces — Produces:** `showCreatorProblem(input: { singerId: string; secondId: string | null; songs: { trackId: string }[] }): string | null` (motivo escrito para o botão apagado) e `groupShows(previews: PreviewCatalogItem[], shows: PreviewShowView[])`, que junta as músicas de um show em um cartão.

"Novo clipe" abre com **Uma música** selecionado e o formulário atual sem mudança. **Show com várias** mostra cantor, lista de músicas com subir, descer e tirar por teclado, "Adicionar música" (importar ou escolher existente do mesmo cantor), duração total e "Criar show". O cartão do show mostra nome, quantidade de músicas, duração e andamento.

- [ ] **Step 1: Testes:** `Escolha o cantor.`, `Adicione pelo menos 2 músicas.`, `null` com 2 músicas; `groupShows` com 3 músicas do show e 1 clipe comum devolve 2 cartões, e o comum fica igual
- [ ] **Step 2:** `npx vitest run src/renderer/components/atlasPreview/showCreator.test.ts` → FAIL
- [ ] **Step 3:** ler `DESIGN.md`, usar as skills `design-taste-frontend` e `impeccable`, implementar
- [ ] **Step 4:** novo teste, testes de `atlasPreviewCatalogGroups` e `npm run typecheck` → PASS
- [ ] **Step 5:** commit `feat(preview): criar show com várias músicas pela tela`

### Task 13: Abas das músicas e painel do show

**Files:**
- Create: `src/renderer/components/atlasPreview/ShowBar.tsx`, `showView.ts`, `showView.test.ts`
- Modify: `AtlasPreviewPage.tsx` (`Workspace` recebe `show?`), `IdeaStep.tsx`, `VisualStep.tsx`, `VideoProductionPanel.tsx`

**Interfaces — Produces:** `showAction(view: PreviewShowView): { label: string; kind: 'continue' | 'proof' | 'see-proof' | 'videos' | 'assemble' | 'open' | null; reason?: string }` e `songStatusText(song: ShowSong): string`.

- A barra fica acima das quatro etapas: uma aba por música com situação em texto, mais o botão do show (`Gerar todas`, `Montar o show`, `Abrir no Editor` ou `Continuar`).
- Na principal, Ideia e Visual funcionam como hoje, com só os quatro tipos do show; aprovar chama `atlasPreviewShows.start`.
- Nas outras, Ideia mostra a ideia do show para leitura e "quem canta"; Visual mostra as imagens para leitura, com "Mudar na música <nome>" e, se diferente, "Usar este visual nas outras músicas".
- "Gerar todas" confirma com quantidade de músicas, cenas e a placa em uso.
- Tela da prova: as 3 cenas em tamanho grande, com som; a do cantor lado a lado nos dois presets. Botões `Ficou bom` e `Quero mudar`.
- Vídeo apontado mostra o motivo, com `Fazer de novo` (confirma custo) e `Está bom assim`.
- Etapa Vídeos de cada música não mostra "Abrir no Editor".

- [ ] **Step 1: Testes** (situação → texto e ação)

| Situação | Resultado |
|---|---|
| `needs-voices` | `Falta conferir quem canta` |
| `staleVisual` | `Visual diferente do show` |
| imagens pausadas | ação `continue` |
| 1ª música aprovada, sem prova | ação `proof`, `Gerar a prova` |
| prova pronta | ação `see-proof`, `Ver a prova` |
| vídeo apontado pela IA | `1 vídeo para conferir` |
| prova aprovada, 2 de 3 aprovadas | ação `videos`, `Gerar as 2 aprovadas` |
| todas prontas | ação `assemble`, `Montar o show` |
| falta vídeo | sem ação, com `reason` citando a música |
| já montado | ação `open`, `Abrir no Editor` |

- [ ] **Step 2:** `npx vitest run src/renderer/components/atlasPreview/showView.test.ts` → FAIL
- [ ] **Step 3:** implementar
- [ ] **Step 4:** novo teste, `previewSteps.test.ts`, `npm run typecheck` → PASS
- [ ] **Step 5:** abrir a tela com dados de exemplo no Chromium, em 1440 e 1024 px de largura, conferir foco por teclado e tirar capturas; comparar com um clipe comum para provar que ele não mudou
- [ ] **Step 6:** commit `feat(preview): abas das músicas e montagem do show`

### Task 14: Documentação e validação

**Files:** Modify `docs/CONTEXTO_ATLAS.md` (seção do Atlas Preview)

- [ ] **Step 1:** acrescentar um item sobre o show: arquivos, regras e canais
- [ ] **Step 2:** `node scripts/build-ai-studio-mcp.mjs`, `npm run typecheck`, `npm test -- --maxWorkers=2`, `npm run build`, `node scripts/check-build-freshness.mjs` → 0 erros e `"fresh": true`. Comparar falhas com a base `ee1690b`: nenhuma nova
- [ ] **Step 3:** commit `docs: show com várias músicas no Atlas Preview` e push
- [ ] **Step 4:** listar para o usuário o que só o computador dele prova: smoke no Windows, um show real de 2 músicas curtas com Flow e GPU, e o sincronismo da boca na segunda música

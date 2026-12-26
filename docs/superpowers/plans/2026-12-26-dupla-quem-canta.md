# Clipe em dupla: plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** criar o clipe a partir da música, com até 2 cantores, e fazer cada LipSync mostrar só quem canta naquele trecho.

**Architecture:** regras puras em `src/shared/atlasPreview/voices.ts`; um serviço no processo principal manda o MP3 ao Antigravity, confere pela altura da voz e grava `voices.json`. Ao criar as cenas, `automaticScenes` divide os cortes cantados onde a voz muda e escolhe a referência do cantor certo.

**Tech Stack:** Electron, React 19, TypeScript, Zod, Vitest. Nenhuma dependência nova.

**Spec:** `docs/superpowers/specs/2026-12-26-dupla-quem-canta-design.md`

## Global Constraints

- Até 2 cantores. Textos da interface em português do Brasil, com o nome dos cantores, nunca "primary/secondary".
- Sem push, publicação ou geração paga. Nenhum teste chama Antigravity, Flow, ComfyUI ou Demucs reais.
- Trecho mínimo 2,5 s; limite da escuta 15 min; no máximo 400 trechos.
- Montagens sem `voices.json` produzem exatamente as mesmas cenas de hoje.
- Visual conforme `DESIGN.md`; rodar `impeccable detect --changed` nas tarefas de tela.
- `AtlasPreviewService.ts` não pode importar `previewVoiceService.ts` (ciclo); usa só `previewVoiceStore.ts`.
- Commits só com autorização do usuário. Sem ela, os passos de commit viram "deixar no disco e revisar o diff".

## Review Focus

1. Atlas fechado durante a escuta → ao reabrir, a lista não fica "ouvindo" para sempre; oferece tentar de novo (Tarefa 4).
2. Montagem excluída, ou segundo cantor trocado, durante a escuta → a resposta atrasada é descartada e a pasta não renasce (Tarefa 4).
3. IA devolve tempos sobrepostos, fora da música, nomes sem acento ou nenhum trecho → normaliza ou falha com mensagem clara (Tarefa 2).
4. O mesmo canal escolhido como primeiro e segundo cantor → recusado na tela e no serviço (Tarefa 1).
5. Seletor de música cancelado → nada é criado e as escolhas continuam na tela (Tarefa 1).

---

### Task 1: Criar o clipe pela música, com segundo cantor

**Files:**
- Modify: `src/shared/atlasPreview/contracts.ts` (`PreviewProject`), `src/main/services/atlasPreview/AtlasPreviewService.ts:192-216`, `src/main/ipc/atlasPreviewHandlers.ts:24`, `src/preload/index.ts:713`
- Modify: `src/renderer/lib/atlasPreviewSources.ts`, `src/renderer/components/atlasPreview/AtlasPreviewCatalog.tsx` (`PreviewCreatorPanel`), `src/renderer/pages/AtlasPreviewPage.tsx`
- Test: `src/main/services/atlasPreview/AtlasPreviewService.test.ts`, `src/renderer/lib/atlasPreviewSources.test.ts`

**Interfaces:**
- Produces: `PreviewProject.secondaryChannelId?: string | null`; `createPreview(input: {projectId; trackId; mode; importLive; secondaryChannelId?: string | null})`
- Produces: `previewName(projectName: string, trackName: string): string` em `contracts.ts`
- Produces: `importSongAsSource(music: MusicApi, channel: {id: string; name: string} | null): Promise<{source: Source; trackId: string} | null>`

- [ ] **Step 1: Testes que falham**

```ts
expect(previewName('Joelhos da Minha Mãe', 'joelhos da minha mãe ')).toBe('Joelhos da Minha Mãe')
expect(previewName('Clipe', 'Master')).toBe('Clipe · Master')

// createPreview com secondaryChannelId: 'canal-2'
expect(p.secondaryChannelId).toBe('canal-2')
expect(p.layouts[0].entities.filter(e => e.kind === 'singer').map(e => e.name)).toEqual(['Daniel', 'Livia'])
// secondaryChannelId igual ao canal do projeto
await expect(createPreview({ ...input, secondaryChannelId: 'canal-1' })).rejects.toThrow('Escolha um segundo cantor diferente do primeiro.')
// canal sem cadastro de artista
await expect(createPreview({ ...input, secondaryChannelId: 'sem-cast' })).rejects.toThrow('Cadastre o segundo cantor em Canais antes de criar a dupla.')

// importSongAsSource
expect(importMusic).toHaveBeenCalledWith(null, 'canal-1')
expect(result?.source).toEqual({ id: 'novo', name: 'Master', channelId: 'canal-1', channelName: 'Daniel', tracks: [{ id: 'track', name: 'Master', duration: 180 }] })
// importMusic devolve null
expect(await importSongAsSource({ import: importMusic }, null)).toBeNull()
```

- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/AtlasPreviewService.test.ts src/renderer/lib/atlasPreviewSources.test.ts --maxWorkers=2` → falha por função/campo ausente.
- [ ] **Step 3: Serviço.** `previewName` compara sem caixa e sem espaços nas pontas. Em `createPreview`, o segundo cantor é `input.secondaryChannelId` ou, na falta, o do Live Director; o resto do caminho de `second` já monta palco e referência. Validar com `z` no handler e tipar no preload. O canal `music.import` já cria o projeto com o nome do arquivo quando recebe `null`: não mexer nele.
- [ ] **Step 4: Tela.** Substituir o conteúdo de `PreviewCreatorPanel`, nesta ordem: título "Novo clipe"; "Quem canta" (cantor, já preenchido pelo grupo aberto) com botão "Adicionar cantor" que mostra o segundo seletor sem o primeiro na lista e com "Remover"; botão "Importar música"; depois de importar, "Projeto: {nome}" e o cantor principal travado; botão "Criar clipe". Em dupla, acima do botão: "O Antigravity vai ouvir a música para descobrir quem canta cada verso. O áudio é enviado ao Google." O link "Usar uma música já importada" abre Projeto, Música, Modo e "Copiar direção e frames salvos do Live Director". Remover o formulário "Novo projeto" e os estados `creating/newName/newChannel`.
- [ ] **Step 5:** em `Workspace`, `initialConfig` usa `secondaryChannelId: initial.secondaryChannelId ?? null`. O rascunho salvo do conceito continua prevalecendo.
- [ ] **Step 6:** repetir o Step 2 e `npm.cmd run typecheck` → tudo passa. Remover `createPreviewSource` e seus testes: só esta tela a usava.
- [ ] **Step 7: Commit** `feat(atlas-preview): clipe nasce da música, com segundo cantor`

### Task 2: Regras de quem canta

**Files:**
- Create: `src/shared/atlasPreview/voices.ts`, `src/shared/atlasPreview/voices.test.ts`

**Interfaces:**
- Produces:

```ts
export type PreviewVoice = 'primary' | 'secondary' | 'both'
export interface PreviewVoiceTurn { id: string; start: number; end: number; voice: PreviewVoice; spoken: boolean; text: string; doubt: string | null }
export interface PreviewVoiceSnapshot {
  previewId: string; secondaryChannelId: string | null
  status: 'idle' | 'listening' | 'review' | 'confirmed' | 'failed'
  source: 'antigravity' | 'manual' | null
  pitchChecked: boolean; turns: PreviewVoiceTurn[]; error: string | null
}
export const PreviewVoiceSaveInputSchema // { previewId, turns (máx. 400), confirmed: boolean }, strict
export function normalizeVoiceTurns(raw: unknown, names: { primary: string; secondary: string }, duration: number): PreviewVoiceTurn[]
export function turnsFromCaptions(captions: PreviewCaption[]): PreviewVoiceTurn[]
export function splitVoiceTurn(turns: PreviewVoiceTurn[], id: string, at: number): PreviewVoiceTurn[]
export function voiceTakes(turns: PreviewVoiceTurn[]): { start: number; end: number; voice: PreviewVoice }[]
export function voiceAt(takes: ReturnType<typeof voiceTakes>, start: number, end: number): PreviewVoice
```

- [ ] **Step 1: Testes que falham** (`t(start,end,voice)` cria um turno)

```ts
// nomes: sem caixa e sem acento, primeiro nome basta, "Juntos"/"ambos" = both
expect(normalizeVoiceTurns([{ start: 5, end: 9, quem: 'livia', texto: 'a', confianca: 0.99 }], names, 60)[0]).toMatchObject({ voice: 'secondary', doubt: null })
// fora da música é cortado; ordem por tempo; sobreposição vira fim = início do próximo
expect(normalizeVoiceTurns([{ start: 50, end: 90, quem: 'Daniel' }, { start: 10, end: 20, quem: 'Livia' }, { start: 18, end: 25, quem: 'Daniel' }], names, 60).map(x => [x.start, x.end])).toEqual([[10, 18], [18, 25], [50, 60]])
// confiança < 0.8 ou nome desconhecido → voice 'both' só no desconhecido, doubt preenchido nos dois
expect(normalizeVoiceTurns([{ start: 1, end: 4, quem: '???' }], names, 60)[0]).toMatchObject({ voice: 'both', doubt: 'A IA não identificou a voz.' })
expect(() => normalizeVoiceTurns([], names, 60)).toThrow('A IA não devolveu quem canta. Tente de novo ou marque à mão.')

// refrão picado vira Juntos; versos longos ficam separados
expect(voiceTakes([t(29.6, 43.3, 'primary'), t(45, 59.5, 'secondary'), t(60.2, 61.4, 'primary'), t(61.4, 63.9, 'both')]))
  .toEqual([{ start: 29.6, end: 43.3, voice: 'primary' }, { start: 45, end: 59.5, voice: 'secondary' }, { start: 60.2, end: 63.9, voice: 'both' }])
// curto isolado (vizinhos a mais de 1,5 s) fica como está
expect(voiceTakes([t(7, 7.8, 'primary'), t(12, 16, 'secondary')])).toHaveLength(2)
expect(voiceAt([], 0, 5)).toBe('both')
expect(splitVoiceTurn([t(10, 20, 'primary')], id, 14).map(x => [x.start, x.end])).toEqual([[10, 14], [14, 20]])
expect(splitVoiceTurn([t(10, 20, 'primary')], id, 10.2)).toHaveLength(1) // menos de 0,5 s de um lado: não divide
```

- [ ] **Step 2:** `npx vitest run src/shared/atlasPreview/voices.test.ts` → falha.
- [ ] **Step 3: Implementar.** `voiceTakes`: agrupar turnos com intervalo ≤ 1,5 s; enquanto houver no grupo um trecho < 2,5 s e mais de um trecho, juntar o mais curto ao vizinho mais curto (empate: o anterior), com `both` se as vozes diferem; por fim unir vizinhos de mesma voz. No teste acima o grupo que começa em 45 tem intervalo de 0,7 s até 60,2: o trecho curto deve preferir o vizinho mais curto (61,4–63,9), não o verso longo. `voiceAt`: voz com maior tempo sobreposto, `both` sem sobreposição. `turnsFromCaptions`: um turno `both` por legenda, sem dúvida.
- [ ] **Step 4:** repetir o Step 2 → passa.
- [ ] **Step 5: Commit** `feat(atlas-preview): regras de quem canta cada trecho`

### Task 3: Conferência pela altura da voz

**Files:**
- Create: `src/main/services/atlasPreview/voicePitch.ts`, `src/main/services/atlasPreview/voicePitch.test.ts`

**Interfaces:**
- Consumes: `PreviewVoiceTurn` (Task 2)
- Produces: `medianPitch(samples: Float32Array, rate: number, start: number, end: number): number | null`
- Produces: `flagPitchDoubts(turns: PreviewVoiceTurn[], pitchOf: (turn: PreviewVoiceTurn) => number | null): { turns: PreviewVoiceTurn[]; checked: boolean }`

- [ ] **Step 1: Testes que falham**

```ts
// senoides com 3 harmônicos, 16 kHz, 2 s
expect(medianPitch(tone(110), 16000, 0, 2)).toBeCloseTo(110, -1)
expect(medianPitch(tone(262), 16000, 0, 2)).toBeCloseTo(262, -1)
expect(medianPitch(new Float32Array(32000), 16000, 0, 2)).toBeNull()

// valores medidos em "A Mesma Mesa": graves 111/117/138, agudos 232/262/278 como âncoras (≥ 4 s ou fala)
// refrão: grave a 219 passa; grave a 444 e agudo a 148 são dúvida
expect(result.checked).toBe(true)
expect(doubts).toEqual(['grave-444', 'agudo-148'])
expect(result.turns.find(x => x.id === 'grave-444')!.doubt).toBe('A voz medida parece de outra pessoa.')
// centros próximos (110 e 125): checked false e nenhum doubt novo
```

- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/voicePitch.test.ts` → falha.
- [ ] **Step 3: Implementar.** Pitch: quadros de 1024 a cada 320 amostras (16 kHz), autocorrelação normalizada pela janela, faixa 75–600 Hz, aceitar pico > 0,6 e escolher o primeiro pico ≥ 88% do maior; menos de 15 quadros válidos → `null`. Dúvidas: centro de cada voz = mediana dos turnos solo com fala ou ≥ 4 s; exigir 2 âncoras por voz e razão entre centros ≥ 1,35, senão `checked: false`. Dúvida na voz grave se pitch > centro agudo × 1,25; na aguda se pitch < média geométrica dos centros. Só turnos ≥ 1 s; nunca apaga dúvida existente; ignora `both`.
- [ ] **Step 4:** repetir o Step 2 → passa.
- [ ] **Step 5: Commit** `feat(atlas-preview): confere quem canta pela altura da voz`

### Task 4: Escuta com o Antigravity

**Files:**
- Create: `src/main/services/atlasPreview/previewVoiceStore.ts`, `src/main/services/atlasPreview/previewVoiceService.ts`, `src/main/services/atlasPreview/previewVoiceService.test.ts`
- Modify: `src/main/services/antigravity/AntigravityService.ts` (novo método ao lado de `runMusicalIntelligencePrompt`; `runFreeformPrompt` passa a aceitar `signal`)
- Modify: `src/main/services/audio/AntigravityMusicCutPlanner.ts` (exportar `createAudioProxy`), `src/shared/types.ts:1138`, `src/preload/index.ts`, `src/main/ipc/atlasPreviewHandlers.ts`, `src/main/ipc/atlasPreviewHandlers.test.ts`
- Modify: `src/main/services/atlasPreview/AtlasPreviewChatService.ts:72` (o `Pick` de `antigravityService` ganha `listenToMusic`; o serviço já chega aos handlers por `deps`)

**Interfaces:**
- Consumes: Tasks 2 e 3; `ensureVocalStemFile`, `decodeWavPcmStereoAndMono`, `extractJsonFromText`
- Produces: `readPreviewVoices(dir: string, previewId: string): PreviewVoiceSnapshot`, `writePreviewVoices(dir: string, value: PreviewVoiceSnapshot): void`
- Produces: `AntigravityService.listenToMusic(input: { prompt: string; audioDir: string; signal: AbortSignal }): Promise<string>`, sem `skipPermissions`
- Produces: `getPreviewVoices(id)`, `listenPreviewVoices(id, secondaryChannelId, deps): PreviewVoiceSnapshot` (volta na hora, segue em segundo plano), `cancelPreviewVoices(id)`, `savePreviewVoices(input)`, `startManualVoices(id, secondaryChannelId)`, `allTogether(id, secondaryChannelId)`
- Produces: canais `voicesGet`, `voicesListen`, `voicesCancel`, `voicesSave`, `voicesManual`, `voicesTogether`, todos com `ownerStationGate.assertAllowed()`

- [ ] **Step 1: Testes que falham**

```ts
it('ouve, confere e deixa a lista para revisão')            // status 'review', source 'antigravity', turnos com os nomes certos
it('não inicia uma segunda escuta em paralelo')             // listen chamado 1 vez
it('arquivo com "listening" sem escuta ativa vira falha')   // error 'A escuta foi interrompida. Tente de novo.'
it('cancelar interrompe e volta para idle')                 // signal.aborted === true
it('resposta depois da montagem excluída não recria a pasta')
it('resposta para um segundo cantor que já mudou é descartada')
it('sem voz isolada, pitchChecked é false e a lista vale')
it('falha do Antigravity guarda a mensagem e mantém a lista anterior')
it('estoura 15 minutos com "A escuta demorou demais. Tente de novo ou marque à mão."') // relógio falso
it('com produção automática iniciada, salvar e ouvir são recusados')
it('allTogether grava confirmed sem trechos')
it('o MP3 temporário é apagado no sucesso, na falha e no cancelamento')
```

- [ ] **Step 2:** `npx vitest run src/main/services/atlasPreview/previewVoiceService.test.ts src/main/ipc/atlasPreviewHandlers.test.ts` → falha.
- [ ] **Step 3: Implementar.** Gravação atômica como em `previewConceptService.write`. Mapa em memória de escutas ativas com `AbortController`. Demucs e Antigravity podem correr juntos; falha do Demucs só desliga a conferência. Prompt fixo:

```text
Ouça de verdade o arquivo de áudio {arquivo} do início ao fim. É um dueto de {cantor 1} e {cantor 2}.
Diga quem se ouve em cada momento, pela voz, incluindo falas. Não deduza pela letra. Só abra esse arquivo; não crie nem altere arquivos, não use outros programas e não pesquise.
Letra com tempos aproximados em segundos (pode ter erros):
{legendas, ou "não disponível"}
Responda SOMENTE com JSON: {"ouviu_audio":true,"trechos":[{"start":0,"end":0,"quem":"{cantor 1}|{cantor 2}|Juntos","tipo":"canto|fala","texto":"primeiras palavras","confianca":0}]}
Quebre o trecho sempre que mudar quem canta. Cubra a música inteira. Se não conseguir ouvir, responda ouviu_audio=false e trechos vazio.
```

  `ouviu_audio=false` → falha "O Antigravity não conseguiu ouvir esta música.". Antigravity desconectado → "Entre com o Google em Configurações para o Atlas ouvir a música, ou marque à mão.".
- [ ] **Step 4:** no handler `create`, depois de `createPreview` com `secondaryChannelId`, chamar `listenPreviewVoices` sem esperar; erro ao iniciar vira `failed`, nunca impede a criação. `remove` cancela a escuta antes de excluir.
- [ ] **Step 5:** repetir o Step 2 → passa.
- [ ] **Step 6: Commit** `feat(atlas-preview): Antigravity ouve a música e aponta quem canta`

### Task 5: Cenas com o cantor certo

**Files:**
- Modify: `src/main/services/atlasPreview/automaticDirection.ts`, `src/main/services/atlasPreview/AtlasPreviewService.ts:607-616,816`, `src/shared/atlasPreview/contracts.ts` (`SceneDraftSchema`), `src/shared/atlasPreview/videoProduction.ts:64`
- Test: `src/main/services/atlasPreview/automaticDirection.test.ts`, `AtlasPreviewService.test.ts`, `src/shared/atlasPreview/preview.test.ts`

**Interfaces:**
- Consumes: `voiceTakes`, `voiceAt`, `PreviewVoice`, `readPreviewVoices`
- Produces: `SceneDraft.voice?: PreviewVoice` (só na faixa `singer`); `AutomaticSceneSpec.voice?: PreviewVoice`
- Produces: `automaticScenes(p, plan, config, layout, captions?, turns?: PreviewVoiceTurn[])`
- Produces: `splitCutsByVoice<C extends { editStartSec: number; editEndSec: number }>(cuts: C[], takes, isSung: (cut: C, index: number) => boolean): C[]`

- [ ] **Step 1: Testes que falham**

```ts
// sem turns: resultado idêntico ao atual, para solo e dupla
expect(scenesDuo(song, undefined)).toEqual(scenesDuoAntes)
// verso do 1º, verso do 2º, refrão juntos
expect(singer.map(s => s.voice)).toEqual(expect.arrayContaining(['primary', 'secondary', 'both']))
// chaves de referência por voz
expect(keysOf('primary')).toContain('singer'); expect(keysOf('secondary')).toContain('singer2'); expect(keysOf('both')).toContain('duo')
// nenhuma cena do cantor atravessa a troca de voz; tomadas de vozes diferentes não são unidas
// troca a menos de 1 s da borda do corte não cria corte novo
// a soma dos cortes continua cobrindo a música sem lacuna
expect(sceneOf('secondary').imagePrompt).toContain('Only Livia sings')
// a IA reescrevendo a cena mantém voice e o sufixo do cantor certo
// vídeo: voice 'both' usa mode 'duet'
// startAutomaticPreview em dupla com lista em 'listening', 'review' ou 'failed'
// ou com lista confirmada para outro secondaryChannelId
await expect(start()).rejects.toThrow('Confira quem canta cada trecho antes de criar as imagens.')
```

- [ ] **Step 2:** rodar os três arquivos de teste → falha.
- [ ] **Step 3: Implementar.** Dividir `plan.cuts` antes de `analyzeMusicalStructure`, para os índices seguirem iguais, renumerando `sceneNumber`. Só cortes cantados; ponto de corte no meio do intervalo entre duas tomadas de vozes diferentes; nunca deixar pedaço < 1 s. `joined` exige a mesma voz. Texto do plano solo em dupla: `Only {nome} sings, at their own assigned microphone; {outro} is out of frame or softly out of focus with mouth closed`. `directAutomaticScene` usa o mesmo texto. Câmera de close: a do cantor da voz. Status `idle` (montagem antiga, nunca ouvida) segue o comportamento atual; `confirmed` com lista vazia também.
- [ ] **Step 4:** rodar de novo os três arquivos e `npx vitest run src/main/services/atlasPreview src/shared/atlasPreview --maxWorkers=2` → passa.
- [ ] **Step 5: Commit** `feat(atlas-preview): cada LipSync mostra quem canta naquele trecho`

### Task 6: A ideia e a escrita das cenas sabem quem canta

**Files:**
- Modify: `src/main/services/atlasPreview/previewConceptService.ts` (`buildPreviewConceptPrompt`), `src/main/services/atlasPreview/previewSceneDirector.ts` (`describeScene`, regra `singer`), `src/main/services/atlasPreview/previewChatContext.ts` (lista de cenas)
- Test: `previewConceptService.test.ts`, `previewSceneDirector.test.ts`

**Interfaces:**
- Consumes: `readPreviewVoices`, `AutomaticSceneSpec.voice`
- Produces: `describeVoices(turns: PreviewVoiceTurn[], names: { primary: string; secondary: string }): string` em `voices.ts`, uma linha por tomada: `29.6-43.3s Daniel`

- [ ] **Step 1: Testes que falham:** prompt da ideia contém `QUEM CANTA CADA TRECHO:` e `29.6-43.3s Daniel` com lista confirmada e não contém o título sem lista; prompt das cenas marca `quem canta: Livia` na cena dela (o rótulo `canta:` já traz a letra) e a regra diz "só quem a cena indica; em Juntos, os dois".
- [ ] **Step 2:** rodar os dois arquivos → falha.
- [ ] **Step 3:** implementar; limitar o bloco a 6000 caracteres.
- [ ] **Step 4:** rodar de novo → passa.
- [ ] **Step 5: Commit** `feat(atlas-preview): ideia e cenas seguem quem canta`

### Task 7: Lista "Quem canta" na etapa Ideia

**Files:**
- Create: `src/renderer/components/atlasPreview/VoicesPanel.tsx`, `src/renderer/components/atlasPreview/usePreviewVoices.ts`, `src/renderer/components/atlasPreview/voicesView.ts`, `voicesView.test.ts`
- Modify: `IdeaStep.tsx`, `SceneInspector.tsx` (linha "Canta: Livia"), `src/renderer/pages/AtlasPreviewPage.tsx`, `src/renderer/pages/atlasPreview.css`

**Interfaces:**
- Consumes: canais da Task 4; `PlaybackStore` já usado na página
- Produces: `voicesBlock(config: PreviewAutomaticConfig, voices: PreviewVoiceSnapshot | null): string | null` (motivo que impede criar as imagens)

- [ ] **Step 1: Testes que falham**

```ts
expect(voicesBlock(solo, null)).toBeNull()
expect(voicesBlock(duo, { ...v, status: 'idle' })).toBe('Falta descobrir quem canta cada trecho.')
expect(voicesBlock(duo, { ...v, status: 'listening' })).toBe('O Antigravity ainda está ouvindo a música.')
expect(voicesBlock(duo, { ...v, status: 'review' })).toBe('Confira quem canta cada trecho.')
expect(voicesBlock(duo, { ...v, status: 'confirmed' })).toBeNull()
expect(voicesBlock(duo, { ...v, status: 'confirmed', secondaryChannelId: 'outro' })).toBe('O segundo cantor mudou. Ouça a música de novo.')
```

- [ ] **Step 2:** rodar → falha. **Step 3:** implementar `voicesView.ts` e rodar → passa.
- [ ] **Step 4: Tela.** `usePreviewVoices` consulta a cada 2 s enquanto `listening`. Estados: ainda não ouvida ("Ouvir a música", com o aviso de envio ao Google, e "Marcar à mão"; é o caso de quem escolhe a dupla já na Ideia); ouvindo ("Ouvindo a música para descobrir quem canta. Costuma levar alguns minutos; pode sair desta tela." + Cancelar); falha (mensagem + Tentar de novo + Marcar à mão); lista (tempo, texto, seletor de três botões com nomes e "Juntos", selo "Conferir" com o motivo); rodapé "Está certo", "Os dois juntos na música toda" e "Ouvir de novo". Tocar numa linha toca o trecho e para no fim dele. "Dividir aqui" só aparece na linha sob o cursor da música. Sem conferência: "O Atlas não conseguiu conferir pela voz. Ouça os trechos antes de confirmar." Depois da produção iniciada, só leitura. Tudo por teclado, com `aria-pressed` nos botões.
- [ ] **Step 5:** `npm.cmd run typecheck`, `npx vitest run src/renderer/components/atlasPreview`, `.\.agents\skills\impeccable\scripts\impeccable.cmd detect --changed` → sem erro novo.
- [ ] **Step 6: Commit** `feat(atlas-preview): lista de quem canta para conferir`

### Task 8: Documentação e validação completa

**Files:** Modify `docs/CONTEXTO_ATLAS.md` (seção do Atlas Preview)

- [ ] **Step 1:** registrar criação pela música, `voices.json`, canais novos e o limite de 2 cantores.
- [ ] **Step 2:** `node scripts/graphify/mapa.mjs atualizar` e `node scripts/graphify/mapa.mjs impacto --diff`; rodar os testes diretos indicados.
- [ ] **Step 3:** portão do `AGENTS.md`: typecheck com 0 erros, `node scripts/build-ai-studio-mcp.mjs`, suíte com `--maxWorkers=2`, build, `check-build-freshness` com `"fresh": true`, smoke com `errors: []`. Comparar falhas com as conhecidas em 26/12/2026: `ComfyModelSyncService.test.ts` e `editorBrokerCostGate.integration.test.ts`.
- [ ] **Step 4:** no aplicativo de teste, com escuta simulada: criar dupla, cancelar o seletor de música, conferir, dividir, confirmar, reabrir; abrir uma montagem antiga solo e uma em dupla.
- [ ] **Step 5:** com autorização do usuário, uma escuta real de uma dupla de vozes parecidas, anotando tempo e acertos.
- [ ] **Step 6: Commit** `docs: dupla e quem canta no Atlas Preview`

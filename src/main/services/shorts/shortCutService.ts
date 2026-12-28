import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { projectMusicGrid } from '../../../shared/editor/musicGrid'
import {
  markSungScenes, planLocalShortCut, resolveShortCut, shortCutToRaw, shortScenes,
  SHORT_FRAMINGS, SHORT_HITS, SHORT_JOINS, type ShortCutInput, type ShortCutShot, type ShortScene, type ShortSection,
} from '../../../shared/editor/shortCut'
import { SHORT_MOVES, shortVisualClips, type ShortDirection } from '../../../shared/editor/shortDirection'
import { SHORT_LYRIC_POSITIONS, SHORT_LYRIC_STYLES, type ShortLyrics } from '../../../shared/editor/shortLyrics'
import { clipEnd } from '../../../shared/editor/timelineOps'
import type { EditorAsset, EditorProject, EditorTimeline } from '../../../shared/editor/types'
import type { TranscriptCue } from '../../../shared/shorts'
import { editorRepository } from '../../repositories/editorRepository'
import { getEditorMusicalMap } from '../editor/editorMusicalMap'
import { getEditorMusicGrid } from '../editor/editorMusicGrid'
import { logger } from '../logging/logger'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { runReleaseAi } from '../production/releaseAi'
import { editorShortSong } from './editorShortPublication'
import { numberedSheets, shortRequest } from './shortDirectorService'

const MAX_SCENES = 54
const MAX_EXTRA = 9
const SHEET = 9

type Range = { start: number; end: number }
export type ShortEdit = {
  scenes: ShortScene[]
  shots: ShortCutShot[]
  lyrics: ShortLyrics
  input: ShortCutInput
  source: 'ai' | 'local'
  /** Motivo de a IA não ter montado; nulo quando montou. */
  notice: string | null
}

const object = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const integer = { type: 'integer' }, number = { type: 'number' }
const choice = (values: readonly string[]) => ({ type: 'string', enum: [...values] })
const CUT_SCHEMA = object({
  singing: { type: 'array', items: integer },
  shots: {
    type: 'array',
    items: object({
      at: number, scene: integer, from: number, framing: choice(SHORT_FRAMINGS), focusX: number, focusY: number, move: choice(SHORT_MOVES),
      hit: choice(SHORT_HITS), join: choice(SHORT_JOINS), second: integer, secondFrom: number, secondX: number, secondY: number,
    }),
  },
  lyrics: object({ style: choice(SHORT_LYRIC_STYLES), position: choice(SHORT_LYRIC_POSITIONS), emphasis: { type: 'array', items: { type: 'string' } } }),
})
const REVIEW_SCHEMA = object({
  fixes: { type: 'array', items: object({ shot: integer, focusX: number, focusY: number, framing: choice(SHORT_FRAMINGS), scene: integer, from: number }) },
  lyricsPosition: choice(SHORT_LYRIC_POSITIONS),
})

const s1 = (value: number) => value.toFixed(1)
const s2 = (value: number) => value.toFixed(2)

/** Cenas do trecho primeiro, depois uma amostra do resto do clipe e os vídeos do projeto que ficaram de fora. */
export function pickShortScenes(timeline: EditorTimeline, assets: EditorAsset[], range: Range): ShortScene[] {
  const all = shortVisualClips(timeline)
  const inside = all.filter((clip) => clip.start < range.end && clipEnd(clip) > range.start)
  const rest = all.filter((clip) => !inside.includes(clip))
  const room = Math.max(0, MAX_SCENES - MAX_EXTRA - inside.length)
  const sampled = rest.length <= room ? rest : Array.from({ length: room }, (_, i) => rest[Math.floor((i * rest.length) / room)]!)
  const chosen = new Set([...inside, ...sampled])
  const scenes = shortScenes(timeline, all.filter((clip) => chosen.has(clip)), assets)
  const used = new Set(timeline.clips.map((clip) => clip.assetId))
  const extras = assets
    .filter((asset) => asset.kind === 'video' && asset.origin !== 'lipsync' && !asset.hasAlpha && !asset.creativeSource && !used.has(asset.id) && asset.duration >= 1.5 && fs.existsSync(asset.sourcePath))
    .slice(0, MAX_EXTRA)
    .map((asset): ShortScene => ({
      // Preso até a IA dizer que não há canto: fora da montagem não existe um ponto da música para ele.
      clip: null, assetId: asset.id, in: 0, out: asset.duration, sung: true, sure: false, layer: 99,
      aspect: asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 16 / 9,
    }))
  return [...scenes, ...extras]
}

async function songMap(project: EditorProject, timeline: EditorTimeline, assets: EditorAsset[]): Promise<{ beats: number[]; downbeats: number[]; bpm: number | null; sections: ShortSection[] }> {
  const grid = await getEditorMusicGrid(project.id, timeline).then((found) => (found ? projectMusicGrid(timeline, found) : null)).catch((error) => {
    logger.warn('shorts.cut.beats_failed', { projectId: project.id, error: String(error) })
    return null
  })
  // A energia vem da mesma análise do Editor. Sem ela, valem os nomes das partes.
  const map = await getEditorMusicalMap({ ...project, timeline }, assets).catch(() => null)
  const measured = map?.measuredAudio ? map.map.sections.map((item) => ({ start: item.startSec, end: item.endSec, label: item.label, energy: item.meanEnergy01 })) : []
  return {
    beats: grid?.beats ?? [], downbeats: grid?.downbeats ?? [], bpm: grid?.bpm ?? null,
    sections: measured.length ? measured : (grid?.sections ?? []).map((item) => ({ ...item, energy: null })),
  }
}

export function buildShortCutPrompt(input: {
  title: string; artist: string | null; range: Range; direction: ShortDirection; scenes: ShortScene[]; cues: TranscriptCue[]
  beats: number[]; downbeats: number[]; bpm: number | null; sections: ShortSection[]; notes?: string
}): string {
  const { range, direction, scenes, beats, sections } = input
  const within = (time: number) => time >= range.start && time <= range.end
  const strong = new Set(input.downbeats)
  const inRange = <T extends Range>(items: T[]) => items.filter((item) => item.start < range.end && item.end > range.start)
  const line = (scene: ShortScene, index: number) => {
    const length = scene.out == null ? 'imagem parada' : `${s1(scene.out - scene.in)} s de vídeo`
    if (!scene.clip) return `${index + 1}: fora da montagem, ${length}`
    const at = `${s1(scene.clip.start)}-${s1(clipEnd(scene.clip))}s`
    return `${index + 1}: ${at}, ${length}${scene.sure && scene.sung ? ', CANTO' : ''}`
  }
  return [
    `Você é um montador premiado de videoclipes e Shorts musicais. Monte do zero um Short vertical (9:16) de "${input.title}"${input.artist ? `, de ${input.artist}` : ''}. Não é um recorte do clipe: é uma edição nova, feita para o celular, com ritmo, contraste de planos e intenção em cada corte. Você só escreve a montagem; não usa ferramentas de edição.`,
    `TRECHO DA MÚSICA: ${s2(range.start)} a ${s2(range.end)} s. A música toca contínua. Todos os tempos "at" são segundos do clipe original, dentro deste trecho.`,
    `CONCEITO: ${direction.idea || 'defina pela letra e pelas imagens'}.${direction.hook ? ` Frase de abertura na tela, nos 3 primeiros segundos: "${direction.hook}".` : ''} Tratamento de cor: ${direction.look}.`,
    shortRequest(input.notes),
    `CENAS DISPONÍVEIS, do clipe inteiro (o número é o mesmo das imagens; ${SHEET} por folha, da esquerda para a direita e de cima para baixo). O tempo é onde a cena está no clipe:\n${scenes.map(line).join('\n')}`,
    inRange(input.cues).length ? `LETRA DO TRECHO:\n${inRange(input.cues).map((cue) => `${s2(cue.start)}-${s2(cue.end)}s ${cue.text}`).join('\n')}` : 'TRECHO SEM LETRA CONHECIDA.',
    beats.some(within) ? `BATIDAS${input.bpm ? ` (${Math.round(input.bpm)} BPM)` : ''}, com * no primeiro tempo do compasso:\n${beats.filter(within).map((beat) => `${s2(beat)}${strong.has(beat) ? '*' : ''}`).join(' ')}` : 'BATIDA NÃO MEDIDA: corte nas entradas e nas pausas da letra.',
    inRange(sections).length ? `PARTES DA MÚSICA:\n${inRange(sections).map((item) => `${s1(Math.max(range.start, item.start))}-${s1(Math.min(range.end, item.end))}s ${item.label}${item.energy != null ? `, energia ${Math.round(item.energy * 100)}%` : ''}`).join('\n')}` : '',
    `COMO MONTAR
- singing: liste o número de toda cena em que alguém canta ou move a boca como se cantasse. Na dúvida, liste.
- SINCRONIA: cena de canto só pode ser usada dentro do tempo em que ela já está no clipe (o "at" do plano e o fim dele, que é o "at" do próximo). As outras cenas são livres: use qualquer uma, de qualquer ponto do clipe, em qualquer momento.
- shots: a sequência completa, do início ao fim do trecho. O primeiro plano começa em ${s2(range.start)}. Cada plano vai até o "at" do seguinte. "from" é o segundo da cena, a partir do início dela, em que o plano começa (só vale para cena livre; no canto o Atlas calcula).
- ABERTURA: o primeiro segundo decide se a pessoa fica. Abra com a imagem mais forte de todas, com rosto, emoção, luz ou ação, em close ou médio, já em movimento. Nunca com plano vazio, escuro ou de costas. Troque de imagem até 1,5 s.
- RITMO: corte sempre em uma batida da lista, de preferência com *. Verso e parte calma: planos de 1,5 a 3 s. Refrão e parte forte: 0,6 a 1,6 s. Acelere antes da virada e respire depois dela. Não use a mesma duração três vezes seguidas. Música calma ou de adoração pede corte mais longo e transição suave; não force agitação.
- HISTÓRIA: intercale quem canta com cenas que mostram o que a letra diz naquele verso. A imagem precisa ter relação com a palavra cantada. Construa até um ponto alto perto dos 70% e segure o plano mais bonito no fim.
- PLANOS: alterne wide, medium e close; nunca dois planos seguidos com a mesma cena e o mesmo tamanho. A mesma cena de canto pode ser cortada em dois ou três tamanhos na batida. close só em rosto ou detalhe nítido.
- focusX e focusY: centro do rosto ou do assunto na imagem da cena, de 0 (esquerda/topo) a 1 (direita/base). O vertical mostra cerca de um terço da largura, então acerte com cuidado. Ignore a borda cinza.
- move: push aproxima, pull afasta, still parado, punch dá um impulso na entrada.
- hit: none na grande maioria. punch em batida forte; shake só em impacto de bateria; flash só na entrada do refrão ou no ponto alto, no máximo dois.
- join: como o plano ENTRA. cut na grande maioria, porque corte seco na batida é o mais profissional. soft para passagem de tempo ou emoção; whip e zoom em virada animada; light em momento de luz ou esperança; blur em lembrança. No máximo um a cada quatro planos, e nunca ao entrar ou sair da tela dividida.
- second: outra cena para dividir a tela em duas metades (0 quando não divide). Use no máximo duas vezes, quando as duas imagens conversam, como quem canta em cima e a banda ou a história embaixo. Se second for canto, a mesma regra de sincronia vale. secondFrom, secondX e secondY são o ponto e o foco dela (0, 0.5 e 0.45 quando não divide).
- lyrics: a letra aparece animada. style: impact (forte, maiúsculas, para música de energia), clean (moderna e discreta), elegant (serifada, para adoração, romântica ou acústica). position: low (embaixo) ou high (no alto, quando os rostos ficam embaixo). emphasis: de 3 a 8 palavras da letra do trecho, exatamente como escritas, que carregam a emoção.
- Não repita o mesmo pedaço de cena. Descarte imagem com defeito, mão ou rosto deformado, texto estranho ou borrada.`,
  ].filter(Boolean).join('\n\n')
}

const words = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 12).map((item) => item.slice(0, 40)) : [])
const pick = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? (value as T) : fallback)
export const defaultLyrics = (direction: ShortDirection): ShortLyrics => ({ style: direction.outro?.font === 'serif' ? 'elegant' : 'clean', position: 'low', emphasis: [] })

async function withFolder<T>(name: string, work: (dir: string) => Promise<T>): Promise<T> {
  const dir = path.join(os.tmpdir(), `${name}-${randomUUID()}`)
  fs.mkdirSync(dir, { recursive: true })
  try {
    return await work(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 })
  }
}

/** Monta o Short com cenas do clipe inteiro. A IA decide; o código garante sincronia, batida e cobertura. */
export async function editShort(input: {
  project: EditorProject; timeline: EditorTimeline; range: Range; direction: ShortDirection; notes?: string; artist?: string | null; deps: NeuralChatRuntimeDeps
}): Promise<ShortEdit> {
  const { project, timeline, range, direction, deps } = input
  const assets = editorRepository.listAssets(project.id)
  const scenes = pickShortScenes(timeline, assets, range)
  const { beats, downbeats, bpm, sections } = await songMap(project, timeline, assets)
  const base: ShortCutInput = { scenes, range, fps: timeline.fps, beats, focus: direction.shots }
  const lyrics = defaultLyrics(direction)
  try {
    const files = new Map(assets.map((asset) => [asset.id, asset.sourcePath]))
    const { title, cues } = (({ songTitle, transcript }) => ({ title: songTitle, cues: transcript }))(editorShortSong(project, timeline))
    const { data } = await withFolder('atlas-short-montagem', async (dir) => {
      const images = await numberedSheets(scenes.map((scene) => ({ file: files.get(scene.assetId), at: scene.out == null ? 0 : (scene.in + scene.out) / 2 })), dir)
      return runReleaseAi(deps, {
        name: 'short-cut', schema: CUT_SCHEMA, images,
        prompt: buildShortCutPrompt({ title, artist: input.artist ?? null, range, direction, scenes, cues, beats, downbeats, bpm, sections, notes: input.notes }),
      })
    })
    const seen = { ...base, scenes: markSungScenes(scenes, data.singing) }
    const usable = Array.isArray(data.shots) ? data.shots.filter((shot: unknown) => {
      const at = (shot as { at?: unknown } | null)?.at
      return typeof at === 'number' && at >= range.start - 1 && at < range.end
    }) : []
    if (usable.length < 2) throw new Error('A IA não devolveu uma montagem para este trecho.')
    const wanted = (data.lyrics ?? {}) as Record<string, unknown>
    return {
      scenes: seen.scenes, shots: resolveShortCut(usable, seen), input: seen, source: 'ai', notice: null,
      lyrics: { style: pick(SHORT_LYRIC_STYLES, wanted.style, lyrics.style), position: pick(SHORT_LYRIC_POSITIONS, wanted.position, 'low'), emphasis: words(wanted.emphasis) },
    }
  } catch (error) {
    const notice = error instanceof Error ? error.message : String(error)
    logger.warn('shorts.cut.local_fallback', { projectId: project.id, error: notice })
    return { scenes, shots: planLocalShortCut({ ...base, sections, seed: Math.floor(range.start) }), input: base, lyrics, source: 'local', notice }
  }
}

/** A IA assiste ao Short pronto, um quadro por plano, e devolve a montagem corrigida. Nulo: está bom assim. */
export async function reviewShort(input: { edit: ShortEdit; projectId: string; videoPath: string; /** Início do encerramento. */ until: number; deps: NeuralChatRuntimeDeps }): Promise<ShortEdit | null> {
  const { edit, projectId, videoPath, until, deps } = input
  const shown = edit.shots.filter((shot) => shot.start < until - 0.2)
  if (!shown.length) return null
  const files = new Map(editorRepository.listAssets(projectId).map((asset) => [asset.id, asset.sourcePath]))
  const middle = (shot: ShortCutShot) => (Math.min(shot.end, until) - shot.start) / 2
  const { data } = await withFolder('atlas-short-revisao', async (dir) => {
    const [result, original] = ['pronto', 'cena'].map((name) => path.join(dir, name)) as [string, string]
    for (const folder of [result, original]) fs.mkdirSync(folder)
    const finished = await numberedSheets(shown.map((shot) => ({ file: videoPath, at: shot.start + middle(shot) })), result, { width: 270, height: 480, columns: 4, rows: 2 })
    // O mesmo instante na cena inteira: é nela que se vê o que o recorte deixou de fora.
    const whole = await numberedSheets(shown.map((shot) => ({ file: files.get(edit.scenes[shot.scene]!.assetId), at: edit.scenes[shot.scene]!.out == null ? 0 : shot.from + middle(shot) })), original)
    const images = [...finished, ...whole]
    return runReleaseAi(deps, {
      name: 'short-review', schema: REVIEW_SCHEMA, images,
      prompt: `Você é o diretor que aprova o corte final de um Short vertical. As ${finished.length} primeiras folhas mostram um quadro do meio de cada plano já pronto, com letra e marca d'água, 8 por folha. As ${whole.length} seguintes mostram a cena inteira, na horizontal, no mesmo instante de cada plano e com o mesmo número, 9 por folha.

PLANOS:
${shown.map((shot, i) => `${i + 1}: ${s1(shot.start)}-${s1(shot.end)}s, cena ${shot.scene + 1}, ${shot.framing}${shot.second ? ', tela dividida' : ''}`).join('\n')}

Aponte em fixes só os planos com defeito claro: rosto ou assunto cortado ou fora do quadro, plano vazio, close apertado demais ou assunto atrás da letra. Plano bom não entra na lista; lista vazia é uma resposta normal.
- focusX e focusY: centro do rosto ou do assunto na imagem da CENA INTEIRA, de 0 (esquerda/topo) a 1 (direita/base). É para lá que o recorte vertical vai. Ignore a borda cinza. Na tela dividida, avalie só a metade de cima.
- framing: o tamanho que resolve o defeito; repita o atual se não for o problema.
- scene: 0 para manter a cena. Use outro número da lista de planos só quando a imagem não presta, como preta, deformada ou sem assunto. from: segundo da cena nova em que o plano começa, ou 0.
- lyricsPosition: ${edit.lyrics.position} é a posição atual da letra. Mude só se ela cobre rostos na maioria dos planos.`,
    })
  })
  const raw = shortCutToRaw(edit.shots, edit.input)
  let changed = 0
  for (const fix of (Array.isArray(data.fixes) ? data.fixes : []) as Array<Record<string, unknown> | null>) {
    const index = typeof fix?.shot === 'number' ? fix.shot - 1 : -1
    const shot = shown[index]
    if (!fix || !shot) continue
    const scene = typeof fix.scene === 'number' && fix.scene > 0 && edit.scenes[fix.scene - 1] && fix.scene - 1 !== shot.scene ? fix.scene : null
    const framing = pick(SHORT_FRAMINGS, fix.framing, shot.framing)
    if (scene) Object.assign(raw[index]!, { scene, from: fix.from, framing, focusX: undefined, focusY: undefined })
    else {
      const at = (value: unknown, now: number) => (typeof value === 'number' && value >= 0 && value <= 1 ? value : now)
      const seen = { focusX: at(fix.focusX, shot.focusX), focusY: at(fix.focusY, shot.focusY) }
      if (framing === shot.framing && Math.hypot(seen.focusX - shot.focusX, seen.focusY - shot.focusY) < 0.02) continue
      Object.assign(raw[index]!, seen, { framing })
    }
    changed++
  }
  const position = pick(SHORT_LYRIC_POSITIONS, data.lyricsPosition, edit.lyrics.position)
  if (!changed && position === edit.lyrics.position) return null
  return { ...edit, shots: changed ? resolveShortCut(raw, edit.input, { snap: false }) : edit.shots, lyrics: { ...edit.lyrics, position } }
}

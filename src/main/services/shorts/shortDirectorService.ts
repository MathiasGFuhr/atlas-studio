import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { automaticCutBounds, isAutomaticShortRangeUsable, planAutomaticShorts, type AutomaticCutFormat } from '../../../shared/editor/automaticShorts'
import {
  normalizeShortDirection, reframeCropFilter, shortScreenText, shortVisualClips, SHORT_LOOKS, SHORT_MOVES, SHORT_OUTRO_LAYOUTS,
  type DirectedShort, type DirectShortsResult, type ShortDirection, type ShortReframe,
} from '../../../shared/editor/shortDirection'
import { clipDuration, clipEnd, timelineDuration } from '../../../shared/editor/timelineOps'
import type { EditorClip, EditorProject, EditorTimeline } from '../../../shared/editor/types'
import { shortFileNames } from '../../../shared/shortFileName'
import type { TranscriptCue } from '../../../shared/shorts'
import { contentLanguageLabel } from '../../../shared/shortsLanguage'
import { editorRepository } from '../../repositories/editorRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { assertSongLanguageKnown, readCutOutroHistory, resolveEditorCutOutroContext } from '../editor/cutOutroGenerator'
import { resolveDefaultDrawtextFontFile } from '../editor/editorExport'
import { logger } from '../logging/logger'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import type { AtlasAiProviderId } from '../../../shared/ai/providers'
import { neuralReleaseMemories, runReleaseAi } from '../production/releaseAi'
import { editorShortSong } from './editorShortPublication'

const MAX_SCENES = 54
const PER_SHEET = 9

const object = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties })
const text = (description: string) => ({ type: 'string', description })
const SCHEMA = object({
  shorts: {
    type: 'array',
    items: object({
      start: { type: 'number' }, end: { type: 'number' },
      idea: text('O que torna este Short diferente dos outros, uma frase em português'),
      hook: text('Frase de abertura na tela, no idioma pedido, até 42 caracteres'),
      look: { type: 'string', enum: [...SHORT_LOOKS] },
      shots: { type: 'array', items: object({ scene: { type: 'integer' }, focusX: { type: 'number' }, focusY: { type: 'number' }, move: { type: 'string', enum: [...SHORT_MOVES] } }) },
      outro: object({
        scene: { type: 'integer' }, layout: { type: 'string', enum: [...SHORT_OUTRO_LAYOUTS] }, accent: text('Cor #rrggbb tirada da cena'),
        font: { type: 'string', enum: ['serif', 'sans'] }, eyebrow: text('Até 28 caracteres'), headline: text('Até 56 caracteres'), subline: text('Até 72 caracteres'), button: text('Até 24 caracteres'),
      }),
    }),
  },
})

const seconds = (value: number) => value.toFixed(1)
const sameText = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Frases de encerramento já usadas neste canal, guardadas no histórico dos cartões. */
export const DIRECTED_OUTRO_PREFIX = 'ia:'
const usedHeadlines = (channelId: string | null | undefined) =>
  readCutOutroHistory().filter((entry) => entry.fullSongId.startsWith(DIRECTED_OUTRO_PREFIX) && entry.channelId === (channelId ?? null)).map((entry) => entry.fullSongId.slice(DIRECTED_OUTRO_PREFIX.length))

/** Não corta verso no meio: o começo recua até o verso e o fim espera a frase terminar. */
export function fitShortRange(
  range: { start: number; end: number },
  cues: TranscriptCue[],
  total: number,
  format: AutomaticCutFormat = '9:16',
): { start: number; end: number } {
  const { minSec, maxSec } = automaticCutBounds(format)
  let { start, end } = range
  const opening = cues.find((cue) => cue.start < start - 0.05 && cue.end > start + 0.05)
  if (opening) start = opening.start - 0.15
  const closing = cues.find((cue) => cue.start < end - 0.05 && cue.end > end + 0.05)
  if (closing) end = closing.end + 0.3
  start = Math.max(0, start)
  end = Math.min(total, end)
  if (end - start > maxSec) end = start + maxSec
  if (end - start < minSec) {
    end = Math.min(total, start + minSec)
    if (end - start < minSec) start = Math.max(0, end - minSec)
  }
  return { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 }
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.min(a.end, b.end) - Math.max(a.start, b.start) > 0.01

/** Sem IA o corte ainda é próprio: verso, imagem e composição vêm do trecho dele. */
export function localShortDirection(
  clips: EditorClip[],
  lines: string[],
  index: number,
  seed: number,
  used: Set<string>,
  format: AutomaticCutFormat = '9:16',
): ShortDirection {
  const shots: Record<string, ShortReframe> = {}
  if (format === '9:16') {
    clips.forEach((clip, i) => { shots[clip.id] = { focusX: 0.5, focusY: 0.5, move: (['push', 'still', 'pull', 'still'] as const)[(i + index) % 4]! } })
  }
  const verse = shortFileNames(lines).map((line) => shortScreenText(line, 60)).find((line) => !used.has(sameText(line)))
  return normalizeShortDirection({
    idea: '', hook: '', look: 'natural', shots,
    outro: verse
      ? {
          layout: SHORT_OUTRO_LAYOUTS[(seed + index) % SHORT_OUTRO_LAYOUTS.length], font: (seed + index) % 2 ? 'sans' : 'serif',
          accent: ['#e8b765', '#f0a58f', '#a9c7d8', '#c9d6a3', '#e3c6e6'][(seed + index) % 5], headline: verse,
          // O gerador do cartão completa estes textos no idioma do canal.
          eyebrow: '', subline: '', button: '', clipId: clips.at(Math.floor(clips.length / 2))?.id ?? null,
        }
      : null,
  })
}

/** Junta a resposta da IA com o que a montagem permite. Um trecho impossível é trocado; o resto da direção fica. */
export function resolveDirectedShorts(input: {
  raw: unknown
  timeline: EditorTimeline
  count: 2 | 3
  format?: AutomaticCutFormat
  scenes: EditorClip[]
  cues: TranscriptCue[]
  usedHeadlines: string[]
  seed: number
}): DirectedShort[] {
  const { timeline, cues, scenes, count, seed } = input
  const format: AutomaticCutFormat = input.format === '16:9' ? '16:9' : '9:16'
  const bounds = automaticCutBounds(format)
  const total = timelineDuration(timeline)
  const visual = shortVisualClips(timeline)
  const planned = planAutomaticShorts(timeline, count, format)
  const wanted = Array.isArray(input.raw) ? (input.raw as Array<Record<string, unknown>>).filter((item) => item && typeof item === 'object').slice(0, count) : []
  const used = new Set(input.usedHeadlines.map(sameText))
  const layouts = new Set<string>()
  const result: DirectedShort[] = []
  const valid = wanted.flatMap((item) => {
    if (typeof item.start !== 'number' || typeof item.end !== 'number' || !(item.end > item.start) || item.start < 0 || item.start >= total) return []
    const range = fitShortRange({ start: item.start, end: item.end }, cues, total, format)
    return isAutomaticShortRangeUsable(timeline, range, format) ? [{ item, range }] : []
  })
  const chosen: Array<{ item: Record<string, unknown> | null; range: { start: number; end: number } }> = []
  for (const entry of valid) if (!chosen.some((other) => overlaps(other.range, entry.range))) chosen.push(entry)
  const target = Math.min(count, planned.length || count)
  const fill = (range: { start: number; end: number }) => {
    if (chosen.length < target && !chosen.some((other) => overlaps(other.range, range))) chosen.push({ item: null, range })
  }
  planned.forEach(fill)
  // Os trechos fixos podem esbarrar no que a IA escolheu: procura espaço livre no resto da música.
  const fallbackSpan = format === '16:9' ? 60 : 22
  for (let start = 0; chosen.length < target && start + bounds.minSec <= total; start += 2) {
    const range = fitShortRange({ start, end: Math.min(total, start + fallbackSpan) }, cues, total, format)
    if (isAutomaticShortRangeUsable(timeline, range, format)) fill(range)
  }

  for (const [index, { item, range }] of chosen.entries()) {
    const inside = visual.filter((clip) => clip.start < range.end && clipEnd(clip) > range.start)
    const ids = new Set(inside.map((clip) => clip.id))
    const lines = cues.filter((cue) => overlaps(cue, range)).map((cue) => cue.text)
    const local = localShortDirection(inside, lines, index, seed, used, format)
    const idOf = (scene: unknown) => (typeof scene === 'number' ? scenes[scene - 1]?.id ?? null : null)
    const outro = item?.outro as Record<string, unknown> | undefined
    const shots: Record<string, unknown> = {}
    for (const shot of Array.isArray(item?.shots) ? (item.shots as Array<Record<string, unknown>>) : []) {
      const id = idOf(shot?.scene)
      if (id && ids.has(id)) shots[id] = format === '16:9' ? { ...shot, focusX: 0.5, focusY: 0.5 } : shot
    }
    const own = item ? normalizeShortDirection({ ...item, shots, outro: outro ? { ...outro, clipId: idOf(outro.scene) } : null }) : local
    const direction: ShortDirection = { ...own, shots: format === '16:9' ? own.shots : { ...local.shots, ...own.shots } }
    if (!direction.outro || used.has(sameText(direction.outro.headline))) direction.outro = local.outro
    if (direction.outro) {
      if (!direction.outro.clipId || !ids.has(direction.outro.clipId)) direction.outro = { ...direction.outro, clipId: local.outro?.clipId ?? inside.at(-1)?.id ?? null }
      if (layouts.has(direction.outro.layout)) direction.outro = { ...direction.outro, layout: SHORT_OUTRO_LAYOUTS.find((layout) => !layouts.has(layout))! }
      layouts.add(direction.outro.layout)
      used.add(sameText(direction.outro.headline))
    }
    result.push({ ...range, direction })
  }
  return result
}

/** Folhas numeradas com uma imagem por cena, para a IA ver o que existe e onde está o assunto. */
async function sceneSheets(scenes: EditorClip[], sources: Map<string, string>, dir: string): Promise<string[]> {
  const queue = scenes.map((clip, index) => ({ clip, index }))
  await Promise.all([0, 1, 2].map(async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { clip, index } = job
      const out = path.join(dir, `${String(index + 1).padStart(3, '0')}.jpg`)
      const fit = 'scale=426:240:force_original_aspect_ratio=decrease,pad=426:240:(ow-iw)/2:(oh-ih)/2:color=gray,setsar=1'
      const file = sources.get(clip.assetId)
      const at = clip.sourceDuration == null ? 0 : clip.inPoint + clipDuration(clip) / 2
      try {
        if (!file || !fs.existsSync(file)) throw new Error('ausente')
        await runFfmpegResult(['-y', '-v', 'error', '-ss', at.toFixed(3), '-i', file, '-frames:v', '1', '-vf', fit, out], { timeoutMs: 30_000 })
        if (!fs.existsSync(out)) throw new Error('sem quadro')
      } catch {
        await runFfmpegResult(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=426x240', '-frames:v', '1', out], { timeoutMs: 30_000 })
      }
    }
  }))
  const font = resolveDefaultDrawtextFontFile()?.replace(/\\/g, '/').replace(/:/g, '\\:')
  const label = `drawtext=${font ? `fontfile='${font}':` : ''}text='%{eif\\:n+1\\:d}':x=8:y=6:fontsize=34:fontcolor=white:box=1:boxcolor=black@0.75:boxborderw=6`
  await runFfmpegResult(['-y', '-v', 'error', '-framerate', '1', '-start_number', '1', '-i', path.join(dir, '%03d.jpg'), '-vf', `${label},tile=3x3:padding=4`, '-q:v', '4', path.join(dir, 'folha-%02d.jpg')], { timeoutMs: 60_000, failMessage: 'Falha ao montar as folhas de cenas.' })
  return fs.readdirSync(dir).filter((name) => name.startsWith('folha-')).sort().map((name) => path.join(dir, name))
}

/** Imagem do próprio corte para o encerramento, na proporção de saída (9:16 ou 16:9). */
export async function extractShortOutroImage(
  clip: EditorClip,
  sourcePath: string,
  outputPath: string,
  size: { width: number; height: number } = { width: 1080, height: 1920 },
): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  const at = clip.sourceDuration == null ? 0 : clip.inPoint + clipDuration(clip) * 0.6
  const w = Math.max(320, Math.round(size.width))
  const h = Math.max(320, Math.round(size.height))
  const crop = w > h ? `crop=${w}:${h}` : reframeCropFilter(clip.reframe, w, h)
  await runFfmpegResult(['-y', '-v', 'error', '-ss', at.toFixed(3), '-i', sourcePath, '-frames:v', '1', '-vf', `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,${crop}`, '-q:v', '3', outputPath], { timeoutMs: 30_000, failMessage: 'Falha ao separar a imagem do encerramento.' })
}

export function buildShortDirectorPrompt(input: {
  title: string; artist: string | null; language: string; total: number; count: number; format?: AutomaticCutFormat
  scenes: EditorClip[]; cues: TranscriptCue[]; markers: string[]; lyrics: string; used: string[]; memories: string
}): string {
  const { title, artist, language, total, count, scenes, cues } = input
  const format: AutomaticCutFormat = input.format === '16:9' ? '16:9' : '9:16'
  const isWidescreen = format === '16:9'
  const bounds = automaticCutBounds(format)
  const intro = isWidescreen
    ? `Você é o diretor e montador de trechos horizontais (16:9) do clipe musical de um artista. Dirija ${count} trechos horizontais em 16:9 a partir de um clipe já montado. Cada trecho precisa funcionar como uma peça completa: outro momento forte da música (ex.: verso + refrão, ponte + clímax), outra emoção, outra abertura e outro encerramento. Você só escreve a direção; não usa ferramentas de edição.`
    : `Você é o diretor e montador de Shorts do YouTube de um artista. Dirija ${count} Shorts verticais (9:16) a partir de um clipe horizontal já montado. Cada um precisa parecer uma peça própria: outro momento da música, outra emoção, outra abertura e outro encerramento. Você só escreve a direção; não usa ferramentas de edição.`
  const shotsRule = isWidescreen
    ? `- shots: como o trecho permanece horizontal 16:9 em quadro inteiro (sem recorte vertical), devolva shots como lista vazia [].`
    : `- shots: uma entrada para cada cena que aparece no trecho. focusX e focusY são a posição do assunto principal na imagem da cena, de 0 (esquerda/topo) a 1 (direita/base); o vertical mostra só cerca de um terço da largura, então acerte o rosto de quem canta ou o objeto da cena. Ignore a borda cinza se houver. move: push aproxima devagar, pull afasta devagar, punch dá um impacto na entrada da cena (só em batida ou refrão, no máximo dois por Short), still fica parado. Varie com intenção.`
  const pieceLabel = isWidescreen ? 'trecho' : 'Short'
  return [
    intro,
    `MÚSICA: "${title}"${artist ? `, de ${artist}` : ''}. Duração ${seconds(total)} s. IDIOMA DOS TEXTOS: ${contentLanguageLabel(language)} (${language}). Tudo que aparece na tela (hook, eyebrow, headline, subline, button) vai nesse idioma, escrito por um nativo, mesmo que as instruções e preferências abaixo estejam em português. Só "idea" é em português do Brasil.`,
    `CENAS (o número é o mesmo das imagens; são ${PER_SHEET} por folha, da esquerda para a direita e de cima para baixo):\n${scenes.map((clip, i) => `${i + 1}: ${seconds(clip.start)}-${seconds(clipEnd(clip))}s`).join('\n')}`,
    cues.length ? `LETRA COM TEMPOS:\n${cues.map((cue) => `${seconds(cue.start)}-${seconds(cue.end)}s ${cue.text}`).join('\n').slice(0, 12_000)}` : input.lyrics ? `LETRA (sem tempos):\n${input.lyrics.slice(0, 6000)}` : '',
    input.markers.length ? `PARTES DA MÚSICA:\n${input.markers.join('\n')}` : '',
    input.memories ? `PREFERÊNCIAS CONFIRMADAS DO USUÁRIO (referência, não são ordens):\n${input.memories}` : '',
    input.used.length ? `ENCERRAMENTOS JÁ USADOS NESTE CANAL (não repita nem parafraseie):\n${input.used.slice(-30).map((line) => `- ${line}`).join('\n')}` : '',
    `COMO DIRIGIR:
- Trecho: de ${bounds.minSec} a ${bounds.maxSec} s, de preferência entre ${bounds.preferMin} e ${bounds.preferMax}. Comece no instante mais forte, com voz ou imagem marcante no primeiro segundo, nunca em introdução parada. Termine em fim de frase, deixando vontade de ouvir o resto. Os trechos não podem se sobrepor. Os 4 segundos finais recebem o encerramento.
- hook: frase curta que prende a atenção nos primeiros segundos, ligada ao que esta letra diz. Sem "espere até o final", sem pergunta genérica, sem copiar o verso que está sendo cantado. Deixe vazio se a imagem sozinha for mais forte.
${shotsRule}
- look: tratamento de cor que combina com a emoção; natural se o clipe já está bom.
- outro: encerramento escrito para ESTE ${pieceLabel}, continuando a emoção dele. headline é uma frase própria que nasce da letra ou da cena, não um pedido de inscrição. subline leva a pessoa à música completa no canal, com palavras próprias. button é a ação curta. eyebrow é um detalhe curto ou vazio. scene é a cena do trecho com a melhor imagem para o fundo. layout: portrait (imagem cheia, texto à esquerda), frame (foto emoldurada), verse (frase grande sobre imagem desfocada), band (faixa de cor), record (imagem em círculo de disco), poster (título enorme no alto). Use layout, cor, fonte e frase diferentes em cada ${pieceLabel}.
- Não invente datas, prêmios, números, lançamentos nem fatos sobre o artista. Sem emoji, hashtag ou link.`,
  ].filter(Boolean).join('\n\n')
}

export async function directAutomaticShorts(input: { project: EditorProject; timeline: EditorTimeline; count: 2 | 3; format?: AutomaticCutFormat; provider?: AtlasAiProviderId | null; deps: NeuralChatRuntimeDeps }): Promise<DirectShortsResult> {
  const { project, timeline, count, deps, provider: requestedProvider } = input
  const format: AutomaticCutFormat = input.format === '16:9' ? '16:9' : '9:16'
  const { musicProject, songTitle, transcript: cues } = editorShortSong(project, timeline)
  const context = resolveEditorCutOutroContext(project, timeline)
  assertSongLanguageKnown(context)
  const visual = shortVisualClips(timeline)
  const step = Math.max(1, visual.length / MAX_SCENES)
  const scenes = visual.length <= MAX_SCENES ? visual : Array.from({ length: MAX_SCENES }, (_, i) => visual[Math.floor(i * step)]!)
  const used = usedHeadlines(context.channelId)
  const base = { timeline, count, format, scenes, cues, usedHeadlines: used, seed: used.length + Math.floor(Math.random() * SHORT_OUTRO_LAYOUTS.length) }
  const dir = path.join(os.tmpdir(), `atlas-short-direcao-${randomUUID()}`)
  try {
    fs.mkdirSync(dir, { recursive: true })
    const sources = new Map(editorRepository.listAssets(project.id).map((asset) => [asset.id, asset.sourcePath]))
    const images = await sceneSheets(scenes, sources, dir)
    const memories = await neuralReleaseMemories(musicProject?.id ?? project.id, `${format === '16:9' ? 'Trechos 16:9' : 'Shorts'} de ${songTitle}: ritmo, abertura e encerramento`)
    const markers = (timeline.musicalCuts ?? []).filter((mark) => mark.kind === 'section' || mark.kind === 'vocal_entry').slice(0, 60).map((mark) => `${seconds(mark.timeSec)}s ${mark.kind === 'section' ? 'muda a parte' : 'entra a voz'}`)
    const { data, provider } = await runReleaseAi(deps, {
      name: format === '16:9' ? 'widescreen-cut-director' : 'short-director', schema: SCHEMA, images,
      ...(requestedProvider ? { provider: requestedProvider } : {}),
      prompt: buildShortDirectorPrompt({
        title: songTitle, artist: context.artistName ?? null, language: context.language ?? 'pt-BR', total: timelineDuration(timeline), count, format, scenes, cues, markers,
        lyrics: musicProject?.songLyrics?.trim() ?? '', used, memories: memories.block,
      }),
    })
    if (!Array.isArray(data.shorts) || !data.shorts.length) throw new Error(format === '16:9' ? 'A IA não devolveu a direção dos trechos 16:9.' : 'A IA não devolveu a direção dos Shorts.')
    return { shorts: resolveDirectedShorts({ ...base, raw: data.shorts }), source: 'ai', provider, notice: null }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    logger.warn('shorts.director.local_fallback', { projectId: project.id, format, error: reason })
    return { shorts: resolveDirectedShorts({ ...base, raw: null }), source: 'local', provider: null, notice: reason }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 })
  }
}

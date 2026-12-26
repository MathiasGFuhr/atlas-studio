import fs from 'node:fs'
import { extractJsonFromText } from '../../../shared/audio/aiCutPlan'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import { normalizeVoiceTurns, turnsFromCaptions, type PreviewVoiceNames, type PreviewVoiceSaveInput, type PreviewVoiceSnapshot, type PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'
import type { AntigravityService } from '../antigravity/AntigravityService'
import { createAudioProxy } from '../audio/AntigravityMusicCutPlanner'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { logger } from '../logging/logger'
import { decodeWavPcmStereoAndMono, sha256File } from '../musicIntelligence/AudioIngestionService'
import { ensureVocalStemFile } from '../musicIntelligence/SourceSeparationService'
import { getPreviewProjectDir, readPreviewPlan, syncPreview } from './AtlasPreviewService'
import { ensurePreviewMusicPlan } from './previewMusicPlan'
import { readPreviewVoices, writePreviewVoices } from './previewVoiceStore'
import { flagPitchDoubts, medianPitch } from './voicePitch'

export interface PreviewVoiceDeps {
  antigravityService?: Pick<AntigravityService, 'getStatus' | 'listenToMusic'> | null
}

const LISTEN_LIMIT_MS = 15 * 60_000
const NOT_FOUND = 'A IA não devolveu quem canta. Tente de novo ou marque à mão.'

interface ListenJob { controller: AbortController; secondaryChannelId: string | null; previous: PreviewVoiceSnapshot }
const active = new Map<string, ListenJob>()

const stored = (id: string) => readPreviewVoices(getPreviewProjectDir(id), id)
function store(value: PreviewVoiceSnapshot): PreviewVoiceSnapshot {
  // O Preview pode ter sido excluído durante a escuta: não recriar a pasta.
  readPreviewPlan(value.previewId)
  writePreviewVoices(getPreviewProjectDir(value.previewId), value)
  return value
}
/** Uma lista pronta continua valendo; sem ela, a tela oferece tentar de novo ou marcar à mão. */
const withError = (value: PreviewVoiceSnapshot, error: string): PreviewVoiceSnapshot => ({
  ...value, error, status: !value.turns.length && value.status !== 'confirmed' ? 'failed' : value.status === 'confirmed' ? 'confirmed' : 'review',
})

export function getPreviewVoices(id: string): PreviewVoiceSnapshot {
  const value = stored(id)
  return value.status === 'listening' && !active.has(id) ? withError(value, 'A escuta foi interrompida. Tente de novo.') : value
}

function editable(id: string): PreviewProject {
  const project = readPreviewPlan(id)
  if (project.automation) throw new Error('A criação das imagens já começou. Quem canta não muda mais.')
  return project
}

/** `secondary` vazio é cantor solo: a escuta serve para achar onde a plateia canta. */
function singerNames(project: PreviewProject, secondaryChannelId: string | null): PreviewVoiceNames {
  const primary = readArtistCastForChannel(project.sourceChannelId ?? null)?.stageName ?? project.channelName ?? 'Cantor 1'
  if (!secondaryChannelId) return { primary, secondary: '' }
  if (secondaryChannelId === project.sourceChannelId) throw new Error('Escolha um segundo cantor diferente do primeiro.')
  const second = readArtistCastForChannel(secondaryChannelId)
  if (!second) throw new Error('Cadastre o segundo cantor em Canais antes de criar a dupla.')
  return { primary, secondary: second.stageName }
}

function stop(id: string): ListenJob | null {
  const job = active.get(id) ?? null
  active.delete(id)
  job?.controller.abort()
  return job
}

export function cancelPreviewVoices(id: string): PreviewVoiceSnapshot {
  const job = stop(id)
  return job ? store(job.previous) : getPreviewVoices(id)
}

function listenPrompt(project: PreviewProject, names: PreviewVoiceNames, file: string): string {
  const lyrics = (project.captions ?? []).map((c) => `${c.start.toFixed(1)}-${c.end.toFixed(1)} ${c.text}`).join('\n').slice(0, 12_000)
  return `Ouça de verdade o arquivo de áudio ${file} do início ao fim. ${names.secondary ? `É um dueto de ${names.primary} e ${names.secondary}.` : `Quem canta é ${names.primary}.`}
Diga quem se ouve em cada momento, pela voz, incluindo falas.
Preste atenção no público: marque "Plateia" quando SÓ o público canta a letra (o cantor para e deixa o povo cantar, ou o público responde sozinho a um verso), mesmo que dure pouco. Quando o público canta por cima do cantor e dá para ouvir, marque o cantor e a plateia, como "${names.primary} e Plateia". Palmas, gritos e assobios não são canto. Backing vocal da banda e coro de estúdio não são plateia; na dúvida, baixe a "confianca". Não deduza pela letra. Só abra esse arquivo; não crie nem altere arquivos, não use outros programas e não pesquise.
Letra com tempos aproximados em segundos (pode ter erros):
${lyrics || 'não disponível'}
Responda SOMENTE com JSON: {"ouviu_audio":true,"trechos":[{"start":0,"end":0,"quem":"${names.secondary ? `${names.primary}|${names.secondary}|Juntos` : names.primary}|Plateia|${names.primary} e Plateia","tipo":"canto|fala","texto":"primeiras palavras","confianca":0}]}
"start" e "end" são segundos desde o começo da música. "confianca" vai de 0 a 1.
Quebre o trecho sempre que mudar quem canta. Cubra a música inteira. Se não conseguir ouvir, responda ouviu_audio=false e trechos vazio.`
}

async function hear(project: PreviewProject, names: PreviewVoiceNames, signal: AbortSignal, antigravity: NonNullable<PreviewVoiceDeps['antigravityService']>): Promise<PreviewVoiceTurn[]> {
  const audio = await createAudioProxy({ trackId: project.trackId, duration: project.duration })
  if (!audio) throw new Error('Não foi possível preparar o áudio desta música.')
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), LISTEN_LIMIT_MS)
  try {
    signal.throwIfAborted()
    const text = await antigravity.listenToMusic({ prompt: listenPrompt(project, names, audio.file), audioDir: audio.dir, signal: AbortSignal.any([signal, limit.signal]) })
    const answer = extractJsonFromText(text) as { ouviu_audio?: unknown; trechos?: unknown } | null
    if (answer?.ouviu_audio === false) throw new Error('O Antigravity não conseguiu ouvir esta música.')
    return normalizeVoiceTurns(answer?.trechos, names, project.duration)
  } catch (error) {
    if (limit.signal.aborted && !signal.aborted) throw new Error('A escuta demorou demais. Tente de novo ou marque à mão.')
    throw error
  } finally {
    clearTimeout(timer)
    fs.rmSync(audio.dir, { recursive: true, force: true })
  }
}

async function checkByPitch(project: PreviewProject, turns: PreviewVoiceTurn[], signal: AbortSignal): Promise<{ turns: PreviewVoiceTurn[]; checked: boolean }> {
  try {
    const stem = await ensureVocalStemFile({ sourcePath: project.masterPath, audioHash: await sha256File(project.masterPath), signal })
    if (!stem.available || !stem.vocalPath) return { turns, checked: false }
    const audio = decodeWavPcmStereoAndMono(await fs.promises.readFile(stem.vocalPath), 16_000)
    const pitches = new Map<string, number | null>()
    for (const turn of turns) {
      pitches.set(turn.id, medianPitch(audio.mono, audio.analysisSampleRate, turn.start, turn.end))
      await new Promise((resolve) => setImmediate(resolve))
    }
    return flagPitchDoubts(turns, (turn) => pitches.get(turn.id) ?? null)
  } catch (error) {
    logger.warn('atlas_preview.voice_check_skipped', { message: error instanceof Error ? error.message : String(error) })
    return { turns, checked: false }
  }
}

/** Começa a ouvir e volta na hora; o resultado aparece em `getPreviewVoices`. */
export function listenPreviewVoices(id: string, secondaryChannelId: string | null, deps: PreviewVoiceDeps): PreviewVoiceSnapshot {
  const names = singerNames(editable(id), secondaryChannelId)
  const running = active.get(id)
  if (running && running.secondaryChannelId === secondaryChannelId) return stored(id)
  const interrupted = stop(id)
  const before = interrupted?.previous ?? getPreviewVoices(id)
  // Lista de outra dupla não serve para esta.
  const previous: PreviewVoiceSnapshot = before.secondaryChannelId === secondaryChannelId ? { ...before, error: null, status: before.status === 'failed' ? 'idle' : before.status }
    : { previewId: id, secondaryChannelId, status: 'idle', source: null, pitchChecked: false, turns: [], error: null }
  const antigravity = deps.antigravityService
  if (!antigravity?.getStatus().connected) return store(withError(previous, 'Entre com o Google em Configurações para o Atlas ouvir a música, ou marque à mão.'))
  const job: ListenJob = { controller: new AbortController(), secondaryChannelId, previous }
  const { signal } = job.controller
  const listening = store({ ...previous, status: 'listening' })
  active.set(id, job)
  void (async () => {
    try {
      const plan = readPreviewPlan(id)
      await ensurePreviewMusicPlan(plan.sourceProjectId, plan.trackId, signal)
      signal.throwIfAborted()
      const project = syncPreview(id)
      const turns = await hear(project, names, signal, antigravity)
      // A altura da voz só serve para distinguir dois cantores.
      const checked = secondaryChannelId ? await checkByPitch(project, turns, signal) : { turns, checked: false }
      if (active.get(id) !== job) return
      active.delete(id)
      store({ previewId: id, secondaryChannelId, status: 'review', source: 'antigravity', pitchChecked: checked.checked, turns: checked.turns, error: null })
    } catch (error) {
      if (active.get(id) !== job) return
      active.delete(id)
      const message = error instanceof Error ? error.message : String(error)
      logger.warn('atlas_preview.voice_listen_failed', { message })
      try { store(withError(previous, message || NOT_FOUND)) } catch { /* montagem excluída durante a escuta */ }
    }
  })()
  return listening
}

export function savePreviewVoices(input: PreviewVoiceSaveInput): PreviewVoiceSnapshot {
  const project = editable(input.previewId)
  if (active.has(input.previewId)) throw new Error('O Antigravity ainda está ouvindo a música.')
  if (input.turns.some((t) => t.end > project.duration + 0.05)) throw new Error('Há um trecho fora da música.')
  const value = stored(input.previewId)
  if (value.status === 'idle' && !value.turns.length) throw new Error('Ouça a música ou comece a marcar à mão antes de salvar.')
  const turns = [...input.turns].sort((a, b) => a.start - b.start).map((t) => (input.confirmed ? { ...t, doubt: null } : t))
  return store({ ...value, turns, status: input.confirmed ? 'confirmed' : 'review', source: value.source ?? 'manual', error: null })
}

export async function startManualVoices(id: string, secondaryChannelId: string | null): Promise<PreviewVoiceSnapshot> {
  const plan = editable(id)
  singerNames(plan, secondaryChannelId)
  stop(id)
  if (!plan.captions?.length) await ensurePreviewMusicPlan(plan.sourceProjectId, plan.trackId)
  const project = syncPreview(id)
  editable(id)
  const lines = turnsFromCaptions(project.captions ?? [], secondaryChannelId ? 'both' : 'primary')
  const turns: PreviewVoiceTurn[] = lines.length ? lines : [{ id: 'c1', start: 0, end: project.duration, voice: secondaryChannelId ? 'both' : 'primary', spoken: false, text: '', doubt: null }]
  return store({ previewId: id, secondaryChannelId, status: 'review', source: 'manual', pitchChecked: false, turns, error: null })
}

/** Mantém o cantor, ou os dois da dupla, em todas as cenas de LipSync. */
export function allTogether(id: string, secondaryChannelId: string | null): PreviewVoiceSnapshot {
  singerNames(editable(id), secondaryChannelId)
  stop(id)
  return store({ previewId: id, secondaryChannelId, status: 'confirmed', source: 'manual', pitchChecked: false, turns: [], error: null })
}

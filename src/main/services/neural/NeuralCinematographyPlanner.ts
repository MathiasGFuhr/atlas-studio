import { createHash } from 'node:crypto'
import type {
  NeuralCinematographyPlanInput,
  NeuralCinematographyPlanResult,
  NeuralEnergyLevel,
  NeuralFramingType,
  NeuralMusicalSegmentAnalysis,
  NeuralMusicalTrigger,
  NeuralPlannedShotRecommendation,
} from '../../../shared/neural/cinematography'
import {
  DEFAULT_CONTINUITY_CONSTRAINTS,
  NEURAL_ENERGY_LABELS_PT,
  NEURAL_FRAMING_LABELS_PT,
  NEURAL_MUSICAL_TRIGGER_LABELS_PT,
} from '../../../shared/neural/cinematography'
import type { PlannedMusicCut } from '../../../shared/aiStudio/cutPlanner'
import { pickVariedConcertIdeaForSegment } from '../../../shared/liveDirector/creativeRepertoire'
import type { NeuralMemoryCard } from '../../../shared/neural/contracts'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { isNeuralEnabled, requireNeuralEnabled } from './NeuralAccessPolicy'
import {
  buildCinematographyLocalIndex,
  normalizeCinematographyToken,
  queryCinematographyLocalIndex,
  type CinematographySearchHit,
} from './NeuralCinematographyIndex'
import { recordCinematographyMemoriesReusedMetric } from './NeuralCinematographyMetrics'
import { readFeedbackBiasesForPlanning } from './NeuralFeedbackService'
import { neuralMemoryCard } from './NeuralMemoryLibrary'

/**
 * Planejador Cinematográfico Local-First do Atlas Neural (Seções 4, 5 e 7).
 *
 * - Analisa a estrutura musical real (intro, verso, pré-refrão, refrão, ponte, solo, riff, virada de bateria,
 *   pausa, crescimento, clímax, encerramento) sem gastar tokens externos.
 * - Consulta o índice local multi-facetado e os embeddings semânticos locais.
 * - Respeita a ordem de produção: 1º Camada A (LipSync / performance do cantor) → 2º Camada B complementar
 *   (Atlas Flow para emoção/plateia/atmosfera × ComfyUI Áudio 2 para ações instrumentais na batida).
 * - Garante variedade cinematográfica entre músicas e dentro do mesmo clipe (histórico por artista,
 *   alternância de escalas de plano, diversificação de posições de câmera e variação controlada determinística).
 * - Adapta 100% das técnicas às referências oficiais do projeto (Neural Continuity).
 */

interface ArtistHistoryEntry {
  projectId: string
  at: string
  memoryIds: string[]
  framings: NeuralFramingType[]
}

const HISTORY_PREFIX = 'atlas_neural:v1:cinema:history:'
const MAX_ARTIST_HISTORY = 12

function historyKey(owner: string, channelId: string | null): string {
  return HISTORY_PREFIX + encodeURIComponent(owner) + ':' + encodeURIComponent(channelId ?? 'global')
}

function readArtistCinematographyHistory(owner: string, channelId: string | null): ArtistHistoryEntry[] {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(historyKey(owner, channelId))
    if (typeof row?.value !== 'string') return []
    const parsed = JSON.parse(row.value) as unknown
    return Array.isArray(parsed) ? (parsed as ArtistHistoryEntry[]).slice(0, MAX_ARTIST_HISTORY) : []
  } catch {
    return []
  }
}

function recordArtistCinematographyHistory(
  owner: string,
  channelId: string | null,
  projectId: string,
  memoryIds: string[],
  framings: NeuralFramingType[],
): void {
  try {
    const existing = readArtistCinematographyHistory(owner, channelId).filter((e) => e.projectId !== projectId)
    const next: ArtistHistoryEntry[] = [
      {
        projectId,
        at: new Date().toISOString(),
        memoryIds: memoryIds.slice(0, 32),
        framings: framings.slice(0, 32),
      },
      ...existing,
    ].slice(0, MAX_ARTIST_HISTORY)
    const db = getDb()
    db.prepare(
      'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(historyKey(owner, channelId), JSON.stringify(next))
    if (!requestDatabasePersistSoon()) db.persist()
  } catch {
    /* histórico de variedade é opcional e nunca bloqueia planejamento */
  }
}

function scaleGroupOf(framing: NeuralFramingType): 'close' | 'medium' | 'wide' | 'detail' {
  if (framing === 'extreme_close_up' || framing === 'close_up') return 'close'
  if (framing === 'detail_insert') return 'detail'
  if (framing === 'wide_shot' || framing === 'extreme_wide' || framing === 'silhouette') return 'wide'
  return 'medium'
}

function isDistantWideFraming(framing: NeuralFramingType | null | undefined): boolean {
  return framing === 'wide_shot' || framing === 'extreme_wide'
}

function isTooFarForLipSyncFraming(framing: NeuralFramingType | null | undefined): boolean {
  return (
    framing === 'wide_shot' ||
    framing === 'extreme_wide' ||
    framing === 'medium_wide' ||
    framing === 'silhouette'
  )
}

const MAX_DISTANT_WIDE_SHOTS_PER_SHOW = 1

function deterministicUnit(seed: string): number {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 8)
  return parseInt(hex, 16) / 0xffffffff
}

function normalizeBandInstruments(raw: string[] = []): string[] {
  const out = new Set<string>()
  for (const item of raw) {
    const t = normalizeCinematographyToken(item)
    if (!t) continue
    if (/bater|drum|percuss/.test(t)) out.add('drums')
    if (/guitarr|electric.?guitar/.test(t)) out.add('guitar')
    if (/violao|acoustic/.test(t)) out.add('acoustic_guitar')
    if (/baix|bass/.test(t)) out.add('bass')
    if (/teclad|piano|orgao|synth|key/.test(t)) out.add('keyboard')
    if (/vocal|cantor|coro|backing/.test(t)) out.add('vocals')
  }
  return [...out]
}

export interface MusicSegmentInputCut {
  sceneNumber: number
  startSec: number
  endSec: number
  requiresLipSync: boolean
  intervalClass?: string
  lyricText?: string
  energyHint?: number | null
  sectionLabel?: string | null
  probableInstrument?: string | null
}

/**
 * Classifica a estrutura musical completa da música localmente (0 tokens):
 * intro, verso, pré-refrão, refrão, ponte, solo, riff, virada de bateria, pausa, crescimento, clímax e encerramento.
 */
export function analyzeMusicalStructure(params: {
  cuts: MusicSegmentInputCut[]
  durationSec: number
  bpm: number | null
  bandInstruments?: string[]
}): NeuralMusicalSegmentAnalysis[] {
  const cuts = params.cuts
  if (cuts.length === 0) return []
  const duration = Math.max(1, params.durationSec)
  const bandInsts = normalizeBandInstruments(params.bandInstruments)
  const hasDrums = bandInsts.length === 0 || bandInsts.includes('drums')
  const hasGuitar = bandInsts.includes('guitar') || bandInsts.includes('acoustic_guitar')

  // Detecta refrões pela repetição real de blocos de letra normalizados
  const lyricCounts = new Map<string, number>()
  const cutLyricKeys = cuts.map((c) => {
    const norm = normalizeCinematographyToken(c.lyricText ?? '').slice(0, 64)
    if (norm.length >= 16) lyricCounts.set(norm, (lyricCounts.get(norm) ?? 0) + 1)
    return norm
  })

  return cuts.map((cut, idx) => {
    const segDur = Math.max(0.5, Number((cut.endSec - cut.startSec).toFixed(2)))
    const progress = cut.startSec / duration
    const sectionNorm = normalizeCinematographyToken(cut.sectionLabel ?? '')
    const lyricKey = cutLyricKeys[idx] ?? ''
    const isRepeatedChorusLyric = lyricKey.length >= 16 && (lyricCounts.get(lyricKey) ?? 0) >= 2
    const nextCut = cuts[idx + 1]
    const nextIsChorus =
      Boolean(nextCut) &&
      (normalizeCinematographyToken(nextCut?.sectionLabel ?? '').includes('refrao') ||
        (cutLyricKeys[idx + 1]?.length ?? 0) >= 16 && (lyricCounts.get(cutLyricKeys[idx + 1]!) ?? 0) >= 2)
    const isInstrumental = !cut.requiresLipSync || cut.intervalClass === 'instrumental' || cut.intervalClass === 'band'
    const rawEnergy = typeof cut.energyHint === 'number' && Number.isFinite(cut.energyHint) ? cut.energyHint : null

    let trigger: NeuralMusicalTrigger
    let energy: NeuralEnergyLevel

    if (/solo/.test(sectionNorm)) {
      trigger = 'solo'
      energy = 'high'
    } else if (/virada|drum/.test(sectionNorm)) {
      trigger = 'drum_fill'
      energy = 'high'
    } else if (/riff/.test(sectionNorm)) {
      trigger = 'riff'
      energy = 'high'
    } else if (/pausa|respiro|break/.test(sectionNorm)) {
      trigger = 'pause'
      energy = 'low'
    } else if (/ponte|bridge/.test(sectionNorm)) {
      trigger = 'bridge'
      energy = 'medium'
    } else if (/climax|apice/.test(sectionNorm)) {
      trigger = 'climax'
      energy = 'explosive'
    } else if (/cresc|buildup/.test(sectionNorm)) {
      trigger = 'buildup'
      energy = 'high'
    } else if (/intro|abertura/.test(sectionNorm)) {
      trigger = 'intro'
      energy = rawEnergy != null && rawEnergy > 0.65 ? 'medium' : 'low'
    } else if (/outro|encerramento|final/.test(sectionNorm)) {
      trigger = 'outro'
      energy = rawEnergy != null && rawEnergy > 0.72 ? 'high' : 'low'
    } else if (idx === 0 && (isInstrumental || progress < 0.08)) {
      trigger = 'intro'
      energy = rawEnergy != null && rawEnergy > 0.65 ? 'medium' : 'low'
    } else if (idx === cuts.length - 1 && (isInstrumental || progress > 0.86)) {
      trigger = 'outro'
      energy = rawEnergy != null && rawEnergy > 0.72 ? 'high' : 'low'
    } else if (isInstrumental) {
      if (segDur <= 4.5 && nextIsChorus && hasDrums) {
        trigger = 'drum_fill'
        energy = 'high'
      } else if (segDur <= 4.5 && (rawEnergy == null || rawEnergy < 0.35)) {
        trigger = 'pause'
        energy = 'low'
      } else if (progress >= 0.45 && progress <= 0.85 && segDur >= 6) {
        trigger = hasGuitar ? 'solo' : 'instrumental'
        energy = 'high'
      } else if (nextIsChorus) {
        trigger = 'buildup'
        energy = 'high'
      } else if (segDur <= 7 && hasGuitar) {
        trigger = 'riff'
        energy = 'medium'
      } else {
        trigger = 'instrumental'
        energy = rawEnergy != null && rawEnergy > 0.6 ? 'high' : 'medium'
      }
    } else if (/refrao|chorus/.test(sectionNorm) || isRepeatedChorusLyric) {
      if (progress >= 0.68) {
        trigger = 'climax'
        energy = 'explosive'
      } else {
        trigger = 'chorus'
        energy = 'high'
      }
    } else if (/pre.?refrao|pre.?chorus/.test(sectionNorm) || (nextIsChorus && progress > 0.12)) {
      trigger = 'pre_chorus'
      energy = 'medium'
    } else if (progress >= 0.58 && progress <= 0.78 && !isRepeatedChorusLyric) {
      trigger = 'bridge'
      energy = 'medium'
    } else {
      trigger = 'verse'
      energy = progress < 0.3 ? 'low' : 'medium'
    }

    if (rawEnergy != null) {
      if (rawEnergy >= 0.85) energy = 'explosive'
      else if (rawEnergy >= 0.62 && energy === 'low') energy = 'medium'
    }

    const activeInstruments: string[] = []
    if (!isInstrumental) activeInstruments.push('vocals')
    const probInst = normalizeCinematographyToken(cut.probableInstrument ?? '')
    if (probInst) {
      for (const norm of normalizeBandInstruments([probInst])) activeInstruments.push(norm)
    }
    if (trigger === 'drum_fill' && hasDrums) activeInstruments.push('drums')
    else if ((trigger === 'solo' || trigger === 'riff') && hasGuitar) {
      activeInstruments.push(bandInsts.includes('guitar') ? 'guitar' : 'acoustic_guitar')
    } else if (trigger === 'buildup' || trigger === 'climax' || trigger === 'chorus') {
      if (hasDrums) activeInstruments.push('drums')
      if (bandInsts.includes('guitar')) activeInstruments.push('guitar')
      activeInstruments.push('crowd', 'stage_lights')
    } else if (trigger === 'pause' || trigger === 'intro' || trigger === 'outro') {
      activeInstruments.push('crowd', 'stage_lights')
    } else if (isInstrumental) {
      for (const bi of bandInsts.slice(0, 3)) activeInstruments.push(bi)
    }

    const emotionalTone =
      trigger === 'climax'
        ? ['epic', 'euphoric']
        : trigger === 'chorus'
          ? ['euphoric', 'energetic']
          : trigger === 'drum_fill' || trigger === 'solo' || trigger === 'riff' || trigger === 'buildup'
            ? ['energetic', 'focused']
            : trigger === 'pause' || trigger === 'intro' || trigger === 'outro'
              ? ['intimate', 'emotional']
              : ['focused', 'intimate']

    return {
      index: idx,
      startSec: Number(cut.startSec.toFixed(2)),
      endSec: Number(cut.endSec.toFixed(2)),
      durationSec: segDur,
      trigger,
      labelPt: NEURAL_MUSICAL_TRIGGER_LABELS_PT[trigger],
      energy,
      emotionalTone,
      requiresLipSync: Boolean(cut.requiresLipSync),
      hasVocal: !isInstrumental,
      activeInstruments: Array.from(new Set(activeInstruments)),
      lyricSnippet: (cut.lyricText ?? '').trim().slice(0, 140),
    }
  })
}

function loadConfirmedNeuralCardsForProject(
  owner: string,
  projectId: string,
  channelId: string | null,
): NeuralMemoryCard[] {
  const db = getDb()
  const otherArtists = (
    db
      .prepare('SELECT id, name FROM channels WHERE active = 1')
      .all() as Array<{ id: string; name: string }>
  )
    .filter((c) => c.id !== channelId && c.name?.trim().length >= 3)
    .map((c) => normalizeCinematographyToken(c.name))

  const filters: Array<{ sql: string; args: unknown[]; scope: 'project' | 'artist' | 'user' }> = [
    { sql: "scope = 'project' AND project_id = ?", args: [projectId], scope: 'project' },
    ...(channelId
      ? [{ sql: "scope = 'artist' AND channel_id = ? AND project_id IS NULL", args: [channelId], scope: 'artist' as const }]
      : []),
    { sql: "scope = 'user' AND channel_id IS NULL AND project_id IS NULL", args: [], scope: 'user' },
  ]

  const cards: NeuralMemoryCard[] = []
  const seen = new Set<string>()
  for (const filter of filters) {
    const rows = db
      .prepare(
        `SELECT id FROM ai_studio_memory_items
         WHERE owner_user_id = ? AND status = 'confirmed' AND deleted_at IS NULL AND ${filter.sql}
         ORDER BY updated_at DESC, id LIMIT 80`,
      )
      .all(owner, ...filter.args) as Array<{ id: string }>

    for (const row of rows) {
      if (seen.has(row.id)) continue
      const item = aiStudioRepository.getMemoryItem(String(row.id), owner, true)
      if (!item || item.ownerUserId !== owner || item.status !== 'confirmed' || item.deletedAt) continue
      const card = neuralMemoryCard(item)
      if (!card.text) continue
      if (filter.scope === 'user' && otherArtists.length > 0) {
        const hay = normalizeCinematographyToken(`${card.title} ${card.text}`)
        if (otherArtists.some((other) => other && hay.includes(other))) continue
      }
      seen.add(row.id)
      cards.push(card)
    }
  }
  return cards
}

function selectVariedCandidate(
  hits: CinematographySearchHit[],
  seed: string,
  lastScale: 'close' | 'medium' | 'wide' | 'detail' | null,
  recentMemoryUsage?: Map<string, number>,
  forbidWide = false,
  strictLipSyncProximity = false,
): { chosen: CinematographySearchHit | null; diversityReason: string } {
  const eligibleHits = forbidWide
    ? hits.filter((h) => {
        const primary = h.entry.knowledge?.observed.framing ?? h.entry.framings[0]
        return strictLipSyncProximity ? !isTooFarForLipSyncFraming(primary) : !isDistantWideFraming(primary)
      })
    : hits
  if (eligibleHits.length === 0) {
    return {
      chosen: null,
      diversityReason:
        forbidWide && hits.length > 0
          ? 'Planos distantes limitados; priorizando enquadramento mais próximo.'
          : 'Sem memória estruturada compatível; uso de direção adaptativa local.',
    }
  }
  const topScore = eligibleHits[0]!.score
  // Mantém apenas candidatos coerentes dentro da banda de qualidade do melhor resultado
  const coherentPool = eligibleHits.filter((h) => h.score >= topScore - 0.16).slice(0, 4)

  // Prefere alternar escala (wide / medium / close / detail) em relação ao plano imediatamente anterior
  const scaleAlternated = lastScale
    ? coherentPool.filter((h) => {
        const primaryFraming = h.entry.framings[0]
        return !primaryFraming || scaleGroupOf(primaryFraming) !== lastScale
      })
    : coherentPool
  let pool = scaleAlternated.length > 0 ? scaleAlternated : coherentPool

  // Prioriza memórias menos usadas recentemente (entre clipes do artista e na mesma música) antes de ciclar
  if (recentMemoryUsage && pool.length > 1) {
    const minUses = Math.min(...pool.map((h) => recentMemoryUsage.get(h.entry.id) ?? 0))
    const freshest = pool.filter((h) => (recentMemoryUsage.get(h.entry.id) ?? 0) <= minUses)
    if (freshest.length > 0) pool = freshest
  }

  const pickIdx = Math.floor(deterministicUnit(seed) * pool.length) % pool.length
  const chosen = pool[pickIdx]!
  const reason =
    pool.length > 1
      ? `Selecionado entre ${pool.length} técnicas coerentes frescas com variação controlada e alternância de escala.`
      : scaleAlternated.length > 0 && lastScale
        ? `Priorizou técnica menos repetida alternando escala em relação ao plano anterior (${lastScale}).`
        : 'Melhor aderência contextual com priorização anti-repetição.'
  return { chosen, diversityReason: reason }
}

function fallbackFramingForSegment(
  seg: NeuralMusicalSegmentAnalysis,
  layer: 'layerA_lipsync' | 'layerB_flow_broll' | 'layerB_comfy_instrumental',
  lastScale: 'close' | 'medium' | 'wide' | 'detail' | null,
  seed: string,
  allowWide = false,
  usedIdeaIds?: Set<string>,
  bandInstruments?: string[],
): {
  framing: NeuralFramingType
  cameraPosition: string
  motion: string
  minSec: number
  maxSec: number
  ideaTitle?: string
  ideaDirective?: string
} {
  if (layer === 'layerA_lipsync') {
    const options: Array<{ framing: NeuralFramingType; cameraPosition: string; motion: string }> = !seg.requiresLipSync
      ? [
          {
            framing: 'over_the_shoulder',
            cameraPosition: 'Câmera lateral próxima no palco acompanhando guitarrista/músicos de perto',
            motion: 'Acompanhamento dinâmico próximo no palco',
          },
          {
            framing: 'rear_diagonal',
            cameraPosition: 'Diagonal próxima atrás do baterista olhando através dos pratos para a banda',
            motion: 'Aproximação rítmica suave',
          },
          {
            framing: 'medium_shot',
            cameraPosition: 'Plano médio próximo dentro do palco destacando músicos tocando em interação',
            motion: 'Travelling curto lateral entre músicos',
          },
          ...(allowWide && (seg.trigger === 'intro' || seg.trigger === 'outro')
            ? [
                {
                  framing: 'medium_wide' as const,
                  cameraPosition: 'Plano médio-aberto 35mm da boca do palco (próximo das primeiras fileiras, sem afastar)',
                  motion: 'Aproximação suave em direção ao palco',
                },
              ]
            : []),
        ]
      : seg.energy === 'explosive'
        ? [
            {
              framing: 'medium_close_up',
              cameraPosition: 'Câmera frontal fechada 80mm do peito para cima preservando olhos e boca grandes para LipSync',
              motion: 'Aproximação intensa no refrão',
            },
            {
              framing: 'close_up',
              cameraPosition: 'Contra-plongée próximo 85mm do peito para cima com feixes de luz e 1–2 músicos em bokeh',
              motion: 'Arco lateral firme sobre o palco',
            },
            {
              framing: 'close_up',
              cameraPosition: 'Close 3/4 intenso 85–105mm preservando olhos nítidos, expressão facial e sincronia labial',
              motion: 'Movimento orgânico dinâmico',
            },
          ]
        : seg.energy === 'low'
          ? [
              { framing: 'close_up', cameraPosition: 'Close 85–105mm 3/4 preservando olhos nítidos, expressão e sincronia labial', motion: 'Respiração sutil na lente' },
              { framing: 'medium_close_up', cameraPosition: 'Plano médio fechado 80–85mm do peito para cima (3/4 lateral)', motion: 'Panorâmica mínima orgânica' },
            ]
          : [
              { framing: 'medium_close_up', cameraPosition: 'Câmera 3/4 esquerda 85mm do peito para cima com 1–2 músicos em bokeh ao fundo', motion: 'Aproximação leve na frase' },
              { framing: 'medium_close_up', cameraPosition: 'Câmera frontal fechada 80mm ao nível dos olhos (peito/ombros para cima)', motion: 'Movimento estabilizado contínuo' },
              { framing: 'close_up', cameraPosition: 'Câmera 3/4 direita 85–105mm focada em rosto, olhos nítidos e microfone', motion: 'Leve arco lateral' },
            ]
    const filtered = lastScale ? options.filter((o) => scaleGroupOf(o.framing) !== lastScale) : options
    const pool = filtered.length > 0 ? filtered : options
    const picked = pool[Math.floor(deterministicUnit(seed) * pool.length) % pool.length]!
    return { ...picked, minSec: Math.min(4, seg.durationSec), maxSec: Math.min(12, seg.durationSec) }
  }

  if (layer === 'layerB_comfy_instrumental') {
    const idea = pickVariedConcertIdeaForSegment({
      layer: 'layerB_comfy_instrumental',
      trigger: seg.trigger,
      energy: seg.energy,
      seed,
      usedIds: usedIdeaIds ?? new Set<string>(),
      hasBand: true,
      bandInstruments,
    })
    usedIdeaIds?.add(idea.id)
    const framing: NeuralFramingType =
      idea.id === 'drummer_cymbal_crash_smile'
        ? 'rear_diagonal'
        : idea.id === 'guitarist_ots_fretboard_bend'
          ? 'over_the_shoulder'
          : idea.brollKind === 'instrument_close' || idea.id === 'hands_tapping_rhythm_rail'
            ? 'detail_insert'
            : lastScale === 'medium'
              ? 'medium_close_up'
              : 'medium_shot'
    return {
      framing,
      cameraPosition: idea.cameraHintPt,
      motion: idea.motionHintPt,
      minSec: seg.trigger === 'solo' ? 3 : 2,
      maxSec: seg.trigger === 'solo' ? 5 : 4,
      ideaTitle: idea.titlePt,
      ideaDirective: idea.directorCuePt,
    }
  }

  // layerB_flow_broll (Atlas Flow — plateia cantando, interação palco↔plateia e micro-histórias humanas de perto)
  const idea = pickVariedConcertIdeaForSegment({
    layer: 'layerB_flow_broll',
    trigger: seg.trigger,
    energy: seg.energy,
    seed,
    usedIds: usedIdeaIds ?? new Set<string>(),
    hasBand: true,
    bandInstruments,
  })
  usedIdeaIds?.add(idea.id)
  const framing: NeuralFramingType =
    idea.id === 'young_fan_eyes_wide_wonder'
      ? 'extreme_close_up'
      : idea.family === 'audience_singing' && lastScale === 'close'
        ? 'medium_shot'
        : lastScale === 'medium'
          ? 'close_up'
          : idea.family === 'stage_crowd_interaction'
            ? 'close_up'
            : 'medium_close_up'
  return {
    framing,
    cameraPosition: idea.cameraHintPt,
    motion: idea.motionHintPt,
    minSec: 2,
    maxSec: 4,
    ideaTitle: idea.titlePt,
    ideaDirective: idea.directorCuePt,
  }
}

/**
 * Executa o planejamento cinematográfico local-first completo (0 tokens externos):
 * 1) Analisa estrutura musical;
 * 2) Consulta biblioteca de memórias via índice multi-facetado + embeddings locais;
 * 3) Planeja Camada A (LipSync) e depois Camada B complementar (Atlas Flow × ComfyUI Áudio 2);
 * 4) Aplica anti-repetição, variedade e Neural Continuity;
 * 5) Devolve diagnóstico de suficiência local + resumo enxuto pronto para o Live Director / Editor IA.
 */
export function planMusicCinematographyLocal(params: {
  owner: string
  projectId: string
  channelId: string | null
  trackId?: string | null
  bpm: number | null
  durationSec: number
  cuts: MusicSegmentInputCut[]
  artistStyleHint?: string | null
  bandInstruments?: string[]
  hasInstrumentalAudio2?: boolean
  persistHistoryAndMetrics?: boolean
}): NeuralCinematographyPlanResult {
  const { owner, projectId, channelId } = params
  const structure = analyzeMusicalStructure({
    cuts: params.cuts,
    durationSec: params.durationSec,
    bpm: params.bpm,
    bandInstruments: params.bandInstruments,
  })

  const confirmedCards = isNeuralEnabled(owner)
    ? loadConfirmedNeuralCardsForProject(owner, projectId, channelId)
    : []
  const index = buildCinematographyLocalIndex(confirmedCards)
  const history = isNeuralEnabled(owner) ? readArtistCinematographyHistory(owner, channelId) : []
  const biases = readFeedbackBiasesForPlanning(owner, projectId, channelId)

  // Conta uso recente em clipes anteriores do mesmo artista para evitar repetição entre clipes
  const recentMemoryUsage = new Map<string, number>()
  const recentArtistFramings = new Map<NeuralFramingType, number>()
  for (const h of history.slice(0, 4)) {
    for (const mid of h.memoryIds) recentMemoryUsage.set(mid, (recentMemoryUsage.get(mid) ?? 0) + 1)
    for (const fr of h.framings) recentArtistFramings.set(fr, (recentArtistFramings.get(fr) ?? 0) + 1)
  }

  const layerARecommendations: NeuralPlannedShotRecommendation[] = []
  const layerBRecommendations: NeuralPlannedShotRecommendation[] = []
  const selectedMemorySummary = new Map<string, { id: string; title: string; scope: 'user' | 'artist' | 'project'; score: number }>()
  const reusedMetricEntries: Array<{ framing?: NeuralFramingType | null; engine?: 'lipsync_layer_a' | 'atlas_flow' | 'comfy_audio2' | null; instruments?: string[] }> = []

  let lastScaleA: 'close' | 'medium' | 'wide' | 'detail' | null = null
  let lastFramingA: NeuralFramingType | null = null
  let lastScaleB: 'close' | 'medium' | 'wide' | 'detail' | null = null
  let lastFramingB: NeuralFramingType | null = null
  let memoryBackedCount = 0
  let distantWidePlannedCount = 0
  const usedLocalIdeaIds = new Set<string>()
  const normalizedBandInsts = normalizeBandInstruments(params.bandInstruments)

  // PASSO 1: Planejar Camada A (LipSync / Performance base do cantor)
  for (const seg of structure) {
    const forbidWideA = seg.requiresLipSync || distantWidePlannedCount >= MAX_DISTANT_WIDE_SHOTS_PER_SHOW
    const excludeA: NeuralFramingType[] = Array.from(
      new Set([
        ...(lastFramingA ? [lastFramingA] : []),
        ...(seg.requiresLipSync
          ? (['wide_shot', 'extreme_wide', 'medium_wide', 'silhouette'] as NeuralFramingType[])
          : forbidWideA
            ? (['wide_shot', 'extreme_wide'] as NeuralFramingType[])
            : []),
      ]),
    )
    const hits = queryCinematographyLocalIndex(index, {
      text: `${seg.labelPt} ${seg.lyricSnippet} ${params.artistStyleHint ?? ''}`,
      trigger: seg.trigger,
      energy: seg.energy,
      instruments: seg.requiresLipSync ? ['vocals', ...seg.activeInstruments] : seg.activeInstruments,
      emotions: seg.emotionalTone,
      genre: params.artistStyleHint ?? null,
      application: 'layerA_lipsync',
      preferredEngine: 'lipsync_layer_a',
      excludeFramings: excludeA,
      recentMemoryUsage,
      feedbackBiasByMemory: biases.byMemory,
      feedbackBiasByFraming: biases.byFraming,
      topK: 5,
    })

    const seed = `${projectId}:${params.trackId ?? ''}:A:${seg.index}:${seg.trigger}`
    const { chosen, diversityReason } = selectVariedCandidate(
      hits,
      seed,
      lastScaleA,
      recentMemoryUsage,
      forbidWideA,
      seg.requiresLipSync,
    )

    if (chosen) {
      memoryBackedCount += 1
      recentMemoryUsage.set(chosen.entry.id, (recentMemoryUsage.get(chosen.entry.id) ?? 0) + 1)
      selectedMemorySummary.set(chosen.entry.id, {
        id: chosen.entry.id,
        title: chosen.entry.title,
        scope: chosen.entry.scope,
        score: chosen.score,
      })
      const k = chosen.entry.knowledge
      const framing = k?.observed.framing ?? chosen.entry.framings[0] ?? 'medium_close_up'
      if (isDistantWideFraming(framing)) distantWidePlannedCount += 1
      reusedMetricEntries.push({ framing, engine: 'lipsync_layer_a', instruments: chosen.entry.instruments })
      lastFramingA = framing
      lastScaleA = scaleGroupOf(framing)

      layerARecommendations.push({
        segmentIndex: seg.index,
        startSec: seg.startSec,
        endSec: seg.endSec,
        trigger: seg.trigger,
        energy: seg.energy,
        layer: 'layerA_lipsync',
        recommendedEngine: 'lipsync_layer_a',
        memoryId: chosen.entry.id,
        memoryTitle: chosen.entry.title,
        framing,
        framingLabel: k?.observed.framingLabel ?? NEURAL_FRAMING_LABELS_PT[framing],
        cameraPosition: k?.observed.cameraPosition ?? 'Estação de câmera fixa no palco',
        suggestedCameraMotion: k?.inferred.suggestedCameraMotion ?? 'Movimento suave contínuo',
        suggestedDurationSec: k
          ? { min: k.inferred.suggestedDurationSec.min, max: k.inferred.suggestedDurationSec.max }
          : { min: Math.min(4, seg.durationSec), max: Math.min(12, seg.durationSec) },
        adaptedDirective: `Aplicar técnica "${chosen.entry.title}" preservando 100% da articulação labial, identidade facial, figurino, microfone travado e Palco com Todos do projeto atual.`,
        continuityLockNote: (k?.inferred.continuityConstraints[0] ?? DEFAULT_CONTINUITY_CONSTRAINTS[0]),
        confidence: Number(Math.min(0.98, Math.max(0.45, chosen.score)).toFixed(2)),
        diversityReason,
      })
    } else {
      const fb = fallbackFramingForSegment(seg, 'layerA_lipsync', lastScaleA, seed, !forbidWideA)
      if (isDistantWideFraming(fb.framing) || fb.framing === 'medium_wide') distantWidePlannedCount += 1
      lastFramingA = fb.framing
      lastScaleA = scaleGroupOf(fb.framing)
      layerARecommendations.push({
        segmentIndex: seg.index,
        startSec: seg.startSec,
        endSec: seg.endSec,
        trigger: seg.trigger,
        energy: seg.energy,
        layer: 'layerA_lipsync',
        recommendedEngine: 'lipsync_layer_a',
        memoryId: null,
        memoryTitle: null,
        framing: fb.framing,
        framingLabel: NEURAL_FRAMING_LABELS_PT[fb.framing],
        cameraPosition: fb.cameraPosition,
        suggestedCameraMotion: fb.motion,
        suggestedDurationSec: { min: fb.minSec, max: fb.maxSec },
        adaptedDirective: `Enquadramento base ${NEURAL_FRAMING_LABELS_PT[fb.framing]} preservando articulação vocal, identidade do cantor e geografia do Palco com Todos.`,
        continuityLockNote: DEFAULT_CONTINUITY_CONSTRAINTS[0],
        confidence: 0.4,
        diversityReason: 'Fallback local com alternância de escala (nenhuma memória LipSync confirmada para este trecho).',
      })
    }
  }

  // PASSO 2: Complementar com Camada B (B-rolls de show sobre espaços disponíveis da timeline)
  // Regra de roteamento: eventos instrumentais/rítmicos -> ComfyUI (Áudio 2); emoção/plateia/atmosfera -> Atlas Flow.
  let lastBrollEndSec = -1
  for (const seg of structure) {
    // Evita sobrepor B-rolls colados demais (deixa respiração para o cantor aparecer na Camada A)
    if (seg.startSec < lastBrollEndSec + 1.5 && seg.hasVocal) continue

    const isRhythmicInstrumental =
      seg.trigger === 'drum_fill' ||
      seg.trigger === 'solo' ||
      seg.trigger === 'riff' ||
      seg.trigger === 'buildup' ||
      seg.trigger === 'instrumental' ||
      (seg.trigger === 'climax' && (params.hasInstrumentalAudio2 !== false) && seg.index % 2 === 1)

    const targetLayer: 'layerB_comfy_instrumental' | 'layerB_flow_broll' =
      isRhythmicInstrumental ? 'layerB_comfy_instrumental' : 'layerB_flow_broll'
    const targetEngine: 'comfy_audio2' | 'atlas_flow' =
      targetLayer === 'layerB_comfy_instrumental' ? 'comfy_audio2' : 'atlas_flow'

    const forbidWideB = distantWidePlannedCount >= MAX_DISTANT_WIDE_SHOTS_PER_SHOW
    const excludeB: NeuralFramingType[] = Array.from(
      new Set([
        ...(lastFramingB ? [lastFramingB] : []),
        ...(forbidWideB ? (['wide_shot', 'extreme_wide'] as NeuralFramingType[]) : []),
      ]),
    )

    const hits = queryCinematographyLocalIndex(index, {
      text: `${seg.labelPt} ${targetEngine === 'comfy_audio2' ? 'banda instrumento batida' : 'plateia emocao atmosfera'} ${params.artistStyleHint ?? ''}`,
      trigger: seg.trigger,
      energy: seg.energy,
      instruments: targetLayer === 'layerB_comfy_instrumental' ? seg.activeInstruments : ['crowd', 'stage_lights'],
      emotions: seg.emotionalTone,
      genre: params.artistStyleHint ?? null,
      application: targetLayer,
      preferredEngine: targetEngine,
      excludeFramings: excludeB,
      recentMemoryUsage,
      feedbackBiasByMemory: biases.byMemory,
      feedbackBiasByFraming: biases.byFraming,
      topK: 5,
    })

    const seed = `${projectId}:${params.trackId ?? ''}:B:${seg.index}:${seg.trigger}`
    const { chosen, diversityReason } = selectVariedCandidate(hits, seed, lastScaleB, recentMemoryUsage, forbidWideB)

    const k = chosen?.entry.knowledge ?? null
    const suggestedMin = k?.inferred.suggestedDurationSec.min ?? 2
    const suggestedMax = k?.inferred.suggestedDurationSec.max ?? 4
    const clipDur = Math.max(2, Math.min(suggestedMax, Math.max(suggestedMin, Math.min(seg.durationSec * 0.65, 5))))
    const slotStart = Number(
      Math.max(lastBrollEndSec + 0.5, seg.hasVocal ? seg.startSec + Math.min(2, seg.durationSec * 0.25) : seg.startSec).toFixed(2),
    )
    const slotEnd = Number(Math.min(seg.endSec, slotStart + clipDur).toFixed(2))
    if (slotEnd - slotStart < 1.8) continue
    lastBrollEndSec = slotEnd

    if (chosen) {
      memoryBackedCount += 1
      recentMemoryUsage.set(chosen.entry.id, (recentMemoryUsage.get(chosen.entry.id) ?? 0) + 1)
      selectedMemorySummary.set(chosen.entry.id, {
        id: chosen.entry.id,
        title: chosen.entry.title,
        scope: chosen.entry.scope,
        score: chosen.score,
      })
      const framing = k?.observed.framing ?? chosen.entry.framings[0] ?? 'medium_shot'
      if (isDistantWideFraming(framing)) distantWidePlannedCount += 1
      reusedMetricEntries.push({ framing, engine: targetEngine, instruments: chosen.entry.instruments })
      lastFramingB = framing
      lastScaleB = scaleGroupOf(framing)

      layerBRecommendations.push({
        segmentIndex: seg.index,
        startSec: slotStart,
        endSec: slotEnd,
        trigger: seg.trigger,
        energy: seg.energy,
        layer: targetLayer,
        recommendedEngine: targetEngine,
        memoryId: chosen.entry.id,
        memoryTitle: chosen.entry.title,
        framing,
        framingLabel: k?.observed.framingLabel ?? NEURAL_FRAMING_LABELS_PT[framing],
        cameraPosition: k?.observed.cameraPosition ?? 'Ângulo complementar de show',
        suggestedCameraMotion: k?.inferred.suggestedCameraMotion ?? 'Movimento suave na música',
        suggestedDurationSec: { min: suggestedMin, max: suggestedMax },
        adaptedDirective:
          targetEngine === 'comfy_audio2'
            ? `B-roll instrumental sincronizado (Áudio 2): aplicar "${chosen.entry.title}" mantendo músicos, instrumentos, palco e luz oficiais do projeto.`
            : `B-roll atmosférico/plateia (Atlas Flow): aplicar "${chosen.entry.title}" com geometria correta de plateia (zero costas pro palco) e iluminação oficial do projeto.`,
        continuityLockNote: k?.inferred.continuityConstraints[0] ?? DEFAULT_CONTINUITY_CONSTRAINTS[2],
        confidence: Number(Math.min(0.98, Math.max(0.45, chosen.score)).toFixed(2)),
        diversityReason,
      })
    } else {
      const fb = fallbackFramingForSegment(
        seg,
        targetLayer,
        lastScaleB,
        seed,
        !forbidWideB,
        usedLocalIdeaIds,
        normalizedBandInsts,
      )
      if (isDistantWideFraming(fb.framing) || fb.framing === 'silhouette') distantWidePlannedCount += 1
      lastFramingB = fb.framing
      lastScaleB = scaleGroupOf(fb.framing)
      layerBRecommendations.push({
        segmentIndex: seg.index,
        startSec: slotStart,
        endSec: slotEnd,
        trigger: seg.trigger,
        energy: seg.energy,
        layer: targetLayer,
        recommendedEngine: targetEngine,
        memoryId: null,
        memoryTitle: fb.ideaTitle ?? null,
        framing: fb.framing,
        framingLabel: NEURAL_FRAMING_LABELS_PT[fb.framing],
        cameraPosition: fb.cameraPosition,
        suggestedCameraMotion: fb.motion,
        suggestedDurationSec: { min: fb.minSec, max: fb.maxSec },
        adaptedDirective:
          fb.ideaDirective ??
          (targetEngine === 'comfy_audio2'
            ? `B-roll instrumental local (Áudio 2): ${NEURAL_FRAMING_LABELS_PT[fb.framing]} adaptado aos músicos e palco oficiais.`
            : `B-roll emocional/plateia local (Atlas Flow): ${NEURAL_FRAMING_LABELS_PT[fb.framing]} com contra-plano correto e luz oficial.`),
        continuityLockNote: DEFAULT_CONTINUITY_CONSTRAINTS[3],
        confidence: 0.45,
        diversityReason:
          'Sugestão viva e anti-repetitiva do repertório de shows (adicione fotos estudadas no Neural para ampliar cobertura própria).',
      })
    }
  }

  const totalSlots = Math.max(1, layerARecommendations.length + layerBRecommendations.length)
  const localSufficiencyScore = Number((memoryBackedCount / totalSlots).toFixed(2))
  const needsExternalReasoning = localSufficiencyScore < 0.5 || confirmedCards.length < 3
  const externalReasoningReason = needsExternalReasoning
    ? confirmedCards.length < 3
      ? 'Poucas memórias cinematográficas confirmadas ainda; raciocínio adicional do modelo externo recomendado para enriquecer a direção.'
      : `Cobertura local em ${Math.round(localSufficiencyScore * 100)}% dos momentos musicais; modelo externo complementa lacunas sem reenviar toda a biblioteca.`
    : null

  // Monta resumo COMPACTO (< 1.800 chars) contendo SOMENTE as técnicas selecionadas para esta música!
  const briefLines: string[] = [
    `Estrutura musical analisada localmente (${structure.length} trechos${params.bpm ? ` · ${Math.round(params.bpm)} BPM` : ''}): ${structure.slice(0, 10).map((s) => `${s.index + 1}.${s.labelPt}(${NEURAL_ENERGY_LABELS_PT[s.energy].split(' ')[0]})`).join(' → ')}`,
    'Equilíbrio de distância: priorizar planos próximos e médios (cantor, banda de perto e plateia em contra-plano); manter no máximo 1 plano aberto/distante no show inteiro e 0 em cortes LipSync.',
  ]
  const selectedArr = [...selectedMemorySummary.values()].sort((a, b) => b.score - a.score).slice(0, 8)
  if (selectedArr.length > 0) {
    briefLines.push('Técnicas cinematográficas recuperadas da memória (aplicar SEM copiar rosto/figurino/cenário da foto original):')
    for (const rec of [...layerARecommendations, ...layerBRecommendations].filter((r) => r.memoryId).slice(0, 8)) {
      const tag = rec.layer === 'layerA_lipsync' ? 'Camada A' : rec.recommendedEngine === 'comfy_audio2' ? 'Camada B·ComfyUI' : 'Camada B·Flow'
      const line = `- [${tag} · ${rec.startSec.toFixed(0)}s–${rec.endSec.toFixed(0)}s · ${NEURAL_MUSICAL_TRIGGER_LABELS_PT[rec.trigger]}] ${rec.framingLabel} (${rec.suggestedCameraMotion}, ${rec.suggestedDurationSec.min}–${rec.suggestedDurationSec.max}s) — "${rec.memoryTitle}"`
      if (briefLines.join('\n').length + line.length + 1 <= 1750) {
        briefLines.push(line)
      }
    }
  }
  const compactPromptBrief = briefLines.join('\n').slice(0, 1800)

  if (params.persistHistoryAndMetrics !== false && isNeuralEnabled(owner)) {
    if (reusedMetricEntries.length > 0) {
      recordCinematographyMemoriesReusedMetric(owner, reusedMetricEntries)
    }
    const usedIds = selectedArr.map((s) => s.id)
    const usedFramings = [...layerARecommendations, ...layerBRecommendations].map((r) => r.framing)
    if (usedIds.length > 0 || usedFramings.length > 0) {
      recordArtistCinematographyHistory(owner, channelId, projectId, usedIds, usedFramings)
    }
  }

  return {
    projectId,
    channelId,
    bpm: params.bpm,
    durationSec: params.durationSec,
    musicalStructure: structure,
    layerARecommendations,
    layerBRecommendations,
    memoriesConsidered: confirmedCards.length,
    memoriesSelected: selectedArr,
    localSufficiencyScore,
    needsExternalReasoning,
    externalReasoningReason,
    compactPromptBrief,
    continuityLocksApplied: [...DEFAULT_CONTINUITY_CONSTRAINTS],
  }
}

export function planProjectCinematographyFromInput(
  authenticatedOwner: unknown,
  input: NeuralCinematographyPlanInput,
  resolvedMusic: {
    bpm: number | null
    durationSec: number
    cuts: PlannedMusicCut[] | MusicSegmentInputCut[]
  },
): NeuralCinematographyPlanResult {
  const owner = requireNeuralEnabled(authenticatedOwner, input.expectedAccountId)
  const project = projectRepository.get(input.projectId)
  if (!project) throw new Error('Projeto musical não encontrado para planejamento cinematográfico.')

  const normalizedCuts: MusicSegmentInputCut[] = resolvedMusic.cuts.map((c, idx) => {
    const rec = c as unknown as Record<string, unknown>
    return {
      sceneNumber: Number(rec.sceneNumber ?? idx + 1),
      startSec: Number(rec.editStartSec ?? rec.startSec ?? rec.start ?? 0),
      endSec: Number(rec.editEndSec ?? rec.endSec ?? rec.end ?? 5),
      requiresLipSync: Boolean(rec.requiresLipSync ?? rec.intervalClass !== 'instrumental'),
      intervalClass: typeof rec.intervalClass === 'string' ? rec.intervalClass : undefined,
      lyricText:
        typeof rec.lyricExcerpt === 'string'
          ? rec.lyricExcerpt
          : typeof rec.lyricText === 'string'
            ? rec.lyricText
            : typeof rec.text === 'string'
              ? rec.text
              : '',
      sectionLabel: typeof rec.section === 'string' ? rec.section : typeof rec.sectionLabel === 'string' ? rec.sectionLabel : null,
      probableInstrument: typeof rec.probableInstrument === 'string' ? rec.probableInstrument : null,
      energyHint: typeof rec.energyHint === 'number' ? rec.energyHint : null,
    }
  })

  return planMusicCinematographyLocal({
    owner,
    projectId: project.id,
    channelId: project.channelId ?? null,
    trackId: input.trackId ?? null,
    bpm: resolvedMusic.bpm,
    durationSec: resolvedMusic.durationSec,
    cuts: normalizedCuts,
    artistStyleHint: input.artistStyleHint ?? project.name,
    bandInstruments: input.bandInstruments,
    hasInstrumentalAudio2: input.hasInstrumentalAudio2,
    persistHistoryAndMetrics: true,
  })
}

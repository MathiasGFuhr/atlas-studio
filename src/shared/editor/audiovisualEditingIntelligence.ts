/**
 * Inteligência de Edição Audiovisual Progressiva do Atlas Studio.
 *
 * Deriva a linguagem de edição própria de cada música a partir de:
 * - Andamento (BPM) e cortes musicais já validados (Whisper + análise acústica, sem retranscrever)
 * - Estrutura musical (intro, verso, pré-refrão, refrão, ponte, instrumental, encerramento)
 * - Proposta criativa aprovada e formato da produção
 * - Intensidade emocional, enquadramento, movimento de câmera e sincronia labial (syncOffsetSec)
 *
 * Regras editoriais inegociáveis:
 * - Nunca altera a duração do áudio master; o master é sempre a trilha principal ativa.
 * - Todos os clipes de vídeo gerados ficam mutados (zero eco ou sobreposição com o master).
 * - Cortes naturais e profissionais: sem transições aleatórias nem efeitos excessivos.
 * - Nunca compromete o lipsync: cenas vocais/instrumentais usam corte seco preciso com `inPoint = syncOffsetSec`.
 * - Prepara contratos HyperFrames sem substituir o Editor nativo nem usar Remotion.
 */

import type {
  EditorHyperFramesSlotContract,
  EditorMusicalCutMarker,
} from './progressiveEdit'

export type SongPacingProfile = 'contemplative' | 'measured' | 'dynamic' | 'energetic'

export interface SongEditorialProfile {
  styleProfileId: string
  pacingProfile: SongPacingProfile
  estimatedBpm: number | null
  brollDefaultFadeSec: number
  brollHighEnergyFadeSec: number
  titleColorHex: string
  captionColorHex: string
  openingTitleDurationSec: number
  summary: string
}

export interface EditorialSceneDescriptor {
  sceneNumber: number
  sceneId: string
  sceneKind: 'vocal' | 'instrumental' | 'broll'
  requiresLipSync: boolean
  editStartSec: number
  editEndSec: number
  syncOffsetSec: number
  musicalSection?: string | null
  emotionalIntensity?: string | null
  cameraMotion?: string | null
  framing?: string | null
  editorialTransitionNote?: string | null
}

export interface ResolvedSceneClipTiming {
  start: number
  inPoint: number
  outPoint: number
  duration: number
  fadeIn: number
  fadeOut: number
  muted: true
  volume: 0
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

/**
 * Constrói o perfil editorial próprio da música respeitando identidade artística,
 * conceito criativo aprovado, formato e andamento.
 */
export function buildSongEditorialProfile(input: {
  estimatedBpm?: number | null
  productionFormat?: string | null
  sunoStyle?: string | null
  conceptTitle?: string | null
  conceptStyleNotes?: string | null
  cuts?: Array<{ start: number; end: number }>
}): SongEditorialProfile {
  const rawBpm =
    typeof input.estimatedBpm === 'number' && Number.isFinite(input.estimatedBpm) && input.estimatedBpm > 30
      ? Math.round(input.estimatedBpm)
      : null

  const corpus = [
    input.productionFormat ?? '',
    input.sunoStyle ?? '',
    input.conceptTitle ?? '',
    input.conceptStyleNotes ?? '',
  ]
    .join(' ')
    .toLowerCase()

  const isContemplativeCue =
    /acoustic|ac[uú]stico|worship|balada|ballad|intimate|intimista|piano|slow|suave|contemplat|folk/.test(
      corpus,
    )
  const isEnergeticCue =
    /rock|pop|dance|electronic|eletr[oô]nic|hip[- ]?hop|rap|trap|country up|bluegrass|swing|live_show|energetic|upbeat|agitad|festa/.test(
      corpus,
    )
  const isCinematicNarrative = /narrative|narrativ|cinematic|cinematogr|documentary|noir|drama/.test(corpus)

  let pacingProfile: SongPacingProfile = 'measured'
  if (rawBpm !== null) {
    if (rawBpm < 86 || (rawBpm < 98 && isContemplativeCue)) {
      pacingProfile = 'contemplative'
    } else if (rawBpm >= 126 || (rawBpm >= 116 && isEnergeticCue)) {
      pacingProfile = 'energetic'
    } else if (rawBpm >= 104) {
      pacingProfile = 'dynamic'
    } else {
      pacingProfile = 'measured'
    }
  } else if (isContemplativeCue) {
    pacingProfile = 'contemplative'
  } else if (isEnergeticCue) {
    pacingProfile = 'energetic'
  } else if (isCinematicNarrative) {
    pacingProfile = 'measured'
  } else {
    pacingProfile = 'dynamic'
  }

  const styleProfileId =
    pacingProfile === 'contemplative'
      ? 'atlas-editorial-intimate-warm'
      : pacingProfile === 'energetic'
        ? 'atlas-editorial-rhythmic-crisp'
        : isCinematicNarrative
          ? 'atlas-editorial-cinematic-narrative'
          : 'atlas-editorial-performance-balanced'

  const brollDefaultFadeSec =
    pacingProfile === 'contemplative'
      ? 0.32
      : pacingProfile === 'measured'
        ? 0.24
        : pacingProfile === 'dynamic'
          ? 0.18
          : 0.12

  const brollHighEnergyFadeSec = pacingProfile === 'contemplative' ? 0.2 : 0

  const titleColorHex =
    pacingProfile === 'contemplative' || isCinematicNarrative ? '#FFF3D1' : '#EDF2F5'
  const captionColorHex = '#F5F2EB'
  const openingTitleDurationSec = pacingProfile === 'energetic' ? 3.4 : 4.2

  const summary =
    pacingProfile === 'contemplative'
      ? 'Linguagem intimista/contemplativa: cortes secos em performance vocal, respiros suaves nos B-rolls.'
      : pacingProfile === 'energetic'
        ? 'Linguagem rítmica/energética: cortes precisos no andamento, B-rolls ágeis e zero atraso no lipsync.'
        : isCinematicNarrative
          ? 'Linguagem narrativa cinematográfica: transições naturais entre atmosfera e performance, áudio master dominante.'
          : 'Linguagem musical equilibrada: cortes naturais acompanhando versos, refrões e momentos instrumentais.'

  return {
    styleProfileId,
    pacingProfile,
    estimatedBpm: rawBpm,
    brollDefaultFadeSec,
    brollHighEnergyFadeSec,
    titleColorHex,
    captionColorHex,
    openingTitleDurationSec,
    summary,
  }
}

/**
 * Reaproveita cortes musicais, legendas Whisper validadas e estrutura do storyboard para marcar
 * pontos naturais de corte e snap na timeline do Editor (sem jamais repetir transcrição).
 */
export function buildMusicalCutMarkers(input: {
  cuts?: Array<{ start: number; end: number; label?: string }>
  captions?: Array<{ start: number; end: number; text: string }>
  scenes: EditorialSceneDescriptor[]
  masterDurationSec: number
}): EditorMusicalCutMarker[] {
  const markers: EditorMusicalCutMarker[] = []
  const maxDur = Math.max(0, Number.isFinite(input.masterDurationSec) ? input.masterDurationSec : 0)

  const addUnique = (timeSec: number, label: string, kind: EditorMusicalCutMarker['kind']) => {
    const t = round3(Math.max(0, timeSec))
    if (maxDur > 0 && t > maxDur + 0.05) return
    const existing = markers.find((m) => Math.abs(m.timeSec - t) <= 0.14)
    if (existing) {
      // Prefere rótulo de seção sobre beat_cut genérico
      if (existing.kind === 'beat_cut' && kind !== 'beat_cut') {
        existing.kind = kind
        if (label) existing.label = label
      }
      return
    }
    markers.push({ timeSec: t, label: label.slice(0, 80), kind })
  }

  let prevSection = ''
  for (const sc of [...input.scenes].sort((a, b) => a.editStartSec - b.editStartSec)) {
    const section = (sc.musicalSection ?? '').trim()
    if (section && section.toLowerCase() !== prevSection.toLowerCase()) {
      const kind: EditorMusicalCutMarker['kind'] = /solo|intro|instrumental|interl[uú]dio|outro/i.test(section)
        ? 'instrumental'
        : 'section'
      addUnique(sc.editStartSec, section, kind)
      prevSection = section
    } else if (sc.sceneKind === 'vocal') {
      addUnique(sc.editStartSec, `${sc.sceneId} · Vocal`, 'vocal_entry')
    } else if (sc.sceneKind === 'instrumental') {
      addUnique(sc.editStartSec, `${sc.sceneId} · Instrumental`, 'instrumental')
    } else {
      addUnique(sc.editStartSec, `${sc.sceneId} · Corte`, 'beat_cut')
    }
  }

  for (const cut of input.cuts ?? []) {
    if (Number.isFinite(cut.start) && cut.start >= 0) {
      addUnique(cut.start, cut.label?.trim() || 'Corte musical', 'beat_cut')
    }
  }

  // Primeira entrada vocal detectada pelo Whisper (se houver)
  const firstCap = (input.captions ?? []).find((c) => Number.isFinite(c.start) && c.text.trim().length > 0)
  if (firstCap) {
    addUnique(firstCap.start, 'Entrada vocal', 'vocal_entry')
  }

  return markers.sort((a, b) => a.timeSec - b.timeSec)
}

/**
 * Resolve o posicionamento temporal exato e os fades naturais de uma cena na timeline:
 * - Cenas vocais e instrumentais: corte seco (`fadeIn = 0`, `fadeOut = 0`) com `inPoint = syncOffsetSec`
 *   para manter sincronia labial absoluta.
 * - B-roll narrativo: overlay na faixa superior com respiro sutil coerente com o andamento e intensidade
 *   (jamais transições aleatórias ou efeitos excessivos).
 */
export function resolveSceneEditorialClipParams(input: {
  scene: EditorialSceneDescriptor
  profile: SongEditorialProfile
  windowStartSec?: number
  windowEndSec?: number
  sourceDurationSec?: number | null
  isVideoAsset: boolean
}): ResolvedSceneClipTiming {
  const winStart = Math.max(0, input.windowStartSec ?? 0)
  const winEnd = input.windowEndSec ?? Number.POSITIVE_INFINITY
  const clipStartAbs = Math.max(winStart, input.scene.editStartSec)
  const clipEndAbs = Math.min(winEnd, input.scene.editEndSec)
  const relStart = round3(Math.max(0, clipStartAbs - winStart))
  const editDuration = round3(Math.max(0.1, clipEndAbs - clipStartAbs))

  const isPerformance = input.scene.sceneKind !== 'broll'
  const rawInPoint =
    isPerformance && input.isVideoAsset
      ? Math.max(0, round3(input.scene.syncOffsetSec + (clipStartAbs - input.scene.editStartSec)))
      : 0

  const srcDur =
    input.isVideoAsset && typeof input.sourceDurationSec === 'number' && input.sourceDurationSec > 0
      ? input.sourceDurationSec
      : null

  // Se o vídeo real for ligeiramente menor que inPoint + editDuration, ajusta sem nunca gerar inPoint >= outPoint
  let inPoint = rawInPoint
  let outPoint = round3(inPoint + editDuration)
  if (srcDur !== null) {
    if (inPoint >= srcDur - 0.1) {
      inPoint = 0
      outPoint = round3(Math.min(srcDur, editDuration))
    } else if (outPoint > srcDur) {
      outPoint = round3(srcDur)
    }
  }

  const actualDuration = round3(Math.max(0.1, outPoint - inPoint))

  // Performance (vocal/instrumental): corte seco limpo preservando lipsync e ritmo
  if (isPerformance) {
    return {
      start: relStart,
      inPoint,
      outPoint,
      duration: actualDuration,
      fadeIn: 0,
      fadeOut: 0,
      muted: true,
      volume: 0,
    }
  }

  // B-roll overlay: fades sutis guiados por intensidade emocional, andamento e nota editorial
  const intensity = (input.scene.emotionalIntensity ?? '').toLowerCase()
  const note = (input.scene.editorialTransitionNote ?? '').toLowerCase()
  const isHardCutNote = /corte seco|hard cut|impacto|staccato|seco/.test(note)
  const isSoftDissolveNote = /fus[aã]o|dissolve|fade|suave|respiro|atmosfer/.test(note)
  const isHighEnergy = /high|alta|climax|cl[ií]max|pico|explos/.test(intensity)

  let fade = isHardCutNote
    ? 0
    : isSoftDissolveNote
      ? Math.max(input.profile.brollDefaultFadeSec, 0.28)
      : isHighEnergy
        ? input.profile.brollHighEnergyFadeSec
        : input.profile.brollDefaultFadeSec

  // Nunca ultrapassa 20% da duração do clipe nem 0.40s
  fade = round3(Math.min(0.4, actualDuration * 0.2, Math.max(0, fade)))

  return {
    start: relStart,
    inPoint,
    outPoint,
    duration: actualDuration,
    fadeIn: fade,
    fadeOut: fade,
    muted: true,
    volume: 0,
  }
}

/**
 * Constrói os contratos declarativos de slots HyperFrames para incorporação futura
 * (título cinematográfico, identificação do artista, legendas animadas, lower third e encerramento),
 * mantendo os clipes nativos do Editor como fallback ativo.
 */
export function buildHyperFramesSlotContracts(input: {
  projectName: string
  artistName: string
  masterDurationSec: number
  profile: SongEditorialProfile
  titlesTrackId: string | null
  captionsTrackId: string | null
  openingTitleClipId: string | null
  captions?: Array<{ start: number; end: number; text: string }>
}): EditorHyperFramesSlotContract[] {
  const dur = Math.max(1, round3(input.masterDurationSec))
  const slots: EditorHyperFramesSlotContract[] = []

  const openEnd = round3(Math.min(dur, 0.4 + input.profile.openingTitleDurationSec))
  slots.push({
    slotId: 'hf-opening-title',
    kind: 'cinematic_title',
    status: input.openingTitleClipId ? 'native_fallback_active' : 'planned_contract',
    startSec: 0.4,
    endSec: openEnd,
    trackId: input.titlesTrackId,
    title: input.projectName,
    subtitle: input.artistName,
    artistName: input.artistName,
    styleProfile: input.profile.styleProfileId,
    nativeFallbackClipId: input.openingTitleClipId,
    compositionSpecVersion: '1.0',
  })

  slots.push({
    slotId: 'hf-artist-id',
    kind: 'artist_identification',
    status: input.openingTitleClipId ? 'native_fallback_active' : 'planned_contract',
    startSec: 0.6,
    endSec: round3(Math.min(dur, 0.6 + Math.min(3.5, input.profile.openingTitleDurationSec))),
    trackId: input.titlesTrackId,
    title: input.artistName || input.projectName,
    subtitle: input.projectName,
    artistName: input.artistName,
    styleProfile: input.profile.styleProfileId,
    nativeFallbackClipId: input.openingTitleClipId,
    compositionSpecVersion: '1.0',
  })

  const validCaps = (input.captions ?? []).filter((c) => Number.isFinite(c.start) && c.end > c.start && c.text.trim())
  if (validCaps.length > 0) {
    const capStart = round3(Math.max(0, validCaps[0]!.start))
    const capEnd = round3(Math.min(dur, validCaps[validCaps.length - 1]!.end))
    slots.push({
      slotId: 'hf-animated-captions',
      kind: 'animated_captions',
      status: 'native_fallback_active',
      startSec: capStart,
      endSec: Math.max(capStart + 0.5, capEnd),
      trackId: input.captionsTrackId,
      title: 'Legendas Sincronizadas',
      subtitle: `${validCaps.length} trechos validados`,
      artistName: input.artistName,
      styleProfile: input.profile.styleProfileId,
      nativeFallbackClipId: null,
      compositionSpecVersion: '1.0',
    })
  }

  if (dur >= 50) {
    const midStart = round3(dur * 0.48)
    slots.push({
      slotId: 'hf-mid-lower-third',
      kind: 'lower_third',
      status: 'planned_contract',
      startSec: midStart,
      endSec: round3(Math.min(dur, midStart + 4.0)),
      trackId: input.titlesTrackId,
      title: input.projectName,
      subtitle: input.artistName,
      artistName: input.artistName,
      styleProfile: input.profile.styleProfileId,
      nativeFallbackClipId: null,
      compositionSpecVersion: '1.0',
    })
  }

  if (dur >= 12) {
    const outroStart = round3(Math.max(openEnd + 1, dur - 4.5))
    slots.push({
      slotId: 'hf-custom-outro',
      kind: 'custom_outro',
      status: 'planned_contract',
      startSec: outroStart,
      endSec: dur,
      trackId: input.titlesTrackId,
      title: input.artistName || input.projectName,
      subtitle: input.projectName,
      artistName: input.artistName,
      styleProfile: input.profile.styleProfileId,
      nativeFallbackClipId: null,
      compositionSpecVersion: '1.0',
    })
  }

  return slots
}

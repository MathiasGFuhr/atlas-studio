import type {
  AiStudioProductionFormat,
  ArtistIdentityProfile,
  VisualBibleDocument,
} from './types'
import type {
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from './visualDependencyEngine'
import { isReferenceNodeUsableInStoryboard } from './visualDependencyEngine'
import type { StoryboardSceneSpec, StoryboardValidationIssue } from './storyboardEngine'

export type CameraHeightKind =
  | 'eye_level'
  | 'slightly_low'
  | 'slightly_high'
  | 'chest_level'
  | 'instrument_level'
  | 'overhead_detail'

export type CameraDistanceKind =
  | 'extreme_close_up'
  | 'close_up'
  | 'medium_close_up'
  | 'medium_shot'
  | 'medium_wide'
  | 'wide_establishing'

export type DepthOfFieldKind =
  | 'shallow_portrait_f1_8'
  | 'cinematic_medium_f2_8'
  | 'balanced_ensemble_f4_0'
  | 'deep_stage_f5_6'

export type StageZone =
  | 'downstage_center'
  | 'downstage_left'
  | 'downstage_right'
  | 'stage_left'
  | 'stage_right'
  | 'upstage_center'
  | 'upstage_left'
  | 'upstage_right'

export interface ShotCinematographyPlan {
  shotType: string
  cameraAngle: string
  cameraHeight: CameraHeightKind
  cameraDistance: CameraDistanceKind
  focalLength: string
  cameraMotion: string
  depthOfField: DepthOfFieldKind
  lighting: string
  primarySubject: string
  spatialPosition: string
}

export interface StageMusicianPlacement {
  memberId: string
  name: string
  role: string
  instrument: string
  zone: StageZone
  /** Músicos da banda mantêm posição fixa ao longo do show/sessão; apenas o cantor caminha naturalmente pelo palco. */
  fixedPosition: true
  orientationNote: string
}

export interface StageSpatialMap {
  enabled: boolean
  format: AiStudioProductionFormat
  masterWideReferenceId: string | null
  singerInitialPosition: StageZone
  singerAllowedMovementZones: StageZone[]
  musicianPositions: StageMusicianPlacement[]
  drumKitPosition: StageZone | null
  microphones: Array<{ label: string; zone: StageZone }>
  stageStructure: string
  lightingRig: string
  permanentEnvironmentElements: string[]
  availablePerspectives: Array<{ refId: string; label: string }>
  continuityDirective: string
}

export type MusicalEditorialTransitionKind =
  | 'hard_cut_on_phrase'
  | 'cut_on_vocal_breath'
  | 'chorus_energy_lift_cut'
  | 'solo_spotlight_cut'
  | 'motivated_broll_cutaway'
  | 'gentle_cross_dissolve_outro'

export interface SceneEditorialDecision {
  sceneId: string
  sceneNumber: number
  transitionIn: MusicalEditorialTransitionKind
  rhythmRole: 'intro' | 'verse' | 'pre_chorus' | 'chorus' | 'instrumental_solo' | 'bridge' | 'broll_breath' | 'outro'
  reason: string
}

function norm(s: string | null | undefined): string {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

export function inferCameraDistance(framing: string): CameraDistanceKind {
  const f = norm(framing)
  if (/\b(extreme close|detalhe extremo|macro|close nos dedos|close nas maos|close no instrumento)\b/.test(f)) {
    return 'extreme_close_up'
  }
  if (/\b(medium close|plano medio fechado|bust|peito|ombros|mcu)\b/.test(f)) {
    return 'medium_close_up'
  }
  if (/\b(close[- ]?up|primeiro plano|close frontal|close lateral|close emocional)\b/.test(f)) {
    return 'close_up'
  }
  if (/\b(plano geral|wide|estabelecimento|long shot|full stage|palco inteiro|aberto amplo)\b/.test(f)) {
    return 'wide_establishing'
  }
  if (/\b(plano conjunto|medium wide|meio conjunto|americano|3\/4 aberto|tres quartos aberto)\b/.test(f)) {
    return 'medium_wide'
  }
  return 'medium_shot'
}

export function inferCameraHeight(angle: string, framing: string): CameraHeightKind {
  const combined = norm(`${angle} ${framing}`)
  if (/\b(zenital|overhead|top[- ]?down|plongee alto|de cima para baixo)\b/.test(combined)) return 'overhead_detail'
  if (/\b(contra[- ]?plongee|low[- ]?angle|levemente de baixo|angulo baixo)\b/.test(combined)) return 'slightly_low'
  if (/\b(plongee|high[- ]?angle|levemente de cima|angulo alto)\b/.test(combined)) return 'slightly_high'
  if (/\b(altura do instrumento|teclas|cordas|pratos|caixa da bateria|brac[oa] da guitarra)\b/.test(combined)) {
    return 'instrument_level'
  }
  if (/\b(peito|chest|cintura)\b/.test(combined)) return 'chest_level'
  return 'eye_level'
}

export function inferDepthOfField(distance: CameraDistanceKind, category: StoryboardSceneSpec['category']): DepthOfFieldKind {
  if (distance === 'extreme_close_up' || distance === 'close_up') return 'shallow_portrait_f1_8'
  if (distance === 'medium_close_up' || (distance === 'medium_shot' && category === 'VOCAL_PERFORMANCE')) {
    return 'cinematic_medium_f2_8'
  }
  if (distance === 'wide_establishing') return 'deep_stage_f5_6'
  return 'balanced_ensemble_f4_0'
}

/**
 * Consolida o plano profissional de câmera de uma cena (Seção 2 — Diretor de Fotografia),
 * garantindo presença explícita de tipo de plano, ângulo, altura, distância, distância focal,
 * movimento, profundidade de campo, iluminação, personagem principal e posição espacial.
 */
export function normalizeShotCinematographyPlan(scene: StoryboardSceneSpec): ShotCinematographyPlan {
  const cameraDistance = inferCameraDistance(scene.framing)
  const cameraHeight = inferCameraHeight(scene.cameraAngle, scene.framing)
  const depthOfField = inferDepthOfField(cameraDistance, scene.category)
  const primarySubject =
    scene.participants[0]?.trim() ||
    (scene.category === 'VOCAL_PERFORMANCE'
      ? 'Cantor principal'
      : scene.category === 'INSTRUMENTAL_PERFORMANCE'
        ? scene.instruments[0] || 'Músico em destaque'
        : 'Elemento narrativo / atmosfera')

  return {
    shotType: scene.framing.trim() || 'Plano médio fechado',
    cameraAngle: scene.cameraAngle.trim() || 'Frontal leve 3/4',
    cameraHeight,
    cameraDistance,
    focalLength: scene.focalLength.trim() || (cameraDistance === 'wide_establishing' ? '28mm' : '50mm'),
    cameraMotion: scene.cameraMotion.trim() || 'Estática com micro-movimento orgânico',
    depthOfField,
    lighting: scene.lighting.trim() || 'Iluminação principal coerente com a Bíblia Visual',
    primarySubject,
    spatialPosition: scene.spatialPosition.trim() || 'Centro do palco / eixo principal',
  }
}

function assignZoneForInstrument(instrumentRaw: string, index: number): StageZone {
  const inst = norm(instrumentRaw)
  if (/\b(bateria|drum|percuss)\b/.test(inst)) return 'upstage_center'
  if (/\b(baixo|bass)\b/.test(inst)) return 'upstage_left'
  if (/\b(teclado|piano|synth|orgao|keyboard)\b/.test(inst)) return 'upstage_right'
  if (/\b(violao|acoustic guitar|violino|cello|cordas)\b/.test(inst)) return 'stage_left'
  if (/\b(guitarra|electric guitar)\b/.test(inst)) return 'stage_right'
  const fallbacks: StageZone[] = ['stage_left', 'stage_right', 'upstage_left', 'upstage_right']
  return fallbacks[index % fallbacks.length]!
}

/**
 * Constrói o mapa espacial canônico do palco/cenário (Seção 3 — Continuidade Espacial),
 * registrando posição inicial do cantor, posições fixas dos músicos e instrumentos,
 * bateria, microfones, estrutura, iluminação, elementos permanentes e perspectivas disponíveis.
 */
function inferStageZoneFromVisualBiblePosition(
  pos: { xFromAudienceLeftToRight?: string; yFromStageLipToBack?: string } | undefined,
  fallbackZone: StageZone,
): StageZone {
  if (!pos) return fallbackZone
  const rawX = String(pos.xFromAudienceLeftToRight ?? '').replace(',', '.')
  const rawY = String(pos.yFromStageLipToBack ?? '').replace(',', '.')
  const xMatch = rawX.match(/-?\d+(?:\.\d+)?/)
  const yMatch = rawY.match(/-?\d+(?:\.\d+)?/)
  const x = xMatch ? Number(xMatch[0]) : NaN
  const y = yMatch ? Number(yMatch[0]) : NaN
  if (!Number.isFinite(x)) return fallbackZone
  if (Math.abs(x) <= 1.2) {
    return Number.isFinite(y) && y < 3.5 ? 'downstage_center' : 'upstage_center'
  }
  const isUpstage = Number.isFinite(y) && y >= 4.8
  if (x < 0) return isUpstage ? 'upstage_left' : 'stage_left'
  return isUpstage ? 'upstage_right' : 'stage_right'
}

export function buildStageSpatialMap(input: {
  format: AiStudioProductionFormat
  artistProfile?: ArtistIdentityProfile | null
  visualBible?: VisualBibleDocument | null
  graph?: VisualDependencyGraphState | null
}): StageSpatialMap {
  const stageRelevant =
    input.format === 'live_show' ||
    input.format === 'studio' ||
    input.format === 'acoustic' ||
    input.format === 'hybrid' ||
    (input.artistProfile?.bandMembers?.length ?? 0) > 0

  const p06StageMap = input.visualBible?.p06Dossier?.stageSpatialMap ?? null
  const p06Contracts = input.visualBible?.p06Dossier?.musicianContracts ?? []
  const drumBacklineText = p06StageMap?.drumKitAndBacklinePosition ?? ''
  const noElevatedDrumRiser = /sem\s+(?:pratic[aá]vel|estrado)\s+elevado|no\s+elevated\s+drum\s+riser|tapete\s+.*plano/i.test(
    `${drumBacklineText} ${input.visualBible?.stagePositionsRule ?? ''} ${(input.visualBible?.continuityRules ?? []).join(' ')}`,
  )

  const bandMembers = input.artistProfile?.bandMembers ?? []
  const musicianPositions: StageMusicianPlacement[] = bandMembers.map((m, idx) => {
    const instrument = m.officialInstrument || m.instrument || m.musicalRole || 'Instrumento da banda'
    const fallbackZone = assignZoneForInstrument(instrument, idx)
    const vbPos = p06StageMap?.musicianPositions?.find(
      (p) => norm(p.subjectName) === norm(m.name) || norm(p.subjectName).includes(norm(m.name).split(' ')[0] ?? ''),
    )
    const vbContract = p06Contracts.find(
      (c) => c.memberId === m.id || norm(c.name) === norm(m.name),
    )
    const zone = inferStageZoneFromVisualBiblePosition(vbPos, fallbackZone)
    const vbOrientation =
      vbContract?.stagePositionSummary?.trim() ||
      (vbPos
        ? `Posição aprovada na Bíblia Visual (x=${vbPos.xFromAudienceLeftToRight}, y=${vbPos.yFromStageLipToBack}): ${vbPos.relativeDistances}`
        : null)
    return {
      memberId: m.id,
      name: m.name,
      role: m.musicalRole || m.instrument || 'Músico',
      instrument,
      zone,
      fixedPosition: true,
      orientationNote:
        vbOrientation ||
        (zone.includes('left')
          ? 'Posicionado à esquerda do palco (lado esquerdo da câmera no plano frontal mestre); jamais espelhar para a direita.'
          : zone.includes('right')
            ? 'Posicionado à direita do palco (lado direito da câmera no plano frontal mestre); jamais espelhar para a esquerda.'
            : noElevatedDrumRiser
              ? 'Posicionado no plano de fundo central sobre tapete plano no piso do palco (sem praticável elevado), sempre atrás do eixo do cantor.'
              : 'Posicionado no plano de fundo central (upstage center), sempre atrás do eixo do cantor.'),
    }
  })

  const drumPlacement = musicianPositions.find((m) => /\b(bateria|drum)\b/.test(norm(`${m.instrument} ${m.role}`)))
  const drumKitPosition: StageZone | null = drumPlacement
    ? drumPlacement.zone
    : /\b(bateria|drum)\b/.test(norm(`${input.visualBible?.instrumentsAndLineupNote ?? ''} ${input.visualBible?.stagePositionsRule ?? ''}`))
      ? 'upstage_center'
      : null

  const microphones: Array<{ label: string; zone: StageZone }> = [
    {
      label:
        input.visualBible?.microphoneSpec?.trim() ||
        input.artistProfile?.referenceMicrophones?.[0]?.name ||
        'Microfone vocal principal',
      zone: 'downstage_center',
    },
    ...musicianPositions
      .filter((m) => /\b(backing|vocal|coro|bateria|drum)\b/.test(norm(`${m.role} ${m.instrument}`)))
      .map((m) => ({ label: `Captação/microfone ${m.name}`, zone: m.zone })),
  ]

  const nodes = input.graph ? Object.values(input.graph.nodes) : []
  const usableNodes = nodes.filter((n: VisualReferenceDependencyNode) => isReferenceNodeUsableInStoryboard(n))
  const effectiveNodes = usableNodes.length > 0 ? usableNodes : nodes
  const masterWideNode =
    effectiveNodes.find((n) => n.roleCategory === 'stage_wide_shot' || /plano[-_]?geral|stage[-_]?master|palco[-_]?completo/i.test(n.refId)) ??
    effectiveNodes.find((n) => n.roleCategory === 'scenario_primary') ??
    null
  const availablePerspectives = effectiveNodes
    .filter(
      (n) =>
        n.roleCategory === 'scenario_primary' ||
        n.roleCategory === 'scenario_perspective' ||
        n.roleCategory === 'stage_wide_shot',
    )
    .map((n) => ({ refId: n.refId, label: n.label }))

  const permanentEnvironmentElements = [
    ...(input.visualBible?.materialsAndPalette ?? []).slice(0, 4),
    ...(input.visualBible?.continuityRules ?? []).slice(0, 4),
  ].filter(Boolean)

  const stageStructure =
    input.visualBible?.geographyAndFloorPlan?.trim() ||
    'Palco/cenário principal ancorado no plano geral mestre sem reorganização arbitrária entre cortes.'
  const lightingRig =
    input.visualBible?.lightingDirection?.trim() ||
    'Iluminação coerente com o plano geral mestre e temperatura de cor constante por bloco musical.'

  const bandSummary =
    musicianPositions.length > 0
      ? musicianPositions
          .map((m) => `${m.name} (${m.instrument}) → ${m.zone} [fixo: ${m.orientationNote}]`)
          .join('; ')
      : 'Formação solo sem músicos fixos adicionais.'

  const continuityDirective = [
    'MAPA ESPACIAL DO CENÁRIO (CONTINUIDADE OBRIGATÓRIA):',
    `- Referência espacial mestre: ${masterWideNode ? `${masterWideNode.refId} (${masterWideNode.label})` : 'Plano geral mestre do cenário'}.`,
    `- Cantor principal: ${p06StageMap?.singerAllowedMovementZone ? `inicia em (${p06StageMap.singerInitialPosition.xFromAudienceLeftToRight}, ${p06StageMap.singerInitialPosition.yFromStageLipToBack}); zona livre: ${p06StageMap.singerAllowedMovementZone}` : 'inicia em downstage_center (pode caminhar naturalmente entre downstage_center, downstage_left e downstage_right)'}.`,
    `- Posição fixa da banda (NUNCA inverter esquerda/direita nem trocar instrumentos ao mudar a câmera): ${bandSummary}`,
    ...(drumKitPosition
      ? [
          `- Bateria: fixa em ${drumKitPosition}${noElevatedDrumRiser ? ' diretamente sobre tapete plano escuro no piso do palco (SEM praticável elevado)' : ''}.${drumBacklineText ? ` Backline: ${drumBacklineText}` : ''}`,
        ]
      : []),
    `- Microfones: ${microphones.map((m) => `${m.label} (${m.zone})`).join('; ')}.`,
    `- Estrutura do palco/ambiente: ${stageStructure}`,
    `- Iluminação: ${lightingRig}`,
    `- Regra anti-espelhamento: nunca espelhar a geometria do palco, tatuagens do artista, lado do braço dos instrumentos ou posição lateral dos músicos.`,
  ].join('\n')

  return {
    enabled: stageRelevant,
    format: input.format,
    masterWideReferenceId: masterWideNode?.refId ?? null,
    singerInitialPosition: 'downstage_center',
    singerAllowedMovementZones: ['downstage_center', 'downstage_left', 'downstage_right'],
    musicianPositions,
    drumKitPosition,
    microphones,
    stageStructure,
    lightingRig,
    permanentEnvironmentElements,
    availablePerspectives,
    continuityDirective,
  }
}

/**
 * Verifica compatibilidade física entre o enquadramento inicial e o movimento de câmera proposto,
 * além de repetições consecutivas, ritmo mecânico e continuidade espacial da banda (Seções 2, 3 e 4).
 */
export function auditCinematographyAndContinuity(input: {
  scenes: StoryboardSceneSpec[]
  spatialMap?: StageSpatialMap | null
}): {
  issues: StoryboardValidationIssue[]
  shots: ShotCinematographyPlan[]
  consecutiveFramingRepeats: number
  mechanicalCadenceDetected: boolean
} {
  const issues: StoryboardValidationIssue[] = []
  const sorted = [...input.scenes].sort((a, b) => a.editStartSec - b.editStartSec)
  const shots = sorted.map((s) => normalizeShotCinematographyPlan(s))

  let consecutiveFramingRepeats = 0

  for (let i = 0; i < sorted.length; i += 1) {
    const s = sorted[i]!
    const plan = shots[i]!
    const motionNorm = norm(`${s.cameraMotion} ${s.ltxPrompt} ${s.veoPrompt}`)
    const transitionNorm = norm(s.editorialTransitionNote ?? '')

    // 1. Movimento de câmera incompatível com o frame inicial ou fisicamente incoerente
    if (
      (plan.cameraDistance === 'close_up' || plan.cameraDistance === 'extreme_close_up') &&
      /\b(360\s*(degree|graus|orbit)|drone\s*pull|crane\s*sweep|whip\s*pan|teletransporte|instant\s*zoom\s*out|fast\s*orbit)\b/.test(
        motionNorm,
      )
    ) {
      issues.push({
        sceneNumber: s.sceneNumber,
        sceneId: s.sceneId,
        severity: 'error',
        code: 'INCOMPATIBLE_CAMERA_MOTION',
        message: `Cena ${s.sceneId}: movimento de câmera ("${s.cameraMotion}") incompatível com o enquadramento inicial fechado (${plan.shotType}).`,
      })
    }

    // 2. Lipsync prejudicado por enquadramento excessivamente distante
    if (s.requiresLipSync && plan.cameraDistance === 'wide_establishing') {
      issues.push({
        sceneNumber: s.sceneNumber,
        sceneId: s.sceneId,
        severity: 'error',
        code: 'LIPSYNC_FRAMING_TOO_DISTANT',
        message: `Cena ${s.sceneId}: plano aberto/geral ("${s.framing}") prejudica a leitura facial e o lipsync; aproximar para close ou plano médio fechado.`,
      })
    }

    // 3. Repetição consecutiva de mesmo plano + mesmo ângulo + mesma categoria
    if (i > 0) {
      const prev = sorted[i - 1]!
      const prevPlan = shots[i - 1]!
      const sameCategory = prev.category === s.category
      const sameDistance = prevPlan.cameraDistance === plan.cameraDistance
      const sameAngle = norm(prevPlan.cameraAngle) === norm(plan.cameraAngle) && norm(plan.cameraAngle).length > 0
      if (sameCategory && sameDistance && sameAngle) {
        consecutiveFramingRepeats += 1
        issues.push({
          sceneNumber: s.sceneNumber,
          sceneId: s.sceneId,
          severity: 'warning',
          code: 'CONSECUTIVE_FRAMING_REPETITION',
          message: `Cena ${s.sceneId} repete exatamente a escala (${plan.cameraDistance}) e ângulo (${plan.cameraAngle}) da cena anterior ${prev.sceneId}. Variar ângulo ou escala.`,
        })
      }
    }

    // 4. Transições exageradas / artificiais
    if (/\b(glitch\s*transition|spin\s*whip|strobe\s*flash|kaleidoscope|zoom\s*explosion|star\s*wipe)\b/.test(transitionNorm)) {
      issues.push({
        sceneNumber: s.sceneNumber,
        sceneId: s.sceneId,
        severity: 'warning',
        code: 'EXAGGERATED_TRANSITION_EFFECT',
        message: `Cena ${s.sceneId}: transição exagerada detectada ("${s.editorialTransitionNote}"). Preferir corte seco musical ou transição orgânica discreta.`,
      })
    }

    // 5. Continuidade espacial da banda contra o mapa espacial
    if (input.spatialMap?.enabled && input.spatialMap.musicianPositions.length > 0) {
      const sceneSpatial = norm(`${s.spatialPosition} ${s.flowPrompt} ${s.ltxPrompt}`)
      for (const musician of input.spatialMap.musicianPositions) {
        const mName = norm(musician.name)
        if (!mName || !sceneSpatial.includes(mName)) continue
        const isFixedLeft = musician.zone.includes('left')
        const isFixedRight = musician.zone.includes('right')
        if (isFixedLeft && /\b(stage right|direita do palco|lado direito)\b/.test(sceneSpatial) && !/\b(esquerda|left)\b/.test(sceneSpatial)) {
          issues.push({
            sceneNumber: s.sceneNumber,
            sceneId: s.sceneId,
            severity: 'warning',
            code: 'SPATIAL_BAND_INVERSION',
            message: `Cena ${s.sceneId}: possível inversão espacial de ${musician.name} (fixo em ${musician.zone}, mas descrito à direita).`,
          })
        }
        if (isFixedRight && /\b(stage left|esquerda do palco|lado esquerdo)\b/.test(sceneSpatial) && !/\b(direita|right)\b/.test(sceneSpatial)) {
          issues.push({
            sceneNumber: s.sceneNumber,
            sceneId: s.sceneId,
            severity: 'warning',
            code: 'SPATIAL_BAND_INVERSION',
            message: `Cena ${s.sceneId}: possível inversão espacial de ${musician.name} (fixo em ${musician.zone}, mas descrito à esquerda).`,
          })
        }
      }
      if (/\b(mirrored|espelhado|flipped horizontally)\b/.test(sceneSpatial) && !/\b(never|nunca|not|sem|no)\s+(mirrored|espelhado|flipped)\b/.test(sceneSpatial)) {
        issues.push({
          sceneNumber: s.sceneNumber,
          sceneId: s.sceneId,
          severity: 'warning',
          code: 'SPATIAL_MIRRORING_RISK',
          message: `Cena ${s.sceneId}: texto sugere espelhamento de cena; manter geometria espacial fiel ao plano geral mestre.`,
        })
      }
    }
  }

  // 6. Detecção de cadência mecânica de corte (5+ cenas seguidas com duração quase idêntica ±0.15s)
  let mechanicalCadenceDetected = false
  if (sorted.length >= 6) {
    let runLen = 1
    for (let i = 1; i < sorted.length; i += 1) {
      const prevDur = sorted[i - 1]!.editDurationSec
      const curDur = sorted[i]!.editDurationSec
      if (Math.abs(curDur - prevDur) <= 0.15) {
        runLen += 1
        if (runLen >= 5) {
          mechanicalCadenceDetected = true
          issues.push({
            sceneNumber: sorted[i]!.sceneNumber,
            sceneId: sorted[i]!.sceneId,
            severity: 'warning',
            code: 'MECHANICAL_FIXED_CUT_CADENCE',
            message: `Detectada sequência de ${runLen} cenas consecutivas com duração quase idêntica (~${curDur.toFixed(1)}s). Ajustar cortes pela fraseologia e dinâmica musical.`,
          })
          break
        }
      } else {
        runLen = 1
      }
    }
  }

  return {
    issues,
    shots,
    consecutiveFramingRepeats,
    mechanicalCadenceDetected,
  }
}

/**
 * Planeja decisões editoriais musicais por cena (Seção 4 — Editor Musical Inteligente) com base na seção,
 * intensidade emocional, categoria e duração, sem impor cortes mecânicos nem transições exageradas.
 */
export function planMusicalEditorialDecisions(scenes: StoryboardSceneSpec[]): SceneEditorialDecision[] {
  const sorted = [...scenes].sort((a, b) => a.editStartSec - b.editStartSec)
  return sorted.map((s, idx) => {
    const sec = norm(s.musicalSection)
    const isLast = idx === sorted.length - 1
    const isFirst = idx === 0

    if (isFirst && (sec.includes('intro') || !s.requiresLipSync)) {
      return {
        sceneId: s.sceneId,
        sceneNumber: s.sceneNumber,
        transitionIn: 'hard_cut_on_phrase',
        rhythmRole: 'intro',
        reason: 'Abertura limpa no início do áudio master estabelecendo o universo visual.',
      }
    }
    if (isLast) {
      return {
        sceneId: s.sceneId,
        sceneNumber: s.sceneNumber,
        transitionIn: 'gentle_cross_dissolve_outro',
        rhythmRole: 'outro',
        reason: 'Finalização orgânica acompanhando o decaimento natural da música sem corte abrupto.',
      }
    }
    if (s.category === 'INSTRUMENTAL_PERFORMANCE' || sec.includes('solo')) {
      return {
        sceneId: s.sceneId,
        sceneNumber: s.sceneNumber,
        transitionIn: 'solo_spotlight_cut',
        rhythmRole: 'instrumental_solo',
        reason: 'Corte motivado destacando execução instrumental / solo no ataque do compasso.',
      }
    }
    if (s.category === 'NARRATIVE_BROLL') {
      return {
        sceneId: s.sceneId,
        sceneNumber: s.sceneNumber,
        transitionIn: 'motivated_broll_cutaway',
        rhythmRole: 'broll_breath',
        reason: 'Entrada de B-roll motivada por respiro musical/narrativo mantendo o áudio master contínuo.',
      }
    }
    if (s.emotionalIntensity === 'peak' || sec.includes('refrao') || sec.includes('chorus')) {
      return {
        sceneId: s.sceneId,
        sceneNumber: s.sceneNumber,
        transitionIn: 'chorus_energy_lift_cut',
        rhythmRole: 'chorus',
        reason: 'Corte seco de elevação emocional sincronizado à entrada/clímax do refrão.',
      }
    }
    if (sec.includes('ponte') || sec.includes('bridge')) {
      return {
        sceneId: s.sceneId,
        sceneNumber: s.sceneNumber,
        transitionIn: 'cut_on_vocal_breath',
        rhythmRole: 'bridge',
        reason: 'Mudança de enquadramento na respiração que abre a ponte musical.',
      }
    }
    return {
      sceneId: s.sceneId,
      sceneNumber: s.sceneNumber,
      transitionIn: s.emotionalIntensity === 'building' ? 'hard_cut_on_phrase' : 'cut_on_vocal_breath',
      rhythmRole: s.emotionalIntensity === 'building' ? 'pre_chorus' : 'verse',
      reason: 'Corte limpo alinhado à fronteira natural da frase vocal.',
    }
  })
}

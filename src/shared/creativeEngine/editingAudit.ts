/**
 * Fase 1 — Auditoria Executável da Edição Atual do Atlas Studio.
 *
 * Mede objetivamente por que os videoclipes produzidos pelo sistema atual
 * apresentam padrões estruturais, cromáticos, tipográficos e rítmicos repetitivos,
 * operando sobre timelines reais (`EditorTimeline`) e prompts reais do Diretor IA.
 */

import { clipDuration, isEffectClip, isMotionTextClip, isTextClip, mediaTimelineDuration } from '../editor/timelineOps'
import { extractEditorialBoundarySignature } from './editorialOriginality'
import type { EditorClip, EditorTimeline } from '../editor/types'
import type {
  CrossProductionRepetitionMetrics,
  EditingCurrentStateAuditReport,
  EditingRepetitionFinding,
  PromptBiasAuditReport,
  TimelineStructuralSignature,
} from './types'

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function uniqueSorted(values: Iterable<string>): string[] {
  return Array.from(new Set(Array.from(values).filter(Boolean))).sort()
}

function jaccardSimilarity(a: readonly string[], b: readonly string[]): number {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size === 0 && setB.size === 0) return 0
  let intersection = 0
  for (const item of setA) {
    if (setB.has(item)) intersection += 1
  }
  const union = setA.size + setB.size - intersection
  return union > 0 ? intersection / union : 0
}

function classifyVisualClipKind(clip: EditorClip, trackName: string): 'broll' | 'vocal' {
  if (clip.aiSlot?.sceneKind === 'broll') return 'broll'
  if (clip.aiSlot?.sceneKind === 'vocal' || clip.aiSlot?.sceneKind === 'instrumental') return 'vocal'
  if (/b-?roll|overlay|encena|stock/i.test(trackName)) return 'broll'
  return 'vocal'
}

/**
 * Extrai a assinatura estrutural, rítmica, cromática e tipográfica de uma timeline real.
 */
export function extractTimelineStructuralSignature(input: {
  projectId: string
  projectName: string
  timeline: EditorTimeline
}): TimelineStructuralSignature {
  const { timeline } = input
  const trackById = new Map(timeline.tracks.map((t) => [t.id, t]))
  const durationSec = round3(mediaTimelineDuration(timeline))

  const visualClips = timeline.clips
    .filter((c) => c.role === 'media' && trackById.get(c.trackId)?.kind === 'video')
    .sort((a, b) => a.start - b.start)

  let vocalClipCount = 0
  let brollClipCount = 0
  const shotDurations: number[] = []
  const clipEffectIds: string[] = []
  const transitionIds: string[] = []
  const animationIds: string[] = []
  let punchInSplitCount = 0
  let hasCustomCompositions = false
  let hasStockMedia = false
  let hasParametricColorGrade = false

  for (const clip of visualClips) {
    const trName = trackById.get(clip.trackId)?.name ?? ''
    if (classifyVisualClipKind(clip, trName) === 'broll') brollClipCount += 1
    else vocalClipCount += 1

    shotDurations.push(clipDuration(clip))
    for (const eff of clip.effects ?? []) clipEffectIds.push(eff.id)
    if (clip.transitionOut?.id) transitionIds.push(clip.transitionOut.id)
    if (clip.animation?.inId) animationIds.push(clip.animation.inId)
    if (clip.animation?.outId) animationIds.push(clip.animation.outId)
    if (clip.animation?.comboId) animationIds.push(clip.animation.comboId)
    if (clip.scale >= 1.09 && clip.scale <= 1.25 && clip.inPoint > 0.5) {
      punchInSplitCount += 1
    }
    if (clip.assetId.includes('codelab') || clip.assetId.includes('hyperframes')) {
      hasCustomCompositions = true
    }
    if (clip.assetId.includes('stock') || /stock/i.test(trName)) {
      hasStockMedia = true
    }
    if (clip.colorGrade && Object.keys(clip.colorGrade).length > 0) {
      hasParametricColorGrade = true
    }
  }

  const globalEffectIds: string[] = []
  const spanEffectIds: string[] = []
  for (const clip of timeline.clips) {
    if (!isEffectClip(clip) || !clip.effectId) continue
    const dur = clipDuration(clip)
    const isGlobal = durationSec > 0 && clip.start <= 0.25 && dur >= durationSec * 0.85
    if (isGlobal) globalEffectIds.push(clip.effectId)
    else spanEffectIds.push(clip.effectId)
  }

  const titleClips = timeline.clips
    .filter((c) => {
      if (!isTextClip(c)) return false
      const trName = trackById.get(c.trackId)?.name ?? ''
      return !/legenda|caption/i.test(trName)
    })
    .sort((a, b) => a.start - b.start)

  const titleTemplateIds = titleClips
    .map((c) => c.text?.templateId ?? '')
    .filter(Boolean)

  if ((timeline.hyperFramesSlots ?? []).some((s) => s.status === 'rendered_overlay')) {
    hasCustomCompositions = true
  }

  const firstVisual = visualClips[0] ?? null
  const lastVisual = visualClips[visualClips.length - 1] ?? null
  const openingTitle = titleClips.find((c) => c.start <= 2.5) ?? null
  const endingTitle =
    durationSec > 6 ? titleClips.find((c) => c.start >= Math.max(4, durationSec - 8)) ?? null : null

  const openingParts = [
    firstVisual && firstVisual.fadeIn > 0.15 ? 'fade_from_black' : 'hard_open',
    openingTitle
      ? isMotionTextClip(openingTitle)
        ? `motion:${openingTitle.text?.templateId ?? 'unknown'}`
        : `text:${openingTitle.text?.templateId ?? 'unknown'}`
      : 'no_opening_title',
    firstVisual ? classifyVisualClipKind(firstVisual, trackById.get(firstVisual.trackId)?.name ?? '') : 'empty',
  ]
  const endingParts = [
    lastVisual && lastVisual.fadeOut > 0.3 ? 'fade_to_black' : 'hard_end',
    endingTitle
      ? isMotionTextClip(endingTitle)
        ? `motion:${endingTitle.text?.templateId ?? 'unknown'}`
        : `text:${endingTitle.text?.templateId ?? 'unknown'}`
      : 'no_ending_title',
  ]

  const meanShot =
    shotDurations.length > 0
      ? shotDurations.reduce((acc, d) => acc + d, 0) / shotDurations.length
      : 0
  const variance =
    shotDurations.length > 1
      ? shotDurations.reduce((acc, d) => acc + (d - meanShot) ** 2, 0) / shotDurations.length
      : 0

  return {
    projectId: input.projectId,
    projectName: input.projectName,
    durationSec,
    visualClipCount: visualClips.length,
    vocalClipCount,
    brollClipCount,
    brollRatio: visualClips.length > 0 ? round3(brollClipCount / visualClips.length) : 0,
    meanShotDurationSec: round3(meanShot),
    shotDurationStdDevSec: round3(Math.sqrt(variance)),
    globalEffectIds: uniqueSorted(globalEffectIds),
    spanEffectIds: uniqueSorted(spanEffectIds),
    clipEffectIds: uniqueSorted(clipEffectIds),
    transitionIds: uniqueSorted(transitionIds),
    animationIds: uniqueSorted(animationIds),
    titleTemplateIds: uniqueSorted(titleTemplateIds),
    editorialBoundaries: extractEditorialBoundarySignature(timeline, durationSec),
    openingPattern: openingParts.join('|'),
    endingPattern: endingParts.join('|'),
    punchInSplitCount,
    hasCustomCompositions,
    hasStockMedia,
    hasParametricColorGrade,
  }
}

/**
 * Compara múltiplas timelines reais para quantificar repetição estrutural entre produções.
 */
export function analyzeCrossProductionRepetition(
  signatures: readonly TimelineStructuralSignature[],
): CrossProductionRepetitionMetrics {
  if (signatures.length < 2) {
    return {
      comparedCount: signatures.length,
      meanEffectOverlap: 0,
      meanTransitionOverlap: 0,
      meanTitleTemplateOverlap: 0,
      identicalOpeningRate: 0,
      identicalEndingRate: 0,
      pacingSpreadSec: 0,
      structuralRepetitionScore: 0,
      diversityIndex: 100,
      repeatedPatterns: [],
    }
  }

  let pairCount = 0
  let sumEffectOverlap = 0
  let sumTransOverlap = 0
  let sumTitleOverlap = 0
  let identicalOpenings = 0
  let identicalEndings = 0

  for (let i = 0; i < signatures.length; i += 1) {
    for (let j = i + 1; j < signatures.length; j += 1) {
      const a = signatures[i]!
      const b = signatures[j]!
      pairCount += 1

      const aEffects = uniqueSorted([...a.globalEffectIds, ...a.spanEffectIds, ...a.clipEffectIds])
      const bEffects = uniqueSorted([...b.globalEffectIds, ...b.spanEffectIds, ...b.clipEffectIds])
      sumEffectOverlap += jaccardSimilarity(aEffects, bEffects)
      sumTransOverlap += jaccardSimilarity(a.transitionIds, b.transitionIds)
      sumTitleOverlap += jaccardSimilarity(a.titleTemplateIds, b.titleTemplateIds)
      if (a.openingPattern === b.openingPattern) identicalOpenings += 1
      if (a.endingPattern === b.endingPattern) identicalEndings += 1
    }
  }

  const meanEffectOverlap = round3(sumEffectOverlap / pairCount)
  const meanTransitionOverlap = round3(sumTransOverlap / pairCount)
  const meanTitleTemplateOverlap = round3(sumTitleOverlap / pairCount)
  const identicalOpeningRate = round3(identicalOpenings / pairCount)
  const identicalEndingRate = round3(identicalEndings / pairCount)

  const means = signatures.map((s) => s.meanShotDurationSec)
  const pacingSpreadSec = round3(Math.max(...means) - Math.min(...means))
  const pacingUniformityPenalty = pacingSpreadSec < 0.75 ? 1 : pacingSpreadSec < 1.5 ? 0.5 : 0

  const repetition01 = Math.min(
    1,
    meanEffectOverlap * 0.28 +
      meanTransitionOverlap * 0.22 +
      meanTitleTemplateOverlap * 0.18 +
      identicalOpeningRate * 0.14 +
      identicalEndingRate * 0.1 +
      pacingUniformityPenalty * 0.08,
  )

  const structuralRepetitionScore = Math.round(repetition01 * 100)
  const diversityIndex = Math.max(0, 100 - structuralRepetitionScore)

  const repeatedPatterns: string[] = []
  if (meanEffectOverlap >= 0.55) {
    repeatedPatterns.push(`Sobreposição elevada de efeitos entre músicas (${Math.round(meanEffectOverlap * 100)}%).`)
  }
  if (meanTransitionOverlap >= 0.5) {
    repeatedPatterns.push(`Vocabulário repetitivo de transições (${Math.round(meanTransitionOverlap * 100)}%).`)
  }
  if (meanTitleTemplateOverlap >= 0.55) {
    repeatedPatterns.push(`Reutilização dos mesmos templates tipográficos (${Math.round(meanTitleTemplateOverlap * 100)}%).`)
  }
  if (identicalOpeningRate >= 0.5) {
    repeatedPatterns.push(`Estrutura de abertura idêntica em ${Math.round(identicalOpeningRate * 100)}% dos pares comparados.`)
  }
  if (identicalEndingRate >= 0.5) {
    repeatedPatterns.push(`Estrutura de encerramento idêntica em ${Math.round(identicalEndingRate * 100)}% dos pares comparados.`)
  }
  if (pacingSpreadSec < 0.75) {
    repeatedPatterns.push(`Ritmo de corte quase invariável entre estilos distintos (variação média de apenas ${pacingSpreadSec}s).`)
  }

  return {
    comparedCount: signatures.length,
    meanEffectOverlap,
    meanTransitionOverlap,
    meanTitleTemplateOverlap,
    identicalOpeningRate,
    identicalEndingRate,
    pacingSpreadSec,
    structuralRepetitionScore,
    diversityIndex,
    repeatedPatterns,
  }
}

/**
 * Audita um prompt real enviado ao Diretor IA de edição para identificar vieses
 * prescritivos e ausência de contexto visual/musical/histórico/ferramental.
 */
export function auditEditingDirectorPromptBias(promptText: string): PromptBiasAuditReport {
  const lower = promptText.toLowerCase()
  const hasMandatoryOpFloor =
    /proibido entregar edi[cç][aã]o t[ií]mida|construa um plano completo.*\d+\s+a\s+\d+\s+opera[cç][oõ]es/i.test(
      promptText,
    )
  const hasHardcodedPillarRecipe =
    /pilar 1/i.test(promptText) && /pilar 2/i.test(promptText) && /pilar 5/i.test(promptText)
  const hasHardcodedExampleEffectIds =
    /"effectid":\s*"teal-orange"/i.test(promptText) && /"effectid":\s*"godray"/i.test(promptText)
  const hasNarrowTemplateSlicing = /atlasmotion.*abertura:\s*[a-z0-9_,-]+/i.test(promptText)
  const hasVisualMediaInspectionContext =
    /media_intelligence|signalstats|contact_sheet|luminance|blur_score|visual_inspection/i.test(lower)
  const hasArtistCinematicMemoryContext =
    /cinematic_memory|artist_history_patterns|avoid_repeating_patterns|historico_timelines/i.test(lower)
  const hasToolDiscoveryContext =
    /creative_toolkit|available_capabilities|creative_code_lab|stock_footage_engine|flow_expansion/i.test(lower)

  const hardcodedEffectCandidates = [
    'vignette-soft',
    'golden-hour',
    'godray',
    'bits-particles',
    'white-flash',
    'camera-shake',
    'teal-orange',
    'anamorphic',
  ]
  const detectedHardcodedEffects = hardcodedEffectCandidates.filter((id) => lower.includes(id))

  const hardcodedTransCandidates = [
    'film-dissolve',
    'whip-pan',
    'cross-zoom',
    'flash-fade',
    'film-burn',
    'bloom-dissolve',
  ]
  const detectedHardcodedTransitions = hardcodedTransCandidates.filter((id) => lower.includes(id))

  let biasScore = 0
  if (hasMandatoryOpFloor) biasScore += 22
  if (hasHardcodedPillarRecipe) biasScore += 22
  if (hasHardcodedExampleEffectIds) biasScore += 12
  if (hasNarrowTemplateSlicing) biasScore += 10
  if (!hasVisualMediaInspectionContext) biasScore += 14
  if (!hasArtistCinematicMemoryContext) biasScore += 10
  if (!hasToolDiscoveryContext) biasScore += 10

  const notes: string[] = []
  if (hasMandatoryOpFloor) {
    notes.push('Prompt proíbe contenção editorial e força piso fixo de operações mesmo em músicas intimistas.')
  }
  if (hasHardcodedPillarRecipe) {
    notes.push('Receita fixa de 5 Pilares induz todos os provedores (Claude/Codex/Antigravity) à mesma macro-estrutura.')
  }
  if (!hasVisualMediaInspectionContext) {
    notes.push('Agente edita às cegas: não recebe métricas visuais reais, contact sheets nem análise de continuidade dos clipes.')
  }
  if (!hasArtistCinematicMemoryContext) {
    notes.push('Ausência de memória cinematográfica de timelines anteriores do artista impede detecção de repetição.')
  }
  if (!hasToolDiscoveryContext) {
    notes.push('Agente preso a 14 operações JSON fechadas sem descoberta dinâmica de ferramentas, stock, Flow ou Code Lab.')
  }

  return {
    hasMandatoryOpFloor,
    hasHardcodedPillarRecipe,
    hasHardcodedExampleEffectIds,
    hasNarrowTemplateSlicing,
    hasVisualMediaInspectionContext,
    hasArtistCinematicMemoryContext,
    hasToolDiscoveryContext,
    detectedHardcodedEffects,
    detectedHardcodedTransitions,
    biasScore: Math.min(100, biasScore),
    notes,
  }
}

/**
 * Gera o relatório completo da Fase 1 unindo métricas empíricas das timelines,
 * auditoria de prompt e catálogo das causas raízes identificadas no código real.
 */
export function runCurrentEditingStateAudit(input: {
  productions: Array<{ projectId: string; projectName: string; timeline: EditorTimeline }>
  sampleDirectorPrompt: string
}): EditingCurrentStateAuditReport {
  const signatures = input.productions.map((p) => extractTimelineStructuralSignature(p))
  const crossProduction = analyzeCrossProductionRepetition(signatures)
  const promptAudit = auditEditingDirectorPromptBias(input.sampleDirectorPrompt)

  const findings: EditingRepetitionFinding[] = []

  if (promptAudit.hasHardcodedPillarRecipe || promptAudit.hasMandatoryOpFloor) {
    findings.push({
      causeId: 'restrictive_prompts',
      severity: 'critical',
      title: 'Prompts prescritivos impõem receita única de 5 pilares e piso obrigatório de efeitos',
      evidence: `Bias score ${promptAudit.biasScore}/100; efeitos sugeridos literalmente no prompt (${promptAudit.detectedHardcodedEffects.join(', ')}).`,
      originFiles: ['src/shared/editor/aiDirector.ts'],
      remediationPhase: 9,
    })
  }

  if (!promptAudit.hasToolDiscoveryContext) {
    findings.push({
      causeId: 'insufficient_tools',
      severity: 'critical',
      title: 'Diretor de edição restrito a 14 ops JSON fechadas sem Toolkit dinâmico nem MCP de pós-produção',
      evidence: 'EditorAiDirectorService executa completion única sem acesso a pesquisa web, stock footage, Flow/ComfyUI, Creative Code Lab ou renderização de prévias.',
      originFiles: [
        'src/main/services/editor/EditorAiDirectorService.ts',
        'src/main/services/aiStudio/AtlasToolsExecutor.ts',
      ],
      remediationPhase: 2,
    })
  }

  if (promptAudit.hasNarrowTemplateSlicing || crossProduction.meanTitleTemplateOverlap >= 0.5) {
    findings.push({
      causeId: 'fixed_templates',
      severity: 'high',
      title: 'Templates fixos de abertura, lower third, encerramento e slots HyperFrames estáticos',
      evidence: `Sobreposição de templates tipográficos ${Math.round(crossProduction.meanTitleTemplateOverlap * 100)}% e taxa de aberturas idênticas ${Math.round(crossProduction.identicalOpeningRate * 100)}%.`,
      originFiles: [
        'src/shared/editor/aiDirector.ts',
        'src/shared/editor/audiovisualEditingIntelligence.ts',
        'src/main/services/aiStudio/ProgressiveEditorAssemblyService.ts',
      ],
      remediationPhase: 6,
    })
  }

  if (crossProduction.structuralRepetitionScore >= 45) {
    findings.push({
      causeId: 'deterministic_repetition',
      severity: 'critical',
      title: 'Decisões determinísticas repetitivas (ciclos módulo em B-rolls, splits em 52% e atos em 28%/58%/74%)',
      evidence: `Score de repetição estrutural ${crossProduction.structuralRepetitionScore}/100 (diversidade ${crossProduction.diversityIndex}/100) entre produções de estilos opostos.`,
      originFiles: [
        'src/shared/editor/aiDirector.ts',
        'src/shared/editor/audiovisualEditingIntelligence.ts',
      ],
      remediationPhase: 9,
    })
  }

  if (!promptAudit.hasArtistCinematicMemoryContext) {
    findings.push({
      causeId: 'missing_creative_memory',
      severity: 'high',
      title: 'Ausência de Memória Cinematográfica por artista baseada em timelines reais',
      evidence: 'originalityComparator.ts audita apenas textos de pré-produção; nenhuma memória registra estruturas de montagem, cortes, cores ou aberturas de clipes anteriores.',
      originFiles: [
        'src/shared/aiStudio/originalityComparator.ts',
        'src/main/services/editor/EditorAiDirectorService.ts',
      ],
      remediationPhase: 8,
    })
  }

  if (!promptAudit.hasVisualMediaInspectionContext) {
    findings.push({
      causeId: 'missing_visual_analysis',
      severity: 'critical',
      title: 'Edição sem inspeção visual real dos vídeos (luminância, movimento, foco, continuidade e takes)',
      evidence: 'O prompt envia apenas nome truncado do asset (26 chars) e metadados textuais; zero frames, contact sheets ou métricas FFmpeg signalstats/blurdetect/scdet.',
      originFiles: [
        'src/main/services/editor/EditorAiDirectorService.ts',
        'src/main/services/aiStudio/videoQualityInspectionEngine.ts',
      ],
      remediationPhase: 7,
    })
  }

  findings.push({
    causeId: 'missing_musical_depth',
    severity: 'high',
    title: 'Subaproveitamento do motor acústico real na edição (sem curvas de energia, frases, crescendos ou dinâmica vocal)',
    evidence: 'acousticEngine.ts já calcula beats, downbeats, novelty, harmonicity e transições estruturais, mas o Editor recebe no máximo 28 marcadores textuais e 4 perfis de BPM.',
    originFiles: [
      'src/shared/musicIntelligence/acousticEngine.ts',
      'src/shared/editor/audiovisualEditingIntelligence.ts',
    ],
    remediationPhase: 7,
  })

  findings.push({
    causeId: 'missing_experimentation',
    severity: 'high',
    title: 'Ausência de laboratório de montagem (A/B de variantes, prévia curta e ciclo de refinamento autônomo)',
    evidence: 'EditorAiDirectorService aplica diretamente o primeiro plano retornado sem comparar alternativas, sem renderizar prévias e sem autocrítica iterativa.',
    originFiles: ['src/main/services/editor/EditorAiDirectorService.ts'],
    remediationPhase: 9,
  })

  findings.push({
    causeId: 'missing_artistic_freedom',
    severity: 'high',
    title: 'Falta de liberdade para compor efeitos sob demanda, buscar stock licenciado ou expandir cenas no Flow/ComfyUI',
    evidence: 'Export FFmpeg achata transições para fade alpha, ignora cor paramétrica e não integra composições programáveis (Creative Code Lab / HyperFrames alpha) nem expansão criativa.',
    originFiles: [
      'src/shared/editor/exportPlan.ts',
      'src/shared/editor/transitionsCatalog.ts',
      'src/shared/editor/effectsCatalog.ts',
    ],
    remediationPhase: 5,
  })

  return {
    auditedAt: new Date().toISOString(),
    signatures,
    crossProduction,
    promptAudit,
    findings,
  }
}

/**
 * Atlas LipSync QC — contrato, estados e classificação (pura, sem I/O).
 *
 * O worker Python (`resources/lipsync-qc/atlas_lipsync_qc.py`) só MEDE. Este módulo transforma as medições em
 * achados por intervalo e em um estado explícito, usando um perfil de calibração versionado.
 *
 * Regras de honestidade:
 * - Nenhuma métrica vira "porcentagem de qualidade": os valores brutos e os limiares vigentes são expostos.
 * - Falha do avaliador (`evaluator_failed`) nunca reprova o vídeo.
 * - Sem rosto, sem voz ou sem janelas suficientes → `inconclusive`, nunca aprovação.
 * - Em modo `observe` o resultado é registrado sem bloquear a produção; `wouldRejectInEnforce` mostra o que o
 *   modo `enforce` faria.
 */

export type LipSyncQcStatus =
  | 'approved'
  | 'partial_sync'
  | 'rejected'
  | 'inconclusive'
  | 'not_evaluated'
  | 'regenerating'
  | 'evaluator_failed'

export type LipSyncQcMode = 'observe' | 'enforce'

export const LIPSYNC_QC_STATUS_LABEL: Record<LipSyncQcStatus, string> = {
  approved: 'Aprovado',
  partial_sync: 'Sincronização parcial',
  rejected: 'Reprovado',
  inconclusive: 'Inconclusivo',
  not_evaluated: 'Não avaliado',
  regenerating: 'Regenerando',
  evaluator_failed: 'Falha técnica no avaliador',
}

/** Saída bruta do worker (schemaVersion 1). */
export interface LipSyncWorkerSyncWindow {
  startFrame: number
  startSec: number
  endSec: number
  simAtZero: number | null
  bestSim: number
  bestOffsetFrames: number
  medianSim: number
  vocalDbMean: number
  sims: Array<number | null>
}

export interface LipSyncWorkerOutput {
  schemaVersion: 1
  workerVersion: string
  status: 'measured' | 'evaluator_failed'
  error?: string
  inputs?: {
    videoPath: string
    videoSha256: string
    referenceAudioPath: string
    referenceAudioSha256: string
    vocalStemPath?: string | null
    vocalStemSha256?: string | null
    referenceAudioOffsetSec: number
    analysisStartSec: number
    analysisEndSec: number
  }
  vocalIsolation?: string
  syncAudioSource?: 'vocal' | 'mix'
  fps?: number
  frames?: number
  maxOffsetFrames?: number
  series?: {
    mixDb: number[]
    vocalDb: number[]
    face: number[]
    lipGap: Array<number | null>
    jawOpen: Array<number | null>
    mouthWidth: Array<number | null>
    faces: number[]
    repeatedFrame?: boolean[]
    /** Ocultação confirmada por uma fonte visual explícita. Face Landmarker sozinho não preenche este sinal. */
    mouthOccluded?: boolean[]
  }
  syncWindows?: LipSyncWorkerSyncWindow[]
  globalOffsetCurve?: { offsetsFrames: number[]; meanSim: Array<number | null> }
  timingsSec?: { total: number; face: number; sync: number }
  models?: Record<string, unknown>
  evidence?: { alignedFaceStrip: string; frames: number[] }
}

export interface LipSyncQcThresholds {
  /** Atividade vocal: quadro ativo se vocalDb ≥ max(p95 − vocalDynamicRangeDb, vocalAbsoluteFloorDb). */
  vocalDynamicRangeDb: number
  vocalAbsoluteFloorDb: number
  /** Lacunas vocais menores que isto (s) contam como parte da frase (respiração, consoante). */
  vocalGapFillSec: number
  /** Pausa vocal relevante para "boca mexendo sem voz". */
  minPauseSec: number
  /** Fração mínima de quadros com rosto dentro da voz para avaliar. */
  minFaceCoverageInVocal: number
  /** Mínimo de segundos de voz com rosto para avaliar. */
  minEvaluableVocalSec: number
  /** Faixa de deslocamento (± quadros) em que a decisão é tomada; o restante da varredura é só diagnóstico. */
  searchOffsetFrames: number
  /** Proeminência (pico − mediana) da curva global abaixo da qual não há correspondência boca↔voz. */
  minGlobalProminence: number
  /** Deslocamento natural medido nas performances LTX-2.5 (quadros a 25 fps) e tolerância em torno dele. */
  baselineOffsetFrames: number
  offsetToleranceFrames: number
  /** Janela local considerada correspondente quando sua proeminência passa disto. */
  minWindowProminence: number
  /** Fração de janelas vocais sem correspondência acima da qual há reprovação. */
  maxUnmatchedWindowFraction: number
  /** Acima desta fração (e abaixo da de reprovação) registra aviso de sincronia parcial. */
  partialSyncWarnUnmatchedFraction: number
  /** Critérios de articulação só valem com voz forte: vocalDb ≥ p95 − strongVocalRangeDb (evita caudas/sussurros). */
  strongVocalRangeDb: number
  /** Boca fechada durante o canto: p90 da abertura interna (÷ distância interocular) abaixo disto. */
  closedMouthLipGapP90: number
  /** Duração mínima (s) de boca fechada contínua durante a voz para virar achado. */
  minClosedMouthSec: number
  /** Boca imóvel durante o canto: amplitude p90−p10 da abertura abaixo disto numa janela contínua de voz. */
  frozenMouthLipGapRange: number
  /** E a mandíbula também parada (blendshape jawOpen): nota sustentada real move a mandíbula (≥ 0,08 medido). */
  frozenMouthJawOpenRange: number
  minFrozenMouthSec: number
  /** Movimento em pausa: amplitude p90−p10 da abertura acima disto. */
  pauseMotionLipGapRange: number
}

export interface LipSyncQcCalibrationProfile {
  id: string
  /** null = perfil sem calibração: o classificador NUNCA aprova nem reprova. */
  calibratedAtIso: string | null
  basis: string
  thresholds: LipSyncQcThresholds
  /** Só um perfil validado em conjunto separado libera o modo `enforce`. */
  enforcementValidated: boolean
  /** Modelos de vídeo com que o perfil foi calibrado; outro modelo recebe as medições sem veredito calibrado. */
  calibratedForModels: readonly string[]
}

/**
 * Perfil efetivo para o modelo que gerou o vídeo. Um modelo fora de `calibratedForModels` (ex.: LTX-2.3 com o perfil
 * calibrado em LTX-2.5) recebe as mesmas medições, mas sem calibração: nunca aprova nem reprova.
 * Ausência de procedência do modelo também deixa o veredito sem calibração.
 */
export function lipSyncQcProfileForModel(profile: LipSyncQcCalibrationProfile, videoModel: string | null | undefined): LipSyncQcCalibrationProfile {
  if (videoModel && profile.calibratedForModels.includes(videoModel)) return profile
  return {
    ...profile,
    calibratedAtIso: null,
    enforcementValidated: false,
    basis: `${profile.basis} Modelo do vídeo: ${videoModel || 'não identificado'}. Modelos calibrados: ${profile.calibratedForModels.join(', ')}.`,
  }
}

export type LipSyncQcFindingCode =
  | 'NO_AUDIOVISUAL_CORRESPONDENCE'
  | 'LIPS_LATE'
  | 'LIPS_EARLY'
  | 'LOCAL_SYNC_LOSS'
  | 'PARTIAL_SYNC'
  | 'MOUTH_CLOSED_WHILE_SINGING'
  | 'MOUTH_FROZEN_WHILE_SINGING'
  | 'LIP_MOTION_DURING_PAUSE'
  | 'FACE_LOST'
  | 'MULTIPLE_FACES'
  | 'MOUTH_OCCLUDED'
  | 'MOUTH_VISIBILITY_UNVERIFIED'
  | 'NO_VOCAL_ACTIVITY'

export interface LipSyncQcFinding {
  code: LipSyncQcFindingCode
  severity: 'fail' | 'warn' | 'info'
  startSec: number
  endSec: number
  message: string
  metrics?: Record<string, number | null>
}

export interface LipSyncQcMetrics {
  vocalActiveSec: number
  vocalActiveWithFaceSec: number
  faceCoverageInVocal: number
  evaluableSyncWindows: number
  globalPeakOffsetFrames: number | null
  globalPeakOffsetMs: number | null
  globalPeakSim: number | null
  globalMedianSim: number | null
  globalProminence: number | null
  /** Erro do pico em relação ao deslocamento natural calibrado (ms; + boca adiantada, − boca atrasada). */
  offsetVsBaselineMs: number | null
  matchedWindowFraction: number | null
  lipGapP90InVocal: number | null
  lipGapRangeInVocal: number | null
  vocalIsolation: string | null
  syncAudioSource: string | null
}

export type LipSyncQcProbableCause =
  | 'lip_timing_offset'
  | 'singer_not_singing'
  | 'mouth_hidden_or_face_lost'
  | 'weak_articulation_or_model_limit'
  | 'none'

export interface LipSyncQcDiagnosis {
  probableCause: LipSyncQcProbableCause
  /** Ação recomendada para a regeneração direcionada (nenhuma é aplicada sem o modo enforce validado). */
  recommendedAction: string
}

export function diagnoseLipSyncFindings(findings: LipSyncQcFinding[], status: LipSyncQcStatus): LipSyncQcDiagnosis {
  const codes = new Set(findings.filter((f) => f.severity === 'fail').map((f) => f.code))
  const extended = findings.some((f) => f.code === 'NO_AUDIOVISUAL_CORRESPONDENCE' && f.metrics?.extendedOffsetVsBaselineMs != null)
  if (codes.has('LIPS_LATE') || codes.has('LIPS_EARLY') || extended)
    return {
      probableCause: 'lip_timing_offset',
      recommendedAction:
        'Articulação deslocada em relação à voz. Primeiro confirmar que o áudio do vídeo está alinhado ao WAV de geração e que o recorte/offset do master está correto (QC técnico); se estiverem, o deslocamento veio do modelo: regenerar a cena com o mesmo áudio e nova seed. Não corrigir por edição sem preservar a duração editorial.',
    }
  if (codes.has('MOUTH_CLOSED_WHILE_SINGING') || codes.has('MOUTH_FROZEN_WHILE_SINGING'))
    return {
      probableCause: 'singer_not_singing',
      recommendedAction: 'Regenerar reforçando no prompt que o cantor canta durante todos os intervalos vocais, com a boca visivelmente articulando.',
    }
  if ((status === 'inconclusive' || status === 'partial_sync') && findings.some((f) =>
    f.code === 'FACE_LOST' || f.code === 'MULTIPLE_FACES' || f.code === 'MOUTH_OCCLUDED' || f.code === 'MOUTH_VISIBILITY_UNVERIFIED'))
    return {
      probableCause: 'mouth_hidden_or_face_lost',
      recommendedAction: 'Rever a identidade do rosto rastreado e a visibilidade dos lábios no intervalo marcado.',
    }
  if (codes.has('NO_AUDIOVISUAL_CORRESPONDENCE'))
    return {
      probableCause: 'weak_articulation_or_model_limit',
      recommendedAction: 'Regenerar com prompt vocal especializado; se persistir, registrar como limitação do modelo e pedir revisão humana.',
    }
  return { probableCause: 'none', recommendedAction: '' }
}

export interface LipSyncQcEvaluation {
  schemaVersion: 1
  status: LipSyncQcStatus
  mode: LipSyncQcMode
  /** O que o modo `enforce` decidiria com este perfil (permite comparar em modo observação). */
  wouldRejectInEnforce: boolean
  evaluatorVersion: string
  profileId: string
  profileCalibrated: boolean
  evaluatedAtIso: string
  cacheKey: string | null
  inputs: LipSyncWorkerOutput['inputs'] | null
  metrics: LipSyncQcMetrics | null
  findings: LipSyncQcFinding[]
  reasons: string[]
  limitations: string[]
  timingsSec: LipSyncWorkerOutput['timingsSec'] | null
  evidence: LipSyncWorkerOutput['evidence'] | null
  error: string | null
  /** Causa provável e ação recomendada para regeneração direcionada. */
  diagnosis?: LipSyncQcDiagnosis
}

/** Registro gravado em `qcReport.lipSyncQc` do asset de vídeo (uma versão = um registro). */
export type LipSyncQcAssetRecord =
  | { status: 'not_evaluated'; queueState: 'queued' | 'running'; updatedAtIso: string; mode: LipSyncQcMode }
  | (LipSyncQcEvaluation & { queueState: 'done'; updatedAtIso: string })

/** Resultados históricos com avisos de perda local nunca aparecem como aprovação integral. */
export function effectiveLipSyncQcStatus(evaluation: Pick<LipSyncQcEvaluation, 'status' | 'findings'>): LipSyncQcStatus {
  if (evaluation.status !== 'approved') return evaluation.status
  return evaluation.findings?.some((finding) =>
    finding.code === 'PARTIAL_SYNC' || finding.code === 'LOCAL_SYNC_LOSS' || finding.code === 'FACE_LOST' ||
    finding.code === 'MULTIPLE_FACES' || finding.code === 'MOUTH_OCCLUDED' || finding.code === 'MOUTH_VISIBILITY_UNVERIFIED',
  ) ? 'partial_sync' : 'approved'
}

export const LIPSYNC_QC_LIMITATIONS: readonly string[] = [
  'O avaliador audiovisual (StableSyncNet, LatentSync 1.6) foi treinado em fala, não em canto; os limiares vêm da calibração com performances reais do Atlas.',
  'A voz é isolada por DSP de canal central (não neural); instrumentos centrais podem vazar para a referência.',
  'Oclusão da boca pelo microfone não é medida diretamente: aparece como perda de rosto ou queda de correspondência.',
  'Resolução temporal de 40 ms (25 fps); deslocamentos menores não são distinguíveis.',
  'O avaliador automático é auxiliar e NÃO infalível: a aprovação humana é soberana e nunca deve disparar regenerações pagas automáticas contra presets LTX-2.3 já aprovados pelo usuário.',
]

/**
 * Referências positivas reais de LipSync aprovadas pelo usuário em LTX-2.3 (V02 e V03).
 * Preservadas explicitamente para orientar seleção de take e impedir reprovação automática indevida.
 */
export const LIPSYNC_POSITIVE_HUMAN_REFERENCES = {
  approvedPresets: ['ltx-2.3', 'ltx-2.3-hq-a'] as const,
  validatedScenes: ['V02', 'V03'] as const,
  summary:
    'Resultados reais gerados em LTX-2.3 Original (ltx-2.3) e LTX-2.3 High Quality HQ-A (ltx-2.3-hq-a) aprovados pelo usuário em V02 e V03 servem como referência positiva oficial de LipSync.',
} as const

/** Política explícita de não-infalibilidade do avaliador automático de LipSync. */
export const LIPSYNC_EVALUATOR_NON_INFALLIBLE_POLICY = {
  advisoryOnly: true,
  humanApprovalSovereign: true,
  neverTriggerPaidRegenerationFromEvaluatorAlone: true,
  positiveReferencePresets: LIPSYNC_POSITIVE_HUMAN_REFERENCES.approvedPresets,
} as const

/** Indica se o modelo/preset usado pertence às referências positivas LTX-2.3 aprovadas pelo usuário. */
export function isUserApprovedLtx23PositiveReference(modelUsed?: string | null): boolean {
  const normalized = String(modelUsed ?? '').trim().toLowerCase()
  if (!normalized) return false
  return (
    normalized === 'ltx-2.3' ||
    normalized === 'ltx-2.3-hq-a' ||
    normalized.includes('ltx-2.3') ||
    normalized.includes('ltx_2.3')
  )
}

/**
 * Perfil ativo. Enquanto `calibratedAtIso` for null o classificador nunca aprova nem reprova (só registra);
 * os limiares abaixo são definidos pela calibração documentada em docs/ATLAS_LIPSYNC_QC.md.
 */
export const LIPSYNC_QC_ACTIVE_PROFILE: LipSyncQcCalibrationProfile = {
  id: 'ltx25-singing-v1',
  calibratedAtIso: '2026-11-30T23:00:00.000Z',
  basis:
    'Calibração exploratória com 12 originais de "Abba, Pai" e comparação sem reajuste em 4 de "Barulho Que Ele Fez". O único negativo original rotulado por humano usa LTX-2.3. Modo observação até validação independente com canto real.',
  enforcementValidated: false,
  calibratedForModels: ['ltx-2.5'],
  thresholds: {
    vocalDynamicRangeDb: 20,
    vocalAbsoluteFloorDb: -50,
    vocalGapFillSec: 0.3,
    minPauseSec: 0.6,
    minFaceCoverageInVocal: 0.6,
    minEvaluableVocalSec: 1.5,
    searchOffsetFrames: 15,
    minGlobalProminence: 0.1,
    baselineOffsetFrames: 2,
    offsetToleranceFrames: 2,
    minWindowProminence: 0.15,
    maxUnmatchedWindowFraction: 0.75,
    partialSyncWarnUnmatchedFraction: 0.5,
    strongVocalRangeDb: 12,
    closedMouthLipGapP90: 0.02,
    minClosedMouthSec: 1.0,
    frozenMouthLipGapRange: 0.02,
    frozenMouthJawOpenRange: 0.02,
    minFrozenMouthSec: 1.5,
    pauseMotionLipGapRange: 0.15,
  },
}

export function lipSyncQcCacheKey(input: {
  videoSha256: string
  referenceAudioSha256: string
  evaluatorVersion: string
  profileId: string
}): string {
  return [input.videoSha256, input.referenceAudioSha256, input.evaluatorVersion, input.profileId].join(':')
}

// ------------------------------------------------------------------------------------------- utilitários

function percentile(values: number[], p: number): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (v.length === 0) return null
  const idx = Math.min(v.length - 1, Math.max(0, (v.length - 1) * p))
  const lo = Math.floor(idx)
  const hi = Math.ceil(idx)
  return v[lo]! + (v[hi]! - v[lo]!) * (idx - lo)
}

function median(values: number[]): number | null {
  return percentile(values, 0.5)
}

export interface FrameRun {
  start: number
  end: number // exclusivo
}

export function runsOf(flags: boolean[], value = true): FrameRun[] {
  const out: FrameRun[] = []
  let start = -1
  for (let i = 0; i <= flags.length; i += 1) {
    const on = i < flags.length && flags[i] === value
    if (on && start < 0) start = i
    if (!on && start >= 0) {
      out.push({ start, end: i })
      start = -1
    }
  }
  return out
}

/** Atividade vocal por quadro (25 fps) a partir do RMS da voz isolada, com preenchimento de lacunas curtas. */
export function detectVocalActivity(vocalDb: number[], fps: number, t: LipSyncQcThresholds): boolean[] {
  const finite = vocalDb.filter((x) => x > -119)
  const p95 = percentile(finite, 0.95)
  if (p95 == null) return vocalDb.map(() => false)
  const thr = Math.max(p95 - t.vocalDynamicRangeDb, t.vocalAbsoluteFloorDb)
  const active = vocalDb.map((x) => x >= thr)
  const gap = Math.round(t.vocalGapFillSec * fps)
  for (const r of runsOf(active, false)) {
    if (r.start > 0 && r.end < active.length && r.end - r.start <= gap) {
      for (let i = r.start; i < r.end; i += 1) active[i] = true
    }
  }
  // Remove ilhas de atividade muito curtas (< 0,2 s): ruído, não canto.
  const minRun = Math.round(0.2 * fps)
  for (const r of runsOf(active, true)) {
    if (r.end - r.start < minRun) for (let i = r.start; i < r.end; i += 1) active[i] = false
  }
  return active
}

function sec(frame: number, startSec: number, fps: number): number {
  return Math.round((startSec + frame / fps) * 1000) / 1000
}

// ------------------------------------------------------------------------------------------- classificação

export function classifyLipSyncMeasurement(input: {
  output: LipSyncWorkerOutput
  profile: LipSyncQcCalibrationProfile
  mode: LipSyncQcMode
  nowIso?: string
}): LipSyncQcEvaluation {
  const { output, profile } = input
  const t = profile.thresholds
  const base: Omit<LipSyncQcEvaluation, 'status' | 'wouldRejectInEnforce'> = {
    schemaVersion: 1,
    mode: input.mode,
    evaluatorVersion: output.workerVersion,
    profileId: profile.id,
    profileCalibrated: profile.calibratedAtIso != null,
    evaluatedAtIso: input.nowIso ?? new Date().toISOString(),
    cacheKey: output.inputs
      ? lipSyncQcCacheKey({
          videoSha256: output.inputs.videoSha256,
          referenceAudioSha256: output.inputs.referenceAudioSha256,
          evaluatorVersion: output.workerVersion,
          profileId: profile.id,
        })
      : null,
    inputs: output.inputs ?? null,
    metrics: null,
    findings: [],
    reasons: [],
    limitations: [...LIPSYNC_QC_LIMITATIONS],
    timingsSec: output.timingsSec ?? null,
    evidence: output.evidence ?? null,
    error: null,
  }

  if (output.status !== 'measured' || !output.series || !output.syncWindows || !output.globalOffsetCurve) {
    return {
      ...base,
      status: 'evaluator_failed',
      wouldRejectInEnforce: false,
      error: output.error ?? 'Saída do avaliador incompleta.',
      reasons: ['O avaliador falhou; isso não indica defeito no vídeo.'],
    }
  }

  const fps = output.fps ?? 25
  const startSec = output.inputs?.analysisStartSec ?? 0
  const s = output.series
  const n = s.face.length
  const vocal = detectVocalActivity(s.vocalDb.slice(0, n), fps, t)
  const hasFace = s.face.map((f) => f === 1)
  const usableFace = hasFace.map((found, i) => found && (s.faces[i] ?? 1) <= 1 &&
    !s.mouthOccluded?.[i] && s.lipGap[i] != null && s.mouthWidth[i] != null)
  const vocalFrames = vocal.filter(Boolean).length
  const vocalFaceFrames = vocal.filter((v, i) => v && hasFace[i]).length
  const faceCoverage = vocalFrames > 0 ? vocalFaceFrames / vocalFrames : 0
  const usableFaceFrames = vocal.filter((v, i) => v && usableFace[i]).length

  const findings: LipSyncQcFinding[] = []

  // Perda de rosto durante a voz.
  for (const r of runsOf(vocal.map((v, i) => v && !hasFace[i]))) {
    if ((r.end - r.start) / fps >= 0.5) {
      findings.push({
        code: 'FACE_LOST',
        severity: 'info',
        startSec: sec(r.start, startSec, fps),
        endSec: sec(r.end, startSec, fps),
        message: 'Rosto não identificado durante a voz. Rever o enquadramento neste intervalo.',
      })
    }
  }

  const visibilityFindings = [
    { code: 'MULTIPLE_FACES', flags: vocal.map((v, i) => v && (s.faces[i] ?? 0) > 1), message: 'Há múltiplos rostos durante a voz. A identidade do cantor rastreado não está confirmada.' },
    { code: 'MOUTH_OCCLUDED', flags: vocal.map((v, i) => v && s.mouthOccluded?.[i] === true), message: 'Boca ocluída durante a voz.' },
    { code: 'MOUTH_VISIBILITY_UNVERIFIED', flags: vocal.map((v, i) => v && hasFace[i] && !s.mouthOccluded?.[i] && (s.lipGap[i] == null || s.mouthWidth[i] == null)), message: 'Rosto detectado, mas a boca não pôde ser medida. A causa exige revisão visual.' },
  ] as const
  for (const { code, flags, message } of visibilityFindings) {
    for (const r of runsOf(flags)) {
      if (r.end - r.start < 16) continue // mínimo de uma janela de medição visual
      findings.push({ code, severity: 'info', startSec: sec(r.start, startSec, fps), endSec: sec(r.end, startSec, fps), message })
    }
  }

  // Articulação: boca fechada durante a voz e movimento sem voz.
  const vocalFinite = s.vocalDb.slice(0, n).filter((x) => x > -119)
  const strongThr = (percentile(vocalFinite, 0.95) ?? 0) - t.strongVocalRangeDb
  const strong = vocal.map((v, i) => v && (s.vocalDb[i] ?? -120) >= strongThr)
  const gapsInVocal = s.lipGap.filter((g, i) => vocal[i] && usableFace[i] && g != null) as number[]
  const lipP90 = percentile(gapsInVocal, 0.9)
  const lipP10 = percentile(gapsInVocal, 0.1)
  const minClosed = Math.round(t.minClosedMouthSec * fps)
  const closedFlags = s.lipGap.map((g, i) => strong[i] && usableFace[i] && g != null && g < t.closedMouthLipGapP90)
  for (const r of runsOf(closedFlags)) {
    if (r.end - r.start >= minClosed) {
      const seg = s.lipGap.slice(r.start, r.end).filter((g): g is number => g != null)
      findings.push({
        code: 'MOUTH_CLOSED_WHILE_SINGING',
        severity: 'fail',
        startSec: sec(r.start, startSec, fps),
        endSec: sec(r.end, startSec, fps),
        message: 'Boca praticamente fechada enquanto a voz canta.',
        metrics: { lipGapMax: seg.length ? Math.max(...seg) : null, thresholdLipGap: t.closedMouthLipGapP90 },
      })
    }
  }
  // Boca imóvel (congelada) durante voz contínua: amplitude quase nula, diferente de nota sustentada real.
  const frozenLen = Math.round(t.minFrozenMouthSec * fps)
  const frozenFlags = new Array<boolean>(n).fill(false)
  for (let i = 0; i + frozenLen <= n; i += 2) {
    let ok = true
    const seg: number[] = []
    const jaw: number[] = []
    for (let k = i; k < i + frozenLen; k += 1) {
      const g = s.lipGap[k]
      if (!strong[k] || !usableFace[k] || g == null) {
        ok = false
        break
      }
      seg.push(g)
      const j = s.jawOpen[k]
      if (j != null && Number.isFinite(j)) jaw.push(j)
    }
    if (!ok) continue
    const range = (percentile(seg, 0.9) ?? 0) - (percentile(seg, 0.1) ?? 0)
    // Sem blendshape (jawOpen ausente) não há como separar nota sustentada de quadro congelado: não marca.
    if (jaw.length < seg.length * 0.8) continue
    const jawRange = (percentile(jaw, 0.9) ?? 0) - (percentile(jaw, 0.1) ?? 0)
    const closed = seg.every((gap) => gap < t.closedMouthLipGapP90)
    const repeated = s.repeatedFrame?.length === n && s.repeatedFrame.slice(i + 1, i + frozenLen).every(Boolean)
    // Uma boca aberta pode ficar estável numa vogal sustentada. Exige evidência de quadro repetido nesse caso.
    if ((closed || repeated) && range < t.frozenMouthLipGapRange && jawRange < t.frozenMouthJawOpenRange)
      for (let k = i; k < i + frozenLen; k += 1) frozenFlags[k] = true
  }
  for (const r of runsOf(frozenFlags)) {
    findings.push({
      code: 'MOUTH_FROZEN_WHILE_SINGING',
      severity: 'fail',
      startSec: sec(r.start, startSec, fps),
      endSec: sec(r.end, startSec, fps),
      message: 'Boca imóvel durante voz forte, com fechamento persistente ou repetição de quadros confirmada.',
      metrics: { threshold: t.frozenMouthLipGapRange },
    })
  }
  const minPause = Math.round(t.minPauseSec * fps)
  for (const r of runsOf(vocal, false)) {
    if (r.end - r.start < minPause) continue
    const seg = s.lipGap.slice(r.start, r.end).filter((g, k): g is number => g != null && hasFace[r.start + k] === true)
    if (seg.length < minPause * 0.6) continue
    const range = (percentile(seg, 0.9) ?? 0) - (percentile(seg, 0.1) ?? 0)
    if (range > t.pauseMotionLipGapRange) {
      findings.push({
        code: 'LIP_MOTION_DURING_PAUSE',
        severity: 'warn',
        startSec: sec(r.start, startSec, fps),
        endSec: sec(r.end, startSec, fps),
        message: 'Lábios articulando durante uma pausa vocal.',
        metrics: { lipGapRange: Math.round(range * 1000) / 1000, threshold: t.pauseMotionLipGapRange },
      })
    }
  }

  // Correspondência audiovisual: somente janelas com voz.
  const vocalWindows = output.syncWindows.filter((w) => {
    const a = w.startFrame
    const b = Math.min(n, a + 16)
    let v = 0
    for (let i = a; i < b; i += 1) {
      if (!usableFace[i]) return false
      if (vocal[i]) v += 1
    }
    return v >= 8
  })
  // Decisão dentro da faixa calibrada (±searchOffsetFrames); a faixa estendida do worker serve só ao diagnóstico.
  const allOffsets = output.globalOffsetCurve.offsetsFrames
  const searchIdx = allOffsets.map((d, j) => (Math.abs(d) <= t.searchOffsetFrames ? j : -1)).filter((j) => j >= 0)
  const offsets = searchIdx.map((j) => allOffsets[j]!)
  const meanCurve = (idxs: number[]) =>
    idxs.map((j) => {
      const vals = vocalWindows.map((w) => w.sims[j]).filter((x): x is number => x != null)
      return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null
    })
  const curve = meanCurve(searchIdx)
  let peakIdx = -1
  curve.forEach((v, j) => {
    if (v != null && (peakIdx < 0 || v > (curve[peakIdx] ?? -Infinity))) peakIdx = j
  })
  const curveVals = curve.filter((x): x is number => x != null)
  const peakSim = peakIdx >= 0 ? (curve[peakIdx] as number) : null
  const medianSim = median(curveVals)
  const prominence = peakSim != null && medianSim != null ? peakSim - medianSim : null
  const peakOffset = peakIdx >= 0 ? offsets[peakIdx]! : null
  const offsetErrFrames = peakOffset != null ? peakOffset - t.baselineOffsetFrames : null

  // Estimativa de deslocamento grande (fora da faixa calibrada), só quando a faixa estendida existe.
  let extendedOffsetFrames: number | null = null
  if (allOffsets.length > offsets.length) {
    const fullIdx = allOffsets.map((_, j) => j)
    const full = meanCurve(fullIdx)
    let fi = -1
    full.forEach((v, j) => {
      if (v != null && (fi < 0 || v > (full[fi] ?? -Infinity))) fi = j
    })
    const fullMedian = median(full.filter((x): x is number => x != null))
    if (fi >= 0 && fullMedian != null && Math.abs(allOffsets[fi]!) > t.searchOffsetFrames && (full[fi] as number) - fullMedian >= t.minGlobalProminence) {
      extendedOffsetFrames = allOffsets[fi]!
    }
  }

  const windowMatched = vocalWindows.map((w) => {
    const sims = searchIdx.map((j) => w.sims[j]).filter((x): x is number => x != null)
    if (sims.length < searchIdx.length / 2) return false
    const best = Math.max(...sims)
    const bestOffset = offsets[searchIdx.findIndex((j) => w.sims[j] === best)] ?? null
    const prom = best - (median(sims) ?? best)
    const near = bestOffset != null && Math.abs(bestOffset - t.baselineOffsetFrames) <= t.offsetToleranceFrames
    return prom >= t.minWindowProminence && near
  })
  const matchedFraction = vocalWindows.length ? windowMatched.filter(Boolean).length / vocalWindows.length : null

  const metrics: LipSyncQcMetrics = {
    vocalActiveSec: Math.round((vocalFrames / fps) * 100) / 100,
    vocalActiveWithFaceSec: Math.round((vocalFaceFrames / fps) * 100) / 100,
    faceCoverageInVocal: Math.round(faceCoverage * 1000) / 1000,
    evaluableSyncWindows: vocalWindows.length,
    globalPeakOffsetFrames: peakOffset,
    globalPeakOffsetMs: peakOffset != null ? Math.round((peakOffset * 1000) / fps) : null,
    globalPeakSim: peakSim != null ? Math.round(peakSim * 1000) / 1000 : null,
    globalMedianSim: medianSim != null ? Math.round(medianSim * 1000) / 1000 : null,
    globalProminence: prominence != null ? Math.round(prominence * 1000) / 1000 : null,
    offsetVsBaselineMs: offsetErrFrames != null ? Math.round((offsetErrFrames * 1000) / fps) : null,
    matchedWindowFraction: matchedFraction != null ? Math.round(matchedFraction * 1000) / 1000 : null,
    lipGapP90InVocal: lipP90 != null ? Math.round(lipP90 * 1000) / 1000 : null,
    lipGapRangeInVocal: lipP90 != null && lipP10 != null ? Math.round((lipP90 - lipP10) * 1000) / 1000 : null,
    vocalIsolation: output.vocalIsolation ?? null,
    syncAudioSource: output.syncAudioSource ?? null,
  }

  const reasons: string[] = []
  const evaluable =
    vocalFrames / fps >= t.minEvaluableVocalSec &&
    usableFaceFrames / Math.max(vocalFrames, 1) >= t.minFaceCoverageInVocal &&
    vocalWindows.length >= 3

  if (vocalFrames === 0) {
    findings.push({
      code: 'NO_VOCAL_ACTIVITY',
      severity: 'info',
      startSec,
      endSec: sec(n, startSec, fps),
      message: 'Nenhuma atividade vocal detectada no áudio de referência desta cena.',
    })
  }

  let failing = false
  if (evaluable && prominence != null && offsetErrFrames != null) {
    if (prominence < t.minGlobalProminence) {
      failing = true
      findings.push({
        code: 'NO_AUDIOVISUAL_CORRESPONDENCE',
        severity: 'fail',
        startSec,
        endSec: sec(n, startSec, fps),
        message:
          extendedOffsetFrames != null
            ? `Sem correspondência na faixa de ±${Math.round((t.searchOffsetFrames * 1000) / fps)} ms; a melhor correspondência aparece com a boca ${extendedOffsetFrames - t.baselineOffsetFrames < 0 ? 'atrasada' : 'adiantada'} ≈ ${Math.abs(Math.round(((extendedOffsetFrames - t.baselineOffsetFrames) * 1000) / fps))} ms (provável deslocamento grande).`
            : `A boca não corresponde à voz em nenhum deslocamento testado (±${Math.round((t.searchOffsetFrames * 1000) / fps)} ms).`,
        metrics: {
          prominence: metrics.globalProminence,
          threshold: t.minGlobalProminence,
          extendedOffsetVsBaselineMs:
            extendedOffsetFrames != null ? Math.round(((extendedOffsetFrames - t.baselineOffsetFrames) * 1000) / fps) : null,
        },
      })
    } else if (Math.abs(offsetErrFrames) > t.offsetToleranceFrames) {
      failing = true
      findings.push({
        code: offsetErrFrames < 0 ? 'LIPS_LATE' : 'LIPS_EARLY',
        severity: 'fail',
        startSec,
        endSec: sec(n, startSec, fps),
        message:
          offsetErrFrames < 0
            ? `Boca atrasada ≈ ${Math.abs(metrics.offsetVsBaselineMs ?? 0)} ms em relação à voz.`
            : `Boca adiantada ≈ ${metrics.offsetVsBaselineMs} ms em relação à voz.`,
        metrics: { offsetVsBaselineMs: metrics.offsetVsBaselineMs, toleranceMs: Math.round((t.offsetToleranceFrames * 1000) / fps) },
      })
    }
    // Perda local de sincronia: janelas consecutivas sem correspondência.
    const flags = new Array<boolean>(n).fill(false)
    vocalWindows.forEach((w, k) => {
      if (!windowMatched[k]) for (let i = w.startFrame; i < Math.min(n, w.startFrame + 16); i += 1) flags[i] = true
    })
    vocalWindows.forEach((w, k) => {
      if (windowMatched[k]) for (let i = w.startFrame + 4; i < Math.min(n, w.startFrame + 12); i += 1) flags[i] = false
    })
    for (const r of runsOf(flags)) {
      if ((r.end - r.start) / fps >= 0.8) {
        findings.push({
          code: 'LOCAL_SYNC_LOSS',
          severity: 'warn',
          startSec: sec(r.start, startSec, fps),
          endSec: sec(r.end, startSec, fps),
          message: 'Trecho com voz em que a boca não corresponde ao áudio.',
        })
      }
    }
    if (matchedFraction != null && 1 - matchedFraction > t.maxUnmatchedWindowFraction) {
      failing = true
      reasons.push(
        `${Math.round((1 - matchedFraction) * vocalWindows.length)} de ${vocalWindows.length} janelas vocais sem correspondência boca↔voz.`,
      )
    } else if (matchedFraction != null && 1 - matchedFraction > t.partialSyncWarnUnmatchedFraction) {
      findings.push({
        code: 'PARTIAL_SYNC',
        severity: 'warn',
        startSec,
        endSec: sec(n, startSec, fps),
        message: `Sincronia só parcialmente correta: ${Math.round(matchedFraction * 100)}% das janelas vocais correspondem à voz.`,
        metrics: { matchedWindowFraction: metrics.matchedWindowFraction },
      })
    }
  }
  const articulationFail = findings.some((f) => f.code === 'MOUTH_CLOSED_WHILE_SINGING' || f.code === 'MOUTH_FROZEN_WHILE_SINGING')
  if (articulationFail) failing = true

  let status: LipSyncQcStatus
  if (!evaluable) {
    status = 'inconclusive'
    if (vocalFrames / fps < t.minEvaluableVocalSec) reasons.push('Voz insuficiente na janela para avaliar sincronia.')
    if (faceCoverage < t.minFaceCoverageInVocal)
      reasons.push(`Rosto rastreado em só ${Math.round(faceCoverage * 100)}% dos quadros com voz.`)
    else if (usableFaceFrames / Math.max(vocalFrames, 1) < t.minFaceCoverageInVocal)
      reasons.push('Visibilidade ou identidade do rosto insuficiente durante a voz.')
    if (vocalWindows.length < 3) reasons.push('Menos de 3 janelas de 0,64 s com voz e rosto.')
  } else {
    status = failing ? 'rejected' : effectiveLipSyncQcStatus({ status: 'approved', findings })
  }
  for (const f of findings) if (f.severity === 'fail') reasons.push(`${f.message} (${f.startSec}–${f.endSec} s)`)

  const wouldReject = status === 'rejected'
  if (!base.profileCalibrated && status !== 'inconclusive') {
    reasons.push('Perfil sem calibração: o resultado é apenas registrado.')
    status = 'inconclusive'
  }
  if (input.mode === 'observe' && status === 'rejected') {
    reasons.push('Modo observação: a reprovação é registrada, a produção não é bloqueada.')
  }
  return {
    ...base,
    status,
    wouldRejectInEnforce: wouldReject,
    metrics,
    findings,
    reasons,
    diagnosis: diagnoseLipSyncFindings(findings, status),
  }
}

/** Estado do lipsync que a aprovação final de uma performance vocal deve exibir. */
export function lipSyncBlocksArtisticApproval(evaluation: Pick<LipSyncQcEvaluation, 'status' | 'mode'> | null): boolean {
  if (!evaluation) return false
  return evaluation.mode === 'enforce' && evaluation.status === 'rejected'
}

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  QualitativeCriterionAssessment,
  QualitativeCriterionVerdict,
  StructuredMultimodalVideoAssessment,
} from '../../../shared/aiStudio/videoQualityInspection'
import { AntigravityService } from '../antigravity/AntigravityService'
import {
  resolveEffectiveStageDirector,
  formatAiStudioDirectorProviderLabel,
  type AiStudioPrimaryDirectorConfig,
} from '../../../shared/aiStudio/productionDirectorConfig'
import type { EditingDirectorProvider } from '../../../shared/agents/claude'
import { logger } from '../logging/logger'
import { cleanupIsolatedSessionDir } from './AiStudioStructuredAiRouter'

/**
 * Revisão multimodal EM MOVIMENTO das performances LTX-2.5 pelo agente Antigravity já integrado.
 *
 * Capacidade real medida (30/11/2026) e respeitada aqui:
 * - o modelo recebe o vídeo nativamente, porém amostrado a ~1 quadro/s: serve para identidade ao longo da
 *   cena, figurino, tatuagens, anatomia, deformações visíveis, instrumento e continuidade;
 * - NÃO serve para sincronia labial fina (exige precisão de quadro a 24 fps);
 * - percepção de áudio do modelo não é confiável (inventou um tom inexistente no teste) → nenhum critério
 *   de áudio é decidido por ele.
 * Por isso `voiceMouthSynchrony` e `labialArticulation` nunca recebem `pass` deste avaliador: só podem
 * reprovar falha GROSSEIRA visível (boca imóvel/deformada durante o canto); caso contrário ficam
 * `needs_human_review` e são listados como não avaliados.
 */

export type PerformanceSceneKind = 'vocal' | 'instrumental'

export type PerformanceMultimodalReviewInput = {
  videoPath: string
  sceneId: string
  sceneNumber: number
  sceneKind: PerformanceSceneKind
  /** Frame inicial aprovado (já verificado contra CharacterSheet/BandSheet) e demais referências oficiais. */
  referenceImagePaths: string[]
  /** Pasta (dentro do projeto) onde o staging temporário é criado. */
  workDir: string
  durationSec: number
}

export type PerformanceMultimodalReview = {
  assessment: StructuredMultimodalVideoAssessment
  instrumentPerformance: QualitativeCriterionAssessment | null
  inspectorNote: string
}

export type PerformanceMultimodalReviewer = (
  input: PerformanceMultimodalReviewInput,
) => Promise<PerformanceMultimodalReview | null>

const VERDICTS: QualitativeCriterionVerdict[] = [
  'pass',
  'pass_with_observation',
  'fail_regenerate',
  'needs_human_review',
  'not_applicable',
]

export const MULTIMODAL_CRITERIA_KEYS = [
  'facialIdentityStartMidEnd',
  'temporalIdentityDrift',
  'voiceMouthSynchrony',
  'labialArticulation',
  'teethAnatomy',
  'eyeMovement',
  'walkNaturalness',
  'tattooStability',
  'wardrobeConsistency',
  'architecturalContinuity',
  'cameraMotion',
  'absenceOfDeformations',
  'absenceOfVisualFlickering',
] as const

type CriterionKey = (typeof MULTIMODAL_CRITERIA_KEYS)[number]

/** Critérios que o avaliador de 1 quadro/s nunca pode aprovar (só reprovar falha grosseira). */
const FINE_TEMPORAL_KEYS = new Set<CriterionKey>(['voiceMouthSynchrony', 'labialArticulation'])

export const MULTIMODAL_REVIEW_INSPECTOR_LABEL = 'antigravity_native_video_1fps'

const criterionSchema = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: VERDICTS },
    inspectedTimestampsSec: { type: 'array', items: { type: 'number' } },
    observation: { type: 'string' },
  },
  required: ['verdict', 'inspectedTimestampsSec', 'observation'],
}

export const PERFORMANCE_MULTIMODAL_REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    inspectedFrameCount: { type: 'number' },
    inspectedMotionSegments: {
      type: 'array',
      items: {
        type: 'object',
        properties: { startSec: { type: 'number' }, endSec: { type: 'number' }, observation: { type: 'string' } },
        required: ['startSec', 'endSec', 'observation'],
      },
    },
    criteria: {
      type: 'object',
      properties: Object.fromEntries([
        ...[...MULTIMODAL_CRITERIA_KEYS, 'instrumentPerformance'].map((k) => [k, criterionSchema]),
        ['atmosphericRealism', criterionSchema],
      ]),
      required: [...MULTIMODAL_CRITERIA_KEYS, 'instrumentPerformance'],
    },
  },
  required: ['inspectedFrameCount', 'inspectedMotionSegments', 'criteria'],
}

function toCriterion(raw: unknown, fallbackObservation: string): QualitativeCriterionAssessment {
  const r = (raw ?? {}) as Record<string, unknown>
  const verdict = VERDICTS.includes(r.verdict as QualitativeCriterionVerdict)
    ? (r.verdict as QualitativeCriterionVerdict)
    : 'needs_human_review'
  const ts = Array.isArray(r.inspectedTimestampsSec)
    ? (r.inspectedTimestampsSec as unknown[]).map(Number).filter((n) => Number.isFinite(n))
    : []
  const observation = typeof r.observation === 'string' && r.observation.trim() ? r.observation.trim() : fallbackObservation
  return { verdict, isSubjectiveAiAssessment: true, inspectedTimestampsSec: ts, observation }
}

/**
 * Normaliza a resposta do agente sem inventar nada: veredito ausente/inválido vira `needs_human_review`;
 * critérios de sincronia fina nunca saem como aprovados.
 */
export function normalizePerformanceMultimodalReview(
  raw: Record<string, unknown>,
  input: Pick<PerformanceMultimodalReviewInput, 'sceneKind'>,
  inspectedAtIso = new Date().toISOString(),
): PerformanceMultimodalReview {
  const criteriaRaw = (raw.criteria ?? {}) as Record<string, unknown>
  const crit = {} as Record<CriterionKey, QualitativeCriterionAssessment>
  for (const key of MULTIMODAL_CRITERIA_KEYS) {
    const c = toCriterion(criteriaRaw[key], 'Sem observação do avaliador.')
    if (FINE_TEMPORAL_KEYS.has(key)) {
      if (input.sceneKind !== 'vocal') {
        c.verdict = 'not_applicable'
      } else if (c.verdict !== 'fail_regenerate') {
        c.verdict = 'needs_human_review'
        c.observation = `Não avaliado com precisão: o avaliador recebe ~1 quadro/s, insuficiente para sincronia labial (24 fps). Observação do agente: ${c.observation}`
      }
    }
    crit[key] = c
  }
  const segmentsRaw = Array.isArray(raw.inspectedMotionSegments) ? (raw.inspectedMotionSegments as unknown[]) : []
  const inspectedMotionSegments = segmentsRaw
    .map((s) => s as Record<string, unknown>)
    .map((s) => ({
      startSec: Number(s.startSec),
      endSec: Number(s.endSec),
      observation: String(s.observation ?? '').trim(),
    }))
    .filter((s) => Number.isFinite(s.startSec) && Number.isFinite(s.endSec) && s.endSec > s.startSec)
  const instrumentRaw = criteriaRaw.instrumentPerformance
  let instrumentPerformance: QualitativeCriterionAssessment | null =
    input.sceneKind === 'instrumental' ? toCriterion(instrumentRaw, 'Sem observação do avaliador.') : null
  if (instrumentPerformance && instrumentPerformance.verdict === 'pass') {
    // Postura/mãos/instrumento são visíveis a 1 quadro/s; o ritmo da execução não.
    instrumentPerformance = {
      ...instrumentPerformance,
      verdict: 'pass_with_observation',
      observation: `${instrumentPerformance.observation} (sincronia rítmica com o áudio não é avaliável a ~1 quadro/s)`,
    }
  }
  const atmosphericRealism = criteriaRaw.atmosphericRealism
    ? toCriterion(criteriaRaw.atmosphericRealism, 'Sem observação de realismo atmosférico.')
    : undefined
  return {
    assessment: {
      assessmentKind: 'subjective_multimodal_ai_inspection',
      inspectorModelLabel: MULTIMODAL_REVIEW_INSPECTOR_LABEL,
      inspectedAtIso,
      inspectedFrameCount: Math.max(0, Math.floor(Number(raw.inspectedFrameCount) || 0)),
      inspectedMotionSegments,
      ...crit,
      ...(atmosphericRealism ? { atmosphericRealism } : {}),
    },
    instrumentPerformance,
    inspectorNote:
      'Avaliação visual em movimento a ~1 quadro/s pelo agente Antigravity; sincronia labial fina e ritmo instrumental não são avaliáveis com este recurso.',
  }
}

function buildPrompt(input: PerformanceMultimodalReviewInput, stagedVideo: string, stagedRefs: string[]): string {
  const dur = input.durationSec.toFixed(2)
  return [
    `Você é o supervisor de QC de um videoclipe profissional. Assista ao vídeo "${stagedVideo}" (cena ${input.sceneId}, ${input.sceneKind === 'vocal' ? 'performance VOCAL do cantor' : 'performance INSTRUMENTAL de músico'}, ${dur} s) diretamente, sem executar comandos de terminal.`,
    stagedRefs.length > 0
      ? `Referências oficiais aprovadas (identidade, figurino, tatuagens, instrumento, cenário): ${stagedRefs.map((p) => `"${p}"`).join(', ')}. O primeiro é o frame inicial aprovado da própria cena.`
      : 'Não há referências anexadas: avalie a consistência interna ao longo do vídeo.',
    'Você recebe o vídeo amostrado a cerca de 1 quadro por segundo. Avalie SOMENTE o que é visível nesses quadros. Não use o áudio para decidir nada.',
    'Para cada critério, devolva verdict (pass | pass_with_observation | fail_regenerate | needs_human_review | not_applicable), os instantes (s) realmente inspecionados e uma observação objetiva em Português.',
    '- facialIdentityStartMidEnd: o rosto é o mesmo artista da referência no início, meio e fim (cite pelo menos 3 instantes).',
    '- temporalIdentityDrift: o rosto/corpo muda de identidade ao longo do tempo?',
    '- voiceMouthSynchrony e labialArticulation: você NÃO consegue medir sincronia a 1 quadro/s. Use fail_regenerate SOMENTE para falha grosseira visível (boca imóvel em todos os quadros numa cena vocal, boca deformada/derretida); caso contrário use needs_human_review.',
    '- teethAnatomy, eyeMovement, absenceOfDeformations: dentes, olhos, mãos, dedos e membros sem deformações, fusões ou derretimentos.',
    '- walkNaturalness: not_applicable se ninguém caminha.',
    '- tattooStability, wardrobeConsistency: tatuagens (sem espelhamento) e figurino iguais à referência ao longo do vídeo.',
    '- architecturalContinuity, cameraMotion, absenceOfVisualFlickering: cenário consistente, câmera estável/intencional, sem cintilação de textura.',
    '- atmosphericRealism: atmosfera natural, limpa e fisicamente plausível; use fail_regenerate para partículas artificiais flutuantes não solicitadas, poeira decorativa excessiva, névoa/haze artificial, fumaça sem origem física, raios volumétricos exagerados ou aparência artificial de IA. NÃO reprove fenômenos naturais motivados pela cena (chuva em tempestade, neve no inverno, fumaça de fogueira real, poeira de veículo em estrada de terra, névoa natural de montanha ou fumaça de palco prevista).',
    `- instrumentPerformance: ${input.sceneKind === 'instrumental' ? 'instrumento correto (modelo/cor da referência), mãos e dedos anatomicamente corretos, postura de execução plausível.' : 'not_applicable (cena vocal).'}`,
    `Informe inspectedFrameCount (quantos quadros você realmente viu) e pelo menos 3 inspectedMotionSegments (início, meio e fim, ≥ 1,0 s cada, dentro de 0–${dur} s) com o que acontece em cada trecho.`,
    'Use fail_regenerate para qualquer descaracterização do artista, pessoa extra, figurino/instrumento errado ou deformação visível. Não invente: se não conseguir ver, use needs_human_review.',
    'Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
  ].join('\n')
}

type StructuredStepRunner = Pick<AntigravityService, 'initialize' | 'runAiStudioStructuredStep'>

export function createRoutedPerformanceMultimodalReviewer(deps: {
  productionConfig?: {
    primaryAiDirector?: AiStudioPrimaryDirectorConfig | null
    editingDirectorProvider?: EditingDirectorProvider
  } | null
  agy?: StructuredStepRunner
}): PerformanceMultimodalReviewer {
  const director = resolveEffectiveStageDirector(deps.productionConfig, 'visual_qc')
  if (director.provider !== 'antigravity') {
    // Política fail-closed (P01): Claude e Codex não recebem MP4 nativo a 1 fps via CLI;
    // nunca faz fallback silencioso para Antigravity. Retorna null para que o QC preserve
    // revisão determinística/humana honesta até inspeção por keyframes dedicada.
    return async (input) => {
      logger.info('ai_studio.performance_multimodal_review.native_video_unsupported_no_fallback', {
        sceneId: input.sceneId,
        selectedProvider: director.provider,
        note: `${formatAiStudioDirectorProviderLabel(director.provider)} não suporta leitura direta de MP4 nativo no CLI; fallback silencioso para Antigravity bloqueado.`,
      })
      return null
    }
  }
  return createAgyPerformanceMultimodalReviewer(deps.agy)
}

export function createAgyPerformanceMultimodalReviewer(agy?: StructuredStepRunner): PerformanceMultimodalReviewer {
  let service: StructuredStepRunner | null = agy ?? null
  return async (input) => {
    if (!fs.existsSync(input.videoPath)) return null
    service ??= new AntigravityService()
    const status = await service.initialize()
    if (!status.authenticated || !status.connected) {
      logger.warn('ai_studio.performance_multimodal_review.unavailable', { sceneId: input.sceneId })
      return null
    }
    const stagingDir = path.join(
      input.workDir,
      `_mm_review_${input.sceneId.replace(/[^\w-]+/g, '_')}_${crypto.randomUUID().slice(0, 6)}`,
    )
    fs.mkdirSync(stagingDir, { recursive: true })
    try {
      const stagedVideo = path.join(stagingDir, `00_VIDEO_${input.sceneId.replace(/[^\w-]+/g, '_')}${path.extname(input.videoPath) || '.mp4'}`)
      fs.copyFileSync(input.videoPath, stagedVideo)
      const stagedRefs: string[] = []
      input.referenceImagePaths.forEach((ref, idx) => {
        if (!ref || !fs.existsSync(ref)) return
        const dest = path.join(stagingDir, `${String(idx + 1).padStart(2, '0')}_REF${path.extname(ref) || '.png'}`)
        fs.copyFileSync(ref, dest)
        stagedRefs.push(dest)
      })
      const raw = await service.runAiStudioStructuredStep({
        schemaFile: 'ai-studio-performance-multimodal-review-schema.json',
        schema: PERFORMANCE_MULTIMODAL_REVIEW_SCHEMA,
        prompt: buildPrompt(input, stagedVideo, stagedRefs),
        invalidMessage: 'Agente de QC multimodal de performance não retornou JSON válido.',
        allowedProjectRoot: input.workDir,
        inspectSubdirs: [stagingDir],
        timeoutMs: 240_000,
        printTimeout: '4m',
        effort: 'low',
      })
      return normalizePerformanceMultimodalReview(raw, input)
    } catch (err) {
      logger.warn('ai_studio.performance_multimodal_review.failed', {
        sceneId: input.sceneId,
        error: err instanceof Error ? err.message : String(err),
      })
      return null
    } finally {
      cleanupIsolatedSessionDir(stagingDir)
    }
  }
}

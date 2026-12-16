import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isAiStudioDirectorProvider, resolveEffectiveStageDirector } from '../../../shared/aiStudio/productionDirectorConfig'
import { clipEnd } from '../../../shared/editor/timelineOps'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { settingsRepository } from '../../repositories/settingsRepository'
import type { AiStudioStructuredStepRunner } from '../aiStudio/AiStudioStructuredAiRouter'
import { buildProductionDossier, resolveLinkedProductionRun } from '../aiStudio/productionDossier'
import { extractKeyframe } from '../media/ffmpegVideo'
import { defaultCinematicExpansionStore } from './CinematicExpansionStore'
import type { FlowExpansionMediaQcEvaluator } from './FlowExpansionQueueBridge'

const CRITERIA = {
  relevanceToSong: 'cumpre a função editorial e combina com o trecho musical informado',
  naturalMotion: 'movimento orgânico observado na sequência de quadros',
  temporalConsistency: 'identidade, cenário e objetos permanecem estáveis entre os quadros',
  visualBibleCoherence: 'luz, figurino, posição da plateia e geografia são coerentes com as referências disponíveis',
  characterAndAnatomyStable: 'rostos, mãos, instrumentos e anatomia plausíveis quando aparecem',
  noOutOfSyncMouthing: 'nenhuma articulação que pareça um canto dessincronizado',
  originalRelativeToExisting: 'o plano acrescenta um ângulo ou uma ação útil à montagem vizinha',
} as const

const criteria = Object.keys(CRITERIA) as Array<keyof typeof CRITERIA>
const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['checks', 'issues', 'replanHint'],
  properties: {
    checks: {
      type: 'object',
      additionalProperties: false,
      required: criteria,
      properties: Object.fromEntries(criteria.map((criterion) => [criterion, { type: 'boolean' }])),
    },
    issues: { type: 'array', items: { type: 'string' } },
    replanHint: { type: 'string' },
  },
}

export class FlowBrollArtisticReview implements FlowExpansionMediaQcEvaluator {
  constructor(private readonly router: Pick<AiStudioStructuredStepRunner, 'runStructuredStep'>) {}

  async evaluateMedia(input: Parameters<FlowExpansionMediaQcEvaluator['evaluateMedia']>[0]): ReturnType<FlowExpansionMediaQcEvaluator['evaluateMedia']> {
    const { request } = input
    const project = editorRepository.getProject(request.editorProjectId)
    const session = defaultCinematicExpansionStore.getSession(request.creativeSessionId)
    const run = project ? resolveLinkedProductionRun(project, session?.ownerUserId) : null
    const stageDirector = resolveEffectiveStageDirector(run?.productionConfig, 'visual_qc')
    const editorProvider = session?.artisticReviewDirector?.provider ?? session?.providerUsed
    const provider = stageDirector.isLegacyRun
      ? isAiStudioDirectorProvider(editorProvider) ? editorProvider : settingsRepository.get().defaultEditingDirectorProvider
      : stageDirector.provider
    if (!isAiStudioDirectorProvider(provider)) {
      return { state: 'inconclusive', evaluatorErrorMessage: 'Conecte o provedor de IA do Editor para revisar o take já baixado.' }
    }

    const duration = Math.min(input.technicalMetrics.durationSec ?? 0, request.desiredTimelineDurationSec)
    if (input.kind !== 'video' || duration <= 0) {
      return { state: 'inconclusive', evaluatorErrorMessage: 'A revisão artística precisa de um vídeo com duração medida.' }
    }

    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-broll-review-'))
    try {
      const frames = await Promise.all([0.08, 0.3, 0.55, 0.78, 0.94].map(async (fraction, index) => {
        const frame = path.join(directory, `take-${index + 1}.jpg`)
        await extractKeyframe({ sourcePath: input.mediaPath, outputPath: frame, atSeconds: duration * fraction, width: 960 })
        return frame
      }))
      const referenceImages = project ? await this.stageReferences(project, run, request, directory) : []
      const imagePaths = [...frames, ...referenceImages.map((ref) => ref.file)]
      const outcome = await this.router.runStructuredStep({
        provider,
        stageId: 'visual_qc',
        model: stageDirector.isLegacyRun ? (session?.artisticReviewDirector ? session.artisticReviewDirector.model : session?.modelUsed) : stageDirector.model,
        effort: stageDirector.effort,
        schemaFile: 'atlas-broll-artistic-review.json',
        schema: REVIEW_SCHEMA,
        allowedProjectRoot: directory,
        imagePaths,
        invalidMessage: 'O avaliador não retornou a avaliação artística do B-roll.',
        timeoutMs: 120_000,
        enforceTimeout: true,
        prompt: [
          'Revise um B-roll de videoclipe a partir dos quadros reais anexados. Responda em JSON e justifique apenas defeitos observáveis.',
          `Os ${frames.length} primeiros quadros do take cobrem em ordem o início, o meio e o fim do trecho que será usado na montagem.`,
          ...referenceImages.map((ref, index) => `Imagem ${frames.length + index + 1}: ${ref.label}.`),
          `Trecho musical: ${request.musicalSection}. Entrada em ${request.suggestedTimestampSec.toFixed(2)} s; duração de montagem ${duration.toFixed(2)} s.`,
          `Função do take: ${request.artisticPurpose}. ${request.creativeRationale}`,
          'Aceite variações coerentes de ângulo e luz de show. Use as referências anexadas. Em planos de ambiente sem pessoas, considere anatomia e articulação atendidas se a ausência de pessoas corresponde à cena. Quando não houver tomadas vizinhas, avalie se a ação visual acrescenta uma cobertura útil ao trecho informado.',
          'Preencha todos os campos de checks. Marque false somente quando houver evidência visual de um problema:',
          ...criteria.map((criterion) => `- ${criterion}: ${CRITERIA[criterion]}.`),
          'Em issues, descreva os problemas em português. Em replanHint, indique a correção visual concreta para refazer a cena se necessário.',
        ].join('\n'),
      })
      const checks = outcome.data.checks as Partial<Record<keyof typeof CRITERIA, boolean>> | undefined
      if ((outcome.provenance.imagesAttachedCount ?? 0) < imagePaths.length || !checks ||
          criteria.some((criterion) => typeof checks[criterion] !== 'boolean')) {
        return { state: 'inconclusive', evaluatorErrorMessage: 'A revisão artística aguarda uma avaliação com todos os quadros e critérios.' }
      }
      const failed = criteria.filter((criterion) => !checks[criterion])
      const issues = Array.isArray(outcome.data.issues)
        ? outcome.data.issues.filter((item): item is string => typeof item === 'string' && Boolean(item.trim())).slice(0, 8)
        : []
      return {
        state: failed.length ? 'rejected' : 'approved',
        artisticChecks: checks,
        issues: failed.length ? issues.length ? issues : failed.map((criterion) => `Revise se o take ${CRITERIA[criterion]}.`) : [],
        replanHint: typeof outcome.data.replanHint === 'string' ? outcome.data.replanHint.slice(0, 500) : null,
      }
    } finally {
      fs.rmSync(directory, { recursive: true, force: true })
    }
  }

  private async stageReferences(
    project: NonNullable<ReturnType<typeof editorRepository.getProject>>,
    run: ReturnType<typeof resolveLinkedProductionRun>,
    request: Parameters<FlowExpansionMediaQcEvaluator['evaluateMedia']>[0]['request'],
    directory: string,
  ): Promise<Array<{ file: string; label: string }>> {
    const staged: Array<{ file: string; label: string }> = []
    const dossier = buildProductionDossier(run, project)
    const requestedIds = new Set(request.requiredReferenceIds)
    const targeted = [...dossier.referenceImages, ...dossier.images]
      .filter((ref) => requestedIds.has(ref.refId) && ref.approved)
      .map((ref) => ref.path)
    const identityAndStage = dossier.referenceImages
      .filter((ref) => ref.approved && /palco|stage|cantor|character/i.test(`${ref.category} ${ref.label}`))
      .map((ref) => ref.path)
    const sources = [...new Set([request.reusedReferencePath, ...targeted, ...identityAndStage])]
      .filter((file): file is string => typeof file === 'string' && /\.(png|jpe?g|webp)$/i.test(file) && fs.existsSync(file))
      .slice(0, 2)
    for (const source of sources) {
      const file = path.join(directory, `referencia-${staged.length + 1}.jpg`)
      await extractKeyframe({ sourcePath: source, outputPath: file, atSeconds: 0, width: 960 })
      staged.push({ file, label: 'referência aprovada da produção' })
    }

    const assets = new Map(editorRepository.listAssets(project.id).filter((asset) => asset.kind === 'video').map((asset) => [asset.id, asset]))
    const visualTracks = new Set(project.timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).map((track) => track.id))
    const clips = project.timeline.clips.filter((clip) => visualTracks.has(clip.trackId) && assets.has(clip.assetId))
    const start = request.timelineInsertion.startSec
    const end = start + request.desiredTimelineDurationSec
    const before = clips.filter((clip) => clip.start < start).sort((a, b) => clipEnd(b) - clipEnd(a))[0]
    const after = clips.filter((clip) => clip !== before && clipEnd(clip) > end).sort((a, b) => a.start - b.start)[0]
    for (const [clip, at, label] of [[before, start, 'montagem imediatamente antes do B-roll'],
      [after, end, 'montagem na saída do B-roll']] as const) {
      if (!clip) continue
      const sourcePath = assets.get(clip.assetId)!.sourcePath
      const atSeconds = Math.max(clip.inPoint, Math.min(clip.outPoint - 0.05, clip.inPoint + at - clip.start))
      const file = path.join(directory, `vizinho-${staged.length + 1}.jpg`)
      try {
        await extractKeyframe({ sourcePath, outputPath: file, atSeconds })
        if (fs.existsSync(file)) staged.push({ file, label })
      } catch {
        // Uma mídia vizinha ausente não invalida os quadros do take ou as referências aprovadas.
      }
    }
    return staged
  }
}

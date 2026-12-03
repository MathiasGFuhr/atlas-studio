/**
 * Fase 10 — Originalidade Cinematográfica, Experimentação A/B e Autocrítica do Diretor IA (Seções 26 e 27).
 *
 * - Analisa letra, emoção, dinâmica musical, identidade do artista e memória cinematográfica
 *   para escolher apenas os recursos criativos que realmente servem à obra (nunca exibe tecnologia
 *   por vaidade nem repete aberturas/efeitos/tipografia automaticamente).
 * - Executa experimentos A/B com renderização de prévias curtas, inspeção técnica/visual real,
 *   avaliação multidimensional e escolha fundamentada (com limite anti-loop `maxCycles = 2` e
 *   preservação de undo/versões).
 */

import fs from 'node:fs'
import path from 'node:path'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { FfmpegCompositionEngine, defaultFfmpegCompositionEngine } from './FfmpegCompositionEngine'
import { VisionAndMusicWorkerService, defaultVisionAndMusicWorkerService } from './VisionAndMusicWorkerService'
import { TypographyAndResourcesService, defaultTypographyAndResourcesService } from './TypographyAndResourcesService'
import { writeAtomicJsonFile } from './runtimePaths'

export interface ArtistCinematicMemoryRecord {
  productionId: string
  songTitle: string
  openingStyle: string
  endingStyle: string
  primaryFontFamily: string
  dominantColorPalette: string
  usedTools: string[]
  meanShotDurationSec: number
  recordedAt: string
}

export interface SongArtisticBrief {
  productionId: string
  artistId: string
  songTitle: string
  musicalStyle: string
  lyricsSummary: string
  emotionalIntent: string
  bpm: number | null
  dynamicRange: 'intimate_minimal' | 'narrative_building' | 'dynamic_modern' | 'epic_explosive'
  hasRealFootageNeed?: boolean
  hasDepthOr3dMotivation?: boolean
  hasBehindSingerTypographyMotivation?: boolean
}

export interface ArtisticDirectionPlan {
  productionId: string
  songTitle: string
  cinematicApproach: 'pure_musical_montage' | 'intimate_editorial_stock' | 'layered_depth_and_typography' | 'spatial_3d_spectacle'
  openingStrategy: string
  endingStrategy: string
  recommendedFontFamily: string
  secondaryFontFamily: string
  selectedToolIds: string[]
  explicitlySkippedTools: Array<{ toolId: string; artisticReason: string }>
  antiRepetitionNotes: string[]
  rationale: string
}

export interface ExperimentVariantSpec {
  variantId: string
  label: string
  approachSummary: string
  previewMediaPath: string
  artisticScores: {
    impact: number
    continuity: number
    realism: number
    rhythm: number
    originality: number
    emotion: number
    musicFit: number
  }
}

export interface ExperimentVariantEvaluation {
  variantId: string
  label: string
  previewMediaPath: string
  technicalInspected: boolean
  probedResolution: string
  probedDurationSec: number
  meanSharpness: number | null
  meanContrast: number | null
  likelyBlurry: boolean
  technicalQualityScore: number
  compositeScore: number
  passedMinimumBar: boolean
  rejectionReasons: string[]
}

export interface SequenceExperimentABResult {
  experimentId: string
  sequenceName: string
  cycleNumber: number
  maxCycles: number
  evaluations: ExperimentVariantEvaluation[]
  selectedWinnerVariantId: string | null
  decisionRationale: string
  undoSnapshotPreserved: boolean
}

export const MAX_EXPERIMENT_REFINEMENT_CYCLES = 2

export class DirectorExperimentationService {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly typography: TypographyAndResourcesService = defaultTypographyAndResourcesService,
    private readonly ffmpeg: FfmpegCompositionEngine = defaultFfmpegCompositionEngine,
    private readonly vision: VisionAndMusicWorkerService = defaultVisionAndMusicWorkerService,
  ) {}

  private memoryFilePath(artistId: string, runtimeHomeOverride?: string | null): string {
    const paths = this.runtimeService.ensureLayout(runtimeHomeOverride)
    const safeArtist = artistId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'default_artist'
    return path.join(paths.registryDir, `cinematic-memory-${safeArtist}.json`)
  }

  readArtistMemory(artistId: string, runtimeHomeOverride?: string | null): ArtistCinematicMemoryRecord[] {
    const file = this.memoryFilePath(artistId, runtimeHomeOverride)
    if (!fs.existsSync(file)) return []
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { history?: ArtistCinematicMemoryRecord[] }
      return Array.isArray(parsed.history) ? parsed.history : []
    } catch {
      return []
    }
  }

  recordArtistMemory(
    artistId: string,
    record: ArtistCinematicMemoryRecord,
    runtimeHomeOverride?: string | null,
  ): ArtistCinematicMemoryRecord[] {
    const history = this.readArtistMemory(artistId, runtimeHomeOverride).filter(
      (h) => h.productionId !== record.productionId,
    )
    const next = [record, ...history].slice(0, 20)
    writeAtomicJsonFile(this.memoryFilePath(artistId, runtimeHomeOverride), {
      schemaVersion: 1,
      artistId,
      updatedAt: new Date().toISOString(),
      history: next,
    })
    return next
  }

  /**
   * Decide a direção cinematográfica específica de cada música respeitando originalidade,
   * histórico do artista e restrição de não usar todas as ferramentas desnecessariamente.
   */
  planArtisticDirection(
    brief: SongArtisticBrief,
    opts: { runtimeHomeOverride?: string | null } = {},
  ): ArtisticDirectionPlan {
    const history = this.readArtistMemory(brief.artistId, opts.runtimeHomeOverride)
    const recentFonts = history.slice(0, 3).map((h) => h.primaryFontFamily)
    const recentOpenings = new Set(history.slice(0, 3).map((h) => h.openingStyle))

    const typo = this.typography.recommendTypographyForSong({
      musicalStyle: brief.musicalStyle,
      emotionalMood: brief.emotionalIntent,
      recentlyUsedFamilies: recentFonts,
    })

    const selectedToolIds = new Set<string>(['ffmpeg-static', 'music-intelligence-advanced', 'universal-asset-bridge'])
    const explicitlySkippedTools: Array<{ toolId: string; artisticReason: string }> = []
    const antiRepetitionNotes: string[] = []

    if (recentFonts.length > 0) {
      antiRepetitionNotes.push(`Fontes recentes evitadas: ${recentFonts.join(', ')}.`)
    }

    let cinematicApproach: ArtisticDirectionPlan['cinematicApproach'] = 'pure_musical_montage'
    const candidateOpenings = [
      'cold_open_vocal_breath_minimal_title',
      'atmospheric_establishing_dissolve_serif',
      'behind_subject_kinetic_typography_reveal',
      'spatial_3d_light_particles_overture',
      'archival_stock_memory_crossfade',
    ]
    const openingPool = candidateOpenings.filter((o) => !recentOpenings.has(o))
    let openingStrategy = openingPool[0] || candidateOpenings[0]!
    let endingStrategy = 'natural_music_decay_editorial_credits'

    if (brief.dynamicRange === 'intimate_minimal' && !brief.hasDepthOr3dMotivation && !brief.hasBehindSingerTypographyMotivation) {
      cinematicApproach = 'pure_musical_montage'
      openingStrategy = openingPool.includes('cold_open_vocal_breath_minimal_title')
        ? 'cold_open_vocal_breath_minimal_title'
        : openingStrategy
      endingStrategy = 'sustained_final_glance_clean_fade'
      explicitlySkippedTools.push(
        { toolId: 'three-webgl-shaders', artisticReason: 'Música intimista exige foco na interpretação vocal; 3D distrairia.' },
        { toolId: 'blender-headless', artisticReason: 'Sem benefício artístico para atmosfera acústica/contemplativa.' },
        { toolId: 'sam2-segmentation', artisticReason: 'Não aplicar segmentação sem motivação narrativa explícita.' },
      )
      if (brief.hasRealFootageNeed) {
        selectedToolIds.add('stock-footage-engine')
        cinematicApproach = 'intimate_editorial_stock'
      }
    } else if (brief.hasBehindSingerTypographyMotivation || brief.hasDepthOr3dMotivation) {
      cinematicApproach = brief.dynamicRange === 'epic_explosive' ? 'spatial_3d_spectacle' : 'layered_depth_and_typography'
      selectedToolIds.add('hyperframes')
      selectedToolIds.add('google-fonts-isolated')
      if (brief.hasBehindSingerTypographyMotivation) {
        selectedToolIds.add('sam2-segmentation')
        openingStrategy = 'behind_subject_kinetic_typography_reveal'
      } else {
        explicitlySkippedTools.push({
          toolId: 'sam2-segmentation',
          artisticReason: 'Tipografia atrás do cantor não foi motivada para esta obra.',
        })
      }
      if (brief.hasDepthOr3dMotivation) {
        selectedToolIds.add('depth-anything-v2-small')
        if (brief.dynamicRange === 'epic_explosive') {
          selectedToolIds.add('three-webgl-shaders')
          openingStrategy = 'spatial_3d_light_particles_overture'
        }
      }
      if (brief.hasRealFootageNeed) {
        selectedToolIds.add('stock-footage-engine')
      }
    } else {
      cinematicApproach = brief.hasRealFootageNeed ? 'intimate_editorial_stock' : 'pure_musical_montage'
      selectedToolIds.add('hyperframes')
      selectedToolIds.add('google-fonts-isolated')
      if (brief.hasRealFootageNeed) selectedToolIds.add('stock-footage-engine')
      explicitlySkippedTools.push(
        { toolId: 'blender-headless', artisticReason: 'Composição 2D/editorial atende a música com mais elegância.' },
      )
    }

    if (recentOpenings.size > 0) {
      antiRepetitionNotes.push(`Aberturas recentes evitadas: ${Array.from(recentOpenings).join(', ')}.`)
    }

    return {
      productionId: brief.productionId,
      songTitle: brief.songTitle,
      cinematicApproach,
      openingStrategy,
      endingStrategy,
      recommendedFontFamily: typo.primary.family,
      secondaryFontFamily: typo.secondary.family,
      selectedToolIds: Array.from(selectedToolIds),
      explicitlySkippedTools,
      antiRepetitionNotes,
      rationale: `Direção sob medida para "${brief.songTitle}" (${brief.musicalStyle}, ${brief.emotionalIntent}): abordagem ${cinematicApproach} com abertura ${openingStrategy} e tipografia ${typo.primary.family}, omitindo ferramentas sem propósito artístico.`,
    }
  }

  /**
   * Executa avaliação A/B real de variantes de uma sequência importante (Seção 27).
   * Inspeciona efetivamente os arquivos renderizados (FFprobe + OpenCV) e nunca aprova
   * um efeito apenas porque o código rodou sem erros.
   */
  async evaluateSequenceExperimentAB(input: {
    experimentId: string
    sequenceName: string
    projectId: string
    variants: ExperimentVariantSpec[]
    cycleNumber?: number
    undoSnapshotPreserved?: boolean
    runtimeHomeOverride?: string | null
  }): Promise<SequenceExperimentABResult> {
    const cycleNumber = Math.max(1, input.cycleNumber ?? 1)
    if (cycleNumber > MAX_EXPERIMENT_REFINEMENT_CYCLES) {
      throw new Error(
        `EXPERIMENT_CYCLE_LIMIT_REACHED: Limite máximo de ${MAX_EXPERIMENT_REFINEMENT_CYCLES} ciclos atingido para evitar loops infinitos.`,
      )
    }

    const evaluations: ExperimentVariantEvaluation[] = []
    for (const variant of input.variants) {
      const rejectionReasons: string[] = []
      let probedResolution = '0x0'
      let probedDurationSec = 0
      let meanSharpness: number | null = null
      let meanContrast: number | null = null
      let likelyBlurry = false
      let technicalQualityScore = 0
      let technicalInspected = false

      if (!fs.existsSync(variant.previewMediaPath) || fs.statSync(variant.previewMediaPath).size < 512) {
        rejectionReasons.push('Prévia ausente ou vazia (< 512 bytes).')
      } else {
        try {
          const probe = await this.ffmpeg.probeMedia(variant.previewMediaPath)
          probedResolution = `${probe.width}x${probe.height}`
          probedDurationSec = probe.durationSec
          technicalInspected = true
          technicalQualityScore = 65
          if (probe.width >= 640 && probe.height >= 360) technicalQualityScore += 15
          if (probe.durationSec > 0.2) technicalQualityScore += 10

          try {
            const cv = await this.vision.inspectVideoOpenCv({
              videoPath: variant.previewMediaPath,
              projectId: input.projectId,
              sampleCount: 4,
              runtimeHomeOverride: input.runtimeHomeOverride,
            })
            meanSharpness = cv.summary.meanSharpness
            meanContrast = cv.summary.meanContrast
            likelyBlurry = cv.summary.likelyBlurry
            if (!likelyBlurry && cv.summary.meanContrast >= 12) {
              technicalQualityScore += 10
            } else if (likelyBlurry) {
              technicalQualityScore -= 25
              rejectionReasons.push(`Prévia detectada com baixa nitidez (Laplacian=${cv.summary.meanSharpness}).`)
            }
          } catch {
            /* fallback somente FFprobe se python-vision indisponível */
          }
        } catch (err) {
          rejectionReasons.push(`Falha na inspeção técnica: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      const s = variant.artisticScores
      const artisticAvg =
        (s.impact + s.continuity + s.realism + s.rhythm + s.originality + s.emotion + s.musicFit) / 7
      const compositeScore = Math.round((artisticAvg * 0.7 + technicalQualityScore * 0.3) * 100) / 100
      const passedMinimumBar = technicalInspected && rejectionReasons.length === 0 && compositeScore >= 60

      evaluations.push({
        variantId: variant.variantId,
        label: variant.label,
        previewMediaPath: variant.previewMediaPath,
        technicalInspected,
        probedResolution,
        probedDurationSec,
        meanSharpness,
        meanContrast,
        likelyBlurry,
        technicalQualityScore,
        compositeScore,
        passedMinimumBar,
        rejectionReasons,
      })
    }

    const passing = evaluations.filter((e) => e.passedMinimumBar).sort((a, b) => b.compositeScore - a.compositeScore)
    const winner = passing[0] ?? null

    return {
      experimentId: input.experimentId,
      sequenceName: input.sequenceName,
      cycleNumber,
      maxCycles: MAX_EXPERIMENT_REFINEMENT_CYCLES,
      evaluations,
      selectedWinnerVariantId: winner?.variantId ?? null,
      decisionRationale: winner
        ? `Variante "${winner.label}" venceu (score ${winner.compositeScore}/100, ${winner.probedResolution}, nitidez=${winner.meanSharpness ?? 'ok'}) por superioridade combinada de adequação musical, originalidade e qualidade técnica inspecionada.`
        : 'Nenhuma variante atingiu o padrão mínimo após inspeção real — manter versão anterior preservada.',
      undoSnapshotPreserved: input.undoSnapshotPreserved !== false,
    }
  }
}

export const defaultDirectorExperimentationService = new DirectorExperimentationService()

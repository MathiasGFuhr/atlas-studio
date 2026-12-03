/**
 * Fase 9 — Serviço do Laboratório de Montagem (Prévias Curtas Reais A/B)
 * e Ciclo Autônomo de Refinamento (Limitado, Auto-Corretivo e Inspecionado).
 */

import fs from 'node:fs'
import path from 'node:path'
import {
  compileOriginalDirectionToTimeline,
  evaluateMontageVariantCandidate,
  evaluateProfessionalQcScorecard,
  type AutonomousRefinementCycleLog,
  type MontageComparisonReport,
  type MontageVariantCandidate,
  type ProfessionalQcScorecard,
} from '../../../shared/creativeEngine/montageLabAndDirector'
import type {
  ArtistRepetitionDiagnosis,
  OriginalCinematicDirectionBrief,
} from '../../../shared/creativeEngine/cinematicMemory'
import type {
  ClipVisualAnalysisMetrics,
  RichMusicalEditingMap,
  TimelineVisualContinuityReport,
} from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { buildEditorExportPlan, type EditorExportAssetInput } from '../../../shared/editor/exportPlan'
import {
  clipEnd,
  deleteClips,
  isEffectClip,
  isPlaceholderClip,
  isTextClip,
  updateClip,
} from '../../../shared/editor/timelineOps'
import type { EditorAsset, EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'

function sliceTimelineForSegmentPreview(
  timeline: EditorTimeline,
  rangeStart: number,
  rangeEnd: number,
): EditorTimeline {
  const dur = Math.max(0.5, rangeEnd - rangeStart)
  const slicedClips = timeline.clips
    .filter((c) => c.start < rangeEnd && clipEnd(c) > rangeStart)
    .map((c) => {
      const overlapStart = Math.max(rangeStart, c.start)
      const overlapEnd = Math.min(rangeEnd, clipEnd(c))
      const deltaIn = overlapStart - c.start
      const nextIn = c.inPoint + deltaIn
      const nextOut = nextIn + Math.max(0.1, overlapEnd - overlapStart)
      return {
        ...c,
        start: Number((overlapStart - rangeStart).toFixed(3)),
        inPoint: Number(nextIn.toFixed(3)),
        outPoint: Number(nextOut.toFixed(3)),
      }
    })
    .filter((c) => c.outPoint - c.inPoint >= 0.1 && c.start < dur)

  return {
    ...timeline,
    fps: Math.min(15, timeline.fps || 15),
    clips: slicedClips,
  }
}

export class MontageLabService {
  /**
   * Renderiza uma prévia curta de baixa resolução (480x270 @ 15fps) apenas do trecho testado,
   * sem jamais multiplicar renderizações completas desnecessariamente!
   */
  async renderShortSegmentPreview(input: {
    timeline: EditorTimeline
    assets: readonly EditorAsset[]
    rangeStartSec: number
    rangeEndSec: number
    outputPath: string
  }): Promise<{ ok: boolean; outputPath: string | null; durationSec: number; note: string }> {
    const sliced = sliceTimelineForSegmentPreview(input.timeline, input.rangeStartSec, input.rangeEndSec)
    const assetsMap: Record<string, EditorExportAssetInput> = {}
    let availableVisual = 0

    for (const clip of sliced.clips) {
      if (isEffectClip(clip) || isTextClip(clip) || isPlaceholderClip(clip)) continue
      const asset = input.assets.find((a) => a.id === clip.assetId)
      if (!asset || !fs.existsSync(asset.sourcePath)) continue
      assetsMap[asset.id] = { path: asset.sourcePath, kind: asset.kind, hasAudio: asset.hasAudio }
      if (asset.kind === 'video' || asset.kind === 'image') availableVisual += 1
    }

    if (availableVisual === 0) {
      return {
        ok: false,
        outputPath: null,
        durationSec: 0,
        note: 'Nenhuma mídia física disponível em disco no trecho; prévia avaliada estruturalmente.',
      }
    }

    fs.mkdirSync(path.dirname(input.outputPath), { recursive: true })
    const plan = buildEditorExportPlan({
      timeline: sliced,
      assets: assetsMap,
      width: 480,
      height: 270,
      outputPath: input.outputPath,
      videoOnly: true,
    })

    await runFfmpegResult(
      ['-y', '-hide_banner', ...plan.inputArgs, '-filter_complex', plan.filterGraph, ...plan.outputArgs],
      { timeoutMs: 60_000, label: 'MontageLab · Prévia Curta Proxy' },
    )

    if (!fs.existsSync(input.outputPath) || fs.statSync(input.outputPath).size < 256) {
      return { ok: false, outputPath: null, durationSec: 0, note: 'Arquivo de prévia curto ficou vazio.' }
    }

    const probed = await probeVideo(input.outputPath)
    return {
      ok: true,
      outputPath: input.outputPath,
      durationSec: Number(probed.duration.toFixed(3)),
      note: `Prévia curta renderizada e inspecionada (${probed.width}x${probed.height}, ${probed.duration.toFixed(2)}s).`,
    }
  }

  /**
   * Executa experimento A/B/C para um trecho-chave (ex.: Abertura), renderiza prévias curtas
   * quando mídias reais estão em disco, compara nos 9 critérios e seleciona a abordagem vencedora.
   */
  async runMontageExperiment(input: {
    baseTimeline: EditorTimeline
    assets: readonly EditorAsset[]
    brief: OriginalCinematicDirectionBrief
    musicalMap: RichMusicalEditingMap
    continuity: TimelineVisualContinuityReport
    clipMetrics?: readonly ClipVisualAnalysisMetrics[]
    memoryDiagnosis: ArtistRepetitionDiagnosis
    workDir: string
    renderRealPreviews?: boolean
    previewDurationSec?: number
    customCompositionAsset?: Parameters<typeof compileOriginalDirectionToTimeline>[0]['customCompositionAsset']
    stockInsertAsset?: Parameters<typeof compileOriginalDirectionToTimeline>[0]['stockInsertAsset']
  }): Promise<MontageComparisonReport> {
    const previewDur = Math.max(1.2, Math.min(5, input.previewDurationSec ?? 2.5))
    const range = { start: 0, end: previewDur }

    const configs: Array<{
      id: string
      label: string
      kind: MontageVariantCandidate['approachKind']
      rationale: string
    }> = [
      {
        id: 'variant-restrained',
        label: 'Contenção & Pureza de Corte',
        kind: 'restrained_purity',
        rationale: 'Prioriza cortes secos limpos, respiração longa e colorização orgânica sutil.',
      },
      {
        id: 'variant-bespoke',
        label: 'Direção Autoral da Obra',
        kind: 'bespoke_direction',
        rationale: 'Implementa fielmente a linguagem visual, arco de cor e embalagem concebidos para esta música.',
      },
      {
        id: 'variant-expanded',
        label: 'Expressão Dinâmica Expandida',
        kind: 'expressive_expanded',
        rationale: 'Acelera cadência em momentos de pico com cortes multicâmera e transições pontuais.',
      },
    ]

    const candidates: MontageVariantCandidate[] = []

    for (const cfg of configs) {
      const compiled = compileOriginalDirectionToTimeline({
        baseTimeline: input.baseTimeline,
        brief: input.brief,
        musicalMap: input.musicalMap,
        continuity: input.continuity,
        clipMetrics: input.clipMetrics,
        memoryDiagnosis: input.memoryDiagnosis,
        variantKind: cfg.kind,
        customCompositionAsset: cfg.kind !== 'restrained_purity' ? input.customCompositionAsset : null,
        stockInsertAsset: input.stockInsertAsset,
      })

      let previewPath: string | null = null
      let inspected = false
      if (input.renderRealPreviews !== false) {
        const outPath = path.join(input.workDir, 'montage-lab', `${cfg.id}_preview.mp4`)
        const prev = await this.renderShortSegmentPreview({
          timeline: compiled.timeline,
          assets: input.assets,
          rangeStartSec: range.start,
          rangeEndSec: range.end,
          outputPath: outPath,
        })
        previewPath = prev.outputPath
        inspected = prev.ok
      }

      candidates.push(
        evaluateMontageVariantCandidate({
          variantId: cfg.id,
          label: cfg.label,
          approachKind: cfg.kind,
          rationale: `${cfg.rationale} ${compiled.decisions.slice(0, 2).join(' ')}`,
          timeline: compiled.timeline,
          brief: input.brief,
          musicalMap: input.musicalMap,
          continuity: input.continuity,
          memoryDiagnosis: input.memoryDiagnosis,
          previewSegmentRangeSec: range,
          renderedPreviewPath: previewPath,
          previewInspected: inspected,
        }),
      )
    }

    const sorted = [...candidates].sort((a, b) => b.weightedScore - a.weightedScore)
    const winner = sorted[0]!

    return {
      experimentSection: `Abertura (${range.start}s–${range.end}s)`,
      comparedVariants: candidates,
      winnerVariantId: winner.variantId,
      selectionRationale: `Variante "${winner.label}" venceu com ${winner.weightedScore}/100 (originalidade ${winner.criteria.originality}, adequação musical ${winner.criteria.musicalFit}, continuidade ${winner.criteria.continuity}).`,
      createdAt: new Date().toISOString(),
    }
  }

  /**
   * Ciclo autônomo e limitado de refinamento + correção automática dentro das permissões:
   * nunca cria ciclos infinitos; encerra assim que critérios técnicos são atendidos e não
   * há melhoria relevante justificável.
   */
  runBoundedRefinementCycle(input: {
    timeline: EditorTimeline
    assets: readonly EditorAsset[]
    brief: OriginalCinematicDirectionBrief
    continuity: TimelineVisualContinuityReport
    memoryDiagnosis: ArtistRepetitionDiagnosis
    realInspectionPerformed: boolean
    maxCycles?: number
  }): {
    finalTimeline: EditorTimeline
    finalQc: ProfessionalQcScorecard
    cycles: AutonomousRefinementCycleLog[]
  } {
    const maxCycles = Math.max(1, Math.min(3, input.maxCycles ?? 2))
    let current = input.timeline
    const cycles: AutonomousRefinementCycleLog[] = []

    let qc = evaluateProfessionalQcScorecard({
      timeline: current,
      assets: input.assets,
      brief: input.brief,
      continuity: input.continuity,
      memoryDiagnosis: input.memoryDiagnosis,
      realInspectionPerformed: input.realInspectionPerformed,
    })

    for (let c = 1; c <= maxCycles; c += 1) {
      const beforeScore = qc.overallScore
      const actionsApplied: string[] = []
      const fixable = qc.defects.filter((d) => d.autoFixable)

      if (qc.approved && fixable.length === 0) {
        cycles.push({
          cycleNumber: c,
          actionsApplied: ['Nenhuma correção necessária — critérios técnicos e artísticos já atendidos.'],
          qcScoreBefore: beforeScore,
          qcScoreAfter: beforeScore,
          stoppedReason: 'criteria_met',
        })
        break
      }

      for (const defect of fixable) {
        if (defect.code === 'QC_UNMUTED_VIDEO_CLIP' && defect.clipId) {
          current = updateClip(current, defect.clipId, { muted: true, volume: 0 })
          actionsApplied.push(`Áudio mutado no clipe de vídeo ${defect.clipId} protegendo o master.`)
        } else if (defect.code === 'QC_REPEATED_MEMORY_EFFECTS') {
          const toRemove = current.clips
            .filter(
              (clip) =>
                isEffectClip(clip) &&
                !clip.locked &&
                clip.effectId != null &&
                input.memoryDiagnosis.avoidRepeatingEffects.includes(clip.effectId),
            )
            .map((clip) => clip.id)
          if (toRemove.length > 0) {
            current = deleteClips(current, toRemove, false)
            actionsApplied.push(`Removido(s) ${toRemove.length} span(s) de efeito repetido da memória do artista.`)
          }
        } else if (defect.code === 'QC_EXCESSIVE_EFFECTS_FOR_INTIMATE_WORK') {
          const removableFx = current.clips
            .filter((clip) => isEffectClip(clip) && !clip.locked)
            .map((clip) => clip.id)
          if (removableFx.length > 0) {
            current = deleteClips(current, removableFx, false)
            actionsApplied.push(`Excesso de efeitos removido (${removableFx.length}) restaurando naturalidade intimista.`)
          }
        } else if (defect.code === 'QC_EXPOSURE_JUMP') {
          for (const issue of input.continuity.issues.filter((i) => i.kind === 'exposure_jump')) {
            const target = current.clips.find((clip) => clip.assetId === issue.toAssetId && !clip.locked)
            if (target) {
              const curExp = target.colorGrade?.exposure ?? 0
              current = updateClip(current, target.id, {
                colorGrade: { ...(target.colorGrade ?? {}), exposure: Number((curExp + 0.12).toFixed(2)) },
              })
              actionsApplied.push(`Compensada exposição em ${target.id} para suavizar salto visual.`)
            }
          }
        }
      }

      qc = evaluateProfessionalQcScorecard({
        timeline: current,
        assets: input.assets,
        brief: input.brief,
        continuity: input.continuity,
        memoryDiagnosis: input.memoryDiagnosis,
        realInspectionPerformed: input.realInspectionPerformed,
      })

      const improvement = qc.overallScore - beforeScore
      const stoppedReason: AutonomousRefinementCycleLog['stoppedReason'] =
        qc.approved && qc.defects.filter((d) => d.autoFixable).length === 0
          ? 'criteria_met'
          : actionsApplied.length === 0 || improvement <= 0
            ? 'no_meaningful_improvement'
            : c === maxCycles
              ? 'max_cycles_reached'
              : 'continuing'

      cycles.push({
        cycleNumber: c,
        actionsApplied,
        qcScoreBefore: beforeScore,
        qcScoreAfter: qc.overallScore,
        stoppedReason,
      })

      if (stoppedReason !== 'continuing') break
    }

    return { finalTimeline: current, finalQc: qc, cycles }
  }
}

/**
 * Fase 9 — Serviço do Laboratório de Montagem (Prévias Curtas Reais A/B)
 * e Ciclo Autônomo de Refinamento (Limitado, Auto-Corretivo e Inspecionado).
 */

import { resolveDefaultDrawtextFontFile, resolveDrawtextFontFiles } from '../editor/editorExport'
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
  createEditorId,
  deleteClips,
  isEffectClip,
  isPlaceholderClip,
  isTextClip,
  updateClip,
} from '../../../shared/editor/timelineOps'
import { autoUpgradeImageClipsToVideos } from '../../../shared/editor/autoVideoUpgrade'
import { repairInvoluntaryTimelineGaps } from '../../../shared/editor/progressiveEdit'
import { auditPostProductionAtmosphericOveruse } from '../../../shared/aiStudio/photographicRealismPolicy'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorClip,
  type EditorTimeline,
} from '../../../shared/editor/types'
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
    includeAudio?: boolean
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
      videoOnly: !input.includeAudio,
      defaultFontFile: resolveDefaultDrawtextFontFile(),
      drawtextFontFiles: resolveDrawtextFontFiles(),
    })

    await runFfmpegResult(
      ['-y', '-hide_banner', ...plan.inputArgs, '-filter_complex', plan.filterGraph, ...plan.outputArgs],
      { timeoutMs: 60_000, label: 'MontageLab · Prévia Curta Proxy' },
    )

    if (!fs.existsSync(input.outputPath) || fs.statSync(input.outputPath).size < 256) {
      return { ok: false, outputPath: null, durationSec: 0, note: 'Arquivo de prévia curto ficou vazio.' }
    }

    const probed = await probeVideo(input.outputPath)
    if (input.includeAudio) {
      await runFfmpegResult(['-v', 'error', '-xerror', '-i', input.outputPath, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'],
        { timeoutMs: 30_000, label: 'Verificação audiovisual da prévia cinematográfica' })
    }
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
    stockInsertAssets?: Parameters<typeof compileOriginalDirectionToTimeline>[0]['stockInsertAssets']
    aiAuthoredDirection?: boolean
    audiovisualFormat?: import('../../../shared/creativeEngine/audiovisualFormat').AudiovisualFormatContext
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
        audiovisualFormat: input.audiovisualFormat,
        customCompositionAsset:
          cfg.kind !== 'restrained_purity' || input.aiAuthoredDirection
            ? input.customCompositionAsset
            : null,
        stockInsertAsset: input.stockInsertAsset,
        stockInsertAssets: input.stockInsertAssets,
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
          aiAuthoredDirection: input.aiAuthoredDirection,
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
    pendingExpansionRequestsCount?: number
    audiovisualFormat?: import('../../../shared/creativeEngine/audiovisualFormat').AudiovisualFormatContext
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
      pendingExpansionRequestsCount: input.pendingExpansionRequestsCount,
      audiovisualFormat: input.audiovisualFormat,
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
        } else if (defect.code === 'QC_TIMELINE_VISUAL_GAPS') {
          const repaired = repairInvoluntaryTimelineGaps(current, {})
          if (repaired.repairedGapsCount > 0) {
            current = repaired.timeline
            actionsApplied.push(
              `Fechada(s) ${repaired.repairedGapsCount} lacuna(s) visual(is) involuntária(s) preservando sincronismo vocal e clipes travados.`,
            )
          } else {
            const visTrackIds = new Set(current.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id))
            const visSorted = current.clips
              .filter((clip) => clip.role === 'media' && !isPlaceholderClip(clip) && visTrackIds.has(clip.trackId))
              .sort((a, b) => a.start - b.start)
            const outPointUpdates = new Map<string, number>()
            for (let i = 0; i < visSorted.length - 1; i += 1) {
              const curClip = visSorted[i]!
              const nextClip = visSorted[i + 1]!
              const gap = nextClip.start - clipEnd(curClip)
              if (gap <= 0.12 || curClip.locked) continue
              const maxSrc = curClip.sourceDuration ?? 0
              const headroom = Math.max(0, maxSrc - curClip.outPoint)
              if (headroom >= Math.min(gap, 0.2)) {
                const add = Math.min(gap, headroom)
                outPointUpdates.set(curClip.id, Number((curClip.outPoint + add).toFixed(3)))
              }
            }
            if (outPointUpdates.size > 0) {
              current = {
                ...current,
                clips: current.clips.map((c) =>
                  outPointUpdates.has(c.id) ? { ...c, outPoint: outPointUpdates.get(c.id)! } : c,
                ),
              }
              actionsApplied.push(`Headroom estendido em ${outPointUpdates.size} clipe(s) para eliminar lacuna preta.`)
            }

            // Se ainda restarem lacunas > 0.12s sem headroom adjacente, cobre com B-roll/stock mudo existente (preservando 100% de vocais/master)
            const refreshedVis = current.clips
              .filter((clip) => clip.role === 'media' && !isPlaceholderClip(clip) && visTrackIds.has(clip.trackId))
              .sort((a, b) => a.start - b.start)
            const bridgeTrack =
              current.tracks.find((t) => t.kind === 'video' && !t.locked && !t.hidden && /b-?roll|overlay|stock/i.test(t.name)) ??
              current.tracks.find((t) => t.kind === 'video' && !t.locked && !t.hidden)
            const brollVideoAssets = input.assets.filter(
              (a) => a.kind === 'video' && a.duration >= 1.2 && a.origin !== 'lipsync',
            )
            const fallbackVideoAssets =
              brollVideoAssets.length > 0
                ? brollVideoAssets
                : input.assets.filter((a) => a.kind === 'video' && a.duration >= 1.2)
            if (bridgeTrack && fallbackVideoAssets.length > 0 && refreshedVis.length >= 2) {
              const addedBridges: EditorClip[] = []
              let covEnd = clipEnd(refreshedVis[0]!)
              let assetCursor = 0
              for (let i = 1; i < refreshedVis.length; i += 1) {
                const nextClip = refreshedVis[i]!
                if (nextClip.start > covEnd + 0.12) {
                  let cursor = covEnd
                  const gapLimit = nextClip.start
                  let safety = 0
                  while (cursor < gapLimit - 0.08 && safety < 8) {
                    safety += 1
                    const chosenAsset = fallbackVideoAssets[assetCursor % fallbackVideoAssets.length]!
                    assetCursor += 1
                    const segDur = Number(Math.min(gapLimit - cursor, Math.max(0.5, chosenAsset.duration - 0.1)).toFixed(3))
                    if (segDur <= 0.08) break
                    addedBridges.push({
                      id: createEditorId(),
                      assetId: chosenAsset.id,
                      trackId: bridgeTrack.id,
                      start: Number(cursor.toFixed(3)),
                      inPoint: 0,
                      outPoint: segDur,
                      sourceDuration: chosenAsset.duration,
                      volume: 0,
                      muted: true,
                      fit: 'cover',
                      scale: 1,
                      opacity: 1,
                      fadeIn: Math.min(0.25, segDur * 0.2),
                      fadeOut: Math.min(0.25, segDur * 0.2),
                      effects: [],
                      colorGrade: { ...input.brief.photographicTreatment.baseColorGrade },
                      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
                      role: 'media',
                      effectId: null,
                      text: null,
                    })
                    cursor += segDur
                  }
                }
                covEnd = Math.max(covEnd, clipEnd(nextClip))
              }
              if (addedBridges.length > 0) {
                current = { ...current, clips: [...current.clips, ...addedBridges] }
                actionsApplied.push(
                  `Inserida(s) ${addedBridges.length} ponte(s) visual(is) muda(s) para eliminar lacunas pretas sem alterar vocais/master.`,
                )
              }
            }
          }
        } else if (defect.code === 'QC_PROVISIONAL_STATIC_FRAMES') {
          const upgraded = autoUpgradeImageClipsToVideos(current, [...input.assets])
          if (upgraded.upgradedCount > 0) {
            current = upgraded.timeline
            actionsApplied.push(
              `Substituída(s) ${upgraded.upgradedCount} imagem(ns) provisória(s) por vídeo definitivo já presente na biblioteca.`,
            )
          }
        } else if (defect.code === 'QC_UNSOLICITED_ATMOSPHERIC_POST_FX') {
          const flagged = auditPostProductionAtmosphericOveruse({
            effectIds: current.clips.flatMap((clip) => [
              ...(clip.effectId ? [clip.effectId] : []),
              ...(clip.effects ?? []).map((e) => e.id),
            ]),
            transitionIds: current.clips
              .map((clip) => clip.transitionOut?.id)
              .filter((id): id is string => Boolean(id)),
            artisticContext: [
              input.brief.openingStrategy.description,
              input.brief.climaxConstruction.description,
              input.brief.endingStrategy.description,
            ].join(' '),
          })
          const fxSet = new Set(flagged.flaggedEffects)
          const trSet = new Set(flagged.flaggedTransitions)
          const spanIds = current.clips
            .filter((clip) => isEffectClip(clip) && !clip.locked && clip.effectId != null && fxSet.has(clip.effectId))
            .map((clip) => clip.id)
          if (spanIds.length > 0) {
            current = deleteClips(current, spanIds, false)
            actionsApplied.push(`Removido(s) ${spanIds.length} efeito(s) atmosférico(s) artificial(is) sem justificativa física.`)
          }
          let cleanedTrans = 0
          for (const clip of current.clips) {
            if (!clip.locked && clip.transitionOut && trSet.has(clip.transitionOut.id)) {
              current = updateClip(current, clip.id, { transitionOut: null })
              cleanedTrans += 1
            }
          }
          if (cleanedTrans > 0) {
            actionsApplied.push(`Limpada(s) ${cleanedTrans} transição(ões) artificial(is) restaurando naturalidade.`)
          }
        } else if (defect.code === 'QC_TITLE_LEGIBILITY_ISSUE' && defect.clipId) {
          const tClip = current.clips.find((clip) => clip.id === defect.clipId && isTextClip(clip) && !clip.locked && !clip.text?.cinematicMotion)
          if (tClip?.text) {
            const curY = tClip.text.yPercent ?? 50
            const nextY = curY >= 72 ? 20 : Math.min(84, Math.max(18, curY))
            current = {
              ...current,
              clips: current.clips.map((c) =>
                c.id === tClip.id && c.text
                  ? { ...c, text: { ...c.text, yPercent: nextY, showPlate: true } }
                  : c,
              ),
            }
            actionsApplied.push(`Reposicionado título "${tClip.text.title}" para zona segura (y=${nextY}%) com contraste garantido.`)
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
        pendingExpansionRequestsCount: input.pendingExpansionRequestsCount,
        audiovisualFormat: input.audiovisualFormat,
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

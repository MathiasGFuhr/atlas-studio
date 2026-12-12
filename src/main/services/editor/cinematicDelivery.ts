import fs from 'node:fs'
import path from 'node:path'
import { bookendMasterDuration, cinematicAttributionText, validateYouTubeEndScreen } from '../../../shared/creativeEngine/cinematicBookends'
import { clipEnd, extractShortTimelineByRange } from '../../../shared/editor/timelineOps'
import type { EditorAsset, EditorCinematicExportVariant, EditorTimeline } from '../../../shared/editor/types'
import { defaultStockFootageEngineService } from '../creativeEngine/StockFootageEngineService'
import { resolveCreativeRuntimeHome } from '../creativeRuntime/runtimePaths'

export function getCinematicAttributions(projectId: string, timeline: EditorTimeline, assets: readonly EditorAsset[], extraDir?: string): string {
  const activeTracks = new Set(timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).map((track) => track.id))
  const clips = timeline.clips.filter((clip) => clip.role === 'media' && activeTracks.has(clip.trackId) && clip.opacity > 0)
  const used = new Set(clips.map((clip) => clip.assetId))
  const usedAssets = assets.filter((asset) => used.has(asset.id))
  const ownedFiles = new Map(usedAssets.map((asset) => [path.resolve(asset.sourcePath), asset]))
  const dirs = new Set([path.join(resolveCreativeRuntimeHome(), 'projects', projectId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48))])
  if (extraDir) dirs.add(extraDir)
  for (const asset of usedAssets) {
    const parent = path.dirname(path.dirname(asset.sourcePath))
    if (path.basename(parent) === 'stock') dirs.add(path.dirname(parent))
  }
  const records = [...dirs].flatMap((dir) => defaultStockFootageEngineService.readProvenanceLedger(dir)).flatMap((record) => {
    const asset = record.localFilePath ? ownedFiles.get(path.resolve(record.localFilePath)) : undefined
    const matching = clips.filter((clip) => clip.creativeMeta?.provenanceId === record.provenanceId || (asset && clip.assetId === asset.id))
    if (!matching.length) return []
    const modifications = new Set(record.modifications ?? [])
    if (matching.some((clip) => clip.inPoint > 0.04 || (clip.sourceDuration != null && clip.outPoint < clip.sourceDuration - 0.04))) modifications.add('Trecho recortado')
    if (matching.some((clip) => clip.colorGrade && Object.keys(clip.colorGrade).length)) modifications.add('Cor ajustada')
    if (matching.some((clip) => clip.scale !== 1 || clip.effects.length)) modifications.add('Enquadramento ou efeitos ajustados')
    return [{ ...record, modifications: [...modifications] }]
  })
  return cinematicAttributionText(records)
}

export function cinematicDeliveryTimeline(timeline: EditorTimeline, variant: EditorCinematicExportVariant): EditorTimeline {
  const applied = timeline.cinematicBookends
  if (!applied) throw new Error('Aplique uma sequência de abertura e encerramento antes de exportar esta versão.')
  const { plan } = applied
  if (variant === 'youtube') {
    if (!plan.youtube) throw new Error('Adicione um guia de tela final ao plano da composição.')
    const duration = bookendMasterDuration(timeline)
    const errors = validateYouTubeEndScreen(plan.youtube, duration, timeline.aspect)
    if (errors.length) throw new Error(errors.join(' '))
    const layerIds = new Set(applied.layerIds)
    const startSec = duration - plan.youtube.durationSec
    return { ...timeline, clips: timeline.clips.filter((clip) => !layerIds.has(clip.id) || !clip.text || clipEnd(clip) <= startSec ||
      !plan.youtube?.placements.some((box) => {
        const x = (clip.text?.xPercent ?? 50) / 100
        const y = (clip.text?.yPercent ?? 50) / 100
        return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height
      })) }
  }
  if (variant === 'composition') return timeline
  const creditLayers = plan.layers.filter((layer) => layer.part === 'credits')
  if (variant === 'credits' && !creditLayers.length) throw new Error('A sequência não tem créditos confirmados para exportar.')
  const bounds = variant === 'credits' ? {
    startSec: Math.min(...creditLayers.map((layer) => layer.startSec)), endSec: Math.max(...creditLayers.map((layer) => layer.endSec)),
  } : plan[variant]
  const clipped = extractShortTimelineByRange(timeline, bounds.startSec, bounds.endSec)
  if (!clipped) throw new Error('O intervalo está vazio.')
  return { ...clipped, aspect: timeline.aspect }
}

export function writeCinematicCompanion(output: string, suffix: string, text: string): string {
  const { dir, name } = path.parse(output)
  for (let index = 1; index <= 100; index += 1) {
    const target = path.join(dir, `${name}${index === 1 ? '' : `-${index}`}${suffix}`)
    try { fs.writeFileSync(target, text, { encoding: 'utf8', flag: 'wx' }); return target } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (fs.readFileSync(target, 'utf8') === text) return target
    }
  }
  throw new Error('Sem nome livre para o arquivo complementar da composição.')
}

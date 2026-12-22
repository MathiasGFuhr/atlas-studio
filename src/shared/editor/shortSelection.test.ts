import { describe, expect, it } from 'vitest'
import { formatTimecode, type EditorTimeline } from './types'
import {
  addTrack,
  clipEnd,
  createEmptyTimeline,
  extractShortTimelineByRange,
  extractTimelineRange,
  insertAssetClip,
  insertEffectClip,
  insertTextClip,
  makeWatermark,
  setClipTransition,
  timelineDuration,
  updateClip,
  updateTrack,
  upsertWatermark,
} from './timelineOps'
import { buildEditorExportPlan } from './exportPlan'
import { AUTO_CAPTION_TEMPLATE_ID } from './autoCaptions'
import {
  SHORT_DURATION_PRESETS,
  applyManualDurationTimecode,
  applyManualEndTimecode,
  applyManualStartTimecode,
  applyShortDurationPreset,
  clampShortRange,
  clientXToTimelineTime,
  collectShortSnapCandidates,
  dragShortEndHandle,
  dragShortRegion,
  dragShortStartHandle,
  formatExportRangeTag,
  matchingShortPreset,
  parseShortTimecode,
  quantizeTimeToFrame,
  resetShortRange,
  resolveDefaultShortRange,
  timeToTimelineX,
  timelineRangePixelBox,
} from './shortSelection'

function makeAsset(id: string, kind: 'video' | 'audio' | 'image', duration: number) {
  return { id, kind, duration }
}

function buildMultiTrackProject(fps = 30): EditorTimeline {
  let timeline = createEmptyTimeline('16:9', fps)

  // Faixa de vídeo principal (0..120s em dois clipes: 0..50 e 50..120)
  const v1 = insertAssetClip(timeline, makeAsset('vid-1', 'video', 50), { start: 0 })
  timeline = v1.timeline
  timeline = updateClip(timeline, v1.clipId, { fadeIn: 0.5, fadeOut: 1.0 })
  timeline = setClipTransition(timeline, v1.clipId, { id: 'fade', duration: 1.0 })
  const v2 = insertAssetClip(timeline, makeAsset('vid-2', 'video', 70), { start: 50 })
  timeline = v2.timeline

  // Segunda faixa de vídeo (sobreposição visível 15..45s)
  const overlayTrack = addTrack(timeline, 'video')
  timeline = overlayTrack.timeline
  const vOverlay = insertAssetClip(timeline, makeAsset('vid-overlay', 'video', 30), {
    trackId: overlayTrack.trackId,
    start: 15,
  })
  timeline = updateClip(vOverlay.timeline, vOverlay.clipId, { opacity: 0.8, scale: 0.9 })

  // Terceira faixa de vídeo OCULTA (deve ser respeitada na composição)
  const hiddenTrack = addTrack(timeline, 'video')
  timeline = updateTrack(hiddenTrack.timeline, hiddenTrack.trackId, { hidden: true })
  const vHidden = insertAssetClip(timeline, makeAsset('vid-hidden', 'video', 40), {
    trackId: hiddenTrack.trackId,
    start: 10,
  })
  timeline = vHidden.timeline

  // Faixa de efeitos / ajuste de cor (10..60s)
  const fx = insertEffectClip(timeline, 'cinematic', { start: 10, duration: 50 })
  timeline = fx.timeline

  // Faixa de títulos (18..28s) + legendas (20..24.5s e 32..36s)
  const title = insertTextClip(timeline, 'caption-clean', { start: 18, duration: 10 })
  timeline = title.timeline
  const cap1 = insertTextClip(timeline, AUTO_CAPTION_TEMPLATE_ID, { start: 20, duration: 4.5 })
  timeline = cap1.timeline
  const cap2 = insertTextClip(timeline, AUTO_CAPTION_TEMPLATE_ID, { start: 32, duration: 4 })
  timeline = cap2.timeline

  // Faixa de áudio principal (0..120s) + segunda faixa de áudio SILENCIADA
  const audioMain = insertAssetClip(timeline, makeAsset('music-main', 'audio', 120), { start: 0 })
  timeline = audioMain.timeline
  const mutedAudioTrack = addTrack(timeline, 'audio')
  timeline = updateTrack(mutedAudioTrack.timeline, mutedAudioTrack.trackId, { muted: true })
  const audioMuted = insertAssetClip(timeline, makeAsset('sfx-muted', 'audio', 30), {
    trackId: mutedAudioTrack.trackId,
    start: 10,
  })
  timeline = audioMuted.timeline

  // Marca d'água + marcadores musicais
  timeline = upsertWatermark(timeline, makeWatermark('wm-logo', { corner: 'top-right', opacity: 0.7 }))
  timeline = {
    ...timeline,
    musicalCuts: [
      { timeSec: 12.5, kind: 'section', label: 'Refrão 1' },
      { timeSec: 42.5, kind: 'section', label: 'Ponte' },
      { timeSec: 75.0, kind: 'vocal_entry', label: 'Entrada vocal' },
    ],
  }
  return timeline
}

describe('shortSelection — Régua dedicada de seleção de Shorts', () => {
  describe('Precisão por frame e parsing manual de timecodes', () => {
    it('quantiza tempos exatamente na grade de quadros em 24, 25, 30 e 60 fps', () => {
      for (const fps of [24, 25, 30, 60]) {
        const frameSec = 1 / fps
        const q = quantizeTimeToFrame(10 + 7 * frameSec + 0.0004, fps)
        expect(Math.round(q * fps)).toBe(10 * fps + 7)

        // Round-trip formatTimecode -> parseShortTimecode com precisão de quadro
        const tc = formatTimecode(q, fps)
        const parsed = parseShortTimecode(tc, fps)
        expect(parsed).not.toBeNull()
        expect(Math.round(parsed! * fps)).toBe(10 * fps + 7)
      }
    })

    it('aceita edição manual em MM:SS:FF, H:MM:SS:FF, MM:SS, segundos e rejeita inválidos', () => {
      expect(parseShortTimecode('00:30:00', 30)).toBe(30)
      expect(parseShortTimecode('01:15:15', 30)).toBeCloseTo(75.5, 3)
      expect(parseShortTimecode('1:02:05:12', 24)).toBeCloseTo(3725.5, 3)
      expect(parseShortTimecode('1:30', 30)).toBe(90)
      expect(parseShortTimecode('0:45.5', 30)).toBeCloseTo(45.5, 3)
      expect(parseShortTimecode('42s', 30)).toBe(42)
      expect(parseShortTimecode('12,5', 30)).toBeCloseTo(12.5, 3)

      expect(parseShortTimecode('', 30)).toBeNull()
      expect(parseShortTimecode('abc', 30)).toBeNull()
      expect(parseShortTimecode('-5', 30)).toBeNull()
      expect(parseShortTimecode('1:2:3:4:5', 30)).toBeNull()
    })

    it('aplica edição manual de início, fim e duração respeitando limites da timeline', () => {
      const base = { start: 10, end: 40 }
      const updatedStart = applyManualStartTimecode(base, '00:15:15', 120, 30)
      expect(updatedStart).toEqual({ start: 15.5, end: 40 })

      const updatedEnd = applyManualEndTimecode(base, '01:00:00', 120, 30)
      expect(updatedEnd).toEqual({ start: 10, end: 60 })

      const updatedDur = applyManualDurationTimecode(base, '00:45:00', 120, 30)
      expect(updatedDur).toEqual({ start: 10, end: 55 })

      // Início além do fim atual desloca fim para manter duração mínima
      const pushedEnd = applyManualStartTimecode(base, '00:50:00', 120, 30)
      expect(pushedEnd).not.toBeNull()
      expect(pushedEnd!.start).toBe(50)
      expect(pushedEnd!.end).toBeGreaterThan(50)

      // Fim além da duração total é limitado a totalDuration
      const clampedEnd = applyManualEndTimecode(base, '05:00:00', 120, 30)
      expect(clampedEnd).toEqual({ start: 10, end: 120 })

      expect(applyManualStartTimecode(base, 'invalido', 120, 30)).toBeNull()
      expect(applyManualDurationTimecode(base, '0', 120, 30)).toBeNull()
    })
  })

  describe('Arraste dos marcadores e da região inteira + limites temporais', () => {
    it('arrasta marcador de início mantendo o fim fixo e respeitando 0s e duração mínima', () => {
      const range = { start: 20, end: 50 }
      const moved = dragShortStartHandle({
        range,
        rawStartSec: 12.2,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(moved.range.end).toBe(50)
      expect(moved.range.start).toBeCloseTo(12.2, 2)

      // Não pode ir abaixo de 0
      const floor = dragShortStartHandle({
        range,
        rawStartSec: -15,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(floor.range.start).toBe(0)
      expect(floor.range.end).toBe(50)

      // Não pode cruzar o marcador de fim
      const ceiling = dragShortStartHandle({
        range,
        rawStartSec: 80,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(ceiling.range.end).toBe(50)
      expect(ceiling.range.start).toBeLessThan(50)
      expect(ceiling.range.end - ceiling.range.start).toBeGreaterThanOrEqual(0.1 - 1e-6)
    })

    it('arrasta marcador de fim mantendo o início fixo e respeitando totalDuration e duração mínima', () => {
      const range = { start: 20, end: 50 }
      const moved = dragShortEndHandle({
        range,
        rawEndSec: 65.5,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(moved.range.start).toBe(20)
      expect(moved.range.end).toBe(65.5)

      // Limitado ao fim da timeline
      const maxClamped = dragShortEndHandle({
        range,
        rawEndSec: 999,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(maxClamped.range).toEqual({ start: 20, end: 120 })

      // Não pode cruzar abaixo do início
      const minClamped = dragShortEndHandle({
        range,
        rawEndSec: 5,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(minClamped.range.start).toBe(20)
      expect(minClamped.range.end).toBeGreaterThan(20)
    })

    it('arrasta a região inteira preservando estritamente sua duração mesmo nas bordas da timeline', () => {
      const origin = { start: 25, end: 55 } // 30s exatos

      const right = dragShortRegion({
        originRange: origin,
        deltaSec: 17.5,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(right.range).toEqual({ start: 42.5, end: 72.5 })
      expect(right.range.end - right.range.start).toBeCloseTo(30, 3)

      // Colisão com início da timeline (0s) mantém duração de 30s
      const hitStart = dragShortRegion({
        originRange: origin,
        deltaSec: -100,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(hitStart.range).toEqual({ start: 0, end: 30 })

      // Colisão com fim da timeline (120s) mantém duração de 30s
      const hitEnd = dragShortRegion({
        originRange: origin,
        deltaSec: 200,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates: [],
        thresholdSec: 0.2,
      })
      expect(hitEnd.range).toEqual({ start: 90, end: 120 })
    })

    it('clampShortRange, resolveDefaultShortRange e resetShortRange lidam com projetos curtos e vazios', () => {
      const empty = createEmptyTimeline('16:9', 30)
      expect(resolveDefaultShortRange(empty, [], 0)).toBeNull()

      const tl = buildMultiTrackProject(30)
      const fromPlayhead = resolveDefaultShortRange(tl, [], 40)
      expect(fromPlayhead).toEqual({ start: 40, end: 70 })

      // Projeto curto (12s) nunca excede totalDuration
      expect(resetShortRange(12, 8, 30)).toEqual({ start: 0, end: 12 })
      expect(clampShortRange({ start: -5, end: 50 }, 12, 30)).toEqual({ start: 0, end: 12 })
    })
  })

  describe('Zoom, scroll horizontal e escala temporal', () => {
    it('calcula posições em pixels e mapeia clientX corretamente em qualquer zoom e scroll horizontal', () => {
      const headerWidth = 160
      const range = { start: 15, end: 45 }

      for (const zoom of [2, 36, 120, 400]) {
        const box = timelineRangePixelBox(range, zoom)
        expect(box.leftPx).toBeCloseTo(15 * zoom, 5)
        expect(box.rightPx).toBeCloseTo(45 * zoom, 5)
        expect(box.widthPx).toBeCloseTo(30 * zoom, 5)
        expect(timeToTimelineX(range.start, zoom)).toBeCloseTo(box.leftPx, 5)

        // Simula scroll horizontal de 480px (contentRect.left deslocado para -480)
        const scrollLeft = 480
        const scrollerViewportLeft = 100
        const contentRectLeft = scrollerViewportLeft - scrollLeft
        const pointerAtStart = contentRectLeft + headerWidth + box.leftPx
        const pointerAtEnd = contentRectLeft + headerWidth + box.rightPx

        expect(clientXToTimelineTime(pointerAtStart, contentRectLeft, headerWidth, zoom)).toBeCloseTo(15, 5)
        expect(clientXToTimelineTime(pointerAtEnd, contentRectLeft, headerWidth, zoom)).toBeCloseTo(45, 5)
      }
    })
  })

  describe('Integração com sistema de encaixe (clipes, legendas e marcadores musicais)', () => {
    it('encaixa marcadores e região em limites de clipes, legendas e marcadores musicais', () => {
      const tl = buildMultiTrackProject(30)
      const candidates = collectShortSnapCandidates(tl, 60)

      // Verifica que candidatos incluem clipes (15, 50), legendas (20, 24.5, 32, 36) e marcadores musicais (12.5, 42.5, 75)
      expect(candidates).toContain(12.5) // marcador musical
      expect(candidates).toContain(15) // clipe de vídeo overlay
      expect(candidates).toContain(20) // início de legenda
      expect(candidates).toContain(24.5) // fim de legenda
      expect(candidates).toContain(42.5) // marcador musical
      expect(candidates).toContain(50) // corte de vídeo principal
      expect(candidates).toContain(60) // playhead

      // Zoom 40px/s -> threshold 8px = 0.2s
      const thresholdSec = 8 / 40

      // Snap do marcador de início no marcador musical 12.5s
      const snappedStart = dragShortStartHandle({
        range: { start: 5, end: 40 },
        rawStartSec: 12.38,
        totalDuration: 120,
        fps: 30,
        snapping: true,
        candidates,
        thresholdSec,
      })
      expect(snappedStart.range.start).toBe(12.5)
      expect(snappedStart.snappedTime).toBe(12.5)

      // Snap do marcador de fim na legenda (24.5s)
      const snappedEnd = dragShortEndHandle({
        range: { start: 10, end: 30 },
        rawEndSec: 24.62,
        totalDuration: 120,
        fps: 30,
        snapping: true,
        candidates,
        thresholdSec,
      })
      expect(snappedEnd.range.end).toBe(24.5)
      expect(snappedEnd.snappedTime).toBe(24.5)

      // Snap da região inteira pela borda final no marcador musical 42.5s preservando 30s de duração
      const snappedRegion = dragShortRegion({
        originRange: { start: 10, end: 40 },
        deltaSec: 2.38, // rawStart = 12.38, rawEnd = 42.38 -> ambos a 0.12s de 12.5 / 42.5
        totalDuration: 120,
        fps: 30,
        snapping: true,
        candidates,
        thresholdSec,
      })
      expect(snappedRegion.range).toEqual({ start: 12.5, end: 42.5 })
      expect(snappedRegion.range.end - snappedRegion.range.start).toBeCloseTo(30, 3)

      // Com snapping desativado, não trava em 12.5
      const freeDrag = dragShortStartHandle({
        range: { start: 5, end: 40 },
        rawStartSec: 12.4,
        totalDuration: 120,
        fps: 30,
        snapping: false,
        candidates,
        thresholdSec,
      })
      expect(freeDrag.snappedTime).toBeNull()
      expect(freeDrag.range.start).toBeCloseTo(12.4, 2)
    })
  })

  describe('Presets de duração (15, 30, 45, 60, 90 e 180s)', () => {
    it('aplica todos os presets oficiais e desloca para caber quando próximo ao fim do projeto', () => {
      expect([...SHORT_DURATION_PRESETS]).toEqual([15, 30, 45, 60, 90, 180])

      for (const preset of [15, 30, 45, 60, 90]) {
        const applied = applyShortDurationPreset({ start: 10, end: 25 }, preset, 200, 30)
        expect(applied).toEqual({ start: 10, end: 10 + preset })
        expect(matchingShortPreset(applied, 30)).toBe(preset)
      }

      // Preset 180s em projeto de 200s partindo de 50s desloca início para 20s..200s
      const shifted = applyShortDurationPreset({ start: 50, end: 80 }, 180, 200, 30)
      expect(shifted).toEqual({ start: 20, end: 200 })
      expect(matchingShortPreset(shifted, 30)).toBe(180)

      // Preset maior que o projeto inteiro seleciona [0, totalDuration]
      const capped = applyShortDurationPreset({ start: 10, end: 20 }, 180, 75, 30)
      expect(capped).toEqual({ start: 0, end: 75 })
    })
  })

  describe('Criação do Short a partir do intervalo sem alterar a timeline original', () => {
    it('compõe todas as faixas ativas no intervalo selecionado sem modificar nada no projeto original', () => {
      const original = buildMultiTrackProject(30)
      const originalSnapshot = JSON.stringify(original)
      const originalTrackCount = original.tracks.length
      const originalClipCount = original.clips.length

      // Intervalo 12.5s..42.5s (30s) cobrindo vídeo principal, overlay, faixa oculta, efeito de cor, título, legendas, áudio e áudio mudo
      const shortTimeline = extractShortTimelineByRange(original, 12.5, 42.5)
      expect(shortTimeline).not.toBeNull()
      expect(shortTimeline!.aspect).toBe('9:16')
      expect(shortTimeline!.fps).toBe(30)
      expect(timelineDuration(shortTimeline!)).toBeCloseTo(30, 3)

      // Timeline original permanece 100% intacta (nenhum corte, movimento, exclusão ou mutação)
      expect(JSON.stringify(original)).toBe(originalSnapshot)
      expect(original.tracks).toHaveLength(originalTrackCount)
      expect(original.clips).toHaveLength(originalClipCount)

      // Verifica deslocamento exato de cada elemento no Short
      const shortMainVideo = shortTimeline!.clips.find((c) => c.assetId === 'vid-1')!
      expect(shortMainVideo.start).toBe(0)
      expect(shortMainVideo.inPoint).toBeCloseTo(12.5, 3)
      expect(shortMainVideo.outPoint).toBeCloseTo(42.5, 3)
      expect(shortMainVideo.fit).toBe('cover')
      expect(shortMainVideo.fadeIn).toBe(0) // cortado à esquerda
      expect(shortMainVideo.fadeOut).toBe(0) // cortado à direita
      expect(shortMainVideo.transitionOut).toBeUndefined() // cortado antes do fim do clipe

      const shortOverlay = shortTimeline!.clips.find((c) => c.assetId === 'vid-overlay')!
      expect(shortOverlay.start).toBeCloseTo(2.5, 3) // 15 - 12.5
      expect(clipEnd(shortOverlay)).toBeCloseTo(30, 3) // 42.5 - 12.5

      const shortFx = shortTimeline!.clips.find((c) => c.effectId === 'cinematic')!
      expect(shortFx.start).toBe(0)
      expect(clipEnd(shortFx)).toBeCloseTo(30, 3)

      const shortCaptions = shortTimeline!.clips.filter((c) => c.text?.templateId === AUTO_CAPTION_TEMPLATE_ID)
      expect(shortCaptions).toHaveLength(2)
      expect(shortCaptions[0]!.start).toBeCloseTo(7.5, 3) // 20 - 12.5
      expect(shortCaptions[1]!.start).toBeCloseTo(19.5, 3) // 32 - 12.5

      // Valida integração completa com o pipeline existente de exportação (buildEditorExportPlan)
      const exportAssets = {
        'vid-1': { path: '/media/vid-1.mp4', kind: 'video' as const, hasAudio: true },
        'vid-overlay': { path: '/media/vid-overlay.mp4', kind: 'video' as const, hasAudio: false },
        'vid-hidden': { path: '/media/vid-hidden.mp4', kind: 'video' as const, hasAudio: false },
        'music-main': { path: '/media/music-main.mp3', kind: 'audio' as const, hasAudio: true },
        'sfx-muted': { path: '/media/sfx-muted.mp3', kind: 'audio' as const, hasAudio: true },
        'wm-logo': { path: '/media/wm-logo.png', kind: 'image' as const, hasAudio: false },
      }
      const plan = buildEditorExportPlan({
        timeline: shortTimeline!,
        assets: exportAssets,
        width: 1080,
        height: 1920,
        outputPath: '/out/short 01.mp4',
      })
      expect(plan.duration).toBeCloseTo(30, 3)
      // Apenas os 2 vídeos visíveis entram na composição visual (vid-hidden é respeitada como oculta!)
      expect(plan.visualClipCount).toBe(2)
      // Apenas áudio não silenciado entra na mixagem (sfx-muted é respeitada como muda!)
      expect(plan.audioClipCount).toBe(2) // vid-1 + music-main
      expect(plan.filterGraph).toContain('drawtext=') // títulos e legendas presentes
      expect(plan.filterGraph).toContain('[wm0]') // marca d'água preservada
    })

    it('retorna null quando o intervalo selecionado não contém nenhum conteúdo ativo', () => {
      let tl = createEmptyTimeline('16:9', 30)
      const v1 = insertAssetClip(tl, makeAsset('vid-1', 'video', 10), { start: 0 })
      tl = v1.timeline
      // Intervalo fora de qualquer clipe
      expect(extractShortTimelineByRange(tl, 20, 40)).toBeNull()

      // Faixa oculta e silenciada no intervalo
      const videoTrackId = tl.tracks.find((tr) => tr.kind === 'video')!.id
      const hiddenAndMuted = updateTrack(tl, videoTrackId, { hidden: true, muted: true })
      expect(extractShortTimelineByRange(hiddenAndMuted, 0, 5)).toBeNull()
    })
  })

  describe('Exportação de trecho selecionado em 16:9 sem alterar a timeline original', () => {
    it('extrai trecho em 16:9 preservando fit original, marca d’água horizontal, efeitos, legendas e áudio', () => {
      const original = buildMultiTrackProject(30)
      const originalSnapshot = JSON.stringify(original)

      const rangeTimeline = extractTimelineRange(original, 15.133, 93.733, { aspect: '16:9' })
      expect(rangeTimeline).not.toBeNull()
      expect(rangeTimeline!.aspect).toBe('16:9')
      expect(rangeTimeline!.fps).toBe(30)
      expect(timelineDuration(rangeTimeline!)).toBeCloseTo(78.6, 2)

      // Timeline original permanece 100% intacta
      expect(JSON.stringify(original)).toBe(originalSnapshot)

      // Diferente do Short 9:16, preserva o fit original dos clipes em vez de forçar cover
      const mainVideo = rangeTimeline!.clips.find((c) => c.assetId === 'vid-1')!
      expect(mainVideo.start).toBe(0)
      expect(mainVideo.inPoint).toBeCloseTo(15.133, 3)
      expect(mainVideo.fit).toBe('contain')

      // Marca d'água horizontal preservada no canto original
      expect(rangeTimeline!.watermarks).toHaveLength(1)
      expect(rangeTimeline!.watermarks[0]!.corner).toBe('top-right')

      // Gera plano FFmpeg 1920x1080 (16:9) válido com vídeo, áudio, legendas e marca d'água
      const exportAssets = {
        'vid-1': { path: '/media/vid-1.mp4', kind: 'video' as const, hasAudio: true },
        'vid-2': { path: '/media/vid-2.mp4', kind: 'video' as const, hasAudio: false },
        'vid-overlay': { path: '/media/vid-overlay.mp4', kind: 'video' as const, hasAudio: false },
        'vid-hidden': { path: '/media/vid-hidden.mp4', kind: 'video' as const, hasAudio: false },
        'music-main': { path: '/media/music-main.mp3', kind: 'audio' as const, hasAudio: true },
        'sfx-muted': { path: '/media/sfx-muted.mp3', kind: 'audio' as const, hasAudio: true },
        'wm-logo': { path: '/media/wm-logo.png', kind: 'image' as const, hasAudio: false },
      }
      const plan = buildEditorExportPlan({
        timeline: rangeTimeline!,
        assets: exportAssets,
        width: 1920,
        height: 1080,
        outputPath: '/out/clipe - trecho 00m15s-01m33s.mp4',
      })
      expect(plan.duration).toBeCloseTo(78.6, 2)
      expect(plan.visualClipCount).toBe(3) // vid-1 + vid-2 + vid-overlay (vid-hidden ignorado)
      expect(plan.audioClipCount).toBe(2) // vid-1 + music-main (sfx-muted ignorado)
      expect(plan.filterGraph).toContain('scale=1920:1080')
      expect(plan.filterGraph).toContain('drawtext=')
      expect(plan.filterGraph).toContain('[wm0]')
    })

    it('permite forçar saída 16:9 mesmo quando o projeto está em outra proporção', () => {
      let vertical = createEmptyTimeline('9:16', 30)
      vertical = insertAssetClip(vertical, makeAsset('v1', 'video', 40), { start: 0 }).timeline
      const extracted = extractTimelineRange(vertical, 5, 25, { aspect: '16:9' })
      expect(extracted).not.toBeNull()
      expect(extracted!.aspect).toBe('16:9')
      expect(timelineDuration(extracted!)).toBeCloseTo(20, 3)
      expect(vertical.aspect).toBe('9:16')
    })

    it('formata sufixos de intervalo seguros para nomes de arquivo Windows', () => {
      expect(formatExportRangeTag(15.133, 93.733)).toBe('00m15s-01m33s')
      expect(formatExportRangeTag(0, 60)).toBe('00m00s-01m00s')
      expect(formatExportRangeTag(3665, 3725)).toBe('1h01m05s-1h02m05s')
    })
  })
})

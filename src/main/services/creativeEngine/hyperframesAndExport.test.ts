import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildParametricColorGradeCssFilter,
  buildParametricColorGradeFfmpegFilters,
  exportEditorTimelineToOtio,
  VALIDATED_CREATIVE_LIBRARIES_MATRIX,
} from '../../../shared/creativeEngine/hyperframesAndExport'
import { buildEditorExportPlan } from '../../../shared/editor/exportPlan'
import type { EditorHyperFramesSlotContract } from '../../../shared/editor/progressiveEdit'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { HyperFramesRuntimeService } from './HyperFramesRuntimeService'

describe('Fase 6 — HyperFrames Runtime, Cor Paramétrica, VP9 Alpha Export e OpenTimelineIO (.otio)', () => {
  let tempRoot = ''

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-hf-phase6-'))
  })

  afterEach(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('valida matriz de bibliotecas (Remotion adotado isoladamente, zero Essentia/AGPLv3) e compila colorGrade paramétrico para FFmpeg e CSS', () => {
    const remotion = VALIDATED_CREATIVE_LIBRARIES_MATRIX.find((m) => m.id === 'remotion')
    const essentia = VALIDATED_CREATIVE_LIBRARIES_MATRIX.find((m) => m.id === 'essentia')
    const hyperframes = VALIDATED_CREATIVE_LIBRARIES_MATRIX.find((m) => m.id === 'hyperframes')

    expect(remotion?.decision).toBe('adopted')
    expect(essentia?.decision).toBe('rejected')
    expect(hyperframes?.decision).toBe('adopted')
    expect(hyperframes?.license).toBe('Apache-2.0')

    const ff = buildParametricColorGradeFfmpegFilters({
      exposure: 0.25,
      contrast: 1.12,
      saturation: 0.88,
      temperature: 5600,
      shadows: { r: 0.04, g: 0.01, b: -0.03 },
    })
    expect(ff.join(',')).toContain('exposure=exposure=0.250')
    expect(ff.join(',')).toContain('eq=contrast=1.120:saturation=0.880')
    expect(ff.join(',')).toContain('colortemperature=temperature=5600')
    expect(ff.join(',')).toContain('colorbalance=rs=0.040:gs=0.010:bs=-0.030')

    const css = buildParametricColorGradeCssFilter({ exposure: 0.2, contrast: 1.1, temperature: 5200 })
    expect(css).toContain('brightness(')
    expect(css).toContain('contrast(')
    expect(css).toContain('sepia(')
  })

  it('renderiza slot HyperFrames WebM VP9 alpha com cache SHA-256, compõe no exportPlan nativo com -c:v libvpx-vp9 e exporta .otio válido', async () => {
    const hfService = new HyperFramesRuntimeService()
    const slot: EditorHyperFramesSlotContract = {
      slotId: 'hf-opening-title',
      kind: 'cinematic_title',
      status: 'planned_contract',
      startSec: 0.2,
      endSec: 1.4,
      trackId: 'tr-overlay',
      title: 'Cartas da Estrada',
      subtitle: 'Tomás Braga',
      artistName: 'Tomás Braga',
      styleProfile: 'atlas-editorial-cinematic-narrative',
      nativeFallbackClipId: null,
      compositionSpecVersion: '1.0',
    }

    const first = await hfService.renderSlot({
      productionId: 'prod-narrative',
      projectEditorDir: tempRoot,
      slot,
      width: 640,
      height: 360,
      fps: 15,
      mode: 'preview_proxy',
    })
    expect(first.cacheHit).toBe(false)
    expect(first.artifact.format).toBe('webm-vp9-alpha')
    expect(first.updatedSlot.status).toBe('rendered_overlay')
    expect(fs.existsSync(first.artifact.outputPath)).toBe(true)

    // Segunda chamada com mesmos parâmetros deve acertar cache SHA-256 instantaneamente
    const second = await hfService.renderSlot({
      productionId: 'prod-narrative',
      projectEditorDir: tempRoot,
      slot,
      width: 640,
      height: 360,
      fps: 15,
      mode: 'preview_proxy',
    })
    expect(second.cacheHit).toBe(true)
    expect(second.artifact.outputPath).toBe(first.artifact.outputPath)

    // Gera um vídeo base curto real para provar composição real do overlay alpha + colorGrade no exportPlan!
    const baseVideoPath = path.join(tempRoot, 'base.mp4')
    await runFfmpegResult([
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=640x360:r=15:d=1.6',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      baseVideoPath,
    ])

    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 15,
      tracks: [
        { id: 'tr-ov', kind: 'video', name: 'HyperFrames Overlay', muted: true, locked: false, hidden: false },
        { id: 'tr-base', kind: 'video', name: 'Base', muted: true, locked: false, hidden: false },
      ],
      clips: [
        {
          id: 'c-base',
          assetId: 'a-base',
          trackId: 'tr-base',
          start: 0,
          inPoint: 0,
          outPoint: 1.5,
          sourceDuration: 1.6,
          volume: 0,
          muted: true,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          colorGrade: { exposure: 0.1, contrast: 1.08, temperature: 5800, lookName: 'Warm Narrative' },
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'media',
          effectId: null,
          text: null,
        },
        {
          id: 'c-hf',
          assetId: 'a-hf',
          trackId: 'tr-ov',
          start: 0.2,
          inPoint: 0,
          outPoint: 1.1,
          sourceDuration: first.artifact.durationSec,
          volume: 0,
          muted: true,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          creativeMeta: {
            origin: 'hyperframes',
            recipeId: first.artifact.recipeId,
            sourceProjectDir: path.dirname(first.artifact.sourceHtmlPath),
            hasAlpha: true,
          },
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'media',
          effectId: null,
          text: null,
        },
      ],
      watermarks: [],
      musicalCuts: [{ timeSec: 0.2, label: 'Intro', kind: 'section' }],
      hyperFramesSlots: [first.updatedSlot],
    }

    const outMp4 = path.join(tempRoot, 'composited_export.mp4')
    const plan = buildEditorExportPlan({
      timeline,
      assets: {
        'a-base': { path: baseVideoPath, kind: 'video', hasAudio: false },
        'a-hf': { path: first.artifact.outputPath, kind: 'video', hasAudio: false },
      },
      width: 640,
      height: 360,
      outputPath: outMp4,
      videoOnly: true,
    })

    // Verifica que `-c:v libvpx-vp9` foi injetado antes do `-i` do overlay alpha e que colorGrade entrou no grafo
    const vp9Idx = plan.inputArgs.indexOf('libvpx-vp9')
    const hfPathIdx = plan.inputArgs.indexOf(first.artifact.outputPath)
    expect(vp9Idx).toBeGreaterThan(-1)
    expect(vp9Idx).toBeLessThan(hfPathIdx)
    expect(plan.filterGraph).toContain('colortemperature=temperature=5800')

    // Executa FFmpeg real com o plano compilado pelo exportPlan!
    await runFfmpegResult(['-y', '-hide_banner', ...plan.inputArgs, '-filter_complex', plan.filterGraph, ...plan.outputArgs])
    expect(fs.existsSync(outMp4)).toBe(true)
    const exportedProbe = await probeVideo(outMp4)
    expect(exportedProbe.width).toBe(640)
    expect(exportedProbe.height).toBe(360)
    expect(exportedProbe.duration).toBeGreaterThanOrEqual(1.3)

    // Valida serializador OpenTimelineIO (.otio)
    const assets: EditorAsset[] = [
      {
        id: 'a-base',
        projectId: 'p1',
        kind: 'video',
        origin: 'file',
        name: 'base.mp4',
        sourcePath: baseVideoPath,
        duration: 1.6,
        width: 640,
        height: 360,
        fps: 15,
        hasAudio: false,
        proxyStatus: 'none',
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: '2026-12-03T00:00:00Z',
      },
    ]
    const otio = exportEditorTimelineToOtio({ projectName: 'Cartas da Estrada', timeline, assets })
    expect(otio.OTIO_SCHEMA).toBe('Timeline.1')
    expect((otio.tracks as { children: unknown[] }).children).toHaveLength(2)
  })
})

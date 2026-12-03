import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { MediaIntelligenceService } from './MediaIntelligenceService'
import { MusicIntelligenceDirectorService } from './MusicIntelligenceDirectorService'

describe('Fase 7 — Media Intelligence (FFmpeg Real) & Music Intelligence Avançada', () => {
  let tempRoot = ''

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-intel-phase7-'))
  })

  afterEach(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 })
      } catch {
        /* Windows handle release grace */
      }
    }
  })

  it('inspeciona vídeos reais (luminância, congelamento, contact sheet), detecta saltos de continuidade e mantém honestidade multimodal', async () => {
    const brightMoving = path.join(tempRoot, 'bright_moving.mp4')
    const darkFrozen = path.join(tempRoot, 'dark_frozen.mp4')

    // Clipe 1: vídeo colorido/brilhante em movimento real
    await runFfmpegResult([
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=480x270:r=15:d=1.6',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      brightMoving,
    ])

    // Clipe 2: vídeo escuro estático (congelado) para validar freezedetect + exposure_jump
    await runFfmpegResult([
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x101828:s=480x270:r=15:d=1.6',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      darkFrozen,
    ])

    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 15,
      tracks: [{ id: 'tr-v', kind: 'video', name: 'Vídeo', muted: true, locked: false, hidden: false }],
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          trackId: 'tr-v',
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
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'media',
          effectId: null,
          text: null,
        },
        {
          id: 'c2',
          assetId: 'a2',
          trackId: 'tr-v',
          start: 1.5,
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
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'media',
          effectId: null,
          text: null,
        },
      ],
      watermarks: [],
    }

    const assets: EditorAsset[] = [
      {
        id: 'a1',
        projectId: 'p1',
        kind: 'video',
        origin: 'file',
        name: 'bright_moving.mp4',
        sourcePath: brightMoving,
        duration: 1.6,
        width: 480,
        height: 270,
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
      {
        id: 'a2',
        projectId: 'p1',
        kind: 'video',
        origin: 'file',
        name: 'dark_frozen.mp4',
        sourcePath: darkFrozen,
        duration: 1.6,
        width: 480,
        height: 270,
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

    const mediaIntel = new MediaIntelligenceService()
    const res = await mediaIntel.inspectTimelineAndPackage({
      timeline,
      assets,
      outputDir: path.join(tempRoot, 'inspection'),
      provider: 'claude',
    })

    expect(res.clipMetrics).toHaveLength(2)
    expect(res.clipMetrics[0]!.inspectedRealMedia).toBe(true)
    expect(res.clipMetrics[0]!.meanLuma).not.toBeNull()
    expect(res.clipMetrics[1]!.meanLuma).not.toBeNull()
    expect(res.clipMetrics[0]!.meanLuma!).toBeGreaterThan(res.clipMetrics[1]!.meanLuma! + 40)
    expect(res.clipMetrics[1]!.frozenIntervals.length).toBeGreaterThanOrEqual(1)
    expect(res.clipMetrics[0]!.contactSheetPath && fs.existsSync(res.clipMetrics[0]!.contactSheetPath)).toBe(true)

    // Detecta salto de exposição e congelamento na continuidade
    expect(res.continuity.issues.some((i) => i.kind === 'exposure_jump')).toBe(true)
    expect(res.continuity.issues.some((i) => i.kind === 'frozen_clip')).toBe(true)

    // Honestidade multimodal: nunca alega que a IA assistiu vídeo bruto
    expect(res.providerPackage.aiWatchedRawVideoDirectly).toBe(false)
    expect(res.providerPackage.deliveryMode).toBe('frames_contact_sheet_and_metrics')
    expect(res.providerPackage.attachedImagePaths.length).toBeGreaterThanOrEqual(1)

    // Comparador de takes escolhe o take em movimento bem iluminado acima do congelado escuro
    const comparison = await mediaIntel.compareTakesOnDisk({
      sceneId: 'V01',
      takes: [
        { assetId: 'take-frozen', videoPath: darkFrozen },
        { assetId: 'take-good', videoPath: brightMoving, lipSyncStatus: 'approved' },
      ],
      outputDir: path.join(tempRoot, 'compare'),
    })
    expect(comparison.bestAssetId).toBe('take-good')
  }, 60_000)

  it('analisa áudio real via FFmpeg + acousticEngine.ts e gera mapa de intenções musicais sem cortes mecânicos por batida', async () => {
    const wavPath = path.join(tempRoot, 'song_dynamic.wav')
    // Gera 8s de áudio real com dinâmica (4s suaves 220Hz -> 4s intensos 440Hz + pulsos)
    await runFfmpegResult([
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='if(lt(t,4),0.12*sin(2*PI*220*t),0.65*sin(2*PI*440*t)*(0.6+0.4*sin(2*PI*2*t)))':s=16000:d=8",
      '-c:a',
      'pcm_s16le',
      wavPath,
    ])

    const musicIntel = new MusicIntelligenceDirectorService()
    const { acoustic, map } = await musicIntel.analyzeAudioForDirection({
      audioPath: wavPath,
      durationSec: 8,
      musicalCuts: [
        { timeSec: 0, label: 'Intro', kind: 'section' },
        { timeSec: 4, label: 'Clímax', kind: 'section' },
      ],
      captions: [{ start: 1.0, end: 3.5, text: 'Canto suave na primeira metade' }],
      genreHint: 'gospel narrativo crescente',
    })

    expect(acoustic).not.toBeNull()
    expect(acoustic!.durationSec).toBeGreaterThan(7.5)
    expect(map.sections).toHaveLength(2)
    expect(map.sections[1]!.meanEnergy01).toBeGreaterThan(map.sections[0]!.meanEnergy01)
    expect(map.antiMechanicalBeatCutPolicy).toMatch(/nunca cortar mecanicamente/i)
  }, 60_000)
})

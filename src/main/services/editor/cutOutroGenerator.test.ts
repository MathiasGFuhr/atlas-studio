import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDatabase, initDatabase } from '../../db/database'
import { createEmptyTimeline, extractShortTimelineByRange, extractTimelineRange, insertAssetClip } from '../../../shared/editor/timelineOps'
import { runFfmpegResult } from '../audio/ffmpeg'
import { parseFfmpegProbe } from '../media/ffmpegParse'
import { exportVideoClip } from '../media/ffmpegVideo'
import {
  generateCutOutroOverlay,
  readCutOutroHistory,
  resetCutOutroMemoryHistoryForTests,
  writeCutOutroHistory,
} from './cutOutroGenerator'

const repository = vi.hoisted(() => ({ getProject: vi.fn(), listAssets: vi.fn(), setLastExport: vi.fn() }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: repository }))
import { exportEditorProject } from './editorExport'

async function measureAudioMeanVolumeDb(videoPath: string, startSec: number, durationSec: number): Promise<number> {
  const res = await runFfmpegResult(
    [
      '-hide_banner',
      '-ss',
      startSec.toFixed(3),
      '-t',
      durationSec.toFixed(3),
      '-i',
      videoPath,
      '-vn',
      '-af',
      'volumedetect',
      '-f',
      'null',
      '-',
    ],
    { allowNonZero: true, timeoutMs: 30_000 },
  )
  const match = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/i.exec(`${res.stderr}\n${res.stdout}`)
  return match ? Number(match[1]) : -91
}

async function measureFrameAvgLuma(videoPath: string, atSec: number): Promise<number> {
  const res = await runFfmpegResult(
    [
      '-hide_banner',
      '-ss',
      atSec.toFixed(3),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      'scale=64:36,signalstats,metadata=print:file=-',
      '-f',
      'null',
      '-',
    ],
    { allowNonZero: true, timeoutMs: 30_000 },
  )
  const combined = `${res.stdout}\n${res.stderr}`
  const match = /lavfi\.signalstats\.YAVG=(\d+(?:\.\d+)?)/i.exec(combined)
  return match ? Number(match[1]) : -1
}

describe('cutOutroGenerator + fade real de música/imagem em Shorts e cortes 16:9', () => {
  let root = ''

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cut-outro-'))
    process.env.ATLAS_WORKSPACE_ROOT = root
    resetCutOutroMemoryHistoryForTests()
    await initDatabase(root)
    writeCutOutroHistory([])
    repository.getProject.mockReset()
    repository.listAssets.mockReset()
    repository.setLastExport.mockReset()
  })

  afterEach(() => {
    try {
      closeDatabase()
    } catch {
      /* ignore */
    }
    delete process.env.ATLAS_WORKSPACE_ROOT
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('persiste histórico antirrepetição no SQLite e gera 4 cartões únicos seguidos no mesmo projeto', async () => {
    const workDir = path.join(root, 'outro-batch')
    const results = []
    for (let i = 0; i < 4; i += 1) {
      const out = await generateCutOutroOverlay({
        width: i === 3 ? 1280 : 720,
        height: i === 3 ? 720 : 1280,
        durationSec: 20,
        workDir,
        channelId: 'canal-daniel',
        projectId: 'musica-01',
        artistName: 'Daniel de Jesus',
        songTitle: 'Seu Filho Vai Voltar',
        language: 'pt-BR',
      })
      expect(out).not.toBeNull()
      expect(fs.existsSync(out!.overlayImagePath)).toBe(true)
      expect(fs.statSync(out!.overlayImagePath).size).toBeGreaterThan(500)
      results.push(out!)
    }

    expect(new Set(results.map((r) => r.spec.templateId)).size).toBe(4)
    expect(new Set(results.map((r) => r.spec.fullSongId)).size).toBe(4)
    expect(new Set(results.map((r) => r.spec.subscribeId)).size).toBe(4)
    expect(new Set(results.map((r) => r.spec.badgeId)).size).toBe(4)

    const saved = readCutOutroHistory()
    expect(saved).toHaveLength(4)
    expect(saved[0]!.templateId).toBe(results[0]!.spec.templateId)
    expect(saved[3]!.aspect).toBe('16:9')
  }, 60_000)

  it('exporta Short 9:16 e Corte 16:9 com fade real na música, fade real na imagem e encerramentos distintos', async () => {
    const source = path.join(root, 'music-clip.mp4')
    const ff = await runFfmpegResult(
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x2B7DE9:s=640x360:r=24:d=8',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000:duration=8',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ac',
        '2',
        source,
      ],
      { timeoutMs: 60_000 },
    )
    expect(ff.code, ff.stderr).toBe(0)

    const fullTimeline = insertAssetClip(createEmptyTimeline('16:9', 24), {
      id: 'v1',
      kind: 'video',
      duration: 8,
    }).timeline

    repository.getProject.mockReturnValue({ id: 'editor-1', timeline: fullTimeline })
    repository.listAssets.mockReturnValue([
      { id: 'v1', name: 'music-clip.mp4', kind: 'video', sourcePath: source, hasAudio: true },
    ])

    const shortTl = extractShortTimelineByRange(fullTimeline, 0, 6)!
    const shortOut = path.join(root, 'short-01.mp4')
    await exportEditorProject({
      projectId: 'editor-1',
      outputPath: shortOut,
      resolution: 720,
      timelineOverride: shortTl,
      skipSetLastExport: true,
      endingOutro: {
        channelId: 'ch-1',
        projectId: 'proj-1',
        artistName: 'Daniel de Jesus',
        songTitle: 'Seu Filho Vai Voltar',
        language: 'pt-BR',
      },
      onProgress: () => undefined,
    })

    const range169Tl = extractTimelineRange(fullTimeline, 1, 7, { aspect: '16:9' })!
    const cut169Out = path.join(root, 'corte-16x9.mp4')
    await exportEditorProject({
      projectId: 'editor-1',
      outputPath: cut169Out,
      resolution: 720,
      timelineOverride: range169Tl,
      skipSetLastExport: true,
      endingOutro: {
        channelId: 'ch-1',
        projectId: 'proj-1',
        artistName: 'Daniel de Jesus',
        songTitle: 'Seu Filho Vai Voltar',
        language: 'pt-BR',
      },
      onProgress: () => undefined,
    })

    for (const [file, expectedW, expectedH] of [
      [shortOut, 720, 1280],
      [cut169Out, 1280, 720],
    ] as const) {
      const probeRes = await runFfmpegResult(['-hide_banner', '-i', file], {
        allowNonZero: true,
        timeoutMs: 30_000,
      })
      const info = parseFfmpegProbe(probeRes.stderr, file)
      expect(info.width).toBe(expectedW)
      expect(info.height).toBe(expectedH)
      expect(info.hasAudio).toBe(true)
      expect(info.duration).toBeGreaterThanOrEqual(5.8)
      expect(info.duration).toBeLessThanOrEqual(6.2)

      // Música começa com volume normal e faz fade suave real até o silêncio no final
      const midDb = await measureAudioMeanVolumeDb(file, 1.0, 1.5)
      const tailDb = await measureAudioMeanVolumeDb(file, 5.55, 0.4)
      expect(midDb).toBeGreaterThan(-28)
      expect(tailDb).toBeLessThan(midDb - 15)

      // Imagem começa iluminada (azul vivo), exibe cartão durante o encerramento e termina em preto
      const midLuma = await measureFrameAvgLuma(file, 1.0)
      const cardLuma = await measureFrameAvgLuma(file, 4.9)
      const endLuma = await measureFrameAvgLuma(file, 5.95)
      expect(midLuma).toBeGreaterThan(80)
      expect(cardLuma).toBeGreaterThan(endLuma + 2)
      expect(endLuma).toBeLessThan(24)
    }

    // Os dois encerramentos registrados devem ser distintos
    const history = readCutOutroHistory()
    expect(history).toHaveLength(2)
    expect(history[0]!.templateId).not.toBe(history[1]!.templateId)
    expect(history[0]!.fullSongId).not.toBe(history[1]!.fullSongId)
    expect(history[0]!.subscribeId).not.toBe(history[1]!.subscribeId)
  }, 90_000)

  it('Shorts Studio exportVideoClip aplica fade e cartão final com áudio e também em vídeo mudo sem falhar', async () => {
    const withAudio = path.join(root, 'studio-audio.mp4')
    const silent = path.join(root, 'studio-silent.mp4')

    const r1 = await runFfmpegResult(
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0xD97706:s=640x360:r=24:d=6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=520:sample_rate=48000:duration=6',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        withAudio,
      ],
      { timeoutMs: 60_000 },
    )
    expect(r1.code, r1.stderr).toBe(0)

    const r2 = await runFfmpegResult(
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x16A34A:s=640x360:r=24:d=6',
        '-an',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        silent,
      ],
      { timeoutMs: 60_000 },
    )
    expect(r2.code, r2.stderr).toBe(0)

    const outroWork = path.join(root, 'studio-outro')
    const outroA = (await generateCutOutroOverlay({
      width: 640,
      height: 360,
      durationSec: 6,
      workDir: outroWork,
      artistName: 'Cantor Teste',
      songTitle: 'Canção Teste',
      language: 'pt-BR',
    }))!
    const outA = path.join(root, 'studio-out-audio.mp4')
    await exportVideoClip({
      sourcePath: withAudio,
      outputPath: outA,
      start: 0,
      end: 6,
      outputWidth: 640,
      outputHeight: 360,
      outputFps: 24,
      hasAudio: true,
      endingOutro: outroA,
    })

    const midDb = await measureAudioMeanVolumeDb(outA, 1.0, 1.2)
    const tailDb = await measureAudioMeanVolumeDb(outA, 5.55, 0.4)
    expect(midDb).toBeGreaterThan(-28)
    expect(tailDb).toBeLessThan(midDb - 15)

    const outroB = (await generateCutOutroOverlay({
      width: 640,
      height: 360,
      durationSec: 6,
      workDir: outroWork,
      artistName: 'Cantor Teste',
      songTitle: 'Canção Teste',
      language: 'pt-BR',
    }))!
    const outB = path.join(root, 'studio-out-silent.mp4')
    await exportVideoClip({
      sourcePath: silent,
      outputPath: outB,
      start: 0,
      end: 6,
      outputWidth: 640,
      outputHeight: 360,
      outputFps: 24,
      hasAudio: false,
      endingOutro: outroB,
    })

    expect(fs.existsSync(outB)).toBe(true)
    const endLuma = await measureFrameAvgLuma(outB, 5.95)
    expect(endLuma).toBeLessThan(24)
  }, 90_000)
})

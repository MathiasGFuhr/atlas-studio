import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DirectorToolExecutionRecord } from '../../../shared/creativeEngine/sessionContracts'
import { applyMusicVideoFinishingPass } from '../../../shared/editor/musicVideoFinishingPass'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorClip, type EditorTimeline } from '../../../shared/editor/types'
import { runFfmpegResult } from '../audio/ffmpeg'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'

// T1: o acabamento automático nunca pode alterar uma timeline depois que a revisão temporal foi auditada.

let tmpRoot = ''
let samplePath = ''
const DURATION = 24

function makeAsset(id: string): EditorAsset {
  return {
    id,
    projectId: 'proj-finish',
    kind: 'video',
    origin: 'lipsync',
    name: `${id}.mp4`,
    sourcePath: samplePath,
    duration: DURATION + 6,
    width: 160,
    height: 90,
    fps: 10,
    hasAudio: false,
    proxyStatus: 'none',
    proxyPath: null,
    thumbsPath: null,
    thumbsCount: 0,
    thumbsTileWidth: 0,
    waveformPath: null,
    createdAt: '2026-12-11T00:00:00Z',
  }
}

function makeClip(id: string, assetId: string, start: number, length: number): EditorClip {
  return {
    id,
    assetId,
    trackId: 'tr-main',
    start,
    inPoint: 0,
    outPoint: length,
    sourceDuration: DURATION + 6,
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
  }
}

/** Plano único e longo: exatamente o tipo de corte que o acabamento dividiria nos tempos fortes. */
function makeLongShotTimeline(): { timeline: EditorTimeline; assets: EditorAsset[] } {
  return {
    assets: [makeAsset('asset-vocal')],
    timeline: {
      aspect: '16:9',
      fps: 10,
      tracks: [{ id: 'tr-main', kind: 'video', name: 'Cenas Principais', muted: true, locked: false, hidden: false }],
      clips: [makeClip('clip-long', 'asset-vocal', 0, DURATION)],
      watermarks: [],
      musicalCuts: [
        { timeSec: 0, label: 'Intro', kind: 'section' },
        { timeSec: 8, label: 'Verso', kind: 'section' },
        { timeSec: 16, label: 'Refrão', kind: 'section' },
      ],
    },
  }
}

/** Recibos MCP de prévia + inspeção cobrindo toda a revisão 4 da timeline. */
function fullReviewReceipts(projectId: string, revision: number): DirectorToolExecutionRecord[] {
  const windows: Array<[number, number]> = [[0, 6], [6, 12], [12, 18], [18, DURATION]]
  return windows.flatMap(([startSec, endSec], index) => {
    const span = endSec - startSec
    const common = {
      editorProjectId: projectId,
      status: 'ok',
      outcome: 'ok',
      previewSha256: `sha-${index}`,
      durationMs: 1,
      timestamp: '2026-12-11T22:00:00.000Z',
    } as const
    return [
      { ...common, toolName: 'render_timeline_proxy', timelineRevision: revision, previewRange: { startSec, endSec } },
      {
        ...common,
        toolName: 'inspect_render',
        requestId: `inspect-${index}`,
        visualEvidence: true,
        previewDecodeOk: true,
        previewDurationSec: span,
        previewHasAudio: false,
        previewSampleTimesSec: [0.05, span / 4, span / 2, (3 * span) / 4, span - 0.1],
      },
    ] satisfies DirectorToolExecutionRecord[]
  })
}

const signature = (timeline: EditorTimeline) =>
  timeline.clips.map((c) => ({ id: c.id, start: c.start, inPoint: c.inPoint, outPoint: c.outPoint, scale: c.scale, effects: c.effects }))

describe('Acabamento de videoclipe x revisão temporal do diretor', () => {
  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-finish-review-'))
    samplePath = path.join(tmpRoot, 'sample.mp4')
    await runFfmpegResult([
      '-y', '-hide_banner', '-f', 'lavfi', '-i', `testsrc2=s=160x90:r=10:d=${DURATION + 6}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', samplePath,
    ])
  }, 60_000)

  afterAll(() => {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 })
    } catch {
      /* Windows libera os handles com atraso */
    }
  })

  it('modo agente: não aplica o acabamento depois da revisão e mantém a revisão auditada válida', async () => {
    const { timeline, assets } = makeLongShotTimeline()
    const orchestrator = new OpenCreativeEngineOrchestrator({ memoryRootDir: path.join(tmpRoot, 'mem-agentic') })
    const snapshot = await orchestrator.directProduction({
      projectId: 'proj-finish',
      projectName: 'Revisão Íntegra',
      artistId: 'artist-finish',
      artistName: 'Artista Revisão',
      genreOrStyle: 'pop',
      estimatedBpm: 120,
      timeline,
      assets,
      provider: 'claude',
      autonomyMode: 'full_creative_director',
      agenticWorkspaceMode: true,
      editorBaseRevision: 4,
      skipMediaRenderInFastMode: true,
      workRootDir: path.join(tmpRoot, 'work-agentic'),
      memoryRootDir: path.join(tmpRoot, 'mem-agentic'),
      permissions: { allowFlowExpansion: false, allowStockFootageSearch: false, allowWebResearch: false },
      invokeAiProvider: async () => ({
        rawText: 'Corte revisado integralmente no Agent Workspace.',
        modelUsed: 'claude-opus-5-5',
        canonicalModel: 'claude-opus-5-5',
        mcpTelemetry: {
          attached: true,
          serverName: 'atlas_editor',
          exposedToolsCount: 12,
          exposedToolsSample: ['render_timeline_proxy', 'inspect_render'],
          invokedTools: fullReviewReceipts('proj-finish', 4),
        },
      }),
    })

    // Garante que o cenário é significativo: o acabamento alteraria esta timeline se fosse aplicado.
    const wouldFinish = applyMusicVideoFinishingPass({ timeline, musicalMap: snapshot.musicalMap })
    expect(wouldFinish.notes.length).toBeGreaterThan(0)

    expect(snapshot.agenticTimelineAuthored).toBe(true)
    expect(snapshot.timelineMutatedInMemory).toBe(false)
    expect(signature(snapshot.finalTimeline)).toEqual(signature(timeline))
    expect(snapshot.improvementsApplied.some((note) => note.startsWith('[Acabamento]'))).toBe(false)
    expect(snapshot.creativeDecisions.some((d) => d.startsWith('Acabamento automático não aplicado'))).toBe(true)
    expect(snapshot.temporalReview?.revision).toBe(4)
    expect(snapshot.temporalReview?.complete).toBe(true)
    expect(snapshot.finalPreviewReviewed).toBe(true)
  }, 90_000)

  it('modo agente sem revisão completa: nunca conclui como "completed"', async () => {
    const { timeline, assets } = makeLongShotTimeline()
    const orchestrator = new OpenCreativeEngineOrchestrator({ memoryRootDir: path.join(tmpRoot, 'mem-partial') })
    const snapshot = await orchestrator.directProduction({
      projectId: 'proj-finish',
      projectName: 'Revisão Parcial',
      artistId: 'artist-partial',
      artistName: 'Artista Parcial',
      genreOrStyle: 'pop',
      estimatedBpm: 120,
      timeline,
      assets,
      provider: 'claude',
      autonomyMode: 'full_creative_director',
      agenticWorkspaceMode: true,
      editorBaseRevision: 4,
      skipMediaRenderInFastMode: true,
      workRootDir: path.join(tmpRoot, 'work-partial'),
      memoryRootDir: path.join(tmpRoot, 'mem-partial'),
      permissions: { allowFlowExpansion: false, allowStockFootageSearch: false, allowWebResearch: false },
      invokeAiProvider: async () => ({
        rawText: 'Revisei só o começo.',
        modelUsed: 'claude-opus-5-5',
        canonicalModel: 'claude-opus-5-5',
        mcpTelemetry: {
          attached: true,
          serverName: 'atlas_editor',
          exposedToolsCount: 12,
          exposedToolsSample: ['render_timeline_proxy'],
          invokedTools: fullReviewReceipts('proj-finish', 4).slice(0, 2),
        },
      }),
    })
    expect(snapshot.temporalReview?.complete).toBe(false)
    expect(snapshot.finalPreviewReviewed).toBe(false)
    expect(snapshot.operationalStage).not.toBe('completed')
  }, 90_000)

  it('modo determinístico: o acabamento entra antes do QC final, que preserva os pesos do formato audiovisual', async () => {
    const { timeline, assets } = makeLongShotTimeline()
    const orchestrator = new OpenCreativeEngineOrchestrator({ memoryRootDir: path.join(tmpRoot, 'mem-manual') })
    const snapshot = await orchestrator.directProduction({
      projectId: 'proj-finish',
      projectName: 'Acabamento Local',
      artistId: 'artist-manual',
      artistName: 'Artista Local',
      genreOrStyle: 'pop',
      estimatedBpm: 120,
      timeline,
      assets,
      provider: 'manual',
      autonomyMode: 'full_creative_director',
      userInstruction: 'Formato: clipe cinematográfico',
      skipMediaRenderInFastMode: true,
      workRootDir: path.join(tmpRoot, 'work-manual'),
      memoryRootDir: path.join(tmpRoot, 'mem-manual'),
      permissions: { allowFlowExpansion: false, allowStockFootageSearch: false, allowWebResearch: false },
    })
    expect(snapshot.agenticTimelineAuthored).toBe(false)
    // Sem revisão temporal, a sessão não afirma prévia revisada.
    expect(snapshot.temporalReview).toBeUndefined()
    expect(snapshot.finalPreviewReviewed).toBeUndefined()
    expect(snapshot.audiovisualFormat?.lenses).toContain('cinematic')
    // O QC final foi calculado com os pesos do formato (antes eram perdidos na reavaliação pós-acabamento).
    expect(snapshot.qcScorecard.criterionWeights).toEqual(snapshot.audiovisualFormat?.qcWeights)
    if (snapshot.improvementsApplied.some((note) => note.startsWith('[Acabamento]'))) {
      expect(snapshot.timelineMutatedInMemory).toBe(true)
    }
  }, 90_000)
})

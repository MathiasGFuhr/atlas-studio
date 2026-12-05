import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
    getUserDataPath: () => tempRoot,
  }
})

import { applyEditorAiDirectorPlan } from '../../../shared/editor/aiDirector'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { editorRepository } from '../../repositories/editorRepository'
import { AtlasToolsExecutor } from '../aiStudio/AtlasToolsExecutor'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
  type RunningCentralBroker,
} from '../aiStudio/mcp/atlasCentralBroker'
import { buildEditorMcpSessionToolPolicy } from '../editor/editorMcpSession'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'
import { StockFootageEngineService, probeImageFileDimensions } from './StockFootageEngineService'

function buildPngWithDimensions(width: number, height: number): Buffer {
  // PNG mínimo válido com cabeçalho IHDR declarando width x height
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdrLen = Buffer.alloc(4)
  ihdrLen.writeUInt32BE(13, 0)
  const ihdrType = Buffer.from('IHDR', 'ascii')
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8
  ihdrData[9] = 2
  const pad = Buffer.alloc(24, 0)
  return Buffer.concat([header, ihdrLen, ihdrType, ihdrData, pad])
}

function makeSimpleTimeline(projectId: string): { timeline: EditorTimeline; assets: EditorAsset[] } {
  const assets: EditorAsset[] = [
    {
      id: 'a-v1',
      projectId,
      kind: 'video',
      origin: 'file',
      name: 'V01.mp4',
      sourcePath: path.join(tempRoot, 'v01.mp4'),
      duration: 6,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: '2026-12-04T00:00:00Z',
    },
  ]
  const timeline: EditorTimeline = {
    aspect: '16:9',
    fps: 24,
    tracks: [
      { id: 'tr-v', kind: 'video', name: 'Vídeo 1', muted: false, locked: false, hidden: false },
      { id: 'tr-t', kind: 'text', name: 'Títulos', muted: false, locked: false, hidden: false },
    ],
    clips: [
      {
        id: 'c-v1',
        assetId: 'a-v1',
        trackId: 'tr-v',
        start: 0,
        inPoint: 0,
        outPoint: 6,
        sourceDuration: 6,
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
  return { timeline, assets }
}

describe('Wave F — Diretor IA, MCP Policy/isError, Standalone, Stock e Tipografia', () => {
  let broker: RunningCentralBroker | null = null

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wave-f-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(async () => {
    if (broker) {
      await broker.close()
      broker = null
    }
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('ATLAS-QA-018: failClosedOnAiProviderError impede fallback silencioso e modo contingência expõe aiProviderFallbackUsed', async () => {
    const { timeline, assets } = makeSimpleTimeline('proj-qa018')
    const orchestrator = new OpenCreativeEngineOrchestrator({ memoryRootDir: path.join(tempRoot, 'mem') })
    const failing = vi.fn(async () => {
      throw new Error('Claude CLI exited with code 1')
    })

    await expect(
      orchestrator.directProduction({
        projectId: 'proj-qa018',
        projectName: 'Fail Closed Test',
        artistId: 'art-1',
        artistName: 'Artista',
        genreOrStyle: 'indie',
        timeline,
        assets,
        provider: 'claude',
        autonomyMode: 'autonomous_direction',
        workRootDir: path.join(tempRoot, 'w1'),
        skipMediaRenderInFastMode: true,
        invokeAiProvider: failing,
        failClosedOnAiProviderError: true,
      }),
    ).rejects.toThrow(/Claude CLI exited with code 1/)

    const fallbackSnap = await orchestrator.directProduction({
      projectId: 'proj-qa018-fallback',
      projectName: 'Contingency Test',
      artistId: 'art-1',
      artistName: 'Artista',
      genreOrStyle: 'indie',
      timeline,
      assets,
      provider: 'claude',
      autonomyMode: 'autonomous_direction',
      workRootDir: path.join(tempRoot, 'w2'),
      skipMediaRenderInFastMode: true,
      invokeAiProvider: failing,
      failClosedOnAiProviderError: false,
    })

    expect(fallbackSnap.aiProviderFallbackUsed).toBe(true)
    expect(fallbackSnap.aiProviderError).toContain('Claude CLI exited with code 1')
    expect(fallbackSnap.operationalStage).toBe('completed_with_warnings')
  })

  it('ATLAS-QA-019: Broker registra isError=true como status error e aplica política de permissões / modo assistido', async () => {
    const executor = new AtlasToolsExecutor()
    broker = await startAtlasCentralBroker({ executor })

    const policy = buildEditorMcpSessionToolPolicy({
      permissions: {
        allowFlowExpansion: false,
        allowComfyExpansion: false,
        allowStockDownload: false,
      },
      autonomyMode: 'assisted',
    })
    const grant = broker.issueSessionToken('user-qa019', 'editor-assisted', policy)

    // 1. tools/list não expõe ferramentas bloqueadas pela política
    const listRes = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grant.token,
      request: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    })
    const listedNames = ((listRes.result as { tools?: Array<{ name: string }> })?.tools ?? []).map((t) => t.name)
    expect(listedNames).not.toContain('expansion_request_flow_broll')
    expect(listedNames).not.toContain('timeline_apply_patch')
    expect(listedNames).not.toContain('stock_acquire_and_import')

    // 2. tools/call bloqueia diretamente ferramenta não autorizada e registra status: 'error'
    const blockedRes = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grant.token,
      request: {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'expansion_request_flow_broll', arguments: { editorProjectId: 'ed-1' } },
      },
    })
    expect((blockedRes.result as { isError?: boolean })?.isError).toBe(true)

    // 3. Ferramenta permitida que retorna fatal_error (isError=true) também é registrada como status: 'error'
    const notFoundRes = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: grant.token,
      request: {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_timeline', arguments: { ownerUserId: 'user-qa019', projectId: 'missing-proj' } },
      },
    })
    expect((notFoundRes.result as { isError?: boolean })?.isError).toBe(true)

    const events = broker.getSessionToolEvents(grant.token)
    const blockedEv = events.find((e) => e.toolName === 'expansion_request_flow_broll')
    const notFoundEv = events.find((e) => e.toolName === 'get_timeline')
    expect(blockedEv?.status).toBe('error')
    expect(notFoundEv?.status).toBe('error')
    expect(notFoundEv?.summary).toBeTruthy()
  })

  it('ATLAS-QA-020: get_timeline funciona para projetos standalone do Editor (musicProjectId = null)', async () => {
    const standalone = editorRepository.createProject({ name: 'Clipe Standalone Wave F', aspect: '16:9' })
    const executor = new AtlasToolsExecutor()
    const env = await executor.execute(
      'get_timeline',
      { ownerUserId: 'user-standalone', projectId: standalone.id },
      { authenticatedUserId: 'user-standalone', authVerified: true },
    )
    expect(env.status).toBe('ok')
    expect((env.data as { editorProjectId?: string })?.editorProjectId).toBe(standalone.id)
  })

  it('ATLAS-QA-021: StockFootageEngineService valida imagens reais sem probeVideo (Duration N/A) e envia orientation dinâmica ao Pexels', async () => {
    const pngBuf = buildPngWithDimensions(1920, 1080)
    const personalDir = path.join(tempRoot, 'personal-imgs')
    fs.mkdirSync(personalDir, { recursive: true })
    const localImg = path.join(personalDir, 'estrelas_noite.png')
    fs.writeFileSync(localImg, pngBuf)

    expect(probeImageFileDimensions(localImg)).toEqual({ width: 1920, height: 1080 })

    const seenUrls: string[] = []
    const mockFetch = vi.fn(async (url: string) => {
      seenUrls.push(url)
      if (url.startsWith('https://api.pexels.com/v1/search')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ photos: [] }),
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        text: async () => '',
        arrayBuffer: async () => pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength),
      }
    })

    const engine = new StockFootageEngineService({
      fetchImpl: mockFetch,
      env: { PEXELS_API_KEY: 'pexels-test-key' },
    })
    engine.registerPersonalLibrary({
      id: 'lib-img',
      name: 'Fotos Autorais',
      rootDir: personalDir,
      defaultAuthor: 'Autor',
      defaultLicense: 'Personal Owned',
    })

    const found = await engine.search({
      query: 'estrelas noite',
      mediaKind: 'image',
      preferredAspect: '9:16',
      sources: ['personal_library', 'pexels'],
    })

    expect(seenUrls.some((u) => u.includes('orientation=portrait'))).toBe(true)
    expect(found.candidates.length).toBe(1)
    expect(found.candidates[0]!.candidate.width).toBe(1920)
    expect(found.candidates[0]!.candidate.height).toBe(1080)

    const acquired = await engine.acquireLicensedCandidate({
      candidate: found.candidates[0]!.candidate,
      destinationDir: path.join(tempRoot, 'dest'),
      narrativePurpose: 'Fundo noturno estrelado',
      verifyTechnicalIntegrity: true,
    })
    expect(acquired.technicalValidation.validated).toBe(true)
    expect(acquired.technicalValidation.width).toBe(1920)
    expect(acquired.technicalValidation.height).toBe(1080)
    expect(fs.existsSync(acquired.localFilePath)).toBe(true)
  })

  it('ATLAS-QA-022: add_opening_title preserva template não-motion válido (title-quote) em vez de forçar title-cinematic', () => {
    const { timeline, assets } = makeSimpleTimeline('proj-typo')
    const applied = applyEditorAiDirectorPlan(timeline, assets, {
      summary: 'Abertura minimalista',
      editorialNotes: [],
      operations: [
        {
          type: 'add_opening_title',
          templateId: 'title-quote',
          title: 'Abertura Limpa',
          subtitle: 'Artista',
          start: 0.4,
          duration: 3.5,
          reason: 'Tipografia citação',
        },
      ],
    })
    const addedTitle = applied.timeline.clips.find((c) => c.role === 'text')
    expect(addedTitle?.text?.templateId).toBe('title-quote')
  })
})

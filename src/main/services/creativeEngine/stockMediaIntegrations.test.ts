/**
 * Suíte completa de validação (20 cenários obrigatórios) — Stock Media Integrations & Creative Director.
 *
 * Todos os testes abaixo utilizam transporte HTTP mockado e codec DPAPI em memória para execução
 * determinística e gratuita (sem exigir API Keys reais do usuário). Validações reais em rede
 * (Wikimedia Commons e Editor ao vivo) são reportadas separadamente no relatório final.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushDatabasePersist, getDb, initDatabase } from '../../db/database'
import { editorRepository } from '../../repositories/editorRepository'
import { settingsRepository } from '../../repositories/settingsRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { buildSanitizedChildEnv } from '../../../shared/creativeRuntime/sandboxAndDeps'
import {
  evaluateStockLicenseCompliance,
  scoreStockNarrativeRelevance,
  type StockMediaCandidate,
} from '../../../shared/creativeEngine/stockAndResearch'
import { sanitizeStockSecretFromText } from '../../../shared/creativeEngine/stockMediaConfig'
import { createEditorId, makeTrack } from '../../../shared/editor/timelineOps'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorClip,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { AtlasMcpStdioServer } from '../aiStudio/mcp/atlasMcpStdioServer'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { UniversalAssetBridgeService } from '../creativeRuntime/UniversalAssetBridgeService'
import { CreativeToolkitService } from './CreativeToolkitService'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'
import { StockFootageEngineService } from './StockFootageEngineService'
import {
  STOCK_PEXELS_ENC_KEY,
  STOCK_PIXABAY_ENC_KEY,
  StockMediaSecretStore,
  type StockSecretCodec,
} from './stockMediaSecretStore'

function createMockDpapiCodec(available = true): StockSecretCodec {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain: string) => Buffer.from(`DPAPI_ENC::${Buffer.from(plain, 'utf8').toString('hex')}`, 'utf8'),
    decryptString: (buf: Buffer) => {
      const s = buf.toString('utf8')
      if (!s.startsWith('DPAPI_ENC::')) throw new Error('Invalid DPAPI payload')
      return Buffer.from(s.slice('DPAPI_ENC::'.length), 'hex').toString('utf8')
    },
  }
}

function makeHeaders(map: Record<string, string>) {
  const lower = new Map(Object.entries(map).map(([k, v]) => [k.toLowerCase(), v]))
  return {
    get: (name: string) => lower.get(name.toLowerCase()) ?? null,
  }
}

async function generateRealTinyMp4(outputPath: string, durationSec = 2, color = '0x2d4a5e'): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  await runFfmpegResult(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=1280x720:d=${durationSec}:r=24`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      outputPath,
    ],
    { timeoutMs: 30_000 },
  )
}

async function generateRealTinyWav(outputPath: string, durationSec = 10): Promise<void> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })
  await runFfmpegResult(
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:duration=${durationSec}`,
      '-ar',
      '48000',
      '-ac',
      '2',
      outputPath,
    ],
    { timeoutMs: 20_000 },
  )
}

function buildTestClip(
  partial: Partial<EditorClip> & Pick<EditorClip, 'assetId' | 'trackId' | 'start' | 'inPoint' | 'outPoint'>,
): EditorClip {
  return {
    id: createEditorId(),
    sourceDuration: partial.outPoint,
    volume: 1,
    muted: false,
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
    ...partial,
  }
}

describe('Stock Media Integrations & Creative Director — 20 cenários obrigatórios (mocked HTTP + real SQLite/FFmpeg)', () => {
  let tempDir = ''
  let prevUserDataDir: string | undefined

  beforeEach(async () => {
    prevUserDataDir = process.env.ATLAS_USER_DATA_DIR
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-stock-20-'))
    process.env.ATLAS_USER_DATA_DIR = tempDir
    await initDatabase(tempDir)
  })

  afterEach(() => {
    if (prevUserDataDir === undefined) delete process.env.ATLAS_USER_DATA_DIR
    else process.env.ATLAS_USER_DATA_DIR = prevUserDataDir
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 })
    }
  })

  it('[1, 3, 17] persiste credenciais cifradas após reinício, falha de forma segura sem DPAPI, substitui/remove e impede vazamento', async () => {
    const pexelsSecret = 'PEXELS_SUPER_SECRET_KEY_9876543210'
    const pixabaySecret = 'PIXABAY_SUPER_SECRET_KEY_1234567890'

    // Falha de forma segura se DPAPI/safeStorage estiver indisponível (nunca salva em texto puro)
    const unavailableStore = new StockMediaSecretStore(() => createMockDpapiCodec(false))
    expect(() => unavailableStore.saveApiKey('pexels', pexelsSecret)).toThrow(/STOCK_ENCRYPTION_UNAVAILABLE/i)

    // Salva cifrado via DPAPI
    const store1 = new StockMediaSecretStore(() => createMockDpapiCodec(true))
    const pexelsSummary = store1.saveApiKey('pexels', pexelsSecret)
    store1.saveApiKey('pixabay', pixabaySecret)
    expect(pexelsSummary.configured).toBe(true)
    expect(pexelsSummary.storageMode).toBe('encrypted')
    expect(pexelsSummary.maskedHint).toBe('PEXE…3210')

    // Verifica que no SQLite não existe texto puro
    const rawRow = getDb()
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(STOCK_PEXELS_ENC_KEY) as { value: string } | undefined
    expect(rawRow?.value).toBeTruthy()
    expect(rawRow!.value).not.toContain(pexelsSecret)

    // Simula reinício completo do Atlas (persiste em disco e recarrega o mesmo SQLite do zero)
    flushDatabasePersist()
    await initDatabase(tempDir)

    const storeAfterRestart = new StockMediaSecretStore(() => createMockDpapiCodec(true))
    expect(storeAfterRestart.readApiKeyForMainProcess('pexels').apiKey).toBe(pexelsSecret)
    expect(storeAfterRestart.readApiKeyForMainProcess('pixabay').apiKey).toBe(pixabaySecret)

    // 17. Ausência de vazamento em settingsRepository.get(), snapshot público, toolkit e sandbox env
    const publicSettingsStr = JSON.stringify(settingsRepository.get())
    expect(publicSettingsStr).not.toContain(pexelsSecret)
    expect(publicSettingsStr).not.toContain(pixabaySecret)
    expect(publicSettingsStr).not.toContain(STOCK_PEXELS_ENC_KEY)
    expect(publicSettingsStr).not.toContain(STOCK_PIXABAY_ENC_KEY)

    const publicSnapStr = JSON.stringify(storeAfterRestart.getSnapshot())
    expect(publicSnapStr).not.toContain(pexelsSecret)
    expect(publicSnapStr).not.toContain(pixabaySecret)

    const cleanSandboxEnv = buildSanitizedChildEnv(
      {
        PATH: 'C:\\Windows\\System32',
        PEXELS_API_KEY: pexelsSecret,
        PIXABAY_API_KEY: pixabaySecret,
      },
      { tempDir, allowNetwork: false },
    )
    expect(cleanSandboxEnv.PEXELS_API_KEY).toBeUndefined()
    expect(cleanSandboxEnv.PIXABAY_API_KEY).toBeUndefined()

    // Sanitizador remove ?key=... de URLs da Pixabay e cabeçalhos Authorization
    const leakyErr = `GET https://pixabay.com/api/videos/?key=${pixabaySecret}&q=sky failed; Authorization: ${pexelsSecret}`
    const sanitized = sanitizeStockSecretFromText(leakyErr, [pexelsSecret, pixabaySecret])
    expect(sanitized).not.toContain(pixabaySecret)
    expect(sanitized).not.toContain(pexelsSecret)
    expect(sanitized).toContain('[REDACTED]')

    // 3. Substituição e remoção de credencial
    const replacementKey = 'PEXELS_NEW_ROTATED_KEY_000011112222'
    const replaced = storeAfterRestart.saveApiKey('pexels', replacementKey)
    expect(replaced.maskedHint).toBe('PEXE…2222')
    expect(replaced.fingerprint).not.toBe(pexelsSummary.fingerprint)
    expect(storeAfterRestart.readApiKeyForMainProcess('pexels').apiKey).toBe(replacementKey)

    const cleared = storeAfterRestart.clearApiKey('pexels')
    expect(cleared.configured).toBe(false)
    expect(cleared.storageMode).toBe('absent')
    expect(storeAfterRestart.readApiKeyForMainProcess('pexels').apiKey).toBe('')
  })

  it('[2, 4, 5, 6] diferencia ausência de chave, chave inválida, rate limit (429), 503 e falha de rede sem vazar segredos', async () => {
    const store = new StockMediaSecretStore(() => createMockDpapiCodec(true))
    const cacheDir = path.join(tempDir, 'cache')

    // 6. Ausência de API Key
    const engineNoKey = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: cacheDir,
      fetchImpl: vi.fn(),
    })
    const notConfigured = await engineNoKey.testConnection('pexels')
    expect(notConfigured.ok).toBe(false)
    expect(notConfigured.state).toBe('not_configured')

    // Configura chaves para testar 401/400/429/503/network
    const pixSecret = 'PIXABAY_TEST_SECRET_KEY_XYZ999'
    store.saveApiKey('pexels', 'PEXELS_TEST_SECRET_KEY_ABC111')
    store.saveApiKey('pixabay', pixSecret)

    // 2. API Key inválida (Pexels 401 e Pixabay 400 Invalid API key)
    const engineInvalid = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: cacheDir,
      fetchImpl: vi.fn(async (url: string) => {
        if (url.includes('pexels.com')) {
          return {
            ok: false,
            status: 401,
            headers: makeHeaders({}),
            json: async () => ({ error: 'Invalid API key' }),
            text: async () => 'Unauthorized',
            arrayBuffer: async () => new ArrayBuffer(0),
          }
        }
        return {
          ok: false,
          status: 400,
          headers: makeHeaders({}),
          json: async () => ({}),
          text: async () => `[ERROR 400] Invalid API key ${pixSecret}`,
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }),
    })
    const pexInvalid = await engineInvalid.testConnection('pexels')
    expect(pexInvalid.ok).toBe(false)
    expect(pexInvalid.state).toBe('invalid_key')
    expect(pexInvalid.statusCode).toBe(401)

    const pixInvalid = await engineInvalid.testConnection('pixabay')
    expect(pixInvalid.ok).toBe(false)
    expect(pixInvalid.state).toBe('invalid_key')
    expect(pixInvalid.message).not.toContain(pixSecret)

    // 4. Rate limit atingido (HTTP 429 + headers reais)
    const resetEpoch = Math.floor(Date.now() / 1000) + 1800
    const engine429 = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: cacheDir,
      fetchImpl: vi.fn(async () => ({
        ok: false,
        status: 429,
        headers: makeHeaders({
          'X-Ratelimit-Limit': '200',
          'X-Ratelimit-Remaining': '0',
          'X-Ratelimit-Reset': String(resetEpoch),
        }),
        json: async () => ({}),
        text: async () => 'Too Many Requests',
        arrayBuffer: async () => new ArrayBuffer(0),
      })),
    })
    const rateLimited = await engine429.testConnection('pexels')
    expect(rateLimited.ok).toBe(false)
    expect(rateLimited.state).toBe('rate_limited')
    expect(rateLimited.rateLimit?.limit).toBe(200)
    expect(rateLimited.rateLimit?.remaining).toBe(0)
    expect(rateLimited.rateLimit?.resetAtIso).toBeTruthy()

    // 5. Falha temporária (503) e falha de conexão (throw)
    const engine503 = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: cacheDir,
      fetchImpl: vi.fn(async () => ({
        ok: false,
        status: 503,
        headers: makeHeaders({}),
        json: async () => ({}),
        text: async () => 'Service Unavailable',
        arrayBuffer: async () => new ArrayBuffer(0),
      })),
    })
    const unavail = await engine503.testConnection('pexels')
    expect(unavail.ok).toBe(false)
    expect(unavail.state).toBe('service_unavailable')

    const engineNetErr = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: cacheDir,
      fetchImpl: vi.fn(async () => {
        throw new Error(`ENOTFOUND pixabay.com/api/videos/?key=${pixSecret}`)
      }),
    })
    const netErr = await engineNetErr.testConnection('pixabay')
    expect(netErr.ok).toBe(false)
    expect(netErr.state).toBe('network_error')
    expect(netErr.message).not.toContain(pixSecret)
  })

  it('[7, 8, 9, 10, 11, 12] pesquisa vídeo, seleciona por relevância, bloqueia licenças, valida integridade FFmpeg, deduplica e grava ledger', async () => {
    const store = new StockMediaSecretStore(() => createMockDpapiCodec(true))
    store.saveApiKey('pexels', 'PEXELS_VALID_KEY_TEST_123456')
    store.saveApiKey('pixabay', 'PIXABAY_VALID_KEY_TEST_654321')

    const realMp4Path = path.join(tempDir, 'fixtures', 'storm-clearing.mp4')
    await generateRealTinyMp4(realMp4Path, 2.5, '0x1e3547')
    const realMp4Bytes = fs.readFileSync(realMp4Path)
    const cacheDir = path.join(tempDir, 'shared-stock-cache')

    let pexelsDownloadCalls = 0
    let pixabaySearchCalls = 0

    const mockFetch = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.pexels.com/videos/search')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({
            'X-Ratelimit-Limit': '200',
            'X-Ratelimit-Remaining': '197',
            'X-Ratelimit-Reset': String(Math.floor(Date.now() / 1000) + 3600),
          }),
          json: async () => ({
            videos: [
              {
                id: 5012,
                url: 'https://www.pexels.com/video/storm-clouds-clearing-sunrise-5012/',
                image: 'https://images.pexels.com/videos/5012/thumb.jpg',
                width: 1920,
                height: 1080,
                duration: 8,
                user: { name: 'Lucas Horizonte' },
                video_files: [
                  { width: 1920, height: 1080, file_type: 'video/mp4', link: 'https://videos.pexels.com/5012-hd.mp4' },
                ],
              },
              {
                id: 5099,
                url: 'https://www.pexels.com/video/office-keyboard-typing-5099/',
                image: 'https://images.pexels.com/videos/5099/thumb.jpg',
                width: 1920,
                height: 1080,
                duration: 6,
                user: { name: 'Generic Office' },
                video_files: [
                  { width: 1920, height: 1080, file_type: 'video/mp4', link: 'https://videos.pexels.com/5099.mp4' },
                ],
              },
            ],
          }),
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }
      if (url.startsWith('https://pixabay.com/api/videos/')) {
        pixabaySearchCalls += 1
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({ 'X-RateLimit-Limit': '100', 'X-RateLimit-Remaining': '99' }),
          json: async () => ({
            hits: [
              {
                id: 8821,
                pageURL: 'https://pixabay.com/videos/sunrise-clouds-8821/',
                tags: 'storm, clouds, clearing, sunrise',
                user: 'ClaraSky',
                duration: 9,
                videos: {
                  large: {
                    url: 'https://cdn.pixabay.com/8821.mp4',
                    width: 1920,
                    height: 1080,
                    thumbnail: 'https://cdn.pixabay.com/8821.jpg',
                  },
                },
              },
            ],
          }),
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }
      if (url === 'https://videos.pexels.com/5012-hd.mp4') {
        pexelsDownloadCalls += 1
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({}),
          text: async () => '',
          arrayBuffer: async () =>
            realMp4Bytes.buffer.slice(realMp4Bytes.byteOffset, realMp4Bytes.byteOffset + realMp4Bytes.byteLength),
        }
      }
      if (url === 'https://videos.pexels.com/corrupt.mp4') {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({}),
          text: async () => '',
          arrayBuffer: async () => new TextEncoder().encode('not-a-valid-mp4-container-payload-at-all-1234567890').buffer,
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const engine = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: cacheDir,
      fetchImpl: mockFetch,
    })

    // 7. Pesquisa de vídeo + teste de conexão válido com amostras reais
    const testRes = await engine.testConnection('pexels', { sampleQuery: 'storm clouds clearing sunrise' })
    expect(testRes.ok).toBe(true)
    expect(testRes.state).toBe('valid')
    expect(testRes.rateLimit?.remaining).toBe(197)
    expect(testRes.samples.length).toBeGreaterThanOrEqual(1)

    const search1 = await engine.search({
      query: 'storm clouds clearing sunrise',
      mediaKind: 'video',
      sources: ['pexels', 'pixabay'],
      preferredAspect: '16:9',
    })
    expect(search1.candidates.length).toBe(2)
    // Verifica cache 24h da Pixabay na segunda consulta idêntica
    await engine.search({
      query: 'storm clouds clearing sunrise',
      mediaKind: 'video',
      sources: ['pixabay'],
      preferredAspect: '16:9',
    })
    expect(pixabaySearchCalls).toBe(1)

    // 8. Seleção por relevância cinematográfica rejeita clipe genérico fora do tema
    const irrelevant: StockMediaCandidate = {
      id: 'off-1',
      origin: 'pexels',
      mediaKind: 'video',
      title: 'Office desk typing laptop',
      url: 'https://www.pexels.com/video/office-1/',
      previewUrl: 'https://images.pexels.com/1.jpg',
      downloadUrl: 'https://videos.pexels.com/1.mp4',
      author: 'Office',
      license: 'Pexels License',
      commercialUseAllowed: true,
      attributionRequired: false,
      usageRestrictions: [],
      width: 1920,
      height: 1080,
      durationSec: 6,
      tags: ['office', 'keyboard'],
    }
    const relOff = scoreStockNarrativeRelevance(irrelevant, {
      keywords: ['storm', 'clouds', 'sunrise'],
      preferredAspect: '16:9',
    })
    expect(relOff.accepted).toBe(false)

    // 9. Bloqueio de licença incompatível (NC, ND, desconhecida, YouTube, TikTok)
    const blockedCases: Partial<StockMediaCandidate>[] = [
      { url: 'https://www.youtube.com/watch?v=abc', license: 'Standard YouTube', commercialUseAllowed: false },
      { url: 'https://www.tiktok.com/@u/video/1', license: 'All Rights Reserved', commercialUseAllowed: false },
      { origin: 'wikimedia_commons', url: 'https://commons.wikimedia.org/wiki/File:A.webm', license: 'CC BY-NC 4.0', commercialUseAllowed: true },
      { origin: 'wikimedia_commons', url: 'https://commons.wikimedia.org/wiki/File:B.webm', license: 'CC BY-ND 4.0', commercialUseAllowed: true },
      { origin: 'wikimedia_commons', url: 'https://commons.wikimedia.org/wiki/File:C.webm', license: 'Unknown', commercialUseAllowed: true },
    ]
    for (const bad of blockedCases) {
      expect(evaluateStockLicenseCompliance({ ...irrelevant, ...bad }).approved).toBe(false)
    }

    // 10. Download com validação real de integridade via FFmpeg (aceita MP4 real, rejeita corrompido)
    const prodADir = path.join(tempDir, 'prod-A')
    const chosen = search1.candidates.find((c) => c.candidate.origin === 'pexels')!.candidate
    const acq1 = await engine.acquireLicensedCandidate({
      candidate: chosen,
      destinationDir: prodADir,
      narrativePurpose: 'Metáfora de tempestade se dissipando no refrão final',
      targetPaletteHint: 'warm golden intimate',
      productionId: 'prod-A',
      verifyTechnicalIntegrity: true,
    })
    expect(acq1.technicalValidation.validated).toBe(true)
    expect(acq1.technicalValidation.width).toBe(1280)
    expect(acq1.technicalValidation.height).toBe(720)
    expect(acq1.deduplicatedFromCache).toBe(false)
    expect(pexelsDownloadCalls).toBe(1)

    await expect(
      engine.acquireLicensedCandidate({
        candidate: { ...chosen, id: 'corrupt-id', downloadUrl: 'https://videos.pexels.com/corrupt.mp4' },
        destinationDir: prodADir,
        narrativePurpose: 'Teste de arquivo corrompido',
        verifyTechnicalIntegrity: true,
      }),
    ).rejects.toThrow(/corrompido|ilegível/i)

    // 11. Deduplicação em segunda produção sem baixar novamente via HTTP
    const prodBDir = path.join(tempDir, 'prod-B')
    const acq2 = await engine.acquireLicensedCandidate({
      candidate: chosen,
      destinationDir: prodBDir,
      narrativePurpose: 'Reuso deduplicado na Produção B',
      productionId: 'prod-B',
      verifyTechnicalIntegrity: true,
    })
    expect(acq2.deduplicatedFromCache).toBe(true)
    expect(acq2.sha256).toBe(acq1.sha256)
    expect(pexelsDownloadCalls).toBe(1)

    // 12. Registro completo no STOCK_PROVENANCE_LEDGER.json
    const ledger = engine.readProvenanceLedger(prodADir)
    expect(ledger).toHaveLength(1)
    expect(ledger[0]).toMatchObject({
      origin: 'pexels',
      sourceAssetId: '5012',
      author: 'Lucas Horizonte',
      commercialUseAllowed: true,
      sha256: acq1.sha256,
      usedByProductions: ['prod-A'],
    })
  }, 60_000)

  it('[13, 14, 15, 18] descobre ferramentas via MCP, importa via UniversalAssetBridge preservando master WAV e syncOffsetSec', async () => {
    const store = new StockMediaSecretStore(() => createMockDpapiCodec(true))
    store.saveApiKey('pexels', 'PEXELS_MCP_SECRET_99998888')
    const cacheDir = path.join(tempDir, 'mcp-cache')

    // Cria mídia real + áudio master real para projeto do Editor no SQLite
    const baseVidPath = path.join(tempDir, 'vocal-v01.mp4')
    const stockVidPath = path.join(tempDir, 'stock-dawn.mp4')
    const masterWavPath = path.join(tempDir, 'original.wav')
    await Promise.all([
      generateRealTinyMp4(baseVidPath, 6, '0x3a2a1e'),
      generateRealTinyMp4(stockVidPath, 3, '0x446688'),
      generateRealTinyWav(masterWavPath, 10),
    ])
    const stockBytes = fs.readFileSync(stockVidPath)

    const project = editorRepository.createProject({ name: 'Clipe MCP Stock Test', aspect: '16:9', fps: 24 })
    const vocalAsset = editorRepository.createAsset({
      projectId: project.id,
      kind: 'video',
      origin: 'lipsync',
      name: 'V01 Vocal LipSync',
      sourcePath: baseVidPath,
      duration: 6,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
    })
    const masterAsset = editorRepository.createAsset({
      projectId: project.id,
      kind: 'audio',
      origin: 'music',
      name: 'original.wav',
      sourcePath: masterWavPath,
      duration: 10,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
    })

    const vTrack = makeTrack('video', 'Cenas Principais / LipSync (Mudo)', { muted: true })
    const aTrack = makeTrack('audio', 'Master WAV Original (Travada)', { locked: true })
    const vocalClip = buildTestClip({
      assetId: vocalAsset.id,
      trackId: vTrack.id,
      start: 0,
      inPoint: 0.65,
      outPoint: 5.65,
      sourceDuration: 6,
      muted: true,
      aiSlot: {
        runId: 'run-mcp-1',
        sceneId: 'V01',
        sceneNumber: 1,
        sceneKind: 'vocal',
        slotStatus: 'video_qc_ok',
        mediaOrigin: 'ltx_lipsync',
        sceneAssetId: null,
        sceneAssetVersion: 1,
        aiBaselineFingerprint: 'fp1',
        plannedStartSec: 0,
        plannedEndSec: 5,
        syncOffsetSec: 0.65,
      },
    })
    const masterClip = buildTestClip({
      assetId: masterAsset.id,
      trackId: aTrack.id,
      start: 0,
      inPoint: 0,
      outPoint: 10,
      sourceDuration: 10,
      volume: 1,
      muted: false,
      locked: true,
    })
    editorRepository.updateProject(project.id, {
      timeline: {
        ...project.timeline,
        tracks: [vTrack, aTrack],
        clips: [vocalClip, masterClip],
      },
    })

    const stockEngine = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: cacheDir,
      fetchImpl: vi.fn(async (url: string) => {
        if (url.startsWith('https://api.pexels.com/videos/search')) {
          return {
            ok: true,
            status: 200,
            headers: makeHeaders({ 'X-Ratelimit-Limit': '200', 'X-Ratelimit-Remaining': '190' }),
            json: async () => ({
              videos: [
                {
                  id: 31415,
                  url: 'https://www.pexels.com/video/golden-dawn-horizon-31415/',
                  image: 'https://images.pexels.com/31415.jpg',
                  width: 1280,
                  height: 720,
                  duration: 3,
                  user: { name: 'Ana Luz' },
                  video_files: [{ width: 1280, height: 720, file_type: 'video/mp4', link: 'https://videos.pexels.com/31415.mp4' }],
                },
              ],
            }),
            text: async () => '',
            arrayBuffer: async () => new ArrayBuffer(0),
          }
        }
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({}),
          text: async () => '',
          arrayBuffer: async () =>
            stockBytes.buffer.slice(stockBytes.byteOffset, stockBytes.byteOffset + stockBytes.byteLength),
        }
      }),
    })

    const runtimeExt = createCreativeRuntimeMcpExtension({
      stockEngine,
      stockSecretStore: store,
      assetBridge: new UniversalAssetBridgeService(),
      runtimeHomeOverride: tempDir,
    })

    // 18. Descoberta das ferramentas MCP pelo AtlasMcpStdioServer
    const server = new AtlasMcpStdioServer(
      { listDescriptors: () => [], execute: async () => ({ status: 'ok', requestId: 'r', data: {} }) },
      { extensions: [new CreativeToolkitService({ skipBinaryProbes: true }).createMcpExtension(), runtimeExt] },
    )
    const toolNames = server.listAllDescriptors().map((d) => d.name)
    expect(toolNames).toContain('stock_list_sources')
    expect(toolNames).toContain('stock_search_media')
    expect(toolNames).toContain('stock_acquire_and_import')
    expect(toolNames).toContain('stock_get_provenance_ledger')

    // Executa stock_list_sources sem vazar API key
    const listRes = await runtimeExt.execute('stock_list_sources', {})
    expect(listRes.status).toBe('ok')
    expect(JSON.stringify(listRes.data)).not.toContain('PEXELS_MCP_SECRET_99998888')

    // Executa stock_search_media
    const searchRes = await runtimeExt.execute('stock_search_media', {
      query: 'golden dawn horizon',
      mediaKind: 'video',
      sources: ['pexels'],
    })
    expect(searchRes.status).toBe('ok')
    const candidates = (searchRes.data as { candidates: Array<{ candidate: StockMediaCandidate }> }).candidates
    expect(candidates).toHaveLength(1)

    // 13. Executa stock_acquire_and_import -> baixa, valida, grava ledger e importa na timeline nativa
    const projWorkDir = path.join(tempDir, 'prod-mcp')
    const importRes = await runtimeExt.execute('stock_acquire_and_import', {
      candidate: candidates[0]!.candidate,
      editorProjectId: project.id,
      destinationDir: projWorkDir,
      narrativePurpose: 'Amanhecer luminoso na transição instrumental',
      targetPaletteHint: 'warm golden',
      placeOnTimeline: {
        trackName: 'B-roll Stock Licenciado',
        startSec: 6.0,
        durationSec: 2.5,
        applyRecommendedColorGrade: true,
      },
    })
    expect(importRes.status).toBe('ok')
    const importedData = importRes.data as { bridgeResult: { ok: boolean; assetId: string; placedClipId: string } }
    expect(importedData.bridgeResult.ok).toBe(true)
    expect(importedData.bridgeResult.assetId).toBeTruthy()
    expect(importedData.bridgeResult.placedClipId).toBeTruthy()

    // 14 & 15. Confirma preservação integral do áudio master e do syncOffsetSec vocal
    const updatedProj = editorRepository.getProject(project.id)!
    const masterAfter = updatedProj.timeline.clips.find((c) => c.id === masterClip.id)!
    const vocalAfter = updatedProj.timeline.clips.find((c) => c.id === vocalClip.id)!
    const stockClip = updatedProj.timeline.clips.find((c) => c.id === importedData.bridgeResult.placedClipId)!
    expect(masterAfter.start).toBe(0)
    expect(masterAfter.outPoint).toBe(10)
    expect(masterAfter.locked).toBe(true)
    expect(vocalAfter.aiSlot?.syncOffsetSec).toBe(0.65)
    expect(vocalAfter.inPoint).toBe(0.65)
    expect(stockClip.colorGrade?.lookName).toContain('Warm')
    expect(stockClip.creativeMeta?.origin).toBe('stock_licensed')

    // Consulta ledger via MCP
    const ledgerRes = await runtimeExt.execute('stock_get_provenance_ledger', { destinationDir: projWorkDir })
    expect(ledgerRes.status).toBe('ok')
    expect((ledgerRes.data as { count: number }).count).toBe(1)
  }, 60_000)

  it('[16, 19, 20] respeita permissões da produção, isola produções simultâneas e mantém edição contínua com pesquisa assíncrona', async () => {
    const store = new StockMediaSecretStore(() => createMockDpapiCodec(true))
    store.saveApiKey('pexels', 'PEXELS_ASYNC_KEY_555666777')

    const baseClipPath = path.join(tempDir, 'base-i01.mp4')
    const stockClipPath = path.join(tempDir, 'stock-async.mp4')
    await Promise.all([
      generateRealTinyMp4(baseClipPath, 5, '0x253040'),
      generateRealTinyMp4(stockClipPath, 3, '0x507090'),
    ])
    const stockBytes = fs.readFileSync(stockClipPath)

    const openBriefStockQuery = 'rural road at dawn'
    const timelineEvents: string[] = []
    let searchCalls = 0
    const mockFetch = vi.fn(async (url: string) => {
      if (url.startsWith('https://api.pexels.com/videos/search')) {
        searchCalls += 1
        timelineEvents.push('stock_search_started')
        if (new URL(url).searchParams.get('query') === openBriefStockQuery) {
          timelineEvents.push('open_brief_stock_started')
        }
        await new Promise((r) => setTimeout(r, 80))
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({ 'X-Ratelimit-Limit': '200', 'X-Ratelimit-Remaining': '180' }),
          json: async () => ({
            videos: [
              {
                id: 7771,
                url: 'https://www.pexels.com/video/cinematic-landscape-road-estrada-amanhecer-7771/',
                image: 'https://images.pexels.com/7771.jpg',
                width: 1280,
                height: 720,
                duration: 3,
                tags: ['estrada', 'rural', 'amanhecer', 'luz', 'natural', 'cinematic', 'landscape', 'road'],
                user: { name: 'Async Cine' },
                video_files: [{ width: 1280, height: 720, file_type: 'video/mp4', link: 'https://videos.pexels.com/7771.mp4' }],
              },
            ],
          }),
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }
      return {
        ok: true,
        status: 200,
        headers: makeHeaders({}),
        json: async () => ({}),
        text: async () => '',
        arrayBuffer: async () =>
          stockBytes.buffer.slice(stockBytes.byteOffset, stockBytes.byteOffset + stockBytes.byteLength),
      }
    })

    const stockSvc = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: path.join(tempDir, 'async-cache'),
      fetchImpl: mockFetch,
    })
    const orchestrator = new OpenCreativeEngineOrchestrator({
      stockService: stockSvc,
      stockSecretStore: store,
      memoryRootDir: path.join(tempDir, 'memory'),
    })

    const buildMiniTimeline = (assetId: string): EditorTimeline => {
      const vTrack = makeTrack('video', 'Cenas Principais', { muted: true })
      const bTrack = makeTrack('video', 'B-roll', { muted: true })
      const clip = buildTestClip({
        assetId,
        trackId: vTrack.id,
        start: 0,
        inPoint: 0,
        outPoint: 5,
        sourceDuration: 5,
        muted: true,
      })
      return {
        aspect: '16:9',
        fps: 24,
        tracks: [bTrack, vTrack],
        clips: [clip],
        watermarks: [],
      }
    }

    const baseAsset = {
      id: 'asset-base-1',
      projectId: 'p1',
      kind: 'video' as const,
      origin: 'file' as const,
      name: 'I01 Base',
      sourcePath: baseClipPath,
      url: '',
      proxyUrl: null,
      thumbUrl: null,
      duration: 5,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
      createdAt: new Date().toISOString(),
    }

    // 19. Quando allowStockFootageSearch=false e allowPersonalLibrary=false, NUNCA dispara pesquisa externa
    const deniedSession = await orchestrator.directProduction({
      projectId: 'prod-denied',
      projectName: 'Cartas da Estrada',
      artistId: 'artist-1',
      artistName: 'Artista A',
      genreOrStyle: 'narrative folk ballad',
      timeline: buildMiniTimeline(baseAsset.id),
      assets: [baseAsset],
      provider: 'manual',
      autonomyMode: 'autonomous_direction',
      workRootDir: path.join(tempDir, 'work-denied'),
      skipMediaRenderInFastMode: true,
      permissions: {
        allowStockFootageSearch: false,
        allowPersonalLibrary: false,
        allowStockDownload: false,
        allowCreativeCodeLab: false,
      },
    })
    expect(searchCalls).toBe(0)
    expect(deniedSession.stockProvenance).toHaveLength(0)

    // 16 & 20. Duas produções simultâneas com pesquisa assíncrona ocorrendo em paralelo à consulta da IA
    const [sessA, sessB] = await Promise.all([
      orchestrator.directProduction({
        projectId: 'prod-concurrent-A',
        projectName: 'Cartas da Estrada A',
        artistId: 'artist-A',
        artistName: 'Artista A',
        genreOrStyle: 'narrative cinematic folk storytelling',
        userInstruction: 'Formato: clipe narrativo',
        timeline: buildMiniTimeline(baseAsset.id),
        assets: [baseAsset],
        provider: 'claude',
        autonomyMode: 'autonomous_direction',
        workRootDir: path.join(tempDir, 'work-A'),
        skipMediaRenderInFastMode: true,
        allowedStockSources: ['pexels'],
        permissions: {
          allowStockFootageSearch: true,
          allowStockDownload: true,
          allowCreativeCodeLab: false,
        },
        invokeAiProvider: async (prompt) => {
          // 17. Confirma zero vazamento de API key no prompt enviado ao agente IA
          expect(prompt).not.toContain('PEXELS_ASYNC_KEY_555666777')
          timelineEvents.push('ai_provider_started')
          await new Promise((r) => setTimeout(r, 30))
          return {
            rawText: JSON.stringify({
              summary: 'Direção narrativa com metáfora visual licenciada.',
              editorialNotes: ['Mantém vocais e adiciona metáfora de estrada.'],
              operations: [],
              stockQueries: [
                {
                  query: 'cinematic landscape road',
                  mediaKind: 'video',
                  narrativePurpose: 'Metáfora visual de jornada',
                  targetStartSec: 1.5,
                  durationSec: 2.5,
                },
              ],
            }),
            modelUsed: 'claude-opus-5-5',
          }
        },
      }),
      orchestrator.directProduction({
        projectId: 'prod-concurrent-B',
        projectName: 'Cartas da Estrada B',
        artistId: 'artist-B',
        artistName: 'Artista B',
        genreOrStyle: 'narrative cinematic folk storytelling',
        timeline: buildMiniTimeline(baseAsset.id),
        assets: [baseAsset],
        provider: 'claude',
        autonomyMode: 'autonomous_direction',
        workRootDir: path.join(tempDir, 'work-B'),
        skipMediaRenderInFastMode: true,
        allowedStockSources: ['pexels'],
        permissions: {
          allowStockFootageSearch: true,
          allowStockDownload: true,
          allowCreativeCodeLab: false,
        },
        invokeAiProvider: async () => {
          timelineEvents.push('open_brief_provider_finished')
          return {
            rawText: JSON.stringify({
              summary: 'Direção narrativa com paisagem rural.',
              operations: [],
              stockQueries: [{
                query: 'estrada rural amanhecer',
                englishQuery: openBriefStockQuery,
                mediaKind: 'video',
                narrativePurpose: 'Ambientar a jornada proposta pelo diretor',
                targetStartSec: 1.5,
                durationSec: 2.5,
              }],
            }),
            modelUsed: 'claude-opus-5-5',
          }
        },
      }),
    ])

    // O briefing explícito permite antecipar a busca. O formato em aberto aguarda a direção.
    const initialSearch = timelineEvents.indexOf('stock_search_started')
    expect(initialSearch).toBeGreaterThanOrEqual(0)
    expect(timelineEvents.indexOf('ai_provider_started')).toBeGreaterThan(initialSearch)
    expect(sessA.stockActivity?.asyncNonBlocking).toBe(true)
    const openBriefDirection = timelineEvents.indexOf('open_brief_provider_finished')
    expect(openBriefDirection).toBeGreaterThanOrEqual(0)
    expect(timelineEvents.indexOf('open_brief_stock_started')).toBeGreaterThan(openBriefDirection)
    expect(sessB.stockActivity?.asyncNonBlocking).toBe(false)

    // Isolamento completo entre produção A e produção B
    expect(sessA.stockProvenance.length).toBeGreaterThanOrEqual(1)
    expect(sessB.stockProvenance.length).toBeGreaterThanOrEqual(1)
    expect(sessA.stockProvenance[0]!.localFilePath).toContain('work-A')
    expect(sessB.stockProvenance[0]!.localFilePath).toContain('work-B')
    expect(sessA.stockProvenance[0]!.localFilePath).not.toBe(sessB.stockProvenance[0]!.localFilePath)
    const ledgerA = path.resolve(path.dirname(sessA.stockProvenance[0]!.localFilePath!), '..', '..', 'STOCK_PROVENANCE_LEDGER.json')
    const ledgerB = path.resolve(path.dirname(sessB.stockProvenance[0]!.localFilePath!), '..', '..', 'STOCK_PROVENANCE_LEDGER.json')
    expect(ledgerA).not.toBe(ledgerB)
    expect(fs.existsSync(ledgerA)).toBe(true)
    expect(fs.existsSync(ledgerB)).toBe(true)
  }, 60_000)

  it('[21] libera miniaturas oficiais de Pexels/Pixabay/Wikimedia no CSP do renderer e prioriza thumbnails leves', async () => {
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8')
    const imgSrcMatch = indexHtml.match(/img-src\s+([^;"]+)/i)
    expect(imgSrcMatch?.[1]).toBeTruthy()
    const imgSrc = imgSrcMatch![1]!
    expect(imgSrc).toContain('https://*.pexels.com')
    expect(imgSrc).toContain('https://*.pixabay.com')
    expect(imgSrc).toContain('https://*.vimeocdn.com')
    expect(imgSrc).toContain('https://upload.wikimedia.org')
    expect(imgSrc).not.toMatch(/(^|\s)https:(\s|$)/)

    const store = new StockMediaSecretStore(() => createMockDpapiCodec(true))
    store.saveApiKey('pexels', 'PEXELS_THUMB_TEST_KEY_123456')
    store.saveApiKey('pixabay', 'PIXABAY_THUMB_TEST_KEY_654321')

    const seenUrls: string[] = []
    const mockFetch = vi.fn(async (url: string) => {
      seenUrls.push(url)
      if (url.startsWith('https://commons.wikimedia.org/w/api.php')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            query: {
              pages: {
                '77': {
                  pageid: 77,
                  title: 'File:Swansea_sunrise.tif',
                  imageinfo: [
                    {
                      url: 'https://upload.wikimedia.org/wikipedia/commons/a/aa/Swansea_sunrise.tif',
                      thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Swansea_sunrise.tif/640px-Swansea_sunrise.tif.jpg',
                      descriptionurl: 'https://commons.wikimedia.org/wiki/File:Swansea_sunrise.tif',
                      mime: 'image/tiff',
                      width: 2400,
                      height: 1600,
                      extmetadata: {
                        LicenseShortName: { value: 'Public domain' },
                        Artist: { value: 'John Samuel Templeton' },
                      },
                    },
                  ],
                },
              },
            },
          }),
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }
      if (url.startsWith('https://pixabay.com/api/videos/')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            hits: [
              {
                id: 301,
                pageURL: 'https://pixabay.com/videos/sunrise-301/',
                tags: 'sunrise, clouds',
                user: 'PabloMay',
                duration: 15,
                videos: {
                  large: { url: 'https://cdn.pixabay.com/video/301-large.mp4', width: 3840, height: 2160, thumbnail: '' },
                  medium: { url: 'https://cdn.pixabay.com/video/301-med.mp4', width: 1920, height: 1080, thumbnail: 'https://cdn.pixabay.com/video/301-med.jpg' },
                },
              },
              {
                id: 302,
                pageURL: 'https://pixabay.com/videos/sunset-302/',
                tags: 'sunset, sky',
                user: 'Kaspar',
                duration: 20,
                picture_id: '99887766',
                videos: {
                  large: { url: 'https://cdn.pixabay.com/video/302-large.mp4', width: 1920, height: 1080 },
                },
              },
            ],
          }),
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }
      if (url.startsWith('https://api.pexels.com/videos/search')) {
        return {
          ok: true,
          status: 200,
          headers: makeHeaders({}),
          json: async () => ({
            videos: [
              {
                id: 401,
                url: 'https://www.pexels.com/video/golden-field-401/',
                image: '',
                video_pictures: [{ id: 1, picture: 'https://images.pexels.com/videos/401/frame-0.jpg', nr: 0 }],
                width: 1920,
                height: 1080,
                duration: 12,
                user: { name: 'Roman' },
                video_files: [
                  { width: 1920, height: 1080, file_type: 'video/mp4', link: 'https://videos.pexels.com/401.mp4' },
                ],
              },
            ],
          }),
          text: async () => '',
          arrayBuffer: async () => new ArrayBuffer(0),
        }
      }
      throw new Error(`Unexpected URL: ${url}`)
    })

    const engine = new StockFootageEngineService({
      secretStore: store,
      sharedCacheDir: path.join(tempDir, 'thumb-cache'),
      fetchImpl: mockFetch,
    })

    const wikiTest = await engine.testConnection('wikimedia_commons')
    expect(wikiTest.ok).toBe(true)
    expect(seenUrls.some((u) => u.includes('commons.wikimedia.org') && u.includes('iiurlwidth=640'))).toBe(true)
    expect(wikiTest.samples[0]?.previewUrl).toBe(
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/aa/Swansea_sunrise.tif/640px-Swansea_sunrise.tif.jpg',
    )

    const pixTest = await engine.testConnection('pixabay')
    expect(pixTest.ok).toBe(true)
    expect(pixTest.samples[0]?.previewUrl).toBe('https://cdn.pixabay.com/video/301-med.jpg')
    expect(pixTest.samples[1]?.previewUrl).toBe('https://i.vimeocdn.com/video/99887766_640x360.jpg')

    const pexTest = await engine.testConnection('pexels')
    expect(pexTest.ok).toBe(true)
    expect(pexTest.samples[0]?.previewUrl).toBe('https://images.pexels.com/videos/401/frame-0.jpg')
  })
})

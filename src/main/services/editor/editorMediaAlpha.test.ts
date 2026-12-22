import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectProbeHasAlpha, parseFfmpegProbe } from '../media/ffmpegParse'
import { runFfmpegResult } from '../audio/ffmpeg'
import type { EditorAsset } from '../../../shared/editor/types'

vi.mock('../../../renderer/lib/api', () => ({
  getAtlasApi: () => ({}),
}))

import { assetFallbackPlaybackUrl, assetPlaybackUrl } from '../../../renderer/lib/editor/editorMedia'

let tempUserData = ''

vi.mock('../../paths', async () => {
  const actual = await vi.importActual<typeof import('../../paths')>('../../paths')
  return {
    ...actual,
    getUserDataPath: () => tempUserData || actual.getUserDataPath(),
  }
})

import {
  buildAlphaWebmProxy,
  isKnownAlphaWebmPath,
  presentEditorAsset,
  probeEditorMedia,
  writeCachedVideoAlpha,
} from './editorMedia'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeAsset(overrides: Partial<EditorAsset> = {}): EditorAsset {
  return {
    id: 'asset-1',
    projectId: 'proj-1',
    kind: 'video',
    origin: 'file',
    name: 'intro.webm',
    sourcePath: '',
    duration: 3,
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
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

afterEach(() => {
  tempUserData = ''
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('transparência (canal alpha) no preview do Editor', () => {
  it('detectProbeHasAlpha reconhece alpha_mode: 1 em WebM e pix_fmt com alpha em MOV', () => {
    const webmAlphaStderr = [
      "Input #0, matroska,webm, from 'intro.webm':",
      '  Duration: 00:00:04.00, start: 0.000000, bitrate: 350 kb/s',
      '  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 1280x720, SAR 1:1 DAR 16:9, 24 fps',
      '    Metadata:',
      '      alpha_mode      : 1',
    ].join('\n')
    expect(detectProbeHasAlpha(webmAlphaStderr)).toBe(true)
    expect(parseFfmpegProbe(webmAlphaStderr, 'intro.webm').hasAlpha).toBe(true)

    const movProresAlphaStderr = [
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'abertura.mov':",
      '  Duration: 00:00:04.00, start: 0.000000, bitrate: 12000 kb/s',
      '  Stream #0:0: Video: prores (4444) (ap4h / 0x68347061), yuva444p10le(tv, progressive), 1920x1080, 30 fps',
    ].join('\n')
    expect(detectProbeHasAlpha(movProresAlphaStderr)).toBe(true)

    const mp4OpaqueStderr = [
      "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'cena.mp4':",
      '  Duration: 00:00:04.00, start: 0.000000, bitrate: 3000 kb/s',
      '  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1920x1080, 30 fps',
    ].join('\n')
    expect(detectProbeHasAlpha(mp4OpaqueStderr)).toBe(false)
    expect(parseFfmpegProbe(mp4OpaqueStderr, 'cena.mp4').hasAlpha).toBe(false)
  })

  it('isKnownAlphaWebmPath reconhece caminhos do Creative Runtime / compositions e Code Lab', () => {
    expect(
      isKnownAlphaWebmPath(
        'D:\\AtlasStudio-CreativeRuntime\\workspaces\\2d438573\\atlas-intro\\compositions\\abertura_v1\\abertura_v1.webm',
      ),
    ).toBe(true)
    expect(isKnownAlphaWebmPath('D:\\Videos\\normal.mp4')).toBe(false)
  })

  it('presentEditorAsset suprime proxy .mp4 legado opaco para WebM alpha e preserva proxy .webm alpha', () => {
    tempUserData = makeTempDir('atlas-alpha-present-')
    const compDir = path.join(tempUserData, 'AtlasStudio-CreativeRuntime', 'compositions', 'intro_v1')
    fs.mkdirSync(compDir, { recursive: true })
    const webmPath = path.join(compDir, 'quando-deus-se-levanta-abertura_v1.webm')
    const legacyMp4 = path.join(tempUserData, 'editor', 'proj-1', 'asset-1', 'proxy.mp4')
    fs.mkdirSync(path.dirname(legacyMp4), { recursive: true })
    fs.writeFileSync(webmPath, Buffer.from('webm-stub'))
    fs.writeFileSync(legacyMp4, Buffer.from('mp4-stub'))

    const presentedWebm = presentEditorAsset(
      makeAsset({
        sourcePath: webmPath,
        proxyStatus: 'ready',
        proxyPath: legacyMp4,
      }),
    )
    expect(presentedWebm.hasAlpha).toBe(true)
    expect(presentedWebm.proxyUrl).toBeNull()
    expect(presentedWebm.url).toContain('quando-deus-se-levanta-abertura_v1.webm')

    // Para .mov alpha com proxy-alpha.webm pronto, proxyUrl deve ser preservado
    const movPath = path.join(tempUserData, 'abertura.mov')
    const alphaWebmProxy = path.join(tempUserData, 'editor', 'proj-1', 'asset-2', 'proxy-alpha.webm')
    fs.mkdirSync(path.dirname(alphaWebmProxy), { recursive: true })
    fs.writeFileSync(movPath, Buffer.from('mov-stub'))
    fs.writeFileSync(alphaWebmProxy, Buffer.from('webm-proxy-stub'))
    const movAsset = makeAsset({
      id: 'asset-2',
      name: 'abertura.mov',
      sourcePath: movPath,
      proxyStatus: 'ready',
      proxyPath: alphaWebmProxy,
    })
    writeCachedVideoAlpha(movAsset, true)
    const presentedMov = presentEditorAsset(movAsset)
    expect(presentedMov.hasAlpha).toBe(true)
    expect(presentedMov.proxyUrl).toContain('proxy-alpha.webm')
  })

  it('assetPlaybackUrl ignora proxy .mp4 opaco quando asset ou clip tem alpha e preserva proxy .mp4 em vídeos comuns', () => {
    const alphaWithLegacyMp4 = makeAsset({
      hasAlpha: true,
      url: 'atlas-media://local?path=intro.webm',
      proxyUrl: 'atlas-media://local?path=proxy.mp4',
    })
    expect(assetPlaybackUrl(alphaWithLegacyMp4)).toBe('atlas-media://local?path=intro.webm')
    expect(assetFallbackPlaybackUrl(alphaWithLegacyMp4)).toBeNull()

    const clipAlphaFlagOnly = makeAsset({
      hasAlpha: false,
      url: 'atlas-media://local?path=intro.webm',
      proxyUrl: 'atlas-media://local?path=proxy.mp4',
    })
    expect(assetPlaybackUrl(clipAlphaFlagOnly, true)).toBe('atlas-media://local?path=intro.webm')

    const alphaWithWebmProxy = makeAsset({
      hasAlpha: true,
      url: 'atlas-media://local?path=abertura.mov',
      proxyUrl: 'atlas-media://local?path=proxy-alpha.webm',
    })
    expect(assetPlaybackUrl(alphaWithWebmProxy)).toBe('atlas-media://local?path=proxy-alpha.webm')
    expect(assetFallbackPlaybackUrl(alphaWithWebmProxy)).toBe('atlas-media://local?path=abertura.mov')

    const opaqueVideo = makeAsset({
      hasAlpha: false,
      url: 'atlas-media://local?path=cena.mp4',
      proxyUrl: 'atlas-media://local?path=proxy.mp4',
    })
    expect(assetPlaybackUrl(opaqueVideo)).toBe('atlas-media://local?path=proxy.mp4')
  })

  it('FFmpeg real: probeEditorMedia detecta alpha em WebM/MOV e buildAlphaWebmProxy preserva alpha_mode=1', async () => {
    const dir = makeTempDir('atlas-alpha-ffmpeg-')
    const movPath = path.join(dir, 'abertura-alpha.mov')
    await runFfmpegResult(
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=white@0.4:s=320x180:d=0.4:r=10,format=rgba',
        '-c:v',
        'png',
        movPath,
      ],
      { timeoutMs: 20_000 },
    )
    const movProbe = await probeEditorMedia(movPath)
    expect(movProbe.hasAlpha).toBe(true)

    const proxyWebm = await buildAlphaWebmProxy(
      { sourcePath: movPath, duration: movProbe.duration, hasAudio: false },
      dir,
    )
    expect(proxyWebm.endsWith('proxy-alpha.webm')).toBe(true)
    const webmProbe = await probeEditorMedia(proxyWebm)
    expect(webmProbe.hasAlpha).toBe(true)
  })
})

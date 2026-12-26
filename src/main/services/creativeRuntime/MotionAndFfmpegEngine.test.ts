import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildParametricColorGradeFilter,
  buildStructuredFfmpegArgs,
  FfmpegCompositionEngine,
} from './FfmpegCompositionEngine'
import { CreativeRuntimeService } from './CreativeRuntimeService'
import {
  closeChromeViaDevTools,
  ensureProfileProcessesExitedOnWindows,
  isAuthorizedChromeProcessCommandLine,
  MotionCompositionEngine,
  parseDevToolsActivePortContent,
  readDevToolsActivePort,
  waitForDevToolsWsUrl,
  type DevToolsEndpoint,
} from './MotionCompositionEngine'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    // Sem catch silencioso: prova deterministicamente que Chromium/FFmpeg liberaram todos os handles
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
  }
})

describe('Fase 3 — HyperFrames/GSAP/Three.js Motion Renderer e FFmpeg Structured Composition', () => {
  it('compila contratos estruturados FFmpeg com libvpx-vp9 antes de -i para alpha e composição atrás do sujeito', () => {
    const overlay = buildStructuredFfmpegArgs({
      kind: 'alpha_overlay',
      baseVideoPath: 'D:\\base.mp4',
      overlayPath: 'D:\\title.webm',
      overlayIsWebmVp9Alpha: true,
      outputPath: 'D:\\out.mp4',
      startSec: 1.5,
      endSec: 5.5,
      width: 1280,
      height: 720,
      fps: 30,
    })
    const vp9Idx = overlay.args.indexOf('libvpx-vp9')
    const secondInputIdx = overlay.args.lastIndexOf('-i')
    expect(vp9Idx).toBeGreaterThan(-1)
    expect(vp9Idx).toBeLessThan(secondInputIdx)

    const behind = buildStructuredFfmpegArgs({
      kind: 'behind_subject_composite',
      baseVideoPath: 'D:\\singer.mp4',
      subjectMaskVideoPath: 'D:\\mask.mp4',
      midgroundOverlayPath: 'D:\\text.webm',
      midgroundIsWebmVp9Alpha: true,
      outputPath: 'D:\\behind.mp4',
      width: 1280,
      height: 720,
      fps: 30,
    })
    expect(behind.args.join(' ')).toContain('alphamerge')
    expect(behind.args.join(' ')).toContain('[bg_plus_text][fg_cutout]overlay')

    const gradeVf = buildParametricColorGradeFilter({
      exposure: 0.25,
      contrast: 1.15,
      saturation: 0.9,
      temperatureKelvin: 5400,
      shadowsRgb: { r: -0.05, g: 0.0, b: 0.08 },
    })
    expect(gradeVf).toContain('eq=contrast=1.150:saturation=0.900')
    expect(gradeVf).toContain('exposure=exposure=0.250')
    expect(gradeVf).toContain('colortemperature=temperature=5400')
    expect(gradeVf).toContain('colorbalance=')
  })

  it('renderiza composição real HyperFrames/HTML/SVG com transparência WebM VP9 alpha e valida editabilidade + probe técnico', async () => {
    const runtimeHome = makeTempDir('atlas-motion-rt-')
    const runtime = new CreativeRuntimeService({ runtimeHomeOverride: runtimeHome })
    const ffmpeg = new FfmpegCompositionEngine(runtime)
    const motion = new MotionCompositionEngine(runtime, ffmpeg)

    const htmlSource = `
      <svg id="scene" width="640" height="360" viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg">
        <rect id="bar" x="40" y="250" width="0" height="6" fill="#d9a54a" rx="3" />
        <text id="headline" x="40" y="220" font-family="Georgia, serif" font-size="48" fill="#f7f3eb" opacity="0"></text>
      </svg>
      <script>
        const headline = document.getElementById('headline');
        const bar = document.getElementById('bar');
        headline.textContent = window.__ATLAS_PARAMS__.title || 'ATLAS';
        window.__ATLAS_SEEK__ = function(frame, t, p) {
          headline.setAttribute('opacity', String(Math.min(1, p * 2)));
          headline.setAttribute('y', String(240 - p * 30));
          bar.setAttribute('width', String(Math.round(p * 420)));
        };
      </script>
    `

    const artifact = await motion.renderComposition(
      {
        compositionId: 'test-alpha-title',
        engine: 'hyperframes_html',
        title: 'Título Teste Alpha',
        width: 640,
        height: 360,
        fps: 10,
        durationSec: 0.5,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource,
        parameters: { title: 'ATLAS CREATIVE' },
        version: 1,
        projectId: 'proj-test-motion',
        runId: 'run-test',
      },
      { runtimeHomeOverride: runtimeHome },
    )

    expect(fs.existsSync(artifact.outputPath)).toBe(true)
    expect(fs.existsSync(artifact.htmlPath)).toBe(true)
    expect(fs.existsSync(artifact.parametersPath)).toBe(true)
    expect(fs.existsSync(artifact.manifestPath)).toBe(true)
    expect(artifact.previewFramePath && fs.existsSync(artifact.previewFramePath)).toBe(true)
    expect(artifact.hasAlpha).toBe(true)
    expect(artifact.frameCount).toBe(5)
    expect(artifact.fileSizeBytes).toBeGreaterThan(500)

    const probe = await ffmpeg.probeMedia(artifact.outputPath)
    expect(probe.width).toBe(640)
    expect(probe.height).toBe(360)
    expect(probe.durationSec).toBeGreaterThan(0.3)
  }, 45_000)

  it('descobre endpoint DevTools via DevToolsActivePort mesmo com stderr silencioso e lista inicial vazia', async () => {
    expect(parseDevToolsActivePortContent('')).toBeNull()
    expect(parseDevToolsActivePortContent('0\n/devtools/browser/x')).toBeNull()
    expect(parseDevToolsActivePortContent('99999\n/devtools/browser/x')).toBeNull()
    expect(parseDevToolsActivePortContent('abc\n/devtools/browser/x')).toBeNull()
    expect(parseDevToolsActivePortContent('65377\n')).toEqual({ port: 65377 })
    expect(parseDevToolsActivePortContent('65377\r\n/devtools/browser/abc-123\r\n')).toEqual({
      port: 65377,
      browserWsPath: '/devtools/browser/abc-123',
    })

    const profileDir = makeTempDir('atlas-devtools-port-')
    let listCalls = 0
    const server = http.createServer((req, res) => {
      if (req.url === '/json/list') {
        listCalls += 1
        const addr = server.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        const payload =
          listCalls === 1
            ? []
            : [{ type: 'page', webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/1` }]
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(payload))
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0

    const discovered: DevToolsEndpoint[] = []
    const writeTimer = setTimeout(() => {
      fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${port}\r\n/devtools/browser/test-uuid\r\n`, 'utf8')
    }, 60)

    try {
      const result = await waitForDevToolsWsUrl(() => readDevToolsActivePort(profileDir), {
        timeoutMs: 3_000,
        pollIntervalMs: 30,
        onEndpointDiscovered: (ep) => discovered.push(ep),
        shouldAbort: () => null,
      })
      expect(result.port).toBe(port)
      expect(result.pageWsUrl).toBe(`ws://127.0.0.1:${port}/devtools/page/1`)
      expect(result.browserWsUrl).toBe(`ws://127.0.0.1:${port}/devtools/browser/test-uuid`)
      expect(discovered.length).toBeGreaterThanOrEqual(1)
      expect(listCalls).toBeGreaterThanOrEqual(2)
    } finally {
      clearTimeout(writeTimer)
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('envia Browser.close via fallback DevToolsActivePort quando cdp de página ainda é null', async () => {
    const profileDir = makeTempDir('atlas-devtools-close-')
    const receivedMethods: string[] = []
    let upgradePath = ''

    const server = http.createServer((_req, res) => {
      res.writeHead(404)
      res.end()
    })
    server.on('upgrade', (req, socket) => {
      upgradePath = req.url || ''
      const key = String(req.headers['sec-websocket-key'] || '')
      const accept = crypto
        .createHash('sha1')
        .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest('base64')
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
      )
      socket.on('data', (buf: Buffer) => {
        if (buf.length < 2) return
        const masked = (buf[1]! & 0x80) !== 0
        let len = buf[1]! & 0x7f
        let offset = 2
        if (len === 126 && buf.length >= 4) {
          len = buf.readUInt16BE(2)
          offset = 4
        }
        if (!masked || buf.length < offset + 4 + len) return
        const mask = buf.subarray(offset, offset + 4)
        const data = Buffer.alloc(len)
        for (let i = 0; i < len; i += 1) {
          data[i] = buf[offset + 4 + i]! ^ mask[i % 4]!
        }
        try {
          const msg = JSON.parse(data.toString('utf8')) as { id?: number; method?: string }
          if (msg.method) receivedMethods.push(msg.method)
          const replyPayload = Buffer.from(JSON.stringify({ id: msg.id ?? 1, result: {} }), 'utf8')
          const header = Buffer.from([0x81, replyPayload.length])
          socket.write(Buffer.concat([header, replyPayload]))
          socket.end()
        } catch {
          socket.end()
        }
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${port}\n/devtools/browser/fallback-close\n`, 'utf8')

    try {
      const closed = await closeChromeViaDevTools({ cdp: null, profileDir, endpoint: null, timeoutMs: 3_000 })
      expect(closed).toBe(true)
      expect(upgradePath).toBe('/devtools/browser/fallback-close')
      expect(receivedMethods).toEqual(['Browser.close'])

      // Também garante fallback quando um cdp de página ativo expira em Browser.close
      receivedMethods.length = 0
      let closedFlag = false
      const hangingCdp = {
        send: () => new Promise<Record<string, unknown>>(() => undefined),
        close: () => {
          closedFlag = true
        },
      }
      const closedAfterTimeout = await closeChromeViaDevTools({
        cdp: hangingCdp,
        profileDir,
        endpoint: null,
        timeoutMs: 500,
      })
      expect(closedFlag).toBe(true)
      expect(closedAfterTimeout).toBe(true)
      expect(receivedMethods).toEqual(['Browser.close'])
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  it('identifica processos Chrome exclusivamente por correspondência exata do perfil .chrome-ephemeral (rejeita prefixos e terceiros)', async () => {
    const authorized = 'C:\\Users\\Mathias e Josi\\AppData\\Local\\Temp\\atlas-motion-rt-abc\\compositions\\comp_v1\\.chrome-ephemeral'

    // Casos válidos: correspondência exata com aspas envolvendo o argumento (padrão CreateProcess no Windows),
    // aspas no valor, barras invertidas ou normais, barra final e subdiretório estrito em --database/--metrics-dir
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --headless=new "--user-data-dir=${authorized}" --window-size=640,360`,
        authorized,
      ),
    ).toBe(true)
    expect(
      isAuthorizedChromeProcessCommandLine(
        'msedge.exe',
        `msedge.exe --user-data-dir="${authorized}\\" --mute-audio`,
        authorized,
      ),
    ).toBe(true)
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `chrome.exe --type=crashpad-handler "--database=${authorized}\\Crashpad" "--metrics-dir=${authorized}"`,
        authorized,
      ),
    ).toBe(true)
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `chrome.exe --user-data-dir "${authorized.replace(/\\/g, '/')}"`,
        authorized,
      ),
    ).toBe(true)

    // Colisões de prefixo DEVEM ser rejeitadas estritamente
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `chrome.exe "--user-data-dir=${authorized}-other" --headless=new`,
        authorized,
      ),
    ).toBe(false)
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `chrome.exe "--user-data-dir=${authorized}2" --headless=new`,
        authorized,
      ),
    ).toBe(false)
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `chrome.exe "--database=${authorized}_backup\\Crashpad"`,
        authorized,
      ),
    ).toBe(false)
    // Subdiretório em --user-data-dir não é correspondência exata do perfil
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `chrome.exe "--user-data-dir=${authorized}\\nested"`,
        authorized,
      ),
    ).toBe(false)

    // Perfis de terceiros / Chrome pessoal do usuário DEVEM ser rejeitados
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --profile-directory=Default',
        authorized,
      ),
    ).toBe(false)
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" "--user-data-dir=C:\\Users\\Mathias e Josi\\AppData\\Local\\Google\\Chrome\\User Data"',
        authorized,
      ),
    ).toBe(false)

    // Executáveis fora da allowlist DEVEM ser rejeitados
    expect(
      isAuthorizedChromeProcessCommandLine(
        'node.exe',
        `node.exe "--user-data-dir=${authorized}"`,
        authorized,
      ),
    ).toBe(false)
    expect(
      isAuthorizedChromeProcessCommandLine(
        'electron.exe',
        `electron.exe "--user-data-dir=${authorized}"`,
        authorized,
      ),
    ).toBe(false)

    // Perfis não efêmeros como alvo DEVEM ser rejeitados tanto no matcher quanto no guard da rotina Windows
    const userChromeProfile = 'C:\\Users\\Mathias e Josi\\AppData\\Local\\Google\\Chrome\\User Data'
    expect(
      isAuthorizedChromeProcessCommandLine(
        'chrome.exe',
        `chrome.exe "--user-data-dir=${userChromeProfile}"`,
        userChromeProfile,
      ),
    ).toBe(false)
    await expect(ensureProfileProcessesExitedOnWindows(userChromeProfile, 500)).resolves.toBeUndefined()
  })
})

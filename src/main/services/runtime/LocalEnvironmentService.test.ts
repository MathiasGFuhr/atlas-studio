import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildPythonRuntimeEnv,
  resolveAudioRuntimeHome,
  resolveAudioRuntimeVenvPython,
  resolveManagedAudioPython,
} from './pythonDiscovery'
import { LocalEnvironmentService } from './LocalEnvironmentService'

let tempRoot = ''

beforeEach(() => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-local-env-test-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  if (tempRoot) {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
})

describe('pythonDiscovery & LocalEnvironmentService', () => {
  it('prioritizes managed Atlas audio runtime venv and injects ffmpeg dir onto PATH', async () => {
    const audioHome = path.join(tempRoot, 'audio-runtime')
    const managedPy = resolveAudioRuntimeVenvPython(audioHome)
    fs.mkdirSync(path.dirname(managedPy), { recursive: true })
    fs.writeFileSync(managedPy, 'stub')

    expect(resolveAudioRuntimeHome(audioHome)).toBe(path.resolve(audioHome))
    const resolved = await resolveManagedAudioPython({
      audioRuntimeHome: audioHome,
      skipSystemFallback: true,
    })
    expect(resolved).toMatchObject({
      command: managedPy,
      prefix: [],
      path: path.resolve(managedPy),
      managedByAtlas: true,
    })

    const env = buildPythonRuntimeEnv({ PATH: 'C:\\Windows\\System32' })
    expect(env.PYTHONUTF8).toBe('1')
    expect(env.PYTHONIOENCODING).toBe('utf-8')
    expect(env.PATH).toContain('C:\\Windows\\System32')
  })

  it('reports bundled runtimes and completes 1-click isolated audio runtime installation with single-flight lock', async () => {
    const audioHome = path.join(tempRoot, 'managed-audio')
    const fakeUv = path.join(tempRoot, 'tools', 'uv', process.platform === 'win32' ? 'uv.exe' : 'uv')
    const fakeFpDir = path.join(tempRoot, 'flowpilot')
    const fakeFfmpeg = path.join(tempRoot, 'ffmpeg.exe')
    fs.mkdirSync(path.dirname(fakeUv), { recursive: true })
    fs.mkdirSync(path.join(fakeFpDir, 'dist', 'server'), { recursive: true })
    fs.writeFileSync(fakeUv, 'uv-stub')
    fs.writeFileSync(fakeFfmpeg, 'ffmpeg-stub')
    fs.writeFileSync(path.join(fakeFpDir, 'dist', 'server', 'main.js'), '// stub')
    fs.writeFileSync(path.join(fakeFpDir, 'package.json'), JSON.stringify({ version: '0.1.5' }))

    const calls: Array<{ command: string; args: string[] }> = []
    let installedPackages = false
    let cachedModels: string[] = []
    let demucsCached = false

    const service = new LocalEnvironmentService({
      audioRuntimeHome: audioHome,
      skipSystemPythonFallback: true,
      detectFfmpeg: () => fakeFfmpeg,
      detectFlowPilot: () => fakeFpDir,
      detectChrome: () => 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      detectUv: async () => ({ path: fakeUv, bundled: true }),
      listWhisperModels: () => cachedModels,
      hasDemucsModel: () => demucsCached,
      runCommand: async (input) => {
        calls.push({ command: input.command, args: input.args })
        if (input.command.toLowerCase().includes('nvidia-smi')) {
          return { code: 1, stdout: '', stderr: '' }
        }
        if (input.command === fakeUv && input.args[0] === 'venv') {
          const venvPy = resolveAudioRuntimeVenvPython(audioHome)
          fs.mkdirSync(path.dirname(venvPy), { recursive: true })
          fs.writeFileSync(venvPy, 'python-stub')
          return { code: 0, stdout: 'created venv', stderr: '' }
        }
        if (input.command === fakeUv && input.args[0] === 'pip') {
          installedPackages = true
          return { code: 0, stdout: 'installed', stderr: '' }
        }
        if (input.args[0] === '-c' && input.args[1]?.includes('WhisperModel')) {
          cachedModels = ['small']
          demucsCached = true
          return { code: 0, stdout: '{"ok": true}', stderr: '' }
        }
        if (input.args[0] === '-c' && input.args[1]?.includes('find_spec')) {
          return {
            code: 0,
            stdout: JSON.stringify({
              v: '3.11.11',
              fw: installedPackages,
              dm: installedPackages,
              gpu: false,
              gpuName: null,
            }),
            stderr: '',
          }
        }
        return { code: 0, stdout: '', stderr: '' }
      },
    })

    const before = await service.getStatus({ forceRefresh: true })
    expect(before.ffmpeg.ready).toBe(true)
    expect(before.flowPilot.ready).toBe(true)
    expect(before.flowPilot.version).toBe('0.1.5')
    expect(before.flowPilot.chromeDetected).toBe(true)
    expect(before.uv.ready).toBe(true)
    expect(before.audioEngine.ready).toBe(false)
    expect(before.overallReady).toBe(false)

    const phases: string[] = []
    service.onProgress((p) => {
      if (phases.at(-1) !== p.phase) phases.push(p.phase)
    })

    // Disparo concorrente respeita single-flight
    const [r1, r2] = await Promise.all([
      service.installAudioRuntime({ whisperModel: 'small', preferGpu: false, includeDemucs: true }),
      service.installAudioRuntime({ whisperModel: 'small', preferGpu: false, includeDemucs: true }),
    ])

    expect(r1.overallReady).toBe(true)
    expect(r2.overallReady).toBe(true)
    expect(r1.audioEngine.ready).toBe(true)
    expect(r1.audioEngine.managedByAtlas).toBe(true)
    expect(r1.audioEngine.pythonVersion).toBe('3.11.11')
    expect(r1.audioEngine.fasterWhisperReady).toBe(true)
    expect(r1.audioEngine.demucsReady).toBe(true)
    expect(r1.audioEngine.cachedWhisperModels).toEqual(['small'])
    expect(r1.audioEngine.demucsModelReady).toBe(true)
    expect(phases).toEqual(['checking', 'python', 'venv', 'packages', 'models', 'validating', 'done'])

    // Garante execução única do `uv pip install` com índice CPU leve
    const pipCalls = calls.filter((c) => c.command === fakeUv && c.args[0] === 'pip')
    expect(pipCalls).toHaveLength(1)
    expect(pipCalls[0]!.args).toContain('https://download.pytorch.org/whl/cpu')
    expect(pipCalls[0]!.args).toContain('faster-whisper')
    expect(pipCalls[0]!.args).toContain('demucs')
    expect(fs.existsSync(path.join(audioHome, 'state.json'))).toBe(true)
  })

  it('supports cancellation cleanly during 1-click installation', async () => {
    const audioHome = path.join(tempRoot, 'cancel-audio')
    const fakeUv = path.join(tempRoot, 'uv.exe')
    fs.writeFileSync(fakeUv, 'uv-stub')

    const service = new LocalEnvironmentService({
      audioRuntimeHome: audioHome,
      skipSystemPythonFallback: true,
      detectUv: async () => ({ path: fakeUv, bundled: true }),
      runCommand: async (input) => {
        if (input.command === fakeUv && input.args[0] === 'python') {
          return await new Promise((resolve) => {
            input.signal?.addEventListener('abort', () => {
              resolve({ code: null, stdout: '', stderr: '', cancelled: true })
            })
          })
        }
        return { code: 1, stdout: '', stderr: '' }
      },
    })

    const installPromise = service.installAudioRuntime({ whisperModel: 'small' })
    await new Promise((r) => setTimeout(r, 30))
    expect(service.cancelInstall()).toBe(true)
    const after = await installPromise
    expect(after.audioEngine.ready).toBe(false)
    expect(after.installProgress.phase).toBe('cancelled')
    expect(after.installProgress.running).toBe(false)
  })
})

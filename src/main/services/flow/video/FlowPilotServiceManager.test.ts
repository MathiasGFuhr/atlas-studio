import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FlowPilotServiceManager,
  detectFlowPilotInstallDir,
  repairChromeProfileDir,
  resolveNodeRuntime,
} from './FlowPilotServiceManager'

const tempDirs: string[] = []

function makeInstallDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-mgr-'))
  tempDirs.push(dir)
  fs.mkdirSync(path.join(dir, 'dist', 'server'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'dist', 'cli'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'dist', 'server', 'main.js'), '// server')
  fs.writeFileSync(path.join(dir, 'dist', 'cli', 'index.js'), '// cli')
  return dir
}

describe('FlowPilotServiceManager', () => {
  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true })
    }
  })

  it('detecta pasta FlowPilot válida e resolve runtime Node sem terminal', () => {
    const dir = makeInstallDir()
    expect(detectFlowPilotInstallDir(dir)).toBe(path.resolve(dir))
    const runtime = resolveNodeRuntime()
    expect(runtime.command).toBeTruthy()
  })

  it('recusa URL não-loopback e inicia serviço com lock single-flight e windowsHide', async () => {
    const dir = makeInstallDir()
    let healthy = false
    let spawnCount = 0

    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'C:\\Program Files\\nodejs\\node.exe' }),
      logPath: path.join(dir, 'service-stdout.log'),
      fetchImpl: async (url) => {
        if (String(url).endsWith('/health') && healthy) {
          return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
        }
        return new Response('down', { status: 503 })
      },
      spawnImpl: (_cmd, args, opts) => {
        spawnCount += 1
        expect(opts.detached).toBe(false)
        expect(opts.windowsHide).toBe(true)
        expect(opts.shell).toBe(false)
        expect(String(args[0])).toContain(path.join('dist', 'server', 'main.js'))
        setTimeout(() => {
          healthy = true
        }, 60)
        const fakeChild = new EventEmitter() as unknown as ReturnType<typeof import('node:child_process').spawn>
        ;(fakeChild as { unref: () => void }).unref = () => undefined
        return fakeChild
      },
    })

    const blocked = await manager.ensureStarted({ httpUrl: 'https://evil.example:47820' })
    expect(blocked.started).toBe(false)
    expect(blocked.error).toMatch(/loopback|127\.0\.0\.1/i)

    const [a, b] = await Promise.all([
      manager.ensureStarted({ httpUrl: 'http://127.0.0.1:47820', timeoutMs: 3000 }),
      manager.ensureStarted({ httpUrl: 'http://127.0.0.1:47820', timeoutMs: 3000 }),
    ])
    expect(a.started).toBe(true)
    expect(b.started).toBe(true)
    expect(spawnCount).toBe(1)

    const already = await manager.ensureStarted({ httpUrl: 'http://127.0.0.1:47820' })
    expect(already.alreadyRunning).toBe(true)
    expect(spawnCount).toBe(1)
  })

  it('dispara login Chrome pelo CLI oculto e envia POST /shutdown no stopService', async () => {
    const dir = makeInstallDir()
    const calls: string[] = []
    let alive = true

    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'node' }),
      fetchImpl: async (input, init) => {
        const pathname = new URL(String(input)).pathname
        calls.push(`${init?.method ?? 'GET'} ${pathname}`)
        if (pathname === '/health') {
          return alive ? new Response('{}', { status: 200 }) : new Response('down', { status: 503 })
        }
        if (pathname === '/shutdown' && init?.method === 'POST') {
          alive = false
          return new Response('{}', { status: 200 })
        }
        return new Response('{}', { status: 404 })
      },
      spawnImpl: (_cmd, args, opts) => {
        expect(opts.windowsHide).toBe(true)
        expect(args).toContain('login')
        const child = new EventEmitter() as unknown as ReturnType<typeof import('node:child_process').spawn>
        const stdout = new EventEmitter()
        const stderr = new EventEmitter()
        ;(child as { stdout: EventEmitter }).stdout = stdout
        ;(child as { stderr: EventEmitter }).stderr = stderr
        queueMicrotask(() => {
          stdout.emit('data', Buffer.from(JSON.stringify({ profileDir: 'C:\\FlowPilot\\profiles\\default' })))
          child.emit('close', 0)
        })
        return child
      },
    })

    const loginRes = await manager.openLogin({ installDir: dir })
    expect(loginRes.launched).toBe(true)
    expect(loginRes.profileDir).toContain('FlowPilot')

    const stopRes = await manager.stopService({
      httpUrl: 'http://127.0.0.1:47820',
      token: 'tok-test',
    })
    expect(stopRes.stopped).toBe(true)
    expect(calls).toContain('POST /shutdown')
  })

  it('limpa exit_type Crashed e exited_cleanly false do perfil Chrome para evitar balão Restaurar páginas', () => {
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-chrome-prof-'))
    tempDirs.push(profileDir)
    const defaultDir = path.join(profileDir, 'Default')
    fs.mkdirSync(defaultDir, { recursive: true })

    const prefPath = path.join(defaultDir, 'Preferences')
    fs.writeFileSync(
      prefPath,
      JSON.stringify({
        profile: {
          name: 'FlowPilot',
          exit_type: 'Crashed',
          exited_cleanly: false,
        },
        exited_cleanly: false,
        download: { default_directory: 'C:\\Downloads' },
      }),
      'utf8',
    )

    const localStatePath = path.join(profileDir, 'Local State')
    fs.writeFileSync(
      localStatePath,
      JSON.stringify({
        user_experience_metrics: {
          stability: {
            exited_cleanly: false,
            crash_count: 2,
          },
        },
      }),
      'utf8',
    )

    expect(repairChromeProfileDir(profileDir)).toBe(true)

    const repairedPrefs = JSON.parse(fs.readFileSync(prefPath, 'utf8')) as {
      profile: { name: string; exit_type: string; exited_cleanly: boolean }
      exited_cleanly: boolean
      download: { default_directory: string }
    }
    expect(repairedPrefs.profile.exit_type).toBe('Normal')
    expect(repairedPrefs.profile.exited_cleanly).toBe(true)
    expect(repairedPrefs.exited_cleanly).toBe(true)
    expect(repairedPrefs.profile.name).toBe('FlowPilot')
    expect(repairedPrefs.download.default_directory).toBe('C:\\Downloads')

    const repairedState = JSON.parse(fs.readFileSync(localStatePath, 'utf8')) as {
      user_experience_metrics: { stability: { exited_cleanly: boolean; crash_count: number } }
    }
    expect(repairedState.user_experience_metrics.stability.exited_cleanly).toBe(true)
    expect(repairedState.user_experience_metrics.stability.crash_count).toBe(2)

    // Segunda chamada sem crash novo não regrava desnecessariamente
    expect(repairChromeProfileDir(profileDir)).toBe(false)
  })
})

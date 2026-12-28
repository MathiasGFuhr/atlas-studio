import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  FlowPilotServiceManager,
  detectFlowPilotInstallDir,
  readFlowPilotFatalReasonFromLog,
  repairChromeProfileDir,
  repairCorruptFlowPilotConfig,
  repairCorruptFlowPilotCreditsTail,
  resolveNodeRuntime,
  resolveSelectorCompatRegisterPath,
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

  it('recusa URL não-loopback e inicia serviço independente (cmd oculto + start /b) com lock single-flight', async () => {
    const dir = makeInstallDir()
    let healthy = false
    let spawnCount = 0

    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'C:\\Program Files\\nodejs\\node.exe' }),
      logPath: path.join(dir, 'service-stdout.log'),
      startLockPath: path.join(dir, 'start.lock'),
      readServicePid: () => null,
      fetchImpl: async (url) => {
        if (String(url).endsWith('/health') && healthy) {
          return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
        }
        return new Response('down', { status: 503 })
      },
      spawnImpl: (cmd, args, opts) => {
        spawnCount += 1
        if (process.platform === 'win32') {
          // Launcher cmd oculto: o node vira neto (fora do job do Atlas) e herda o console oculto.
          expect(String(cmd).toLowerCase()).toContain('cmd')
          expect(opts.windowsHide).toBe(true)
          expect(opts.windowsVerbatimArguments).toBe(true)
          expect(opts.detached).toBe(false)
          expect(opts.stdio).toBe('ignore')
          const inner = String(args[args.length - 1])
          expect(inner).toContain('start "" /b')
          expect(inner).toContain(path.join('dist', 'server', 'main.js'))
          expect(inner).toContain('service-stdout.log')
        }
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

  it('não inicia um segundo FlowPilot quando outra instância/perfil do Atlas já está iniciando (trava entre processos)', async () => {
    const dir = makeInstallDir()
    const lockPath = path.join(dir, 'start.lock')
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 999_999, at: new Date().toISOString() }))
    let healthy = false
    let spawnCount = 0
    setTimeout(() => {
      healthy = true
    }, 80)
    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'node' }),
      logPath: path.join(dir, 'service-stdout.log'),
      startLockPath: lockPath,
      readServicePid: () => null,
      fetchImpl: async () =>
        healthy ? new Response('{}', { status: 200 }) : new Response('down', { status: 503 }),
      spawnImpl: () => {
        spawnCount += 1
        throw new Error('não deveria iniciar outro processo')
      },
    })
    const res = await manager.ensureStarted({ httpUrl: 'http://127.0.0.1:47820', timeoutMs: 3000 })
    expect(spawnCount).toBe(0)
    expect(res.alreadyRunning).toBe(true)
    // A trava pertence à outra instância e é preservada.
    expect(fs.existsSync(lockPath)).toBe(true)
  })

  it('dispara login Chrome pelo CLI oculto e envia POST /shutdown no stopService', async () => {
    const dir = makeInstallDir()
    const calls: string[] = []
    let alive = true

    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'node' }),
      readServicePid: () => null,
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

  it('reinício seguro: stop espera o processo antigo sair e o novo só é lançado depois; relança uma vez se não subir', async () => {
    const dir = makeInstallDir()
    let oldAlive = true
    let healthy = true
    let servicePid: number | null = 4242
    const events: string[] = []
    let spawnCount = 0
    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'node' }),
      logPath: path.join(dir, 'service-stdout.log'),
      startLockPath: path.join(dir, 'start.lock'),
      readServicePid: () => servicePid,
      isPidAlive: (pid) => (pid === 4242 ? oldAlive : pid === 5151),
      previousExitWaitMs: 3000,
      fetchImpl: async (input, init) => {
        const pathname = new URL(String(input)).pathname
        if (pathname === '/shutdown' && init?.method === 'POST') {
          // HTTP fecha na hora, mas o processo ainda fecha o Chrome por ~300 ms.
          healthy = false
          setTimeout(() => {
            oldAlive = false
            servicePid = null
            events.push('old_exited')
          }, 300)
          return new Response('{}', { status: 200 })
        }
        return healthy ? new Response('{}', { status: 200 }) : new Response('down', { status: 503 })
      },
      spawnImpl: () => {
        spawnCount += 1
        events.push(`spawn_${spawnCount}`)
        // O primeiro lançamento morre em silêncio; o segundo sobe.
        if (spawnCount === 2) {
          setTimeout(() => {
            servicePid = 5151
            healthy = true
          }, 50)
        }
        const fakeChild = new EventEmitter() as unknown as ReturnType<typeof import('node:child_process').spawn>
        ;(fakeChild as { unref: () => void }).unref = () => undefined
        return fakeChild
      },
    })

    const stopRes = await manager.stopService({ httpUrl: 'http://127.0.0.1:47820' })
    expect(stopRes.stopped).toBe(true)
    // stopService só retorna depois que o processo antigo terminou de fato.
    expect(events).toEqual(['old_exited'])

    const res = await manager.ensureStarted({ httpUrl: 'http://127.0.0.1:47820', timeoutMs: 600 })
    expect(res.started).toBe(true)
    expect(spawnCount).toBe(2)
    expect(events).toEqual(['old_exited', 'spawn_1', 'spawn_2'])
  })

  it('não lança um novo FlowPilot enquanto o anterior ainda está encerrando', async () => {
    const dir = makeInstallDir()
    let oldAlive = true
    let healthy = false
    const events: string[] = []
    setTimeout(() => {
      oldAlive = false
      events.push('old_exited')
    }, 250)
    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'node' }),
      logPath: path.join(dir, 'service-stdout.log'),
      startLockPath: path.join(dir, 'start.lock'),
      readServicePid: () => (oldAlive ? 4242 : null),
      isPidAlive: () => oldAlive,
      previousExitWaitMs: 3000,
      fetchImpl: async () => (healthy ? new Response('{}', { status: 200 }) : new Response('down', { status: 503 })),
      spawnImpl: () => {
        events.push('spawn')
        setTimeout(() => {
          healthy = true
        }, 30)
        const fakeChild = new EventEmitter() as unknown as ReturnType<typeof import('node:child_process').spawn>
        ;(fakeChild as { unref: () => void }).unref = () => undefined
        return fakeChild
      },
    })
    const res = await manager.ensureStarted({ httpUrl: 'http://127.0.0.1:47820', timeoutMs: 2000 })
    expect(res.started).toBe(true)
    expect(events).toEqual(['old_exited', 'spawn'])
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

  it('resolveSelectorCompatRegisterPath prioriza app.asar.unpacked e rejeita caminhos dentro de app.asar', () => {
    const packedAsarPath = 'C:\\Programs\\Atlas Studio\\resources\\app.asar\\dist-electron\\flowpilot-selector-compat-register.mjs'
    const unpackedPath = 'C:\\Programs\\Atlas Studio\\resources\\app.asar.unpacked\\dist-electron\\flowpilot-selector-compat-register.mjs'

    // Mesmo quando app.asar "existe" via patch fs do Electron, deve escolher app.asar.unpacked.
    const resolved = resolveSelectorCompatRegisterPath({
      moduleDir: 'C:\\Programs\\Atlas Studio\\resources\\app.asar\\dist-electron',
      resourcesPath: 'C:\\Programs\\Atlas Studio\\resources',
      cwd: 'C:\\Temp',
      existsSyncImpl: (p) => p === packedAsarPath || p === unpackedPath,
    })
    expect(resolved).toBe(unpackedPath)

    // Se somente o caminho dentro de app.asar existir, nunca devolve o caminho ilegível pelo Node externo.
    const onlyPacked = resolveSelectorCompatRegisterPath({
      moduleDir: 'C:\\Programs\\Atlas Studio\\resources\\app.asar\\dist-electron',
      resourcesPath: 'C:\\Programs\\Atlas Studio\\resources',
      cwd: 'C:\\Temp',
      existsSyncImpl: (p) => p === packedAsarPath,
    })
    expect(onlyPacked).toBeNull()
  })

  it('recupera config.json preenchido com bytes nulos ou inválido preservando backup e acceptUploadRights=false', () => {
    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-cfg-'))
    tempDirs.push(cfgDir)
    const cfgPath = path.join(cfgDir, 'config.json')

    // Arquivo ausente não é criado do nada
    expect(repairCorruptFlowPilotConfig(cfgDir)).toEqual({ repaired: false, backupPath: null })
    expect(fs.existsSync(cfgPath)).toBe(false)

    // Cenário real de queda NTFS: 255 bytes 0x00
    fs.writeFileSync(cfgPath, Buffer.alloc(255, 0))
    const repairedNul = repairCorruptFlowPilotConfig(cfgDir)
    expect(repairedNul.repaired).toBe(true)
    expect(repairedNul.backupPath && fs.existsSync(repairedNul.backupPath)).toBe(true)
    const recovered = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
      port: number
      acceptUploadRights: boolean
      logLevel: string
    }
    expect(recovered.port).toBe(47820)
    expect(recovered.acceptUploadRights).toBe(false)
    expect(recovered.logLevel).toBe('info')

    // Segunda chamada com arquivo já válido não regrava nem cria novo backup
    const custom = { ...recovered, monthlyCreditLimit: 500, idleMinutes: 60 }
    fs.writeFileSync(cfgPath, JSON.stringify(custom, null, 2), 'utf8')
    expect(repairCorruptFlowPilotConfig(cfgDir)).toEqual({ repaired: false, backupPath: null })
    expect(JSON.parse(fs.readFileSync(cfgPath, 'utf8'))).toEqual(custom)

    // Schema inválido (porta fora da faixa) também é recuperado
    fs.writeFileSync(cfgPath, JSON.stringify({ port: 80 }), 'utf8')
    expect(repairCorruptFlowPilotConfig(cfgDir).repaired).toBe(true)
    expect((JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { port: number }).port).toBe(47820)
  })

  it('remove cauda de bytes nulos no credits.jsonl preservando linhas válidas e evita tocar arquivo saudável', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-data-'))
    tempDirs.push(dataDir)
    const creditsPath = path.join(dataDir, 'credits.jsonl')
    const validContent =
      '{"jobId":"j1","model":"Nano Banana 2.1","credits":0,"at":"2026-12-28T13:20:00.000Z"}\n'

    // Arquivo limpo não é alterado
    fs.writeFileSync(creditsPath, validContent, 'utf8')
    expect(repairCorruptFlowPilotCreditsTail(dataDir)).toEqual({
      repaired: false,
      trimmedBytes: 0,
      backupPath: null,
    })

    // Cauda preenchida com NUL após queda
    fs.writeFileSync(creditsPath, Buffer.concat([Buffer.from(validContent, 'utf8'), Buffer.alloc(1166, 0)]))
    const res = repairCorruptFlowPilotCreditsTail(dataDir)
    expect(res.repaired).toBe(true)
    expect(res.trimmedBytes).toBe(1166)
    expect(res.backupPath && fs.existsSync(res.backupPath)).toBe(true)
    expect(fs.readFileSync(creditsPath, 'utf8')).toBe(validContent)

    // Não mexe se houver dados não-nulos após o primeiro byte zero
    const mixed = Buffer.concat([Buffer.from(validContent, 'utf8'), Buffer.from([0, 0, 0x7b, 0x7d])])
    fs.writeFileSync(creditsPath, mixed)
    expect(repairCorruptFlowPilotCreditsTail(dataDir).repaired).toBe(false)
    expect(fs.readFileSync(creditsPath).equals(mixed)).toBe(true)
  })

  it('ensureStarted repara config.json corrompido antes de lançar e extrai causa fatal real do log se falhar', async () => {
    const dir = makeInstallDir()
    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-boot-cfg-'))
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-fp-boot-data-'))
    tempDirs.push(cfgDir, dataDir)
    const cfgPath = path.join(cfgDir, 'config.json')
    const logPath = path.join(dir, 'service-stdout.log')

    // Grava erro antigo no log (não deve ser atribuído à nova tentativa) e corrompe config.json
    fs.writeFileSync(logPath, 'FlowPilot service failed: EADDRINUSE old error\n', 'utf8')
    fs.writeFileSync(cfgPath, Buffer.alloc(255, 0))

    let configValidAtSpawn = false
    const manager = new FlowPilotServiceManager({
      detectDir: () => dir,
      resolveNode: () => ({ command: 'node' }),
      logPath,
      configDir: cfgDir,
      dataDir,
      startLockPath: path.join(dir, 'start.lock'),
      readServicePid: () => null,
      fetchImpl: async () => new Response('down', { status: 503 }),
      spawnImpl: () => {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { acceptUploadRights: boolean }
        configValidAtSpawn = parsed.acceptUploadRights === false
        fs.appendFileSync(
          logPath,
          'FlowPilot service failed: listen EADDRINUSE: address already in use 127.0.0.1:47820\n',
          'utf8',
        )
        const fakeChild = new EventEmitter() as unknown as ReturnType<typeof import('node:child_process').spawn>
        ;(fakeChild as { unref: () => void }).unref = () => undefined
        return fakeChild
      },
    })

    const res = await manager.ensureStarted({ httpUrl: 'http://127.0.0.1:47820', timeoutMs: 350 })
    expect(configValidAtSpawn).toBe(true)
    expect(res.started).toBe(false)
    expect(res.error).toContain('porta local do FlowPilot já está em uso')

    // Verifica leitura direta de erro de config inválida com bytes nulos
    const cfgErrLog = path.join(dir, 'cfg-err.log')
    fs.writeFileSync(
      cfgErrLog,
      'FlowPilot service failed: Invalid configuration file C:\\Users\\Test\\AppData\\Roaming\\FlowPilot\\config.json: Unexpected token \0\n',
    )
    expect(readFlowPilotFatalReasonFromLog(cfgErrLog, 0)).toContain('config.json corrompido')
  })
})

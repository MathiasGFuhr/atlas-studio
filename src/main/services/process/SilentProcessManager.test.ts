import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  SilentProcessManager,
  buildSilentSpawnOptions,
  isProcessAliveByPid,
  normalizeSilentCommand,
  sanitizeCommandArgsForUi,
  sanitizeSecretText,
} from './SilentProcessManager'
import { transformFlowPilotModuleSource } from '../aiStudio/flowPilotSelectorCompatHooks'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('SilentProcessManager — Execução Global Silenciosa (Zero CMD/PowerShell)', { timeout: 25_000 }, () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
    }
  })

  it('normaliza comandos Windows sem shell:true, injeta -WindowStyle Hidden no PowerShell e desembrulha shims .cmd do Node', () => {
    const ps = normalizeSilentCommand('powershell', ['-Command', 'Write-Output 1'], 'win32')
    expect(ps.command).toBe('powershell.exe')
    expect(ps.args).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      'Write-Output 1',
    ])
    expect(ps.powershellHiddenInjected).toBe(true)

    // Não duplica flags já existentes
    const psAlready = normalizeSilentCommand(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', 'Get-Date'],
      'win32',
    )
    expect(psAlready.args.filter((a) => a.toLowerCase() === '-windowstyle').length).toBe(1)

    // where e taskkill viram .exe diretos sem cmd.exe
    expect(normalizeSilentCommand('where', ['agy'], 'win32').command).toBe('where.exe')
    expect(normalizeSilentCommand('taskkill', ['/PID', '123'], 'win32').command).toBe('taskkill.exe')

    // Opções padrão garantem windowsHide:true, shell:false, detached:false
    const opts = buildSilentSpawnOptions({})
    expect(opts.windowsHide).toBe(true)
    expect(opts.shell).toBe(false)
    expect(opts.detached).toBe(false)

    // Somente login interativo explícito libera janela
    const interactive = buildSilentSpawnOptions({ allowInteractiveAuthWindow: true })
    expect(interactive.windowsHide).toBe(false)

    // Desembrulha shim .cmd gerado por npm para node.exe <script.js>
    const dir = makeTempDir('atlas-cmd-shim-')
    const jsTarget = path.join(dir, 'cli.js')
    const cmdShim = path.join(dir, 'tool.cmd')
    fs.writeFileSync(jsTarget, 'console.log("ok")', 'utf8')
    fs.writeFileSync(cmdShim, '@ECHO off\r\n"%_prog%"  "%dp0%\\cli.js" %*\r\n', 'utf8')
    const unwrapped = normalizeSilentCommand(cmdShim, ['--version'], 'win32')
    expect(unwrapped.command.toLowerCase()).toContain('node')
    expect(unwrapped.args[0]).toBe(path.resolve(jsTarget))
    expect(unwrapped.args[1]).toBe('--version')

    // Sanitização nunca vaza segredos nos logs técnicos da interface
    expect(sanitizeSecretText('Authorization: Bearer secret_token_1234567890')).not.toContain('secret_token_1234567890')
    expect(sanitizeCommandArgsForUi(['--token', 'super-secret-value', '--model', 'gpt-5'])).not.toContain('super-secret-value')
  })

  it('executa processos reais silenciosamente com captura de stdout/stderr, rastreamento na UI, cancelamento e encerramento seguro da árvore de filhos', async () => {
    const manager = new SilentProcessManager()

    // 1. Execução real bem-sucedida + captura de stdout/stderr + histórico na UI
    const okRes = await manager.runManaged({
      command: process.execPath,
      args: ['-e', 'console.log("hello-silent"); console.error("warn-silent");'],
      category: 'antigravity',
      label: 'Agente Teste Silencioso',
      agentOrService: 'Antigravity CLI',
      timeoutMs: 10_000,
    })
    expect(okRes.code).toBe(0)
    expect(okRes.stdout).toContain('hello-silent')
    expect(okRes.stderr).toContain('warn-silent')
    expect(okRes.timedOut).toBe(false)
    expect(okRes.cancelled).toBe(false)

    const snap1 = manager.getSnapshot()
    expect(snap1.activeCount).toBe(0)
    expect(snap1.developerDiagnosticsMode).toBe(false)
    expect(snap1.processes[0]?.label).toBe('Agente Teste Silencioso')
    expect(snap1.processes[0]?.status).toBe('completed')
    expect(snap1.processes[0]?.windowsHidden).toBe(true)
    expect(snap1.processes[0]?.detached).toBe(false)
    expect(snap1.processes[0]?.stdoutTail).toContain('hello-silent')
    expect(snap1.processes[0]?.stderrTail).toContain('warn-silent')

    // 2. Execução silenciosa de PowerShell real no Windows (sem abrir janela!)
    if (process.platform === 'win32') {
      const psRes = await manager.runManaged({
        command: 'powershell.exe',
        args: ['-Command', 'Write-Output "ATLAS_SILENT_PS_OK"'],
        category: 'ocr',
        label: 'Teste PowerShell Silencioso',
        timeoutMs: 12_000,
      })
      expect(psRes.code).toBe(0)
      expect(psRes.stdout).toContain('ATLAS_SILENT_PS_OK')
    }

    // 3. Timeout + encerramento seguro de processo pai + filho (sem órfãos!)
    const dir = makeTempDir('atlas-tree-kill-')
    const childPidFile = path.join(dir, 'grandchild.pid')
    const parentScript = `
      const { spawn } = require('node:child_process');
      const fs = require('node:fs');
      const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { windowsHide: true, shell: false });
      fs.writeFileSync(${JSON.stringify(childPidFile)}, String(c.pid));
      setInterval(() => {}, 1000);
    `
    const handle = manager.spawnManaged({
      command: process.execPath,
      args: ['-e', parentScript],
      category: 'automation',
      label: 'Processo Longo Supervisionado',
    })
    const waitStart = Date.now()
    while (!fs.existsSync(childPidFile) && Date.now() - waitStart < 5_000) {
      await new Promise((r) => setTimeout(r, 40))
    }
    expect(fs.existsSync(childPidFile)).toBe(true)
    const grandchildPid = Number(fs.readFileSync(childPidFile, 'utf8').trim())
    expect(grandchildPid).toBeGreaterThan(0)
    expect(manager.getSnapshot().activeCount).toBe(1)

    // Cancela via supervisor -> deve encerrar pai E neto sem deixar órfãos
    expect(manager.cancelProcess(handle.id, 'Cancelado no teste')).toBe(true)
    const deadDeadline = Date.now() + 5_000
    while (isProcessAliveByPid(grandchildPid) && Date.now() < deadDeadline) {
      await new Promise((r) => setTimeout(r, 50))
    }
    expect(isProcessAliveByPid(grandchildPid)).toBe(false)
    expect(manager.getSnapshot().activeCount).toBe(0)
    expect(manager.getSnapshot().processes[0]?.status).toBe('cancelled')

    // 4. Detecção segura de lock órfão na inicialização
    const fakeLock = path.join(dir, 'atlas-studio.db.owner.lock')
    fs.writeFileSync(fakeLock, JSON.stringify({ pid: 99999991, dbPath: path.join(dir, 'atlas.db') }), 'utf8')
    const orphans = manager.inspectStaleLocksOnStartup([fakeLock])
    expect(orphans.length).toBe(1)
    expect(manager.getSnapshot().orphanWarnings[0]).toContain('99999991')
  })

  it('blinda browser/processes.js do FlowPilot contra janelas de PowerShell/taskkill e verifica invariante global em src/main', () => {
    const sampleProcessesJs = `
export async function findChromeProcesses(profileDir, opts = {}) {
    const platform = opts.platform ?? process.platform;
    try {
        const { stdout } = platform === "win32"
            ? await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WIN_LIST_COMMAND], { maxBuffer: 16 * 1024 * 1024 })
            : await execFileAsync("ps", ["-Ao", "pid=,command="], { maxBuffer: 16 * 1024 * 1024 });
        return parseProcessList(stdout, profileDir, process.pid);
    } catch { return []; }
}
export async function closeChromeGracefully(pids) {
    for (const pid of pids) {
        if (process.platform === "win32")
            await execFileAsync("taskkill", ["/PID", String(pid)]);
    }
}
`
    const patched = transformFlowPilotModuleSource(
      'file:///C:/Projetos/FlowPilot-v015/dist/browser/processes.js',
      sampleProcessesJs,
    )
    expect(patched).toContain('"-WindowStyle", "Hidden"')
    expect(patched).toContain('windowsHide: true')
    expect(patched).toContain('execFileAsync("taskkill.exe", ["/PID", String(pid)], { windowsHide: true })')

    // Auditoria estática global: NENHUM arquivo de produção em src/main (exceto login Google interativo do Antigravity)
    // pode usar shell:true, detached:true ou windowsHide:false!
    const mainRoot = path.resolve(process.cwd(), 'src', 'main')
    const violations: string[] = []
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          walk(full)
          continue
        }
        if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue
        const content = fs.readFileSync(full, 'utf8')
        const rel = path.relative(mainRoot, full).replace(/\\/g, '/')
        // Exceção única documentada: login OAuth interativo do Antigravity (somente sob ação explícita do usuário)
        if (rel === 'services/antigravity/AntigravityService.ts') continue
        const lines = content.split(/\r?\n/)
        lines.forEach((line, idx) => {
          const trimmed = line.trim()
          if (trimmed.startsWith('*') || trimmed.startsWith('//')) return
          if (/\b(shell\s*:\s*true|detached\s*:\s*true|windowsHide\s*:\s*false)\b/.test(trimmed)) {
            violations.push(`${rel}:${idx + 1}: ${trimmed}`)
          }
        })
      }
    }
    walk(mainRoot)
    expect(violations).toEqual([])
  })
})

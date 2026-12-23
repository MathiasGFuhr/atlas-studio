import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas instalador '))
const script = path.resolve('build/close-running-app.ps1')
const started: Array<ReturnType<typeof spawn>> = []
/** Mesma chamada do instalador: script lido como texto, sem depender da política de execução. */
const close = (dir: string) =>
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '& ([scriptblock]::Create([IO.File]::ReadAllText($env:ATLAS_CLOSE_SCRIPT))) -InstallDir $env:ATLAS_CLOSE_DIR -InstallerPid 0 -GraceSeconds 1'], {
    env: { ...process.env, ATLAS_CLOSE_SCRIPT: script, ATLAS_CLOSE_DIR: dir }, windowsHide: true,
  })
const run = async (dir: string, name: string) => {
  fs.mkdirSync(dir, { recursive: true })
  const exe = path.join(dir, name)
  fs.copyFileSync(path.join(process.env.SystemRoot!, 'System32', 'PING.EXE'), exe)
  const child = spawn(exe, ['-n', '120', '127.0.0.1'], { stdio: 'ignore', windowsHide: true })
  started.push(child)
  await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject))
  return { child, exe }
}
const exited = async (child: ReturnType<typeof spawn>) => {
  for (let i = 0; i < 40 && child.exitCode === null && child.signalCode === null; i++) await new Promise((r) => setTimeout(r, 50))
  return child.exitCode !== null || child.signalCode !== null
}
afterAll(() => {
  for (const child of started) child.kill()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

describe.skipIf(process.platform !== 'win32')('instalador fecha o Atlas', () => {
  it('encerra um único processo restante e não toca em outra instalação', async () => {
    const atlas = await run(path.join(root, 'Atlas Studio'), 'Atlas Studio.exe')
    const dev = await run(path.join(root, 'Atlas Studio Dev'), 'Atlas Studio Dev.exe')
    close(path.join(root, 'Atlas Studio'))
    expect(await exited(atlas.child)).toBe(true)
    // Os arquivos ficam livres para a atualização.
    fs.rmSync(atlas.exe, { maxRetries: 5, retryDelay: 100 })
    expect(dev.child.exitCode).toBeNull()
    // Sem nada aberto, termina bem.
    close(path.join(root, 'Atlas Studio'))
  }, 60_000)
})

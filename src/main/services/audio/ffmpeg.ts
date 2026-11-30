import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import {
  silentProcessManager,
  type ManagedProcessHandle,
} from '../process/SilentProcessManager'

const require = createRequire(import.meta.url)

export function resolveFfmpegPath(): string {
  const packaged = path.join(process.resourcesPath ?? '', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  if (app?.isPackaged && packaged && fs.existsSync(packaged)) return packaged

  try {
    const fromPackage = require('ffmpeg-static') as string | null
    if (fromPackage && fs.existsSync(fromPackage)) return fromPackage
  } catch {
    /* ignore */
  }

  try {
    const cwdRequire = createRequire(path.join(process.cwd(), 'package.json'))
    const fromCwd = cwdRequire('ffmpeg-static') as string | null
    if (fromCwd && fs.existsSync(fromCwd)) return fromCwd
  } catch {
    /* ignore */
  }

  return process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
}

const activeHandles = new Set<ManagedProcessHandle>()

/** Encerra exportações/análises em andamento para não deixar ffmpeg.exe órfão ao sair. */
export function killActiveFfmpegProcesses() {
  for (const handle of activeHandles) {
    try {
      handle.cancel('Encerrando FFmpeg ao fechar o Atlas Studio.')
    } catch {
      /* processo já encerrado */
    }
  }
  activeHandles.clear()
}

export type FfmpegRunOptions = {
  timeoutMs?: number
  timeoutMessage?: string
  failMessage?: string
  allowNonZero?: boolean
  onStderr?: (chunk: string) => void
  label?: string
}

const MAX_STDIO_CHARS = 256 * 1024

function appendCapped(current: string, chunk: string): string {
  const combined = current + chunk
  return combined.length > MAX_STDIO_CHARS ? combined.slice(-MAX_STDIO_CHARS) : combined
}

export function runFfmpegResult(
  args: string[],
  options: FfmpegRunOptions = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const binary = resolveFfmpegPath()
  const timeoutMs = options.timeoutMs ?? 120_000
  return new Promise((resolve, reject) => {
    const handle = silentProcessManager.spawnManaged({
      command: binary,
      args,
      category: 'ffmpeg',
      label: options.label || 'FFmpeg · Processamento de Mídia',
      agentOrService: 'FFmpeg',
      stageLabel: 'Processando mídia silenciosamente...',
    })
    const child = handle.child
    activeHandles.add(handle)
    let settled = false
    const cleanup = () => {
      activeHandles.delete(handle)
      clearTimeout(timer)
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      handle.cancel(options.timeoutMessage || 'O FFmpeg excedeu o tempo limite configurado.')
      reject(new Error(options.timeoutMessage || 'O FFmpeg demorou demais para cortar o áudio.'))
    }, timeoutMs)
    child.stdout?.on('data', (buf: Buffer) => {
      stdout = appendCapped(stdout, buf.toString('utf8'))
    })
    child.stderr?.on('data', (buf: Buffer) => {
      const chunk = buf.toString('utf8')
      stderr = appendCapped(stderr, chunk)
      try {
        options.onStderr?.(chunk)
      } catch {
        /* callback do chamador não deve derrubar o processo principal */
      }
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error('FFmpeg não encontrado. Instale o FFmpeg ou gere o instalador do Atlas de novo.'))
      void error
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      cleanup()
      if (code === 0 || options.allowNonZero) {
        resolve({ code, stdout, stderr })
        return
      }
      reject(new Error(stderr.trim().slice(-400) || options.failMessage || 'Falha ao processar o áudio.'))
    })
  })
}

export function runFfmpeg(args: string[], timeoutMs = 120_000): Promise<void> {
  return runFfmpegResult(args, { timeoutMs }).then(() => undefined)
}

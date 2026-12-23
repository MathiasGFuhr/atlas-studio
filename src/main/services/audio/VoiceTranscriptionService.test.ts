import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let tempUserData = ''

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempUserData,
}))

const { spawnManaged, runManaged } = vi.hoisted(() => ({ spawnManaged: vi.fn(), runManaged: vi.fn() }))
vi.mock('../process/SilentProcessManager', () => ({ silentProcessManager: { spawnManaged, runManaged } }))
vi.mock('../runtime/pythonDiscovery', () => ({
  buildPythonRuntimeEnv: () => ({}),
  resolveManagedAudioPython: async () => ({ command: 'python', prefix: [] }),
}))
vi.mock('../shorts/transcribeLocal', () => ({
  listCachedFasterWhisperModels: () => ['turbo'],
  transcribeLocalAudio: vi.fn(async () => {
    throw new Error('não deveria usar o caminho lento')
  }),
}))
vi.mock('./ffmpeg', () => ({ resolveFfmpegPath: () => 'ffmpeg' }))

import {
  deleteVoiceClip,
  getVoiceInputStatus,
  getVoiceNotesDir,
  killActiveVoiceTranscriptionWorkers,
  isVoiceNotePath,
  transcribeVoiceInput,
} from './VoiceTranscriptionService'

describe('VoiceTranscriptionService segurança e validação', () => {
  beforeEach(() => {
    tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-voice-test-'))
    fs.mkdirSync(getVoiceNotesDir(), { recursive: true })
  })

  afterEach(() => {
    if (tempUserData && fs.existsSync(tempUserData)) {
      fs.rmSync(tempUserData, { recursive: true, force: true })
    }
  })

  it('permite apenas arquivos de áudio válidos dentro de voice-notes', () => {
    const valid = path.join(getVoiceNotesDir(), 'voice-1.webm')
    fs.writeFileSync(valid, Buffer.from('audio-mock'))

    expect(isVoiceNotePath(valid)).toBe(true)
    expect(isVoiceNotePath(path.join(getVoiceNotesDir(), 'script.exe'))).toBe(false)
    expect(isVoiceNotePath(path.join(tempUserData, 'atlas-studio.db'))).toBe(false)
    expect(isVoiceNotePath(path.join(getVoiceNotesDir(), '..', 'escape.webm'))).toBe(false)
    expect(isVoiceNotePath('')).toBe(false)
  })

  it('deleteVoiceClip exclui somente arquivos dentro de voice-notes', () => {
    const inside = path.join(getVoiceNotesDir(), 'voice-del.webm')
    const outside = path.join(tempUserData, 'outside.webm')
    fs.writeFileSync(inside, Buffer.from('inside'))
    fs.writeFileSync(outside, Buffer.from('outside'))

    expect(deleteVoiceClip(outside)).toBe(false)
    expect(fs.existsSync(outside)).toBe(true)

    expect(deleteVoiceClip(inside)).toBe(true)
    expect(fs.existsSync(inside)).toBe(false)
  })

  it('rejeita áudios vazios ou acima do limite antes de gravar em disco', async () => {
    await expect(
      transcribeVoiceInput({ audioBytes: new Uint8Array(10), mimeType: 'audio/webm' }),
    ).rejects.toThrow(/curto|vazio/i)

    expect(fs.readdirSync(getVoiceNotesDir())).toEqual([])
  })
})

describe('motor de voz residente', () => {
  /** Processo de mentira que respeita o stdio pedido, como o `spawn` real. */
  function fakeWorker(spec: { stdio?: unknown }) {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      stdin: null as null | { destroyed: boolean; write: (line: string) => void; end: () => void },
    })
    const say = (value: object) => child.stdout.emit('data', Buffer.from(`${JSON.stringify(value)}\n`))
    if (Array.isArray(spec.stdio) && spec.stdio[0] === 'pipe') {
      child.stdin = {
        destroyed: false,
        end: () => undefined,
        write: (line) => {
          const request = JSON.parse(line) as { id: string; cmd?: string }
          if (!request.cmd) setTimeout(() => say({ id: request.id, ok: true, text: 'olá', language: 'pt' }), 0)
        },
      }
    }
    setTimeout(() => say({ event: 'ready', device: 'cpu' }), 0)
    return { child, cancel: vi.fn() }
  }

  beforeEach(() => {
    tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-voice-test-'))
    spawnManaged.mockReset().mockImplementation(fakeWorker)
    runManaged.mockReset().mockImplementation(async ({ command, args }: { command: string; args: string[] }) => {
      if (command === 'ffmpeg') fs.writeFileSync(args[args.length - 1], Buffer.alloc(44 + 32_000))
      return { code: 0, stdout: '1', stderr: '' }
    })
  })

  afterEach(() => {
    killActiveVoiceTranscriptionWorkers()
    fs.rmSync(tempUserData, { recursive: true, force: true })
  })

  it('aquece o modelo ao abrir a conversa e reutiliza o mesmo processo nas falas', async () => {
    expect((await getVoiceInputStatus()).ready).toBe(true)
    await vi.waitFor(() => expect(spawnManaged).toHaveBeenCalledTimes(1))

    const request = { audioBytes: new Uint8Array(500), mimeType: 'audio/wav', persistAudio: false }
    expect((await transcribeVoiceInput(request)).text).toBe('olá')
    expect((await transcribeVoiceInput(request)).text).toBe('olá')
    expect(spawnManaged).toHaveBeenCalledTimes(1)
  })
})

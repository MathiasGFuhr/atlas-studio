import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let userData = ''
vi.mock('../../paths', () => ({ getUserDataPath: () => userData }))
const { spawnManaged, runManaged } = vi.hoisted(() => ({ spawnManaged: vi.fn(), runManaged: vi.fn() }))
vi.mock('../process/SilentProcessManager', () => ({ silentProcessManager: { spawnManaged, runManaged } }))
vi.mock('../runtime/pythonDiscovery', () => ({
  buildPythonRuntimeEnv: () => ({}),
  resolveBundledUvPath: async () => ({ path: null, bundled: false }),
  resolveManagedAudioPython: async () => ({ command: 'python', prefix: [], path: 'python' }),
}))
import { killActiveVoiceSpeechWorker, speakVoiceText } from './VoiceSpeechService'

const voice = 'en-US-AndrewMultilingualNeural'
let answer: (request: { id: string; text: string }) => object

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-speech-'))
  answer = (r) => ({ id: r.id, ok: true, audio: Buffer.from(r.text).toString('base64') })
  runManaged.mockReset().mockImplementation(async ({ args }: { args: string[] }) => {
    fs.mkdirSync(path.join(args[args.indexOf('--target') + 1]!, 'edge_tts'), { recursive: true })
    return { code: 0, stdout: '', stderr: '' }
  })
  spawnManaged.mockReset().mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { write: (line: string) => {
      const value = answer(JSON.parse(line))
      setTimeout(() => child.stdout.emit('data', Buffer.from(`${JSON.stringify(value)}\n`)), 0)
    } } })
    setTimeout(() => child.stdout.emit('data', Buffer.from('{"event":"ready"}\n')), 0)
    return { child, cancel: vi.fn() }
  })
})
afterEach(() => {
  killActiveVoiceSpeechWorker()
  fs.rmSync(userData, { recursive: true, force: true })
})

it('instala o pacote uma vez e usa o mesmo processo em falas simultâneas', async () => {
  const [a, b] = await Promise.all([speakVoiceText({ text: 'um', voice }), speakVoiceText({ text: 'dois', voice })])
  expect([Buffer.from(a).toString(), Buffer.from(b).toString()]).toEqual(['um', 'dois'])
  expect(runManaged).toHaveBeenCalledTimes(1)
  expect(spawnManaged).toHaveBeenCalledTimes(1)
})

it('recusa voz fora da lista e repassa a falha do serviço', async () => {
  await expect(speakVoiceText({ text: 'oi', voice: 'outra' })).rejects.toThrow()
  answer = (r) => ({ id: r.id, ok: false, error: 'sem internet' })
  await expect(speakVoiceText({ text: 'oi', voice })).rejects.toThrow('sem internet')
})

it('atualiza o pacote uma única vez quando o serviço recusa a assinatura', async () => {
  answer = (r) => ({ id: r.id, ok: false, error: 'WSServerHandshakeError: 403' })
  await expect(speakVoiceText({ text: 'oi', voice })).rejects.toThrow('403')
  expect(runManaged).toHaveBeenCalledTimes(2)
  await expect(speakVoiceText({ text: 'oi', voice })).rejects.toThrow('403')
  expect(runManaged).toHaveBeenCalledTimes(2)
})

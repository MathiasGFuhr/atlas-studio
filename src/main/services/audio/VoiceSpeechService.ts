import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { VoiceSpeakRequestSchema, type VoiceSpeakRequest } from '../../../shared/voice/voiceSpeech'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import { silentProcessManager, type ManagedProcessHandle } from '../process/SilentProcessManager'
import { buildPythonRuntimeEnv, resolveBundledUvPath, resolveManagedAudioPython } from '../runtime/pythonDiscovery'

const READY_TIMEOUT_MS = 30_000
const REQUEST_TIMEOUT_MS = 30_000
const INSTALL_TIMEOUT_MS = 120_000
const IDLE_TIMEOUT_MS = 10 * 60_000
const PACKAGE = 'edge-tts>=7.4.2,<8'

/** Vários pedidos ao mesmo tempo: a próxima frase é preparada enquanto a atual toca. */
const WORKER_SCRIPT = `
import asyncio, base64, json, sys
sys.path.insert(0, sys.argv[1])
import edge_tts

def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\\n")
    sys.stdout.flush()

async def speak(req):
    try:
        audio = bytearray()
        async for part in edge_tts.Communicate(req["text"], req["voice"]).stream():
            if part["type"] == "audio":
                audio += part["data"]
        emit({"id": req["id"], "ok": True, "audio": base64.b64encode(bytes(audio)).decode("ascii")})
    except Exception as exc:
        emit({"id": req["id"], "ok": False, "error": type(exc).__name__ + ": " + str(exc)})

async def main():
    emit({"event": "ready"})
    loop = asyncio.get_running_loop()
    tasks = set()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.buffer.readline)
        if not line:
            break
        task = asyncio.create_task(speak(json.loads(line.decode("utf-8"))))
        tasks.add(task)
        task.add_done_callback(tasks.discard)

asyncio.run(main())
`

interface Pending {
  resolve: (audio: Uint8Array) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

let worker: ManagedProcessHandle | null = null
let starting: Promise<ManagedProcessHandle> | null = null
let idleTimer: ReturnType<typeof setTimeout> | null = null
let refreshed = false
const pending = new Map<string, Pending>()

const packagesDir = () => path.join(getUserDataPath(), 'voice-tts')
/** O Windows segura as DLLs por um instante depois que o processo termina. */
const clearPackages = () => fs.promises.rm(packagesDir(), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })

function stop(reason: string): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  const current = worker
  worker = null
  current?.cancel(reason)
  for (const item of pending.values()) {
    clearTimeout(item.timer)
    item.reject(new Error(reason))
  }
  pending.clear()
}

export function killActiveVoiceSpeechWorker(): void {
  stop('Encerrando Atlas Studio.')
}

function touch(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => stop('Voz sem uso.'), IDLE_TIMEOUT_MS)
}

type Python = NonNullable<Awaited<ReturnType<typeof resolveManagedAudioPython>>>

/** Pasta própria do Atlas: não mexe nos pacotes do Python do usuário. */
async function installPackage(python: Python): Promise<void> {
  const target = packagesDir()
  await clearPackages()
  fs.mkdirSync(target, { recursive: true })
  const uv = (await resolveBundledUvPath()).path
  const res = await silentProcessManager.runManaged({
    command: uv ?? python.command,
    args: uv
      ? ['pip', 'install', '--python', python.path, '--target', target, PACKAGE]
      : [...python.prefix, '-m', 'pip', 'install', '--disable-pip-version-check', '--target', target, PACKAGE],
    env: buildPythonRuntimeEnv(),
    timeoutMs: INSTALL_TIMEOUT_MS,
    category: 'python',
    label: 'Preparar voz da conversa',
    trackInMonitor: false,
  })
  if (res.code !== 0) throw new Error(`Não foi possível preparar a voz. ${res.stderr.trim().split(/\r?\n/).slice(-2).join(' ')}`)
}

function spawnWorker(python: Python): Promise<ManagedProcessHandle> {
  const handle = silentProcessManager.spawnManaged({
    command: python.command,
    args: [...python.prefix, '-u', '-c', WORKER_SCRIPT, packagesDir()],
    env: buildPythonRuntimeEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
    category: 'python',
    label: 'Voz da conversa',
    trackInMonitor: false,
  })
  return new Promise((resolve, reject) => {
    let buffer = ''
    let errors = ''
    const fail = (message: string) => {
      clearTimeout(timer)
      reject(new Error(message))
      if (worker === handle) stop(message)
    }
    const timer = setTimeout(() => {
      handle.cancel('Tempo esgotado ao iniciar a voz.')
      fail('Tempo esgotado ao iniciar a voz.')
    }, READY_TIMEOUT_MS)
    handle.child.stderr?.on('data', (chunk: Buffer) => {
      errors = (errors + chunk.toString('utf8')).slice(-2000)
    })
    handle.child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        let message: { event?: string; id?: string; ok?: boolean; audio?: string; error?: string }
        try {
          message = JSON.parse(line)
        } catch {
          continue
        }
        if (message.event === 'ready') {
          clearTimeout(timer)
          worker = handle
          touch()
          resolve(handle)
          continue
        }
        const item = message.id ? pending.get(message.id) : undefined
        if (!item) continue
        pending.delete(message.id!)
        clearTimeout(item.timer)
        if (message.ok && message.audio) item.resolve(new Uint8Array(Buffer.from(message.audio, 'base64')))
        else item.reject(new Error(message.error || 'A voz não devolveu áudio.'))
      }
    })
    handle.child.on('error', (err) => fail(err.message))
    handle.child.on('close', () => fail(errors.trim().split(/\r?\n/).at(-1) || 'A voz foi encerrada.'))
  })
}

function ensureWorker(): Promise<ManagedProcessHandle> {
  if (worker) return Promise.resolve(worker)
  starting ??= (async () => {
    const python = await resolveManagedAudioPython()
    if (!python) throw new Error('Motor de áudio local não preparado.')
    if (!fs.existsSync(path.join(packagesDir(), 'edge_tts'))) await installPackage(python)
    try {
      return await spawnWorker(python)
    } catch (err) {
      // Pacote incompleto ou de outra versão do Python.
      if (!/ImportError|ModuleNotFoundError/.test(String(err))) throw err
      await installPackage(python)
      return spawnWorker(python)
    }
  })().finally(() => {
    starting = null
  })
  return starting
}

/** Chamado ao abrir a conversa, para a primeira resposta não esperar a preparação. */
export function warmUpVoiceSpeech(): void {
  void ensureWorker().catch((err) => logger.warn('voice.speech_warmup', { reason: String(err) }))
}

async function request(input: VoiceSpeakRequest): Promise<Uint8Array> {
  const handle = await ensureWorker()
  touch()
  return new Promise((resolve, reject) => {
    const id = randomUUID()
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error('A voz demorou demais para responder.'))
    }, REQUEST_TIMEOUT_MS)
    pending.set(id, { resolve, reject, timer })
    handle.child.stdin!.write(`${JSON.stringify({ id, text: input.text, voice: input.voice })}\n`)
  })
}

/** Devolve o MP3 do trecho. O texto é enviado ao serviço de voz da Microsoft. */
export async function speakVoiceText(raw: unknown): Promise<Uint8Array> {
  const input = VoiceSpeakRequestSchema.parse(raw)
  try {
    return await request(input)
  } catch (err) {
    logger.warn('voice.speech_failed', { reason: String(err) })
    // O serviço muda a assinatura de tempos em tempos e o pacote acompanha: uma atualização por sessão.
    if (refreshed || !/WSServerHandshakeError|403/.test(String(err))) throw err
    refreshed = true
    stop('Atualizando a voz.')
    await clearPackages()
    return request(input)
  }
}

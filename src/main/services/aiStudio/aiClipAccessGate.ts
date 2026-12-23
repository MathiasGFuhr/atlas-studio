import { execFile } from 'node:child_process'
import { createHash, scryptSync, timingSafeEqual } from 'node:crypto'
import {
  AI_CLIP_LOCKED,
  type AiClipAccessState,
  type AiClipUnlockResult,
} from '../../../shared/workspaceCapabilities'

const SCRYPT_KEYLEN = 64
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 } as const
const DEFAULT_MAX_FAILED_ATTEMPTS = 5
const DEFAULT_COOLDOWN_MS = 5_000

/**
 * Hash scrypt (salted) da senha exclusiva de acesso ao Clipe com IA.
 * A senha original nunca fica em texto puro no código-fonte nem no bundle.
 */
const DEFAULT_PASSWORD_SALT = '18d522b1211a43e741481f4f0b7ff2d0'
const DEFAULT_PASSWORD_HASH_HEX =
  '472c5ddca93d34ec5d7a1d21cc16eb73ec413d6091885a9ae032d452b871bd533e07be0b22a3b1bbd71360ef223cac9ce523970b0030beba84b5d3b6cf164818'

/**
 * Hash SHA-256 (salted) dos identificadores locais (MachineGuid do Windows) das estações
 * autorizadas para acesso direto ao Clipe com IA sem digitar senha em toda abertura.
 * O identificador bruto nunca fica no código-fonte nem no bundle.
 */
const DEFAULT_MACHINE_SALT = 'atlas-ai-clip-machine-v1:9f3c7e2a4b8d1065'
const DEFAULT_TRUSTED_MACHINE_HASHES_HEX: readonly string[] = [
  '055af33e3f5d45ab5590100b5d842af79f42005c670d64cd4ccf95dc28ec9917',
]

export interface AiClipAccessGateOptions {
  salt?: string
  hashHex?: string
  lockedByDefault?: boolean
  maxFailedAttempts?: number
  cooldownMs?: number
  now?: () => number
  machineSalt?: string
  trustedMachineHashesHex?: readonly string[]
  resolveMachineId?: () => Promise<string | null>
  enableTrustedMachineCheck?: boolean
  forceLock?: boolean
}

export interface AiClipAccessGate {
  getState: () => AiClipAccessState
  resolveState: () => Promise<AiClipAccessState>
  unlock: (password: string) => AiClipUnlockResult
  lock: () => AiClipAccessState
}

export function hashAiClipPassword(password: string, salt: string): Buffer {
  return scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS)
}

export function hashTrustedMachineId(machineId: string, salt = DEFAULT_MACHINE_SALT): Buffer {
  return createHash('sha256')
    .update(`${salt}:${machineId.trim().toLowerCase()}`)
    .digest()
}

function readWindowsMachineGuidAsync(): Promise<string | null> {
  if (process.platform !== 'win32') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      execFile(
        'reg.exe',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', windowsHide: true, timeout: 1_500 },
        (err, stdout) => {
          if (err || typeof stdout !== 'string') {
            resolve(null)
            return
          }
          const match = stdout.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i)
          const guid = match?.[1]?.trim().toLowerCase()
          resolve(guid && guid.length >= 8 ? guid : null)
        },
      )
    } catch {
      resolve(null)
    }
  })
}

export function createAiClipAccessGate(options: AiClipAccessGateOptions = {}): AiClipAccessGate {
  const salt = options.salt ?? DEFAULT_PASSWORD_SALT
  const expectedHash = Buffer.from(options.hashHex ?? DEFAULT_PASSWORD_HASH_HEX, 'hex')
  const lockedByDefault = options.lockedByDefault ?? AI_CLIP_LOCKED
  const maxFailedAttempts = options.maxFailedAttempts ?? DEFAULT_MAX_FAILED_ATTEMPTS
  const cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS
  const now = options.now ?? (() => Date.now())
  const machineSalt = options.machineSalt ?? DEFAULT_MACHINE_SALT
  const trustedHashes = (options.trustedMachineHashesHex ?? DEFAULT_TRUSTED_MACHINE_HASHES_HEX)
    .map((hex) => Buffer.from(hex, 'hex'))
    .filter((buf) => buf.length === 32)
  const resolveMachineId = options.resolveMachineId ?? readWindowsMachineGuidAsync
  const isVitest = process.env.VITEST === 'true'
  const forceLock = options.forceLock ?? process.env.ATLAS_FORCE_AI_CLIP_LOCK === '1'
  const enableTrustedMachineCheck =
    options.enableTrustedMachineCheck ??
    (!forceLock && (Boolean(options.resolveMachineId) || !isVitest))

  let unlocked = !lockedByDefault
  let trustedMachineAuthorized = false
  let trustedCheckPromise: Promise<boolean> | null = null
  let failedAttempts = 0
  let lockedUntilMs = 0

  function startTrustedMachineCheck(): Promise<boolean> {
    if (!enableTrustedMachineCheck || forceLock || trustedHashes.length === 0) {
      return Promise.resolve(false)
    }
    if (!trustedCheckPromise) {
      trustedCheckPromise = resolveMachineId()
        .then((rawId) => {
          if (!rawId || !rawId.trim()) {
            trustedCheckPromise = null // leitura falhou: tenta de novo na próxima consulta
            return false
          }
          const derived = hashTrustedMachineId(rawId, machineSalt)
          const matched = trustedHashes.some(
            (expected) =>
              derived.length === expected.length && timingSafeEqual(derived, expected),
          )
          trustedMachineAuthorized = matched
          if (matched) unlocked = true
          return matched
        })
        .catch(() => false)
    }
    return trustedCheckPromise
  }

  // Aquece a verificação local de estação em segundo plano (sem bloquear a thread principal).
  if (enableTrustedMachineCheck && !forceLock && lockedByDefault) {
    void startTrustedMachineCheck()
  }

  function getState(): AiClipAccessState {
    return { unlocked: !lockedByDefault || trustedMachineAuthorized || unlocked }
  }

  async function resolveState(): Promise<AiClipAccessState> {
    if (lockedByDefault && enableTrustedMachineCheck && !forceLock && !trustedMachineAuthorized) {
      await startTrustedMachineCheck()
    }
    return getState()
  }

  function unlock(password: string): AiClipUnlockResult {
    if (!lockedByDefault || trustedMachineAuthorized) {
      unlocked = true
      return { unlocked: true }
    }

    const currentMs = now()
    if (lockedUntilMs > currentMs) {
      const retryAfterSeconds = Math.max(1, Math.ceil((lockedUntilMs - currentMs) / 1000))
      return {
        unlocked: false,
        retryAfterSeconds,
        error: `Muitas tentativas incorretas. Aguarde ${retryAfterSeconds}s para tentar novamente.`,
      }
    }

    if (typeof password !== 'string' || password.length === 0) {
      return {
        unlocked: false,
        error: 'Informe a senha de acesso.',
      }
    }

    const derived = hashAiClipPassword(password, salt)
    const matched =
      derived.length === expectedHash.length && timingSafeEqual(derived, expectedHash)

    if (!matched) {
      failedAttempts += 1
      if (failedAttempts >= maxFailedAttempts) {
        failedAttempts = 0
        lockedUntilMs = currentMs + cooldownMs
        const retryAfterSeconds = Math.max(1, Math.ceil(cooldownMs / 1000))
        return {
          unlocked: false,
          retryAfterSeconds,
          error: `Senha incorreta. Muitas tentativas seguidas — aguarde ${retryAfterSeconds}s.`,
        }
      }
      return {
        unlocked: false,
        error: 'Senha incorreta. O Clipe com IA ainda está em desenvolvimento.',
      }
    }

    failedAttempts = 0
    lockedUntilMs = 0
    unlocked = true
    return { unlocked: true }
  }

  function lock(): AiClipAccessState {
    unlocked = !lockedByDefault || trustedMachineAuthorized
    return getState()
  }

  return {
    getState,
    resolveState,
    unlock,
    lock,
  }
}

export const aiClipAccessGate = createAiClipAccessGate()

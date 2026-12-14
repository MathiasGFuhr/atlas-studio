import { scryptSync, timingSafeEqual } from 'node:crypto'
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

export interface AiClipAccessGateOptions {
  salt?: string
  hashHex?: string
  lockedByDefault?: boolean
  maxFailedAttempts?: number
  cooldownMs?: number
  now?: () => number
}

export interface AiClipAccessGate {
  getState: () => AiClipAccessState
  unlock: (password: string) => AiClipUnlockResult
  lock: () => AiClipAccessState
}

export function hashAiClipPassword(password: string, salt: string): Buffer {
  return scryptSync(password, salt, SCRYPT_KEYLEN, SCRYPT_OPTIONS)
}

export function createAiClipAccessGate(options: AiClipAccessGateOptions = {}): AiClipAccessGate {
  const salt = options.salt ?? DEFAULT_PASSWORD_SALT
  const expectedHash = Buffer.from(options.hashHex ?? DEFAULT_PASSWORD_HASH_HEX, 'hex')
  const lockedByDefault = options.lockedByDefault ?? AI_CLIP_LOCKED
  const maxFailedAttempts = options.maxFailedAttempts ?? DEFAULT_MAX_FAILED_ATTEMPTS
  const cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS
  const now = options.now ?? (() => Date.now())

  let unlocked = !lockedByDefault
  let failedAttempts = 0
  let lockedUntilMs = 0

  function getState(): AiClipAccessState {
    return { unlocked: !lockedByDefault || unlocked }
  }

  function unlock(password: string): AiClipUnlockResult {
    if (!lockedByDefault) {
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
    unlocked = !lockedByDefault
    return getState()
  }

  return {
    getState,
    unlock,
    lock,
  }
}

export const aiClipAccessGate = createAiClipAccessGate()

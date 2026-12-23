import { execFile } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import type { OwnerStationAccessState } from '../../../shared/workspaceCapabilities'

/**
 * Hash SHA-256 (salted) do identificador de estação Windows (MachineGuid) autorizado
 * para acessar recursos restritos ao proprietário (Live Director e Atlas Neural).
 * O identificador bruto nunca é armazenado no código-fonte nem no bundle.
 */
const DEFAULT_OWNER_STATION_SALT = 'atlas-owner-station-v1:4e8b2c71a9d3f506'
const DEFAULT_OWNER_STATION_HASHES_HEX: readonly string[] = [
  '1db0502db07d0489d6c0386bec43b8dbd404f7dd0b86d648091fc9d238eb1eb0',
]

export const OWNER_STATION_DENIED_MESSAGE =
  'Recurso disponível apenas na estação autorizada.'

export interface OwnerStationGateOptions {
  salt?: string
  trustedMachineHashesHex?: readonly string[]
  resolveMachineId?: () => Promise<string | null>
  isPackaged?: boolean
  /**
   * Em testes unitários no Vitest (ex.: runner CI windows-2025), permite que testes
   * de negócio sem mock explícito executem normalmente quando não empacotado.
   * Em builds empacotados (`isPackaged: true`), a validação real do MachineGuid
   * é SEMPRE obrigatória e nunca pode ser ignorada.
   */
  forceStrict?: boolean
}

export interface OwnerStationGate {
  getState: () => OwnerStationAccessState
  resolveState: () => Promise<OwnerStationAccessState>
  assertAllowed: () => Promise<void>
}

export function hashOwnerStationId(machineId: string, salt = DEFAULT_OWNER_STATION_SALT): Buffer {
  return createHash('sha256')
    .update(`${salt}:${machineId.trim().toLowerCase()}`)
    .digest()
}

function detectElectronPackaged(): boolean {
  try {
    // Evita quebrar importações puras em Node/Vitest sem Electron carregado.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { isPackaged?: boolean } }
    return Boolean(electron?.app?.isPackaged)
  } catch {
    return false
  }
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

export function createOwnerStationGate(
  options: OwnerStationGateOptions = {},
): OwnerStationGate {
  const salt = options.salt ?? DEFAULT_OWNER_STATION_SALT
  const trustedHashes = (options.trustedMachineHashesHex ?? DEFAULT_OWNER_STATION_HASHES_HEX)
    .map((hex) => Buffer.from(hex, 'hex'))
    .filter((buf) => buf.length === 32)
  const resolveMachineId = options.resolveMachineId ?? readWindowsMachineGuidAsync
  const isPackaged = options.isPackaged ?? detectElectronPackaged()
  const isVitestUnpackaged =
    !isPackaged &&
    !process.versions.electron && // never bypass the station check in a real Electron process
    !options.forceStrict &&
    !options.resolveMachineId &&
    process.env.VITEST === 'true'

  let allowed = isVitestUnpackaged
  let checkPromise: Promise<boolean> | null = null

  function runCheck(): Promise<boolean> {
    if (isVitestUnpackaged) {
      allowed = true
      return Promise.resolve(true)
    }
    if (trustedHashes.length === 0) {
      allowed = false
      return Promise.resolve(false)
    }
    if (!checkPromise) {
      checkPromise = resolveMachineId()
        .then((rawId) => {
          if (!rawId || !rawId.trim()) {
            allowed = false
            // Leitura falhou (PC ocupado no boot): nega agora e tenta de novo na próxima consulta.
            checkPromise = null
            return false
          }
          const derived = hashOwnerStationId(rawId, salt)
          const matched = trustedHashes.some(
            (expected) =>
              derived.length === expected.length && timingSafeEqual(derived, expected),
          )
          allowed = matched
          return matched
        })
        .catch(() => {
          allowed = false
          checkPromise = null
          return false
        })
    }
    return checkPromise
  }

  // Aquece a leitura assíncrona do MachineGuid sem bloquear o boot.
  if (!isVitestUnpackaged) {
    void runCheck()
  }

  function getState(): OwnerStationAccessState {
    return { allowed }
  }

  async function resolveState(): Promise<OwnerStationAccessState> {
    await runCheck()
    return { allowed }
  }

  async function assertAllowed(): Promise<void> {
    const state = await resolveState()
    if (!state.allowed) {
      throw new Error(OWNER_STATION_DENIED_MESSAGE)
    }
  }

  return {
    getState,
    resolveState,
    assertAllowed,
  }
}

export const ownerStationGate = createOwnerStationGate()
